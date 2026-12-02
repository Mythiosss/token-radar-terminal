# token-radar-terminal

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Mythiosss/token-radar-terminal/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Mythiosss/token-radar-terminal/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token-launch radar for the `token-radar-01` bounty. It reads the sealed DefiLlama snapshot, estimates what a protocol's token would be worth if its record stayed as it is, and turns that estimate into a costed farm plan. The board ranks 198 pre-token protocols: all 40 on the watchlist, 20 off-list protocols above the floor, and 138 early protocols below it.

The page is a static terminal with three views: the ranked board, a detail dossier for every protocol, and a method page that exposes the model, its validation, and the full 758-protocol accounting.

## Run it

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
```

`main.ts` writes `out/board.json`, `out/data.js`, `out/dashboard/`, `out/screenshots/` and `out/dossier.json`. It uses the Node standard library only and never touches the network.

## How the estimate works

The response is `log10(market cap)` for the 128 live-token protocols that report both a market cap and TVL. The model is a robust Huber regression on:

- `log10(TVL)`, the size signal;
- `log10(1 + age/365)`, where age is days since `listed_at`;
- clipped 7-day TVL growth;
- shrunk category effects, so a category with few comparables moves toward the global fit.

Final coefficients: intercept `2.8392`, size `0.5436`, age `-0.1192`, growth `-0.9514`. Fits winsorize the response at 2.5/97.5 within each fold, so no validation fold sees the whole sample. Prediction intervals come from the residual distribution, and rank ranges are recomputed from the lower and upper value bounds.

Validation is out-of-sample: 10-fold time-ordered CV, leave-one-out, walk-forward, a TVL-only baseline, a shuffled-target placebo, and a 300-sample bootstrap. The model card in `out/dashboard/model.js` carries the metrics and the method page renders them.

## Farm economics

Each row starts from $1,000 of capital. Farmer share is `capital / TVL`; the scenario airdrop is `8% × implied value × share`; costs are chain gas plus a 4% annual opportunity cost over the holding period plus category slippage and impermanent-loss assumptions. Break-even is `costs / (implied value × share)`.

- **Farm** when break-even is at most 5% and net EV is at least $25.
- **Marginal** when break-even is at most 12% and net EV is at least zero.
- **Skip** otherwise.

Every row carries 3–12 concrete steps: eligibility checks, position sizing, the farming action, the cost ledger, and the exit or claim path.

## What is in the repository

- `main.ts` — the grader entrypoint and gate checks.
- `lib/model.ts` — eligibility rules, regression, validation, farm economics, board and dossier scripts.
- `dashboard/` — `index.html`, `app.css`, `app.js`; no network, no build step.
- `vendor/makefun-board.ts` — the kit's dossier builder, unchanged.
- `screenshots/` — `board.png`, `detail.png`, `filtered.png`, all 1440×900.
- `out/` — a local build from the sealed snapshot.
- `.makefun/owner.json` — wallet ownership proof for the make.fun account.

## Limits

The snapshot is a record, not proof: a protocol that records no token may still have one that DefiLlama does not carry. The estimate is a relative-value claim, not a forecast of issuance, price, or timing. Category effects are shrunk and the intervals are wide where comparables are thin. The farm plan is a scenario analysis, not investment advice.

## License

MIT. See `LICENSE`.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
