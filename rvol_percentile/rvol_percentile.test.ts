import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { Indicator, PineTS } from 'pinets';

/** Input settings overridden through PineTS without modifying the Pine source. */
type Inputs = Partial<{
    rvolLookback: number;
    percentileLookback: number;
    unusualThreshold: number;
    extremeThreshold: number;
}>;

/** A source volume or calculated value; NaN represents Pine's missing value. */
type Series = number[];

/** The fields used from PineTS plot points, whose public plot map is untyped. */
type PlotPoint = {
    time: number;
    value: number | null;
    options: { color: string };
};

const source = await readFile(new URL('./rvol_percentile.pine', import.meta.url), 'utf8');
const day = 86_400_000;
const firstOpen = Date.UTC(2020, 0, 1);

/** Build local daily bars with fixed prices and deterministic timestamps. */
function makeBars(volumes: Series) {
    return volumes.map((volume, index) => ({
        open: 100, high: 102, low: 99, close: 101, volume,
        openTime: firstOpen + index * day,
        closeTime: firstOpen + (index + 1) * day - 1,
    }));
}

/** Independently calculate RVOL and percentile using slices of prior observations. */
function reference(volumes: Series, n: number, m: number) {
    const raw = volumes.map((volume, index) => {
        if (!Number.isFinite(volume) || volume < 0 || index < n) return NaN;
        const prior = volumes.slice(index - n, index);
        if (prior.some(value => !Number.isFinite(value) || value < 0)) return NaN;
        const baseline = prior.reduce((sum, value) => sum + value, 0) / n;
        return baseline > 0 ? volume / baseline : NaN;
    });
    const percentile = raw.map((value, index) => {
        if (!Number.isFinite(value) || index < m) return NaN;
        const prior = raw.slice(index - m, index);
        if (prior.some(previous => !Number.isFinite(previous))) return NaN;
        return 100 * prior.filter(previous => previous < value).length / m;
    });
    return { raw, percentile };
}

/** Execute unchanged Pine and capture alert eligibility for every synthetic bar. */
async function runIndicator(volumes: Series, inputs: Inputs = {}) {
    const indicator = new Indicator(source);
    Object.assign(indicator.input, inputs);
    const pine = new PineTS(makeBars(volumes), 'TEST', 'D');
    pine.setAlertMode('all');
    return pine.run(indicator);
}

/** Require a complete aligned plot before returning its points. */
function plotPoints(context: Awaited<ReturnType<typeof runIndicator>>, title: string, length: number) {
    const points: PlotPoint[] | undefined = context.plots[title]?.data;
    assert.ok(Array.isArray(points), `missing plot data: ${title}`);
    assert.equal(points.length, length, title);
    for (const [index, point] of points.entries()) {
        assert.equal(point.time, firstOpen + index * day, `${title} timestamp at ${index}`);
    }
    return points;
}

/** Compare missing states exactly and finite readings within relative/absolute tolerance. */
function assertSeries(actual: unknown[], expected: Series, title: string) {
    assert.equal(actual.length, expected.length, title);
    for (const [index, value] of expected.entries()) {
        const point = actual[index];
        const label = `${title} at ${index}: got ${point}, expected ${value}`;
        if (Number.isNaN(value)) {
            assert.ok(point === null || Number.isNaN(point), label);
        } else {
            assert.ok(typeof point === 'number' && Number.isFinite(point), label);
            assert.ok(Math.abs(point - value) <= 1e-9 * Math.max(1, Math.abs(value)), label);
        }
    }
}

/** Read the stable public plots after validating their time alignment. */
function readings(context: Awaited<ReturnType<typeof runIndicator>>, length: number) {
    return {
        raw: plotPoints(context, 'Raw RVOL', length).map(point => point.value),
        percentile: plotPoints(context, 'RVOL Percentile', length).map(point => point.value),
    };
}

/** Check both plotted series against independent expectations. */
function assertReadings(actual: ReturnType<typeof readings>, expected: ReturnType<typeof reference>) {
    assertSeries(actual.raw, expected.raw, 'Raw RVOL');
    assertSeries(actual.percentile, expected.percentile, 'RVOL Percentile');
}

/** Generate reproducible volumes with a small seeded integer generator. */
function seededVolumes(length: number) {
    let seed = 42;
    return Array.from({ length }, () => {
        seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
        return 100 + seed % 10_000;
    });
}

test('matches the hand-calculated warm-up, historical baselines and tie', async () => {
    const volumes = [10, 10, 10, 20, 10, 30];
    const expected = {
        raw: [NaN, NaN, 1, 2, 2 / 3, 2],
        percentile: [NaN, NaN, NaN, NaN, NaN, 100 * 2 / 3],
    };
    assertReadings(reference(volumes, 2, 3), expected);
    const context = await runIndicator(volumes, { rvolLookback: 2, percentileLookback: 3 });
    assertReadings(readings(context, volumes.length), expected);
});

for (const { name, volumes, n, m } of [
    { name: 'insufficient history', volumes: [10, 20], n: 3, m: 4 },
    { name: 'constant series', volumes: Array<number>(12).fill(10), n: 2, m: 4 },
    { name: 'isolated spike and rollover', volumes: [10, 10, 10, 10, 10, 100, 10, 10, 10, 20], n: 2, m: 3 },
    { name: 'zero volumes and zero baseline', volumes: [10, 10, 0, 0, 0, 20, 10, 10, 10, 10], n: 2, m: 3 },
    { name: 'missing volume and recovery', volumes: [10, 10, 10, NaN, 10, 10, 10, 10, 10, 10], n: 2, m: 3 },
    { name: 'negative volume and recovery', volumes: [10, 10, 10, -1, 10, 10, 10, 10, 10, 10], n: 2, m: 3 },
    { name: 'minimum lookbacks', volumes: [10, 10, 20, 20, 40, 0, 10, 20, 10], n: 1, m: 1 },
    { name: 'maximum lookbacks', volumes: seededVolumes(1260), n: 252, m: 1000 },
]) {
    test(`matches the reference for ${name}`, async () => {
        const context = await runIndicator(volumes, { rvolLookback: n, percentileLookback: m });
        assertReadings(readings(context, volumes.length), reference(volumes, n, m));
    });
}

for (const length of [273, 800]) {
    test(`defaults warm up at index 272 and match a seeded ${length}-bar series`, async () => {
        const volumes = seededVolumes(length);
        const actual = readings(await runIndicator(volumes), length);
        assertReadings(actual, reference(volumes, 20, 252));
        assert.equal(actual.raw.findIndex(Number.isFinite), 20);
        assert.equal(actual.percentile.findIndex(Number.isFinite), 272);
    });
}

test('appending extreme future bars does not change historical readings', async () => {
    const volumes = seededVolumes(60);
    const extended = [...volumes, 1e12, 1, 1e14, 5];
    const inputs = { rvolLookback: 4, percentileLookback: 11 };
    const prefix = readings(await runIndicator(volumes, inputs), volumes.length);
    const full = readings(await runIndicator(extended, inputs), extended.length);
    assert.deepEqual(full.raw.slice(0, volumes.length), prefix.raw);
    assert.deepEqual(full.percentile.slice(0, volumes.length), prefix.percentile);
});

test('multiplying valid volumes by a positive constant preserves both readings', async () => {
    const volumes = [10, 10, 40, 0, 5, 10, NaN, 4, 8, 2, 3, 12, 1];
    const inputs = { rvolLookback: 2, percentileLookback: 3 };
    const expected = reference(volumes, 2, 3);
    for (const multiplier of [1, 10, 1000]) {
        const scaled = volumes.map(volume => volume * multiplier);
        assertReadings(readings(await runIndicator(scaled, inputs), scaled.length), expected);
    }
});

test('the same raw RVOL can rank differently across histories', async () => {
    const inputs = { rvolLookback: 1, percentileLookback: 3 };
    const low = readings(await runIndicator([10, 10, 10, 10, 20], inputs), 5);
    const high = readings(await runIndicator([1, 3, 9, 27, 54], inputs), 5);
    assert.equal(low.raw[4], 2);
    assert.equal(high.raw[4], 2);
    assert.equal(low.percentile[4], 100);
    assert.equal(high.percentile[4], 0);
});

/** Build M=100 historical RVOLs: some equal to 1, the rest tied with the final 2. */
function thresholdVolumes(lowerCount: number) {
    const volumes = Array<number>(lowerCount + 1).fill(10);
    while (volumes.length <= 101) {
        volumes.push(volumes[volumes.length - 1] * 2);
    }
    return volumes;
}

for (const { rank, color, alert, thresholds } of [
    { rank: 94, color: '#8A9099' },
    { rank: 95, color: '#D99A26', alert: 'Unusual RVOL' },
    { rank: 97, color: '#D99A26', alert: 'Unusual RVOL' },
    { rank: 98, color: '#D9534F', alert: 'Extreme RVOL' },
    { rank: 100, color: '#D9534F', alert: 'Extreme RVOL' },
    { rank: 0, color: '#D99A26', alert: 'Unusual RVOL', thresholds: { unusualThreshold: 0, extremeThreshold: 100 } },
    { rank: 70, color: '#D9534F', alert: 'Extreme RVOL', thresholds: { unusualThreshold: 50, extremeThreshold: 70 } },
]) {
    test(`classifies percentile ${rank} with ${thresholds ? 'custom' : 'default'} thresholds`, async () => {
        const volumes = thresholdVolumes(rank);
        const context = await runIndicator(volumes, { rvolLookback: 1, percentileLookback: 100, ...thresholds });
        const points = plotPoints(context, 'RVOL Percentile', volumes.length);
        assert.equal(points[101].value, rank);
        assert.equal(points[101].options.color.toUpperCase(), color);
        assert.deepEqual(context.alerts.map(event => [event.title, event.bar_index]), alert ? [[alert, 101]] : []);
    });
}

for (const [unusual, extreme] of [[95, 95], [98, 95]]) {
    test(`rejects unusual ${unusual} and extreme ${extreme} thresholds`, async () => {
        await assert.rejects(runIndicator([10], {
            unusualThreshold: unusual,
            extremeThreshold: extreme,
        }), /unusual threshold must be below the extreme threshold/i);
    });
}

test('the unfinished bar stays hidden, then alerts at close on consecutive qualifying bars', async t => {
    const volumes = [10, 10, 20, 60];
    const inputs = { rvolLookback: 1, percentileLookback: 1 };
    const finalClose = makeBars(volumes)[3].closeTime;
    const clock = t.mock.method(Date, 'now', () => finalClose - 1);
    const openContext = await runIndicator(volumes, inputs);
    assertReadings(readings(openContext, volumes.length), {
        raw: [NaN, 1, 2, NaN],
        percentile: [NaN, NaN, 100, NaN],
    });
    assert.deepEqual(openContext.alerts.map(event => [event.title, event.bar_index]), [['Extreme RVOL', 2]]);

    clock.mock.mockImplementation(() => finalClose);
    const closedContext = await runIndicator(volumes, inputs);
    assertReadings(readings(closedContext, volumes.length), reference(volumes, 1, 1));
    assert.deepEqual(closedContext.alerts.map(event => [event.title, event.bar_index]), [
        ['Extreme RVOL', 2], ['Extreme RVOL', 3],
    ]);
});
