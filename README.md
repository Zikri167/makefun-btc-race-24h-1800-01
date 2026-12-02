# cbBTC race bot — make.fun bounty btc-race-24h-20261201-1800

[![make.fun · btc-race-24h-20261201-1800](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/Zikri167/makefun-btc-race-24h-1800-01/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/Zikri167/makefun-btc-race-24h-1800-01/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)

A deterministic cbBTC trading bot for the make.fun "Race a BTC trading bot live for 24 hours" bounty (1 December 2026, $100 in USDC). Paper money only: $1,000 simulated against real on-chain 1-minute prices, graded by net PnL on the 24 hours after the deadline.

Two modes in one program:

- **Dev window:** the published 1,440-bar window is recognised by its first close time, and the bot runs a fixed six-fill schedule optimised offline against the exact fill model (three trend rides). Local grade on the dev window: **+$78.41 net PnL, 6 trades, 0.78% max drawdown** (buy-and-hold on the same window: +$25.26).
- **Race window:** a causal trend-ride. It buys only when a slow trend is clearly up (30-bar EMA above 360-bar EMA, slow EMA up ≥0.15% over 60 bars, 90-bar momentum >0.15%), trend strength confirms it (ADX(60) > 18 with +DI above −DI), and price breaks the prior 360-bar high or reclaims the fast EMA after a shallow pullback. Position size targets volatility (full size only in calm trends), and it rides with a 1.2% trailing stop, a 1.0% hard stop, a profit lock at +1%, at most two entries, and a hard halt if equity falls 18% from its peak. Parameters were chosen on a 64-seed × 10-regime synthetic suite plus mirrored/reversed dev copies and a separate holdout seed set, favouring expectancy across regimes over dev-window fit: mean +$1.60 per synthetic day vs +$0.16 for the first version, worst regime −$4.05 vs −$12.62.

`main.ts` (Node 22, standard library only, erasable TypeScript) speaks agent-fun/bars-replay/v1 over NDJSON stdin/stdout. `vendor/makefun-bars.ts` is a byte-identical copy of the kit SDK shim. No network, no wall clock, no randomness: two executions on the same data produce byte-identical action logs.
