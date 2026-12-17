# spec/geo-money.md — GEO-22: Island money metrics and price wedge

## 1. ID and goal

**ID**: geo-money
**Idea**: GEO-22 (island money metrics); closes the GEO-05 metric gap; answers G-C9 "tracked" (display deferred to stage 3 UI).
**Goal (measurable)**: implement two pure derived metrics — per-island money stock and inter-island price wedge — with ZERO canonical-state change and ZERO engine behavior change, and validate the GEO-22 emergent loop in a new liveness scenario: a trade-deficit island is drained of money via cross-island contract payments, its local price falls to the floor while the surplus island's price rises to the cap, and the wedge grows to cap − floor.

## 2. Context (verified facts)

Source: /home/agora/notes/2026-12-17-facts-geo22.md (sha 88ed73b4…). Key facts:
- `src/core/metrics.ts` (79 lines) exports `hhi`, `atOrAboveShare`, `maxGrowthRatio`, `marketActiveShareFromAggregates`; pure, on demand; imported by NOTHING under `src/`; NOT in canonical state; MECHANICS.md:521-523 «Metrics are pure observations: they are never part of the canonical state».
- Account→island: ledger account ids are `${island}:${accountId}` (islands.ts:22-26; ':' forbidden in island ids → prefix invertible); `mint` unprefixed (stage2.ts:258); no reverse helper exists; existing grouping pattern `startsWith(`${island}:`)` in islands-liveness.test.ts:103-117. Enterprise ids are NOT island-prefixed (Enterprise.island is a separate field; canonical serializes raw id+stock).
- MKT-02 price (market.ts:275-295): `delta = Math.trunc(oldPrice * (demand - supply) * adjustRateBp / (max(demand, supply, 1) * 10000))`, `newPrice = clamp(oldPrice + delta, floor, cap)`, once per good per market per tick, from SUBMITTED order quantities. demand 0 & supply > 0 → falls ~adjustRateBp bp/tick; supply 0 & demand > 0 → rises.
- Dry buyer posts NO order (policy.ts:153-154) → demand 0 on its market.
- Markets strictly per island; money crosses islands ONLY via `contract_pay` (contracts.ts:160, no island check), `tax`/`upkeep`/`energy_pay` (sinks), `trade_buy` (ownership).
- Contracts: `Stage2ContractConfig {from, to, good, quantityPerPeriod, pricePerUnit, periodTicks, totalPayments?}` (stage2.ts:96-106); from/to = enterprise ids; first payment at createdAt + periodTicks; a miss on money/goods/storage increments consecutiveMisses; 3 consecutive → terminated; terminated contracts stay in the array.
- Initial balances: account config field `balance` (stage2.ts:83-94); static field is enough; `sources` are power only.
- Treasury account NOT required when sinks are off (stage2.ts:225-235; stepSinks early-returns, sinks.ts:83-85).
- Routes optional when islands are declared (geography.ts:68-73).
- No test enumerates data/scenarios/*.json — a new scenario file is loaded only by its own new test.
- MECHANICS.md: GEO-15 section starts :294, «## Contracts» :331, «## Metrics» :508; wedge sentence :235-236; DECISIONS.md last ADR = 31 (:791).
- Main base a9d39be969bf7bc01c73f03b2134c717c58c6b30: verify «verify: OK, all 5 steps passed (stateHash: e330a76c, 7f18f2ed)»; npm test 32 files / 409 tests.

## 3. Contracts

### 3.1 src/core/metrics.ts — add EXACTLY two exported functions (existing 4 functions untouched; no other change to the file):

```ts
export function islandMoneyStocks(balances: ReadonlyMap<string, number>): Map<string, number>
```
- For each (accountId, balance): island = the substring before the first ':' in accountId when a ':' is present, else '' (DEFAULT_ISLAND). Sum balances per island. Unprefixed accounts (the mint; all accounts in island-less scenarios) belong to ''.
- The partition is total: every ledger account is attributed to exactly one island; the sum of all returned values equals the sum of all input balances.
- Pure: no mutation of inputs, no env/FS/time access, deterministic iteration (insertion order of first occurrence).

```ts
export function islandPriceWedge(markets: ReadonlyMap<string, { readonly prices: ReadonlyMap<string, number> }>): Map<string, number>
```
- For each good, collect the defined `prices.get(good)` across all markets. If the good has a defined price on ≥ 2 islands: wedge = max − min. Goods priced on fewer than 2 islands are OMITTED from the result.
- The parameter type is structural ON PURPOSE: no import from market.ts is allowed; `world.markets` (ReadonlyMap<string, Market>) must be assignable as-is.
- Pure, deterministic. Dead islands hold no market and thus contribute nothing (consistent with ADR 29).

### 3.2 data/scenarios/stage2-money.json — NEW. Copy field SHAPES exactly from spec/geo-boom.md §Scenario (committed verbatim at eb56c8f) / data/scenarios/stage2-boom.json; only the values below differ. Semantics:
- islands: `core` (kind `core`), `fringe` (kind `frontier`).
- routes: one route core↔fringe, ticks 15 (decorative; contracts do not check distance).
- goods: `ore` — basePrice 1000, adjustRateBp 200, floor 500, cap 2000 (same config on both islands).
- enterprises (each with its own account; starting money via the account `balance` field):
  1. `importer` — island core, balance 500,000, storage 5000, no production, no policy (never posts orders).
  2. `localseller` — island core, balance 0, storage 3000, production module ore 10/tick (powerPerTick 0), policy {good ore, sellAbove 0, reserve 0}.
  3. `exporter` — island fringe, balance 0, storage 3000, production module ore 10/tick (powerPerTick 0), policy {good ore, sellAbove 0, reserve 0}.
  4. `localbuyer` — island fringe, balance 30,000,000, storage 20000, no production, policy {good ore, buyUpTo 20000}.
- contracts: exactly one — from `exporter`, to `importer`, good `ore`, quantityPerPeriod 10, pricePerUnit 1000, periodTicks 1, totalPayments 60.
- No sinks, no sources, no ownership, no shareMarket, no deposits, no treasury account.

Expected dynamics (for the report; bars in 3.4): payments of 10,000/tick drain the importer; its balance hits exactly 0 at payment 50 (500,000 = 50 × 10,000); payments 51–53 miss on money → contract terminated by 3 consecutive misses ≈ tick 53, before totalPayments 60 (this exercises the MKT-03 miss-termination path). Core market: demand 0, supply 10/tick → price falls ~2%/tick → floor 500 ≈ tick 36. Fringe market: demand 20000, supply 0 → price rises ~2%/tick → cap 2000 ≈ tick 36; after contract termination the exporter sells locally into the capped market. localseller storage fills ≈ tick 300, production stops, sell orders continue.

### 3.3 tests/metrics.test.ts — add 2 describes (existing 4 describes / 13 its untouched). Pattern: synthetic inputs, no world, pin numeric outputs, assert non-mutation.

describe('islandMoneyStocks') — 5 its:
1. partitions prefixed account ids by island and sums per island (e.g. {'core:a': 100, 'core:b': 50, 'fringe:a': 70} → {core: 150, fringe: 70}).
2. unprefixed ids (mint, island-less scenarios) belong to '' and merge with any explicit ''-attributed ids.
3. total is conserved: sum of result values === sum of input values on a non-trivial input.
4. does not mutate the input map.
5. empty input → empty result.

describe('islandPriceWedge') — 4 its:
1. wedge per good = max − min across islands (e.g. two islands, prices {ore: 500} and {ore: 2000} → {ore: 1500}).
2. goods priced on fewer than 2 islands are omitted.
3. does not mutate the input.
4. empty markets → empty result.

### 3.4 tests/money-liveness.test.ts — NEW, template tests/boom-liveness.test.ts (onTick sampling, pinned hashes, 3 tests). Account ids in the ledger are island-prefixed (`core:importer` etc.); mirror the access pattern of islands-liveness.test.ts:103-117.

- Test 1 «values»: runStage2Scenario on data/scenarios/stage2-money.json, seed 42, 1000 ticks, onTick samples: islandMoneyStocks(world.ledger.balances), per-island ore price via world.markets, islandPriceWedge(world.markets), importer account balance. Bars:
  - G1 drain: stock_core(final) ≤ 100,000 (initial core stock 500,000).
  - G2 deficit-island deflation: price_core(ore, final) === 500.
  - G3 surplus-island inflation: price_fringe(ore, final) === 2000.
  - G4 wedge: wedge(ore, tick 1) ≤ 100 AND wedge(ore, final) === 1500.
  - G5 conservation: the sum of islandMoneyStocks values is IDENTICAL at every sampled tick.
  - G6 drained to zero: importer balance(final) === 0.
  - G7 market activity after termination: localbuyer stock(final) > 1000.
- Test 2 «second seed differs»: seed 43 hash ≠ seed 42 hash; pin BOTH hash literals from the calibration run.
- Test 3 «determinism»: seed 42 run twice → identical stage2StateHash; pinned.

### 3.5 MECHANICS.md:
1. NEW section «## Island money and price wedge (GEO-22)» placed AFTER the GEO-15 section and BEFORE «## Contracts». Required content: both metric definitions (attribution rule incl. mint/''; wedge rule incl. the omission rule); the statement that both are pure derived observations, never part of canonical state, all pinned hashes unchanged; the emergent deficit-drain loop (cross-island contract_pay drains the deficit island → dry buyers post no orders → unmet supply pushes the local price to the floor while the surplus island rises to the cap → the wedge is the competitiveness signal); dead islands hold no accounts and no markets, hence no money and no prices (ADR 29); reference to data/scenarios/stage2-money.json + tests/money-liveness.test.ts; G-C9 display deferred to stage 3.
2. «## Metrics» section: add both functions to the existing list, keeping the «never part of the canonical state» statement intact.
3. The wedge sentence (currently :235-236): append that the metric is implemented in src/core/metrics.ts (islandPriceWedge) and cross-reference the GEO-22 section.

### 3.6 DECISIONS.md: ADR 32 «Island money metrics (GEO-22)» after ADR 31, format decision — why — what was rejected:
- D1 derived-only observation layer; zero canonical change; zero engine behavior change; all existing hashes unchanged.
- D2 island attribution = account-id prefix before the first ':', else DEFAULT_ISLAND ''; total partition (the mint and island-less scenarios belong to '').
- D3 wedge = per-good max−min across islands; goods priced on <2 islands omitted; reported, not enforced (GEO-05).
- D4 validation via cross-island contract_pay only; sinks off; no faucet (G-C4); a dry buyer posts no orders.
- D5 totalPayments 60 > 50 affordable payments so the drain ends by miss-termination (exercises MKT-03); importer balance is an exact multiple of the payment.
- D6 G-C9 «displayed» deferred to stage 3 UI; this slice delivers «tracked».
- Rejected: adding metrics to canonical state (would rotate all hashes); per-island treasuries; enforcing a wedge bound.

## 4. Allowed files (full paths; everything else must show zero diff)
- src/core/metrics.ts (MODIFIED, additive only)
- data/scenarios/stage2-money.json (NEW)
- tests/metrics.test.ts (MODIFIED, additive only)
- tests/money-liveness.test.ts (NEW)
- MECHANICS.md (MODIFIED)
- DECISIONS.md (MODIFIED)

## 5. Protected files (zero diff)
src/core/ledger.ts, src/core/market.ts, src/core/stage2.ts, src/core/contracts.ts, src/core/policy.ts, src/core/enterprise.ts, src/core/islands.ts, src/core/geography.ts, scripts/verify.mjs, tests/golden.test.ts, .github/workflows/*, data/rules/*, all existing data/scenarios/*.json, every existing test file except tests/metrics.test.ts, all earlier specs and review/*.

## 6. Acceptance
- Worktree /home/agora/worktrees/geo-money, branch work/geo-money, base a9d39be969bf7bc01c73f03b2134c717c58c6b30.
- Commit 1: this spec verbatim as spec/geo-money.md. Commit 2: implementation; `git status` clean.
- Gates on the branch:
  - `npm run verify` → exactly «verify: OK, all 5 steps passed (stateHash: e330a76c, 7f18f2ed)».
  - `npm test` → 33 files / 421 tests passed (409 existing + 9 new metrics its + 3 liveness tests).
  - All existing pinned hashes unchanged: golden 6/6 (e330a76c, 7f18f2ed, 9ac6efb1, 5c308457, ba69e527, 8c8787ad); liveness 8c8787ad, corp 9276d099, shares f5c4cebb, islands 69d95c8f, deadzone 69d95c8f/859d40c1, frontier a5ee7979/57686967, boom 6a6dab5c/209307ea.
  - New pinned hashes reported: stage2-money seed 42 → H1, seed 43 → H2, H1 ≠ H2.
  - Liveness bars G1–G7 all hit on the first calibration run or after documented re-calibration; calibration numbers (tick when floor/cap reached, contract termination tick, final stocks/balances) reported.
- Report: gate outputs verbatim, calibration table, any deviation flagged.
