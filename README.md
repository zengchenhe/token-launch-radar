# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/zengchenhe/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/zengchenhe/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Launch Radar values every protocol in the sealed DefiLlama snapshot that records no token yet, ranks the launch candidates among them by implied value, and gives each one a concrete farm plan. The funnel runs 758 protocols → 342 that record no token, all of them valued → a 225-row board: the 40 official watchlist names are guaranteed a seat; centralised exchanges, bridge infrastructure and wrapped, staked or versioned products of tokens that already trade are priced but not ranked. The value model is a two-layer fit computed from the snapshot itself at run time: a market-wide line (least squares of log market cap on log TVL over the 128 traded protocols that carry both, slope ≈0.52) plus a per-category residual layer shrunk by comparable count, then a capped 7-day growth adjustment and a small age adjustment. The program leave-one-out re-prices every traded protocol on every run and prints the result in the board's meta — median error ×3.5 for this model against ×5.2 for the category-median model it replaced. Farm plans come in two depths: the top 20 ranks and every watchlist row carry a deep plan — a verify step first, mechanism steps written as branches rather than assertions about what a protocol supports, and explicit continue and stop rules keyed to the row's own TVL — while the remaining rows carry the same plan in brief. The dashboard is sortable, filterable and searchable, with a detail view per protocol that shows the full valuation breakdown and farm steps.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <path-to-snapshot.json>
```

Node 22.18 or later, standard library only, no network. Writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json` into the output directory; two runs over the same snapshot produce identical bytes.

---

<sub>Entered on [make.fun](https://make.fun/?ref=silver-fox-67&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
