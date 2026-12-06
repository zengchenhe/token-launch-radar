# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/zengchenhe/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/zengchenhe/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Launch Radar ranks every protocol in the sealed DefiLlama snapshot that records no token yet by an implied launch value, and gives each one a concrete farm plan. The funnel runs 758 protocols → 342 that record no token → a 220-row board: the 40 official watchlist names are guaranteed a seat, the rest are filled by implied value after screening out wrapped, staked or bridged products of tokens that already trade. The value model is computed from the snapshot itself at run time — implied = TVL × category median market-cap/TVL multiple (winsorised at 5×, thin categories shrunk toward the all-market median and flagged by comparable count) × a capped 7-day growth adjustment × a small age adjustment. The dashboard is sortable, filterable and searchable, with a detail view per protocol that shows the full valuation breakdown and farm steps.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <path-to-snapshot.json>
```

Node 22.18 or later, standard library only, no network. Writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json` into the output directory; two runs over the same snapshot produce identical bytes.

---

<sub>Entered on [make.fun](https://make.fun/?ref=silver-fox-67&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
