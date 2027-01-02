# LevelUp RS Line

Simplified Pine Script v6 port of [LevelUpTools’ RS Line](https://www.tradingview.com/script/cClLGtbd-RS-Line-Relative-Strength-Line-LevelUp/), upstream release v24.

## Use on TradingView

1. Paste [`levelup_rs_line.pine`](levelup_rs_line.pine) into **Pine Editor** and choose **Add to chart**. The RS line opens in its own pane. If the previous version is already on the chart, remove it and re-add the updated script to apply the new placement.
2. In the indicator’s **Inputs**, set **Index** to `AMEX:SPY` for the cap-weighted S&P 500 or `AMEX:RSP` for the equal-weighted S&P 500. The original default is `SPX`.
3. Use a daily, weekly, or monthly chart. The RS line is hidden on intraday, index, and futures charts.

- **RS line:** Chart close ÷ benchmark daily close × 100. A rising line means the chart symbol is outperforming its benchmark.
- **RS New High Before Price (green):** RS closes at a new high while the stock closes below its own previous high.
- **Price New High Before RS (yellow):** The stock closes at a new high while RS closes below its own previous high.
- **Timing:** Both markers appear above the RS line on confirmed 1D bars. The 40-session window includes the current session. Neither marker appears when both make new highs together or when the lagging series ties its previous high.
- **Marker settings:** Both markers are off by default. Enable either one under **Settings → Inputs → New High Markers**. Each has its own shape dropdown and uses a tiny circle by default.
- **Cooldown (Sessions):** After a marker, skip the next 10 trading sessions for that marker type by default. The other type can still appear, and the next marker requires a fresh qualifying high. Adjust the cooldown in **New High Markers** or set it to `0` to show every qualifying high.
- **Style:** Set the color under **Settings → Inputs → RS Line Color** and the thickness under **Settings → Style → RS Line**. The defaults are blue and 1 pixel.

## Performance headband

The headband is on by default and shows the change in relative strength versus the selected **Index**. Its header names the chart ticker and benchmark, for example **NVDA / SPX**.

| 1Y | 6M | 3M |
| --- | --- | --- |
| 252 daily sessions | 126 daily sessions | 63 daily sessions |

These are fixed trading-session lookbacks. Each compares the latest daily RS ratio to its value that many sessions earlier: `100 × ((stock end / stock start) / (benchmark end / benchmark start) − 1)`. If the stock rises 20% and the benchmark rises 10%, the headband shows **+9.1%**. A stock can also outperform while falling. Green means outperformance, red means underperformance, and gray means neutral or unavailable. Hover over a cell to see the session count and both price returns.

- In **Settings → Inputs → Performance Headband**, turn off the whole display or any of **1Y**, **6M**, and **3M**. If all three periods are off, the headband is hidden. You can also change its position (default **Top Center**) and text size (default **Normal**, with **Large** available).
- The table shows the latest session with matching daily closes, even on weekly or monthly charts. If today's benchmark close is unavailable, the header displays the most recent matched session's date. Values can change before the daily close and do not follow the historical crosshair. New-high markers still wait for confirmed 1D bars.
- Lookbacks count daily sessions on the chart symbol. A gap elsewhere in the benchmark history won't shift the start date. A period shows **—** if either price is missing or nonpositive on its start date, the history is too short, or there is no matched end date.

## Local verification

With `pinets@0.13.1` available on Node’s module path, run `node --test levelup_rs_line/levelup_rs_line.test.mjs` from the repository root. The tests use synthetic prices and trading dates to check the line, markers, and headband cells.

In TradingView, compile the script in Pine Editor, then compare the same stock and benchmark on 1D, 2D, 1W, and 1M charts for the same daily observation. Verify benchmark changes, current-session updates, and the controls and tooltips in a shallow pane in both themes.

## Attribution

The indicator source is © JohnMuchow and licensed under the [Mozilla Public License 2.0](https://mozilla.org/MPL/2.0/). The Pine file retains the original code reuse notice and publication link.
