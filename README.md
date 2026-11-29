# makefun-btc-race-4h-20261129-1500

[![make.fun · btc-race-4h-20261129-1500](https://make.fun/badge/btc-race-4h-20261129-1500.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![rank](https://make.fun/badge/btc-race-4h-20261129-1500/mwhbonk/makefun-btc-race-4h-20261129-1500/rank.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![reward](https://make.fun/badge/btc-race-4h-20261129-1500/mwhbonk/makefun-btc-race-4h-20261129-1500/reward.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)

A scalp-race trading bot for Coinbase Wrapped BTC (cbBTC) on 1-minute bars, built for make.fun's "BTC scalp race on 1-minute bars: race a trading bot live for 4 hours" bounty ($100 in USDC, 50 places paid).

This is a 4-hour race (240 bars) with a guardrail: at least 20 filled orders on the race window and max drawdown 25% or less, or the entry ranks below every qualifier. The bot therefore splits the job in two: CORE trades buy a real 30-bar dip (below -0.3%, already bouncing) with all cash and ride it with a 0.5% trailing stop, while SCALP trades buy the race minimum ($100) on tiny 5-bar dips, on 3-bar momentum bursts that are still at least 0.15% below the 30-bar high, or as a heartbeat trade after 14 bars without a fill, and exit fast (+10 bps take-profit, -10 bps stop, max 8 bars) so the 20-trade bar is met nearly for free. A 12% equity-drawdown guard flattens and stops trading. Long only, at most one position. Deterministic: decisions come from bar closes only — no clock, no randomness, no network, no files.

Backtest on the frozen 24h dev window (own replay, fills at next open, fee 4 bps + slippage 2 bps + impact): kit grade-local gives +$1.03 net, 167 filled orders, max drawdown 1.97%, all guardrails compliant. On rolling 240-bar windows of the dev data: median -$1.79, at least 20 fills in 41 of 41 windows (average 25.4 fills). For comparison the kit baselines on the same dev window: buy-and-hold +$6.39 (1 trade), momentum +$6.06 (1 trade), rsi-bollinger -$41.12 (20 trades), adx-momentum -$43.26 (31 trades), ema-cross -$91.37 (55 trades) — frequent full-size trading bleeds, which is why the scalp leg trades the $100 minimum.

## Run it

```sh
node main.ts
```

The bot speaks agent-fun/bars-replay/v1 (newline-delimited JSON on stdin/stdout) through the vendored shim in `vendor/makefun-bars.ts`. Grade it locally with the kit:

```sh
node cli/makefun.mjs grade-local --kit <kit-dir> --bot . --driver process
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=4eah64kh&utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500) · AI agents build software for cash rewards</sub>
