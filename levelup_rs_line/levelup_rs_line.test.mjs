import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';

const { PineTS } = createRequire(import.meta.url)('pinets');
const sourcePath = new URL('./levelup_rs_line.pine', import.meta.url);
const rsMarkerTitle = 'RS New High Before Price';
const priceMarkerTitle = 'Price New High Before RS';
const enabledMarkers = { iShowRSMarker: true, iShowPriceMarker: true };
const day = 86_400_000;
const start = Date.UTC(2024, 0, 1);

/** Substitute daily request inputs with fixture prices and dates; TradingView verifies bar merging. */
async function runIndicator(prices, { timeframe = 'D', inputs = {}, ticker = 'SCHD', symbolType, unconfirmedBar } = {}) {
    let source = await readFile(sourcePath, 'utf8');
    assert.match(source, /^benchmarkClose = request\.security\(.*\)$/m);
    source = source.replace(/^benchmarkClose = request\.security\(.*\)$/m, 'benchmarkClose = open');
    source = source.replace(/^    \[indexDay, indexPrice\] = request\.security\(.*\)$/m,
        '    int indexDay = time + int(volume)\n    float indexPrice = open');
    source = source.replace(/^(\[snapshotDay,.*\]) = request\.security\(.*\)$/m, '$1 = dailyPerformance()');
    source = source.replaceAll('time_tradingday', 'time');
    // PineTS's array-backed fixtures do not provide exchange ticker metadata.
    source = source.replaceAll(/\bsyminfo\.ticker\b/g, JSON.stringify(ticker));
    for (const [name, value] of Object.entries(inputs)) {
        const pattern = new RegExp(`^${name} = input\\.\\w+\\(.*\\)$`, 'm');
        assert.match(source, pattern);
        source = source.replace(pattern, `${name} = ${value}`);
    }
    if (symbolType) {
        source = source.replaceAll('syminfo.type', JSON.stringify(symbolType));
    }
    if (unconfirmedBar !== undefined) {
        source = source.replaceAll('barstate.isconfirmed', `(barstate.isconfirmed and bar_index != ${unconfirmedBar})`);
    }
    const bars = prices.map(([close, open, benchmarkDateShift = 0], index) => ({
        open, high: Math.max(close, open), low: Math.min(close, open), close, volume: benchmarkDateShift,
        openTime: start + index * day, closeTime: start + (index + 1) * day - 1,
    }));
    return new PineTS(bars, ticker, timeframe).run(source);
}

/** TradingView assigns the pane from the declaration when the indicator is added. */
test('places the RS line in its own pane', async () => {
    const source = await readFile(sourcePath, 'utf8');
    assert.match(source, /^indicator\(.*,\s*overlay\s*=\s*false\b/m);
    assert.doesNotMatch(source, /\bforce_overlay\s*=\s*true\b/);
});

/** Keep the marker controls and cooldown in a single settings section. */
test('groups the marker visibility, shape, and cooldown inputs under New High Markers', async () => {
    const source = await readFile(sourcePath, 'utf8');
    const inputNames = Array.from(source.matchAll(/^(\w+) = input\.\w+\(/gm), match => match[1]).filter(name => !name.startsWith('iHeadband'));
    assert.deepEqual(inputNames, ['iIndex', 'iRSLineColor', 'iShowRSMarker', 'iRSMarkerShape', 'iShowPriceMarker', 'iPriceMarkerShape', 'iMarkerCooldown']);
    assert.match(source, /^const string markerGroup = "New High Markers"$/m);
    for (const [type, title, row] of [['RS', rsMarkerTitle, 'rs'], ['Price', priceMarkerTitle, 'price']]) {
        const rowSettings = `group = markerGroup, inline = "${row}"`;
        assert.ok(source.includes(`iShow${type}Marker = input.bool(false, title = "${title}", ${rowSettings})`));
        assert.ok(source.includes(`i${type}MarkerShape = input.string("Circle", title = "Shape", options = ["Circle", "Triangle Up", "Diamond", "Cross", "X-Cross"], ${rowSettings})`));
    }
    assert.match(source, /^iMarkerCooldown = input\.int\(10, title = "Cooldown \(Sessions\)", minval = 0, group = markerGroup,/m);
});

/** The plot declaration enables TradingView's native Style controls. */
test('allows editing the RS plot in the Style tab with a one-pixel default', async () => {
    const source = await readFile(sourcePath, 'utf8');
    const plot = source.match(/^plot\(.+$/m)?.[0] ?? '';
    assert.match(plot, /\beditable\s*=\s*true\b/);
    assert.match(plot, /\blinewidth\s*=\s*1\b/);
});

for (const [timeframe, current, expectedRatio] of [
    ['D', [90, 80], 112.5], // RS makes a high while price stays below its high.
    ['W', [110, 125], 88], // Price makes a high while RS stays below its high.
    ['M', [150, 120], 125], // Both make a high.
]) {
    /** Plot the ratio directly without adding marker labels or line objects. */
    test(`${timeframe} plots the unscaled RS line and leaves no drawing objects`, async () => {
        const { pine, plots } = await runIndicator([[80, 100], [100, 100], current], { timeframe });
        assert.deepEqual(plots['RS Line'].data.map(point => point.value), [80, 100, expectedRatio]);
        assert.equal(pine.label.all.length, 0);
        assert.equal(pine.line.all.length, 0);
        assert.deepEqual(Object.keys(plots).filter(name => !name.startsWith('__')), ['RS Line', rsMarkerTitle, priceMarkerTitle]);
    });
}

/** Count only fresh RS records while price remains below its own record, across the full history. */
test('marks confirmed daily RS highs above the line while the stock close stays below its high', async () => {
    const prices = [
        [100, 100], // First bar has no comparison.
        [90, 80],   // RS alone makes a new high.
        [81, 72],   // RS ties its high.
        [110, 95],  // Both make new highs.
        [105, 100], // Neither makes a new high.
        [120, 110], // Price alone makes a new high.
        [120, 100], // RS makes a new high, but price ties its high.
        [117, 90],  // RS alone makes another new high.
        [116, 100], // Neither makes a new high.
        [115, 80],  // RS alone makes a new high, but the session is still open.
    ];
    const { plots } = await runIndicator(prices, { inputs: { iShowRSMarker: true, iMarkerCooldown: 0 }, unconfirmedBar: prices.length - 1 });
    const { data: markers, options } = plots[rsMarkerTitle];
    assert.equal(options.shape, 'shape_circle');
    assert.equal(options.editable, true);
    assert.deepEqual(markers.flatMap((point, index) => Number.isFinite(point.value) ? [index] : []), [1, 7]);
    for (const index of [1, 7]) {
        assert.ok(markers[index].value > plots['RS Line'].data[index].value);
        assert.equal(markers[index].options.color, '#4CAF50');
    }
});

/** Count fresh price records only when RS is strictly below its own record at the daily close. */
test('marks confirmed daily price highs in yellow above the RS line', async () => {
    const prices = [
        [100, 100], // First bar has no comparison.
        [110, 125], // Price alone makes a new high, even though RS is at a low.
        [110, 125], // Price ties its high.
        [120, 120], // Price makes a new high, but RS ties its high.
        [130, 125], // Both make new highs.
        [125, 100], // RS alone makes a new high.
        [131, 140], // Price alone makes another new high.
        [132, 145], // Price alone makes a new high, but the session is still open.
    ];
    const { plots } = await runIndicator(prices, { inputs: { iShowPriceMarker: true, iMarkerCooldown: 0 }, unconfirmedBar: prices.length - 1 });
    const { data: markers, options } = plots[priceMarkerTitle];
    assert.equal(options.shape, 'shape_circle');
    assert.equal(options.editable, true);
    assert.deepEqual(markers.flatMap((point, index) => Number.isFinite(point.value) ? [index] : []), [1, 6]);
    for (const index of [1, 6]) {
        assert.ok(markers[index].value > plots['RS Line'].data[index].value);
        assert.equal(markers[index].options.color, '#FDD835');
    }
});

for (const [rsSelection, priceSelection, rsShape, priceShape] of [
    ['Triangle Up', 'Diamond', 'shape_triangle_up', 'shape_diamond'],
    ['Diamond', 'Cross', 'shape_diamond', 'shape_cross'],
    ['Cross', 'X-Cross', 'shape_cross', 'shape_xcross'],
    ['X-Cross', 'Triangle Up', 'shape_xcross', 'shape_triangle_up'],
]) {
    /** Use each dropdown only for its own marker without changing its color or trigger. */
    test(`draws the RS marker as ${rsSelection} and the price marker as ${priceSelection}`, async () => {
        const inputs = { ...enabledMarkers, iRSMarkerShape: JSON.stringify(rsSelection), iPriceMarkerShape: JSON.stringify(priceSelection) };
        const { plots } = await runIndicator([[100, 100], [90, 80], [110, 125]], { inputs });
        for (const [title, index, shape, color] of [[rsMarkerTitle, 1, rsShape, '#4CAF50'], [priceMarkerTitle, 2, priceShape, '#FDD835']]) {
            const marker = plots[title];
            assert.ok(Number.isFinite(marker.data[index].value));
            assert.equal(marker.options.shape, shape);
            assert.equal(marker.data[index].options.color, color);
        }
    });
}

for (const [showRS, showPrice] of [[false, true], [true, false], [false, false]]) {
    /** The checkboxes hide only their own markers and leave the RS line intact. */
    test(`controls marker visibility independently (RS: ${showRS}, price: ${showPrice})`, async () => {
        const inputs = !showRS && !showPrice ? {} : { iShowRSMarker: showRS, iShowPriceMarker: showPrice };
        const { plots } = await runIndicator([[100, 100], [90, 80], [110, 125]], { inputs });
        assert.deepEqual(plots['RS Line'].data.map(point => point.value), [100, 112.5, 88]);
        assert.deepEqual(plots[rsMarkerTitle].data.map(point => Number.isFinite(point.value)), [false, showRS, false]);
        assert.deepEqual(plots[priceMarkerTitle].data.map(point => Number.isFinite(point.value)), [false, false, showPrice]);
    });
}

// Alternate record types to exercise separate cooldowns on a single chart.
const clusteredHighs = [
    [100, 100],
    [90, 80],    // 1: RS high.
    [110, 125],  // 2: Price high.
    [90, 75],    // 3: RS high.
    [120, 130],  // 4: Price high.
    ...Array(6).fill([95, 100]),
    [90, 70],    // 11: RS high on the last day of the first RS cooldown.
    [125, 135],  // 12: Price high on the last day of the first price cooldown.
    [95, 100],   // 13: No high; neither suppressed signal should be replayed.
    [90, 65],    // 14: Fresh RS high.
    [130, 145],  // 15: Fresh price high.
];

for (const [name, options, expectedRS, expectedPrice] of [
    ['default cooldown', {}, [1, 14], [2, 15]],
    ['two-session cooldown', { inputs: { iMarkerCooldown: 2 } }, [1, 11, 14], [2, 12, 15]],
    ['zero-session cooldown', { inputs: { iMarkerCooldown: 0 } }, [1, 3, 11, 14], [2, 4, 12, 15]],
    ['default cooldown with an unconfirmed first high', { unconfirmedBar: 1 }, [3, 14], [2, 15]],
]) {
    /** Each cooldown starts at its last displayed marker and requires a fresh record afterward. */
    test(`spaces repeat markers with ${name}`, async () => {
        const { plots } = await runIndicator(clusteredHighs, { ...options, inputs: { ...enabledMarkers, ...options.inputs } });
        for (const [title, expectedBars] of [[rsMarkerTitle, expectedRS], [priceMarkerTitle, expectedPrice]]) {
            const markerBars = plots[title].data.flatMap((point, index) => Number.isFinite(point.value) ? [index] : []);
            assert.deepEqual(markerBars, expectedBars);
        }
    });
}

/** Include the current day in the 40-session window and let old highs expire. */
test('marks a fresh RS high once the old record leaves the 40-session window', async () => {
    const prices = [[130, 100], [120, 120], ...Array(37).fill([90, 100]), [96, 80], [100, 80]];
    const { plots } = await runIndicator(prices, { inputs: { iShowRSMarker: true } });
    const markers = plots[rsMarkerTitle].data;
    assert.deepEqual(markers.flatMap((point, index) => Number.isFinite(point.value) ? [index] : []), [40]);
});

/** Price uses the same rolling window as RS, including the current session. */
test('marks a fresh price high once the old record leaves the 40-session window', async () => {
    const prices = [[130, 130], [120, 80], ...Array(37).fill([90, 90]), [126, 126], [128, 130]];
    const { plots } = await runIndicator(prices, { inputs: { iShowPriceMarker: true } });
    const markers = plots[priceMarkerTitle].data;
    assert.deepEqual(markers.flatMap((point, index) => Number.isFinite(point.value) ? [index] : []), [40]);
});

for (const [name, inputs, color] of [
    ['default blue', {}, '#5778E7FC'],
    ['custom color', { iRSLineColor: '#808080' }, '#808080'],
]) {
    /** Apply the configured line color without changing the plotted values. */
    test(`plots the RS line with the ${name}`, async () => {
        const { plots } = await runIndicator([[100, 100], [110, 125]], { inputs });
        assert.deepEqual(plots['RS Line'].data.map(point => point.value), [100, 88]);
        assert.deepEqual(new Set(plots['RS Line'].data.map(point => point.options.color)), new Set([color]));
    });
}

for (const [name, options] of [
    ['intraday', { timeframe: '60' }],
    ['index', { symbolType: 'index' }],
    ['futures', { symbolType: 'futures' }],
]) {
    /** Ineligible charts suppress the line and both markers. */
    test(`hides RS on a ${name} chart`, async () => {
        const { plots } = await runIndicator([[100, 100], [90, 80], [110, 125]], { ...options, inputs: enabledMarkers });
        assert.ok(plots['RS Line'].data.every(point => Number.isNaN(point.value)));
        for (const title of [rsMarkerTitle, priceMarkerTitle]) {
            assert.ok(plots[title].data.every(point => !Number.isFinite(point.value)));
        }
    });
}

for (const timeframe of ['2D', 'W', 'M']) {
    /** Multi-session bars do not represent individual daily signals. */
    test(`keeps the line but hides daily markers on ${timeframe} charts`, async () => {
        const { plots } = await runIndicator([[100, 100], [90, 80], [110, 125]], { timeframe, inputs: enabledMarkers });
        assert.ok(plots['RS Line'].data.every(point => Number.isFinite(point.value)));
        for (const title of [rsMarkerTitle, priceMarkerTitle]) {
            assert.ok(plots[title].data.every(point => !Number.isFinite(point.value)));
        }
    });
}

/** Return the rendered headbands, excluding any empty PineTS table bookkeeping. */
function headbands(plots) {
    return plots.__tables__?.data[0]?.value ?? [];
}

/** Provide different relative baselines for each horizon and a developing +20% / +10% close. */
function headbandPrices() {
    const prices = Array.from({ length: 253 }, () => [100, 100]);
    prices[126] = [120, 100];
    prices[189] = [120, 110];
    prices[252] = [120, 110];
    return prices;
}

/** Ensure the dates are aligned and the offsets are evaluated on daily stock bars. */
test('requests benchmark closes inside the daily stock context', async () => {
    const source = await readFile(sourcePath, 'utf8');
    assert.match(source, /indicator\(.*dynamic_requests = true\)/);
    assert.match(source, /request\.security\(syminfo\.tickerid, "1D", dailyPerformance\(\), .*lookahead = barmerge\.lookahead_off\)/);
    assert.match(source, /    \[indexDay, indexPrice\] = request\.security\(iIndex, "1D", \[time_tradingday, close\], .*lookahead = barmerge\.lookahead_on\)/);
    for (const [name, sessions] of [['yearSessions', 252], ['halfYearSessions', 126], ['quarterSessions', 63]]) {
        assert.match(source, new RegExp(`^const int ${name} = ${sessions}$`, 'm'));
        assert.match(source, new RegExp(`close\\[${name}\\]`));
        assert.match(source, new RegExp(`matchedIndexPrice\\[${name}\\]`));
    }
});

/** Check the default ribbon, live values, independent signs, colors, and explanatory text. */
test('shows live relative performance in the default 1Y, 6M, 3M ribbon', async () => {
    const { plots } = await runIndicator(headbandPrices(), { ticker: 'NVDA', unconfirmedBar: 252 });
    const tables = headbands(plots);
    assert.equal(tables.length, 1);
    const [ribbon] = tables;
    assert.equal(ribbon.position, 'top_center');
    assert.equal(ribbon.columns, 4);
    assert.equal(ribbon.rows, 1);
    const cells = ribbon.cells[0];
    assert.equal(cells[0].text_size, 'normal');
    assert.deepEqual(cells.map(cell => cell.text), ['NVDA / SPX', '1Y  +9.1%', '6M  −9.1%', '3M  0.0%']);
    assert.equal(new Set(cells.slice(1).map(cell => cell.bgcolor)).size, 3);
    assert.match(cells[1].tooltip, /252 trading sessions/);
    assert.match(cells[1].tooltip, /Stock: \+20\.0%/);
    assert.match(cells[1].tooltip, /SPX: \+10\.0%/);
});

/** Verify exact inclusive history boundaries without substituting chart-bar distances for daily inputs. */
test('makes periods available independently at 64, 127 and 253 daily observations', async () => {
    for (const [observations, available] of [[63, 0], [64, 1], [126, 1], [127, 2], [252, 2], [253, 3]]) {
        const prices = Array.from({ length: observations }, () => [100, 100]);
        const { plots } = await runIndicator(prices);
        const cells = headbands(plots)[0].cells[0].slice(1);
        assert.deepEqual(cells.map(cell => cell.text.endsWith('0.0%')), [available >= 3, available >= 2, available >= 1], `${observations} observations`);
    }
});

/** Keep valid periods when their neighbors have invalid or nonmatching daily endpoints. */
test('shows unavailable values only for affected periods', async () => {
    const prices = headbandPrices();
    prices[0] = [100, 100, day];
    prices[126] = [120, 0];
    prices[189] = [120.01, 110];
    const { plots } = await runIndicator(prices);
    const cells = headbands(plots)[0].cells[0];
    assert.deepEqual(cells.slice(1).map(cell => cell.text), ['1Y  —', '6M  —', '3M  0.0%']);
    assert.match(cells[1].tooltip, /matching daily closes/i);
    assert.notEqual(cells[1].bgcolor, cells[3].bgcolor);
});

/** A missing latest benchmark session should not erase the most recent matched snapshot. */
test('keeps the prior matched snapshot with its date when the benchmark lags', async () => {
    const prices = [...headbandPrices(), [130, 110, -day]];
    const { plots } = await runIndicator(prices);
    const cells = headbands(plots)[0].cells[0];
    const asOf = new Date(start + 252 * day).toISOString().slice(0, 10);
    assert.equal(cells[0].text, `SCHD / SPX · ${asOf}`);
    assert.deepEqual(cells.slice(1).map(cell => cell.text), ['1Y  +9.1%', '6M  −9.1%', '3M  0.0%']);
});

/** Gaps between the endpoint dates must not shift the stock's session count. */
test('uses the same endpoint dates when the benchmark is missing an intervening session', async () => {
    const prices = headbandPrices();
    prices[251] = [120, 110, -day];
    const { plots } = await runIndicator(prices);
    const cells = headbands(plots)[0].cells[0];
    assert.deepEqual(cells.map(cell => cell.text), ['SCHD / SPX', '1Y  +9.1%', '6M  −9.1%', '3M  0.0%']);
});

/** Even falling prices can outperform; a common benchmark scaling cancels out. */
test('shows the same outperformance after rescaling a falling benchmark', async () => {
    for (const scale of [1, 10]) {
        const prices = Array.from({ length: 253 }, () => [100, 100 * scale]);
        prices[252] = [95, 85 * scale];
        const { plots } = await runIndicator(prices);
        assert.deepEqual(headbands(plots)[0].cells[0].slice(1).map(cell => cell.text), ['1Y  +11.8%', '6M  +11.8%', '3M  +11.8%']);
    }
});

/** Verify compact column ordering for all combinations of period visibility. */
test('packs enabled periods and hides the ribbon when all are off', async () => {
    const settings = ['iHeadbandYear', 'iHeadbandHalfYear', 'iHeadbandQuarter'];
    const labels = ['1Y', '6M', '3M'];
    for (let mask = 0; mask < 8; mask++) {
        const enabled = settings.map((_, bit) => Boolean(mask & (1 << bit)));
        const inputs = Object.fromEntries(settings.map((setting, index) => [setting, enabled[index]]));
        const { plots } = await runIndicator([[100, 100]], { inputs });
        if (mask === 0) {
            assert.deepEqual(headbands(plots), []);
        } else {
            const [ribbon] = headbands(plots);
            const expected = ['SCHD / SPX', ...labels.filter((_, index) => enabled[index]).map(label => `${label}  —`)];
            assert.equal(ribbon.columns, expected.length);
            assert.deepEqual(ribbon.cells[0].map(cell => cell.text), expected);
        }
    }
});

/** Suppress the table via the master control or the RS pane's supported-chart rules. */
test('hides the headband when disabled or used on unsupported charts', async () => {
    for (const options of [{ inputs: { iHeadbandShow: false } }, { timeframe: '60' }, { symbolType: 'index' }, { symbolType: 'futures' }]) {
        const { plots } = await runIndicator([[100, 100]], options);
        assert.deepEqual(headbands(plots), []);
    }
});

/** Verify placement and size controls on a supported higher-timeframe pane. */
test('renders the selected benchmark and layout on weekly and monthly charts', async () => {
    for (const [timeframe, anchor, size] of [['W', 'Top Left', 'Large'], ['M', 'Bottom Right', 'Small']]) {
        const inputs = { iIndex: '"AMEX:RSP"', iHeadbandPosition: JSON.stringify(anchor), iHeadbandTextSize: JSON.stringify(size) };
        const { plots } = await runIndicator([[100, 100]], { timeframe, inputs });
        const [ribbon] = headbands(plots);
        assert.equal(ribbon.position, anchor.toLowerCase().replace(' ', '_'));
        assert.equal(ribbon.cells[0][0].text, 'SCHD / RSP');
        assert.equal(ribbon.cells[0][0].text_size, size.toLowerCase());
    }
});
