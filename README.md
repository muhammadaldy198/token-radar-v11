# Launch Ledger — pre-token radar

[![token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/c/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/muhammadaldy198/token-radar-v11/rank.svg)](https://make.fun/c/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/muhammadaldy198/token-radar-v11/reward.svg)](https://make.fun/c/token-radar-01)

A dashboard that ranks 198 protocols recording no token by implied launch
value, accounting for all 758 protocols in the sealed snapshot in four
lanes (40 watchlist, 158 ranked, 416 token trades, 144 set aside), with a
costed nine-step farm plan for each ranked protocol.

Every number is recomputed from the sealed snapshot by
`dashboard/model.js`, the same code the page ships. Launch value is
TVL × a fitted multiple from a Huber-ridge model on 101 traded protocols
(size spline, category, seven-day growth); each term is drop-one tested
leave-one-out and walk-forward, age and chains are add-one tested and
rejected, and a shuffled-growth control is shown. Token odds come from
the peer record (size, age, growth, category token rate), drop-one tested
by held-out Brier. Implied value is launch value × odds, shown with a
P25–P75 range whose coverage is measured on later listings, a rank range,
nearest priced peers, and a size-curve plot of the fit set. Farm verdicts
are net of gas (10 transactions at 12 months), yield-aware carry (4%
opportunity cost minus category deposit yield) and time, sized to the
tier clearing twice break-even up to $100,000; FARM also needs $20/hr,
1.4x cost cover, 35% token odds and $15M TVL, so positive but
speculative rows read THIN. Verdicts re-run from the reader's deposit
floor, drop-share and hold sliders.

Run with Node 22: `node main.ts` reads `/input/snapshot.json` and writes
`board.json`, `dashboard/`, `screenshots/` and `dossier.json` to
`/output`.

MIT licensed; see `LICENSE`.
