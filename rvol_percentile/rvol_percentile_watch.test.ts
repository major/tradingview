import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { Indicator, PineTS } from 'pinets';

/** Optional overrides for the Watch's inputs. */
type Inputs = Partial<{
    percentileLookback: number;
    minimumPercentile: number;
    excludeEarningsDays: boolean;
    excludeNextSessionIfUnknown: boolean;
    markerColor: string;
    markerShape: string;
}>;

/** Plot data read from PineTS's untyped plot map. */
type PlotPoint = {
    time: number;
    value: number | boolean | null;
    options?: { color: string; shape: string; location: string; size: string };
};

const watchSource = await readFile(new URL('../rvol_percentile_watch/rvol_percentile_watch.pine', import.meta.url), 'utf8');
const percentileSource = await readFile(new URL('./rvol_percentile.pine', import.meta.url), 'utf8');
const markerTitle = 'High RVOL Percentile';
const day = 86_400_000;
const firstOpen = Date.UTC(2020, 0, 1);

/** Build deterministic daily bars for both indicators. */
function makeBars(volumes: number[], barDuration = day, startTime = firstOpen, openTimes?: number[]) {
    return volumes.map((volume, index) => {
        const openTime = openTimes?.[index] ?? startTime + index * barDuration;
        return { open: 100, high: 102, low: 99, close: 101, volume, openTime, closeTime: openTime + barDuration - 1 };
    });
}

/** Execute unchanged Pine with optional UI input overrides. */
async function runPlot(source: string, title: string, volumes: number[], inputs: Inputs = {}, barDuration = day, startTime = firstOpen, openTimes?: number[]) {
    const indicator = new Indicator(source);
    Object.assign(indicator.input, inputs);
    const timeframe = barDuration === day ? 'D' : String(barDuration / 60_000);
    const bars = makeBars(volumes, barDuration, startTime, openTimes);
    const context = await new PineTS(bars, 'TEST', timeframe).run(indicator);
    const points: PlotPoint[] | undefined = context.plots[title]?.data;
    assert.ok(Array.isArray(points), `missing plot: ${title}`);
    assert.equal(points.length, volumes.length, title);
    for (const [index, point] of points.entries()) {
        assert.equal(point.time, bars[index].openTime, `${title} timestamp at ${index}`);
    }
    return points;
}

/** Read the sole marker series, including its style metadata. */
function watchPoints(volumes: number[], inputs: Inputs = {}) {
    return runPlot(watchSource, markerTitle, volumes, inputs);
}

/** Report marker timestamps only, excluding false and unavailable points. */
function markerTimes(points: PlotPoint[]) {
    return points.filter(point => point.value === true || point.value === 1).map(point => point.time);
}

for (const barDuration of [day, day / 2]) {
    for (const { name, reported, scheduledHour, unknownFallback, daysHidden, releaseDate, untilNextSession = 3 * day } of [
        { name: 'APPS-style after-close earnings without release time', reported: true, daysHidden: 2, releaseDate: Date.UTC(2026, 10, 9), untilNextSession: day },
        { name: 'Friday earnings without release time', reported: true, daysHidden: 2 },
        { name: 'reported earnings with release-date-only fallback', reported: true, unknownFallback: false, daysHidden: 1 },
        { name: 'scheduled before-open earnings', reported: true, scheduledHour: 12, daysHidden: 1 },
        { name: 'scheduled at the regular close', reported: false, scheduledHour: 20, unknownFallback: false, daysHidden: 2 },
        { name: 'missing earnings data', reported: false, daysHidden: 0 },
    ]) {
        /** Check the report date and following session, including a Friday-to-Monday transition. */
        test(`filters ${name} on ${barDuration === day ? 'daily' : 'intraday'} bars`, async () => {
            const hour = 3_600_000;
            const reportDay = releaseDate ?? Date.UTC(2026, 7, 7);
            const nextSession = reportDay + untilNextSession;
            const sessionDates = [reportDay, nextSession, nextSession + day];
            const barsPerDay = day / barDuration;
            const openTimes = [
                ...Array.from({ length: 22 }, (_, index) => reportDay - (22 - index) * barDuration),
                ...sessionDates.flatMap(date =>
                    Array.from({ length: barsPerDay }, (_, index) => date + index * barDuration)),
            ];
            const volumes = openTimes.map((_, index) => index < 21 ? 100 : 200 * 3 ** (index - 21));
            // Stub the provider calls, leaving the chart-date transitions and filter logic intact.
            const regularClose = `(time - time % ${day} + ${20 * hour})`;
            const source = watchSource
                .replace(/request\.security\([^,\n]+, '1D', reportedEarningsDate\(\),[^\n]+\)/,
                    reported ? `(time >= ${reportDay} ? exchangeDate(${reportDay}) : int(na))` : 'int(na)')
                .replace(/request\.security\([^,\n]+, '1D', time_close,[^\n]+\)/, regularClose)
                .replace(/\btime_close\b/g, regularClose)
                .replace(/request\.earnings\([^\n]+\)/g, reported ? `(time == ${reportDay} ? 0.0 : float(na))` : 'float(na)')
                .replace('earnings.future_time', scheduledHour === undefined ? 'int(na)' : String(reportDay + scheduledHour * hour));
            const inputs: Inputs = { percentileLookback: 1 };
            if (unknownFallback !== undefined) inputs.excludeNextSessionIfUnknown = unknownFallback;
            const allTimes = openTimes.slice(21);
            const expected = allTimes.filter(time => time < reportDay || time >= sessionDates[daysHidden]);
            const unfiltered = await runPlot(source, markerTitle, volumes, inputs, barDuration, firstOpen, openTimes);
            assert.deepEqual(markerTimes(unfiltered), allTimes);
            const filtered = await runPlot(source, markerTitle, volumes,
                { ...inputs, excludeEarningsDays: true }, barDuration, firstOpen, openTimes);
            assert.deepEqual(markerTimes(filtered), expected);
        });
    }
}

for (const field of ['actual', 'standardized']) {
    /** Reproduce a daily earnings event that is missing from the daily projection. */
    test(`excludes the July 29 SITE bar when only ${field} EPS is available directly`, async () => {
        const earningsDate = Date.UTC(2026, 6, 29);
        const startTime = earningsDate - 22 * day;
        const volumes = [...Array<number>(21).fill(100), 200, 600, 1_800];
        const source = watchSource
            .replace(/request\.security\([^\n]+\)/, 'int(na)')
            .replace(/request\.earnings\([^\n]*earnings\.(actual|standardized),[^\n]+\)/g, (_request, requestedField) =>
                requestedField === field ? `(time == ${earningsDate} ? 0.0 : float(na))` : 'float(na)')
            .replace('earnings.future_time', 'int(na)');
        const inputs = { percentileLookback: 1, excludeNextSessionIfUnknown: false };
        const unfiltered = await runPlot(source, markerTitle, volumes, inputs, day, startTime);
        assert.deepEqual(markerTimes(unfiltered), [earningsDate - day, earningsDate, earningsDate + day]);
        const filtered = await runPlot(source, markerTitle, volumes, { ...inputs, excludeEarningsDays: true }, day, startTime);
        assert.deepEqual(markerTimes(filtered), [earningsDate - day, earningsDate + day]);
    });
}

/** Build 100 historical RVOLs of 0.9 or 1.1 followed by a final RVOL of 1. */
function boundaryVolumes(lowerCount: number) {
    const volumes = Array<number>(20).fill(100);
    for (let index = 0; index <= 100; index++) {
        const baseline = volumes.slice(-20).reduce((sum, value) => sum + value, 0) / 20;
        const ratio = index === 100 ? 1 : index < lowerCount ? 0.9 : 1.1;
        volumes.push(baseline * ratio);
    }
    return volumes;
}

/** Generate varied repeatable volumes for an extended parity check. */
function seededVolumes(length: number) {
    let seed = 42;
    return Array.from({ length }, () => {
        seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
        return 100 + seed % 10_000;
    });
}

for (const minimumPercentile of [90, 95, 98, 99, 100]) {
    /** Verify that the cutoff includes equality and excludes the rank immediately below it. */
    test(`includes rank ${minimumPercentile} and excludes rank ${minimumPercentile - 1}`, async () => {
        const inputs = { percentileLookback: 100, minimumPercentile };
        const below = await watchPoints(boundaryVolumes(minimumPercentile - 1), inputs);
        const equal = await watchPoints(boundaryVolumes(minimumPercentile), inputs);
        assert.deepEqual(markerTimes(below), []);
        assert.deepEqual(markerTimes(equal), [firstOpen + 120 * day]);
    });
}

for (const percentileLookback of [1, 50, 100, 252, 1000]) {
    /** Compare complete Watch and confirmed percentile histories, including after volume gaps. */
    test(`agrees with RVOL Percentile for a ${percentileLookback}-bar lookback`, async () => {
        const volumes = seededVolumes(2 * percentileLookback + 150);
        volumes.splice(percentileLookback + 40, 3, NaN, -1, 0);
        const lookback = percentileLookback === 252 ? {} : { percentileLookback };
        const expected = await runPlot(percentileSource, 'RVOL Percentile', volumes, lookback);
        const expectedTimes = expected
            .filter(point => typeof point.value === 'number' && point.value >= 99)
            .map(point => point.time);
        assert.ok(expectedTimes.length > 0, 'fixture must contain qualifying events');
        assert.deepEqual(markerTimes(await watchPoints(volumes, lookback)), expectedTimes);
    });
}

for (const percentileLookback of [1, 252, 1000]) {
    /** Verify the first possible marker and all-tied ranks at the lookback limits and default. */
    test(`waits for 20 + ${percentileLookback} preceding bars`, async () => {
        const volumes = Array<number>(20 + percentileLookback).fill(100);
        const inputs = percentileLookback === 252 ? {} : { percentileLookback };
        assert.deepEqual(markerTimes(await watchPoints([...volumes, 100], inputs)), []);
        const points = await watchPoints([...volumes, 200], inputs);
        assert.deepEqual(markerTimes(points), [firstOpen + volumes.length * day]);
    });
}

for (const { name, volumes, markerIndices } of [
    { name: 'a missing volume and recovery', volumes: [...Array<number>(21).fill(100), NaN, ...Array<number>(21).fill(100), 200], markerIndices: [43] },
    { name: 'a negative volume and recovery', volumes: [...Array<number>(21).fill(100), -1, ...Array<number>(21).fill(100), 200], markerIndices: [43] },
    { name: 'zero current volume and a zero baseline', volumes: [...Array<number>(21).fill(100), ...Array<number>(21).fill(0), 200], markerIndices: [] },
    { name: 'zero volume in a still-positive baseline', volumes: [...Array<number>(21).fill(100), 0, 100], markerIndices: [22] },
]) {
    /** Check explicit markers for ties, gaps, and zero-volume states. */
    test(`handles ${name}`, async () => {
        const points = await watchPoints(volumes, { percentileLookback: 1, minimumPercentile: 100 });
        assert.deepEqual(markerTimes(points), markerIndices.map(index => firstOpen + index * day));
    });
}

/** Alternating volumes have a stable baseline and tie the higher historical reading every other bar. */
test('does not mark a tie with the historical maximum at a cutoff of 100', async () => {
    const volumes = Array.from({ length: 24 }, (_, index) => index % 2 === 0 ? 10 : 30);
    const points = await watchPoints(volumes, { percentileLookback: 2, minimumPercentile: 100 });
    assert.deepEqual(markerTimes(points), []);
});

/** Verify closing confirmation, consecutive markers, and the plotted marker's style. */
test('marks only closed qualifying bars with a tiny orange circle above the bar', async t => {
    const volumes = [...Array<number>(21).fill(100), 200, 600];
    const inputs = { percentileLookback: 1 };
    const finalClose = makeBars(volumes)[22].closeTime;
    const clock = t.mock.method(Date, 'now', () => finalClose - 1);
    assert.deepEqual(markerTimes(await watchPoints(volumes, inputs)), [firstOpen + 21 * day]);

    clock.mock.mockImplementation(() => finalClose);
    const closed = await watchPoints(volumes, inputs);
    assert.deepEqual(markerTimes(closed), [firstOpen + 21 * day, firstOpen + 22 * day]);
    const marker = closed[22].options;
    assert.equal(marker?.shape, 'shape_circle');
    assert.equal(marker?.color.toUpperCase(), '#FF9800');
    assert.equal(marker?.location, 'AboveBar');
    assert.equal(marker?.size, 'tiny');
});

/** Verify that future data and positive volume scaling leave existing markers in place. */
test('does not move markers when future bars are added or volumes are rescaled', async () => {
    const volumes = seededVolumes(160);
    const inputs = { percentileLookback: 50, minimumPercentile: 95 };
    const expected = markerTimes(await watchPoints(volumes, inputs));
    assert.ok(expected.length > 0, 'fixture must contain qualifying events');
    const extended = await watchPoints([...volumes, 1e12, 1, 1e14], inputs);
    assert.deepEqual(markerTimes(extended.slice(0, volumes.length)), expected);
    assert.deepEqual(markerTimes(await watchPoints(volumes.map(volume => volume * 10), inputs)), expected);
});

for (const [markerShape, expectedShape] of [
    ['Circle', 'shape_circle'],
    ['Triangle Up', 'shape_triangle_up'],
    ['Diamond', 'shape_diamond'],
    ['Cross', 'shape_cross'],
    ['X Cross', 'shape_xcross'],
]) {
    /** Verify that the dropdown and color picker only change the marker's appearance. */
    test(`uses the ${markerShape} shape and a custom marker color`, async () => {
        const points = await watchPoints([...Array<number>(21).fill(100), 200, 600], {
            percentileLookback: 1,
            markerColor: '#2962FF',
            markerShape,
        });
        assert.deepEqual(markerTimes(points), [firstOpen + 21 * day, firstOpen + 22 * day]);
        assert.equal(points[22].options?.shape, expectedShape);
        assert.equal(points[22].options?.color.toUpperCase(), '#2962FF');
    });
}
