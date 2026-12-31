# RVOL Percentile

Use [RVOL Percentile](rvol_percentile.pine) on a **1D stock or ETF chart** in TradingView. Paste the script into the Pine Editor, then select **Add to chart**. The indicator uses the current chart's bars and session settings; on other timeframes, lookbacks count chart bars rather than trading days.

## How it works

| Setting | Default | Allowed values |
| --- | ---: | --- |
| RVOL lookback (`N`) | 20 | Whole numbers from 1 to 252 |
| Percentile lookback (`M`) | 252 | Whole numbers from 1 to 1000 |
| Unusual threshold | 95 | 0 to 100, below the extreme threshold |
| Extreme threshold | 98 | 0 to 100, above the unusual threshold |

1. **Raw RVOL** is the current bar's volume divided by the mean volume of the preceding `N` bars. A value of 2 means twice the preceding average.
2. **RVOL Percentile** is `100 × (number of preceding RVOL readings strictly below today's RVOL) / M`. Each of the preceding `M` readings uses its own earlier baseline. Neither window includes the bar it evaluates. Ties do not count, so an all-tied window ranks at 0.

The script uses Pine's strict `<` comparison without explicit rounding or a tolerance. [Pine rounds float comparison operands to nine fractional digits](https://www.tradingview.com/pine-script-docs/language/type-system/#float), so extremely close values can compare as tied in TradingView.

Both windows require complete, consecutive chart bars. A missing or negative volume invalidates a reading wherever it is used. A zero current volume is valid if the preceding mean is positive; a zero baseline makes the reading unavailable. The first possible Raw RVOL is on bar `N + 1` and the first possible percentile is on bar `N + M + 1` (the 273rd bar at the defaults). Exchange holidays without a chart bar do not consume window slots.

## Reading the chart and setting alerts

| Default percentile | Column | Alert condition |
| --- | --- | --- |
| Below 95 | Gray | — |
| 95 to below 98 | Amber | **Unusual RVOL** |
| 98 and above | Red | **Extreme RVOL** |

The 0–100 pane includes both threshold lines. **Raw RVOL** appears in the Data Window only. Both values remain blank until the bar closes.

To receive alerts, create a TradingView alert for each condition you want and select **Once Per Bar Close**. Conditions are mutually exclusive and can fire on consecutive qualifying closes. Recreate alerts after changing the script inputs, symbol, or timeframe; TradingView uses the settings saved when the alert was created.

## Offline verification

From the repository root, use Node.js 24.12 or later:

```sh
npm --prefix rvol_percentile ci
npm --prefix rvol_percentile test
```

The lockfile pins PineTS 0.13.1. Tests execute the Pine file as-is on deterministic synthetic OHLCV bars and compare both named plots, aligned by bar timestamp, with an independent TypeScript calculation. The test run needs no market data, credentials, or network access after dependency installation.

**Result:** 24 tests passed with Node.js 24.24.0, including exact threshold boundaries, missing and zero volumes, warm-up at default and maximum settings, window rollover, causality, scale invariance, and simulated close-only plots and alert conditions.

### TradingView checks

PineTS verifies calculations, plot values and colors, and simulated alert eligibility. The following checks require TradingView and were not run offline:

- [ ] Paste the Pine v6 script, compile it, and add it to a 1D stock or ETF chart with at least 273 bars.
- [ ] Confirm the separate 0–100 pane, threshold lines and column colors. Inspect **Raw RVOL** in the Data Window and confirm it does not affect the pane scale.
- [ ] Change the lookbacks and thresholds, check that equal or reversed thresholds produce the expected error, and try maximum lookbacks on a long daily chart to check history and runtime limits.
- [ ] On a live chart, confirm that both values are blank before close and appear at close when there is enough history. Create alerts for both conditions and confirm delivery on qualifying closes.

The optional split-adjusted Massive data comparison was not run.
