# Launch Radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Mythiosss/token-radar-terminal/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Mythiosss/token-radar-terminal/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A static radar for protocols whose DefiLlama records show no token. It ranks the 198 eligible protocols in the sealed snapshot, including all 40 watchlist slugs, and exposes the model, its held-out tests, the live-token comparables, and a costed ten-step plan for every row.

**Competition:** [make.fun token-radar-01](https://make.fun/bounty/token-radar-01) · [leaderboard](https://make.fun/bounty/token-radar-01/leaderboard)

## Run

```sh
MAKEFUN_OUTPUT_DIR=out node main.ts --input /input/snapshot.json
```

The competition runtime mounts the snapshot at `/input/snapshot.json`; locally, pass the path to the snapshot supplied by the kit. The Node standard library is sufficient. The build writes `board.json`, the dashboard and `dossier.json`, and makes no network requests. It uses `dashboard/model.js` for both the board and browser view, then minifies the copied dashboard files so the dossier contains each source file whole under the competition's text limit.

## Model

The implied value is **value if launched × token odds**.

- **Value if launched:** a fit of `ln(market cap)` on `ln(TVL)`, with shrunk family, category and main-chain effects. It trains on live-token protocols with both TVL and market cap. Structural effects are retained only when leaving them out worsens held-out error; 7-day TVL change, age and chain count did not improve this fit.
- **Token odds:** a logistic model on non-CEX protocol records. It tests TVL, time listed, chain count and 7-day TVL change across all 15 non-empty feature sets using five-fold held-out Brier score. Calibration bins and feature tests are shown in the dashboard.
- **Ranges:** leave-one-out value residuals provide P25–P75 and P10–P90 ranges; observed coverage is reported beside them.
- **Farm economics:** each plan models a $10,000 ticket held for 12 weeks, 3.5% of implied value distributed pro rata to TVL, chain-specific gas, a 3% annual risk charge and a 4% T-bill benchmark. Net fees, net per hour, break-even value and assumptions are visible in each detail view. These are scenarios, not claims about an announced campaign or airdrop.

All counts and model statistics are calculated from the sealed snapshot during the build. “No token” means the record has neither a token symbol nor a CoinGecko id; a token may exist outside that record. An implied value is an estimate, not a forecast or investment advice.

## Repository

- `main.ts` — deterministic build, board gates and dossier generation.
- `dashboard/` — source for the board, method view and protocol detail pages.
- `screenshots/` — board, detail and filtered-view captures.
- `vendor/makefun-board.ts` — vendored official dossier builder.
- `.makefun/owner.json` — wallet ownership proof for the make.fun account.
- `LICENSE` — MIT.
