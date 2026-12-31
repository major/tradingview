# RVOL Percentile Watch

[RVOL Percentile Watch](rvol_percentile_watch.pine) draws a tiny marker above each closed price bar that meets the selected minimum RVOL percentile. The default marker is an orange circle. Paste the script into TradingView's Pine Editor and select **Add to chart**. Start with a daily stock or ETF chart. Both lookbacks count bars on the current chart and use its session settings.

## Settings

| Setting | Default | Choices |
| --- | ---: | --- |
| Percentile lookback | 252 | 1–1,000 preceding chart bars |
| Minimum percentile | 99 | 90, 95, 98, 99, 100 |
| Exclude earnings days | Unchecked | Hide earnings-related markers on daily and intraday charts |
| Include next session if release time is unknown | Checked | Also hide the next trading session when the release time is unavailable |
| Marker color | Orange | TradingView color picker |
| Marker shape | Circle | Circle, Triangle Up, Diamond, Cross, X Cross |

| Minimum percentile | How to read it |
| ---: | --- |
| 90 | Roughly the top 10% |
| 95 | Roughly the top 5% |
| 98 | Roughly the top 2% |
| 99 | Roughly the top 1% |
| 100 | RVOL is strictly higher than every reading in the lookback |

The cutoff is inclusive. With short lookbacks, several settings can select the same bars because ranks change in steps of `100 / lookback`.

**Exclude earnings days** hides markers for the full exchange-local report date. If TradingView supplies a scheduled time at or after the regular close, it also hides markers for the next trading session, even across a weekend or market holiday. A scheduled release before the close hides markers only on the report date.

Pine's historical earnings feed provides the date but not the release time. By default, both sessions are hidden for those reports, including historical morning releases. Turn off **Include next session if release time is unknown** to hide only the report date when the time is unavailable. If a release date wasn't available in advance, that day's intraday markers can still appear live and be hidden after a reload. Symbols without earnings data and charts above the daily timeframe are unaffected.

## How it works

1. **Relative volume (RVOL):** Divide a bar's volume by the mean volume of its preceding 20 bars. Each historical RVOL uses its own 20-bar baseline.
2. **Percentile:** Find the percentage of preceding RVOL readings strictly below the current RVOL. The current bar is excluded from both lookbacks. Ties do not count.
3. **Marker:** At bar close, draw the selected shape and color if the percentile meets or exceeds the cutoff and the earnings filter permits it. The filter only hides markers; earnings-day bars still count in both lookbacks.

The first possible marker is on chart bar `20 + percentile lookback + 1` (the 273rd bar at the default). Both windows require consecutive valid chart bars. A missing or negative volume invalidates any calculation that needs it. Zero volume is valid when the preceding average is positive; a zero average makes RVOL unavailable.

For percentile values, historical columns, and alerts, see [RVOL Percentile](../rvol_percentile/).

## Verification

From the repository root, use Node.js 24.12 or later:

```sh
npm --prefix rvol_percentile ci
npm --prefix rvol_percentile test
```

The offline tests execute both Pine scripts on synthetic bars and compare marker timestamps against the original percentile readings. They also exercise cutoff boundaries, ties, invalid volume, warm-up, simulated bar closure, and the filter with simulated earnings dates.

### TradingView checks

- [ ] Compile in the Pine Editor and verify the orange circles appear above price bars with no separate pane.
- [ ] Verify the defaults and choices above. Change the marker color and shape and check that the same bars remain marked. Change the lookback and check that raising the cutoff only removes markers.
- [ ] Compare with RVOL Percentile using its 20-bar RVOL baseline and the same percentile lookback.
- [ ] On a stock with a scheduled before-open release, lower the cutoff or shorten the lookback to find qualifying bars. Toggle **Exclude earnings days** on daily and intraday charts; only markers on the report date should disappear. Verify that a symbol without earnings data is unaffected.
- [ ] On `NYSE:SITE` at `1D`, check July 29, 2026: a qualifying circle on the bar with TradingView's earnings icon should disappear when **Exclude earnings days** is checked.
- [ ] On `NASDAQ:APPS` at `1D`, enable **Exclude earnings days** and leave **Include next session if release time is unknown** checked. Qualifying circles on August 5 and November 10, 2026, should disappear; these are the first sessions after the after-close releases.
- [ ] On a live chart, verify a qualifying marker appears only at bar close and consecutive qualifying bars each get a marker.
- [ ] Check the 1,000-bar lookback on a chart with at least 1,021 bars.
