# Drift review — spec geo-money (GEO-22 island money metrics + GEO-05 price wedge)

Reviewer: design-drift reviewer (fresh look). Scope: diff a9d39be..486d490 on work/geo-money.
Gates (orchestrator): verify OK 5/5 (stateHash e330a76c, 7f18f2ed), 33 files / 421 tests green.
I independently re-ran `npx vitest run tests/metrics.test.ts tests/money-liveness.test.ts` → 25/25 passed.

## Scope / protected files
- Changed files exactly: DECISIONS.md, MECHANICS.md, data/scenarios/stage2-money.json (NEW),
  spec/geo-money.md (commit 1, verbatim, unchanged in commit 2), src/core/metrics.ts,
  tests/metrics.test.ts, tests/money-liveness.test.ts. `git status` clean.
- Zero diff verified on all protected paths (ledger.ts, market.ts, stage2.ts, contracts.ts,
  policy.ts, enterprise.ts, islands.ts, geography.ts, scripts/verify.mjs, tests/golden.test.ts,
  .github/*, data/rules/*, all pre-existing scenarios and tests).

## Concept drift
- Spec §3.1 signatures → src/core/metrics.ts:92 `islandMoneyStocks(balances: ReadonlyMap<string,
  number>): Map<string, number>` and :110 `islandPriceWedge(markets: ReadonlyMap<string,
  { readonly prices: ReadonlyMap<string, number> }>): Map<string, number>` — exact match.
- Attribution rule (prefix before first ':', else DEFAULT_ISLAND '') → metrics.ts:96-97;
  DEFAULT_ISLAND = '' confirmed at src/core/islands.ts:13. Total partition and insertion-order
  determinism implemented as specified.
- Wedge rule (per-good max−min, goods priced on <2 islands omitted, structural param, no
  market.ts import) → metrics.ts:110-130. Existing 4 metric functions untouched.
- Scenario §3.2 → stage2-money.json: islands core/fringe, one route ticks 15 (geography.ts:139-140
  treats routes as undirected, so "core↔fringe" holds), ore 1000/200bp/500/2000, four enterprises
  with the exact balances/storages/production/policies, exactly one contract
  fringe:exporter→core:importer ore 10 @1000 periodTicks 1 totalPayments 60; no sinks/sources/
  ownership/shareMarket/deposits/treasury.
- Tests §3.3/§3.4 → metrics.test.ts +2 describes (5+4 its, existing 13 its untouched, bodies match
  the spec's enumerated cases incl. non-mutation and empty-input); money-liveness.test.ts NEW with
  3 tests, bars G1–G7 thresholds identical to spec (≤100,000; ===500; ===2000; ≤100 & ===1500;
  identical sum; ===0; >1000), pinned hashes 1ae69e00 / 76f58e7a present.
- Docs §3.5/§3.6 → MECHANICS.md new section after GEO-15 before Contracts with all required
  content; Metrics list extended, purity statement intact; wedge sentence appended; DECISIONS.md
  ADR 32 with D1–D6 and the Rejected list as specified.
- **Concept drift: none.**

## Mechanics drift
- MECHANICS.md calibration text (floor tick 37, cap tick 36, termination tick 53, final stocks
  −30,500,000 / 0 / 30,500,000, importer 0, localbuyer stock 9490, wedge 20→1500) matches the
  orchestrator's calibration numbers exactly.
- No new mechanics beyond the spec; nothing under src/ imports the new metrics (derived-only, D1).
- **Mechanics drift: none.**

## Declared deviations — judged
1. `import { DEFAULT_ISLAND } from './islands'` (metrics.ts:8): spec §3.1 forbids only a
   market.ts import; islands.ts is the same layer, no cycle, and DEFAULT_ISLAND === '' is
   semantically identical to the literal in the spec. Additive, declared, no intent change —
   accepted.
2. Core floor at tick 37 vs spec estimate "≈ tick 36": the spec value is an estimate, not a bar;
   MECHANICS.md records the actual 37. No drift.

## Non-blocking notes
- islandPriceWedge counts entries of `markets` (keyed by island id) rather than declared islands;
  a market keyed by a non-island id would be counted as an "island". Harmless today (markets are
  always island-keyed); worth a comment if market keys ever widen.
- G4's `wedgeAtFirstTick >= 0` assertion is trivially true (max−min ≥ 0); harmless redundancy.
- Liveness test 2 re-runs seed 42 (world42) it could reuse from test 1; style only.
- Bugs/style/perf are out of my zone; gates reported green.

## Verdict
The diff implements exactly what spec/geo-money.md, MECHANICS.md and CONCEPT.md intend; both
declared deviations are additive and intent-preserving.

VERDICT: ACCEPT
Justification: allowed-file set exact, protected files zero-diff; both metric functions match the
spec signatures and semantics line-for-line; scenario values, contract, and G1–G7 bars match the
spec verbatim; docs (MECHANICS §GEO-22, Metrics list, ADR 32 D1–D6) match §3.5/§3.6; calibration
numbers in MECHANICS.md match the reported run; the islands.ts import and the tick-37 floor are
declared, additive, and do not change intent. No concept or mechanics drift found.
