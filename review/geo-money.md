# Drift review — spec geo-money (GEO-22 island money metrics + GEO-05 price wedge)

Reviewed: `git -C /home/agora/worktrees/geo-money diff a9d39be96..486d4908b` (2 commits: spec verbatim,
then implementation), working tree clean, branch `work/geo-money`.

verdict: ACCEPT
concept drift: none
mechanics drift: none
non-blocking notes: 5 items (below), none blocking
conditions: none (ACCEPT)

## Scope / allowed files

Diff touches exactly 7 files: `spec/geo-money.md` (commit 1, verbatim, 119 lines — byte-identical in
commit 2), `src/core/metrics.ts` (+52), `data/scenarios/stage2-money.json` (+84),
`tests/metrics.test.ts` (+105), `tests/money-liveness.test.ts` (+156), `MECHANICS.md` (+55/-1),
`DECISIONS.md` (+80). All are on the spec §4 allow-list; nothing else shows diff.

Protected files: zero diff (verified by name-filtered `git diff --name-only` over
`src/core/ledger.ts, market.ts, stage2.ts, contracts.ts, policy.ts, enterprise.ts, islands.ts,
geography.ts, scripts/verify.mjs, tests/golden.test.ts, .github/workflows, data/rules,
data/scenarios/stage2*.json` → empty). `git status --porcelain` → empty.

Independently re-run: `npx vitest run` → **33 files / 421 tests passed**; `tests/golden.test.ts`
6/6 green (all six golden hashes unchanged); `tests/metrics.test.ts` 22 tests; `tests/money-liveness.test.ts`
3 tests. Matches the gate report (the report's `verify` line was not re-run by me; the two stateHash
baselines `e330a76c` / `7f18f2ed` are re-confirmed through the unchanged golden table).

## Spec §3 contract-by-contract

### 3.1 `src/core/metrics.ts` — EXACTLY two new pure functions
- `islandMoneyStocks(balances: ReadonlyMap<string, number>): Map<string, number>` — metrics.ts:91;
  prefix attribution at :94-95 (`indexOf(':')`, `slice(0, separator)`, else `DEFAULT_ISLAND`
  === `''` from islands.ts:13); total partition and sum conservation by construction (one
  `stocks.set` per input entry, :96); pure, no mutation, insertion order of first occurrence.
- `islandPriceWedge(markets: ReadonlyMap<string, { readonly prices: ReadonlyMap<string, number> }>): Map<string, number>`
  — metrics.ts:108-110, structural parameter type exactly as spec §3.1, **no `market.ts` import**;
  per-good max−min at :119-128; omission rule `if (bound.islands < 2) continue` at :127; pure.
- Existing 4 functions untouched (diff of the file is one added line + one appended block:
  `hhi` :12, `atOrAboveShare` :28, `maxGrowthRatio` :42, `marketActiveShareFromAggregates` :64 all
  unmodified).
- Declared deviation #1 — `import { DEFAULT_ISLAND } from './islands'` at metrics.ts:8. Spec §3.1
  says "add EXACTLY two exported functions … no other change to the file", so this is one line
  beyond the literal wording, but it is additive, same-layer, acyclic (`islands.ts` imports
  nothing), and the constant is named by the spec's own rule ("… else '' (DEFAULT_ISLAND)", §3.1
  bullet 1) and by ADR D2. Nothing under `src/` imports `metrics.ts` (only three test files do), so
  the observation-layer contract of MECHANICS.md:574-576 is intact. Judged compliant in intent, not
  drift.

### 3.2 `data/scenarios/stage2-money.json` — values exactly as spec
Checked field by field against §3.2: islands `core`(core) / `fringe`(frontier) (:6-9); one route
`core→fringe` ticks 15 (:10-12); goods `ore` basePrice 1000, adjustRateBp 200, floor 500, cap 2000
(:13-15); accounts `importer` 500 000 (core), `localseller` 0 (core), `exporter` 0 (fringe),
`localbuyer` 30 000 000 (fringe) (:16-21); enterprises — importer storage 5000, no production, no
policy (:22-30); localseller 10 ore/tick powerPerTick 0, storage 3000, policy `sellAbove 0 /
reserve 0` (:31-44); exporter the same on fringe (:45-58); localbuyer storage 20000, policy
`buyUpTo 20000` (:59-71); contracts — exactly one `fringe:exporter → core:importer`, ore, qty 10,
pricePerUnit 1000, periodTicks 1, totalPayments 60 (:73-83). No `sinks`, `sources`, `ownership`,
`shareMarket`, `deposits` or treasury account. Field shapes are identical to
`data/scenarios/stage2-boom.json` (`policy.goods[]`, `modules[].limits`, `inputs/outputs/powerPerTick`).

### 3.3 `tests/metrics.test.ts` — additive only
Diff hunks are the import block (:10-16) and one appended block (`@@ -113,3 +115,106 @@`); the 13
pre-existing `it`s in the 4 pre-existing describes are untouched (verified by line listing).
New: `describe('islandMoneyStocks')` with 5 its (:119-179) and `describe('islandPriceWedge')` with
4 its (:180-224) — one per spec bullet, incl. total-conservation, non-mutation of both maps, and
the `<2 islands` omission.

### 3.4 `tests/money-liveness.test.ts` — NEW, 3 tests, bars G1–G7
Bar-by-bar: G1 `MAX_DEFICIT_MONEY_FINAL = 100_000` on `stocks.get('core')` (:45, assertion in test 1);
G2 `priceOn(world,'core','ore') === 500`; G3 `fringe === 2000`; G4 `wedge tick 1` bounded by
`MAX_WEDGE_EARLY = 100` and final `EXPECTED_WEDGE_FINAL = cap − floor = 1500` (:47-48); G5 every
sampled tick's island-sum identical (`Set(totals).size === 1`, plus the stronger `totals[0] === 0`);
G6 `balance(world.ledger,'core:importer') === 0`; G7 `stockOf(localbuyer) > 1000`
(`MIN_LOCALBUYER_STOCK`, :53). Test 2 pins both hashes and asserts they differ; test 3 pins
determinism. Pinned literals present: `1ae69e00` (seed 42) and `76f58e7a` (seed 43), :55-57.
Sampling mirrors the boom/islands liveness pattern (`runStage2Scenario(..., onTick)`); ledger access
uses the island-prefixed ids (`core:importer`) as §3.4 requires.

### 3.5 Docs
- `MECHANICS.md:332` `## Island money and price wedge (GEO-22)` sits after the GEO-15/boom section
  (ends :330) and before `## Contracts` (:378) — exact required placement. Content check against
  §3.5.1: attribution rule incl. mint/`''` (:338-343), wedge rule incl. the omission rule (:344-348),
  "pure observations, never state" + all pinned hashes unchanged (:349-353), deficit-drain loop
  with dry buyer → floor vs cap → wedge as competitiveness signal (:354-359), dead islands hold no
  accounts/markets hence no money/prices, ADR 29 (:360-362), scenario + test references
  (:363-375), G-C9 display deferred to stage 3 (:336-337).
- `## Metrics` list (:555): both functions appended at :567-572 with the
  "never part of the canonical state" paragraph (:574-576) intact.
- Wedge sentence (:235-237): appended "the metric itself is implemented as `islandPriceWedge` in
  `src/core/metrics.ts` (see `## Island money and price wedge (GEO-22)`)".
- `DECISIONS.md:853` `## 32. Island money metrics and price wedge` immediately after ADR 31,
  D1–D6 at :859-895 matching spec §3.6 verbatim in substance, plus Rejected (a)(b)(c) :897-900,
  scenario record :902-911, calibration :913-920, verification :922-927, deferred :929-931.

### §3.5.1 / §6 no drift in the numbers
Reported calibration is internally consistent and matches the docs: 50 payments of 10 000 then 3
misses → termination tick 53; core stocks/balances — `core` 0, `fringe` 30 500 000, `''` (mint)
−30 500 000 (partition sums to 0 because the ledger is closed); importer 0, exporter 19 480 000 +
localbuyer 11 020 000 = 30 500 000; wedge 20 at tick 1 → 1500 final; localbuyer stock 9490.

Declared deviation #2 — core floor reached at tick **37**, not the ~36 estimate in spec §3.2
"Expected dynamics". That paragraph is an estimate explicitly labelled "(for the report; bars in
3.4)" and the acceptance bars are G1–G7, all hit; MECHANICS.md:372-373 and DECISIONS.md:913-916
report 37 truthfully (and fringe cap at 36, as estimated). Not drift.

## Concept drift: none
CONCEPT.md is the 86-line canon and carries no GEO-/G-C identifiers (checked: no `GEO-`, `G-C`,
`C9` match), so there is no G-C9 text to drift from; the claim «G-C9 tracked» lives in the spec and
is recorded in MECHANICS.md:335-337 / DECISIONS.md:894 with the display deferred. Against the canon
items that do apply: §14.1 (money only through ledger postings, single store) — the metrics only read
`ledger.balances`, no second store; §14.2 (determinism, no Date.now/Math.random/time/env) — both
functions are string/map arithmetic only; §14.3 (state changes only via the unified action entry) —
nothing here writes state; §14.8 (layers) — untouched, `metrics.ts` gained only a same-layer
`islands.ts` import and still imports no `market.ts`; §14.9 (state only in the core) — metrics are
not in `stage2CanonicalState`, proven by the unchanged golden/liveness hashes.

## Mechanics drift: none
- MECHANICS.md «## Metrics» "Metrics are pure observations: they are never part of the canonical
  state" (:574-576) — honoured: no key added to `stage2CanonicalState`, no system registered, six
  golden hashes + every existing liveness hash byte-identical (re-verified golden 6/6 this run).
- MECHANICS.md GEO-05 wedge sentence (:235-237) — the "reported metric, not an enforced invariant"
  clause is preserved and merely extended with the implementation pointer; no wedge bound is
  enforced anywhere in the diff.
- MECHANICS.md MKT-02 price formula / MKT-03 miss termination — used as-is from data only; the
  scenario exercises 3 consecutive misses via the existing engine, no formula or engine change.
- ADR 29 (dead islands empty) — restated at MECHANICS.md:360-362, consistent (`islandMoneyStocks`
  has no entry for a dead island, `islandPriceWedge` cannot see it).
- No new mechanic was introduced beyond the spec: the diff adds two pure readers, one data
  scenario, tests and docs.

## Non-blocking notes (bugs / style / observations — not blocking)
1. `src/core/metrics.ts:8` — the `DEFAULT_ISLAND` import is one line beyond the spec's literal
   "no other change to the file". Legal, acyclic, declared; a strictly literal reading of §3.1
   would have preferred the `''` literal with a comment. No action required.
2. `tests/money-liveness.test.ts:82-90` — `wedgeAtFirstTick` is initialised to `-1` and only set
   inside the `onTick` callback when `tick === 1`; the assertion `>= 0` makes a sampling change fail
   loudly, which is good, but the failure message would read as "wedge negative" rather than
   "tick 1 was never sampled". Style only.
3. `tests/metrics.test.ts:190` — the omission test asserts `has('metal') === false` indirectly via
   `get('ore')`; it also would pass if `metal` were present with value 0. Fine in practice (a
   one-island good has no defined wedge), purely cosmetic.
4. Scenario enterprise ids are island-prefixed (`core:importer`, `fringe:localbuyer`) while spec
   §3.2 names the four enterprises short (`importer`, `exporter`, …). Account ids are unprefixed in
   JSON and become `core:importer` in the ledger as §3.4 states; this follows the
   `stage2-boom.json` id convention and is documented in DECISIONS.md:904-909 and
   MECHANICS.md:363-368. Bookkeeping note, not drift.
5. G5's assertion is stronger than the bar (spec: identical every tick; test: identical *and* equal
   to 0). Consistent with the closed ledger (`totalMoney === 0`), so it pins a real invariant, but
   it would break if a future scenario for this metric had a non-zero total. Informational.

VERDICT: ACCEPT
The diff implements exactly the intent of spec/geo-money.md: two pure derived metrics in
`src/core/metrics.ts` with the specified signatures, attribution rule, total partition, omission
rule, structural parameter type and no `market.ts` import; the `stage2-money.json` scenario with
the specified values; additive tests (13 existing its untouched + 9 new; 3 new liveness tests with
bars G1–G7 and both pinned hashes); MECHANICS.md section in the required position with all required
content, both functions in the Metrics list and the wedge sentence extended; ADR 32 with D1–D6.
Zero diff in every protected file, zero canonical-state or engine change (golden 6/6 and all
existing liveness hashes unchanged), 33 files / 421 tests green on re-run.
Both declared deviations were verified and judged non-drift: the extra `DEFAULT_ISLAND` import is
additive, same-layer and named by the spec's own rule; the floor tick 37 vs the spec's ~36 estimate
comes from MKT-02's `Math.trunc`, that paragraph is an estimate "for the report", and all
acceptance bars G1–G7 are hit and reported truthfully in the docs.

VERDICT: ACCEPT
