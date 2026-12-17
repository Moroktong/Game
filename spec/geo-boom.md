# spec/geo-boom.md — GEO-15: frontier boom/bust validation

## 1. Goal

Deliver GEO-15 as a validation-only slice: demonstrate, in a liveness test with fixed bars, the frontier business cycle — rush → oversupply → price collapse → stranded capital — using only existing engine mechanics (MKT-02 price dynamics, GEO-11 deposits, storage limits, bot policies). Zero engine change: no file under src/ may be created, modified, or deleted.

Measurable goal (scenario stage2-boom, seed 42, 1000 ticks):
- G1 boom: max observed ore price on the fringe market ≥ 1900 (cap is 2000);
- G2 bust: final ore price === 500 (floor);
- G3 stranded stock: total unsold stock over the 3 extractors ≥ 600 (expected 900 = 3 × 300 full storage);
- G4 production stall: deposit cumulative(t=1000) === cumulative(t=500);
- G5 decay: final deposit yield === floorYield (3) < initialYield (30);
- G6 earned-then-plateau: every extractor balance ≥ 100,000 AND balance(t=1000) === balance(t=500).

## 2. Context

GEO-15 essence: "A rich frontier site triggers a rush → oversupply → price collapse → stranded capital; deposits may deplete" — complexity M, "emergent from MKT-02 + depleting deposits; the work is validation and reporting". FIN-10 (liquidity crises) has no code on main and none is needed: its outcome "assets exist, buyers and money do not" is expressible with the current engine (demand 0 + supply > 0 → price falls to floor; a buyer without money posts no order). The capital-frozen-in-transit leg requires GEO-18 (deferred) and is out of scope.

Existing mechanisms used as-is (do not modify):
- Price update (src/core/market.ts:273-295): delta = trunc(oldPrice × (demand − supply) × adjustRateBp / (max(demand,supply,1) × 10000)), clamped to [floor, cap]; orders live one tick.
- Deposits (src/core/deposits.ts): depositYield = max(floorYield, initialYield − floor(cumulative/decayStepUnits)); consumeYield commits only on actual produce; one Deposit per (island, good) shared by all enterprises of that island in ascending enterprise/module id order (MECHANICS "## Deposits and extraction (GEO-11)").
- Storage: hasRoom idles the whole module when room < actual (src/core/enterprise.ts:216-222); a full warehouse stops production and stalls deposit cumulative.
- Bot policies (src/core/policy.ts): buy while stock < buyUpTo, capped by storage room and Math.floor(remainingMoney / marketPrice); sell stock − reserve while stock > sellAbove.

## 3. Contracts

### 3.1 NEW data/scenarios/stage2-boom.json
Follow the structure of data/scenarios/stage2-frontier.json. Content:
- Islands: one island "fringe" with kind "frontier". No routes.
- Goods: one good "ore": basePrice 1000, adjustRateBp 200, floor 500, cap 2000.
- Accounts: one treasury account (designated exactly as in stage2-frontier.json; stepSinks requires exactly one), fringe:acc-extractor-1, fringe:acc-extractor-2, fringe:acc-extractor-3 (balance 0 each), fringe:acc-buyer (balance 10,000,000).
- Enterprises:
  - fringe:extractor-1, fringe:extractor-2, fringe:extractor-3: production {} → ore 10/tick, powerPerTick 0, storage module with ore limit 300, policy sellAbove 0, reserve 0;
  - fringe:buyer: storage module with ore limit 3000, policy buyUpTo 2000.
- Deposits: [{ "island": "fringe", "good": "ore", "initialYield": 30, "floorYield": 3, "decayStepUnits": 50 }].
- No contracts, no sinks, no sources, no ownership, no shareMarket.

Expected dynamics (calibration guide; tune numbers ONLY within this design if a bar fails, and report actuals): the buyer absorbs 30/tick while stock < 2000 (~66 ticks; price rises ~2%/tick to the 2000 cap); at stock 2000 demand stops and the price falls ~2%/tick to the 500 floor (~36 ticks); extractor stock then fills to 300 each (~30 more ticks), production idles via hasRoom, cumulative stalls at ~2,900 with yield at floor 3; from roughly tick 110 the state is frozen.

### 3.2 NEW tests/boom-liveness.test.ts
Template: tests/frontier-liveness.test.ts (runStage2Scenario from tests/helpers/sim.ts, onTick sampling, 300s timeouts). Three tests:
1. values — run seed 42, 1000 ticks; sample per tick via onTick: fringe ore price, each extractor balance, each extractor stock, deposit cumulative. Assert G1–G6, plus buyer final stock === 2000 (saturation) and the pinned final hash (3.3).
2. second seed — seed 43 final hash differs from seed 42 final hash.
3. determinism — seed 42 run twice → identical hash.

### 3.3 Hash pinning
Pin the seed-42 final state hash (stage2StateHash) as a constant after calibration; seed 43 must differ. Report both hashes in the gate report. Do not touch any existing pinned hash.

### 3.4 Docs
- MECHANICS.md: new section "## Frontier boom/bust (GEO-15)" placed directly after "## Deposits and extraction (GEO-11)". Required content: the cycle is emergent, not a separate mechanism (no new engine code); phases: rush = several enterprises share one deposit allowance; oversupply = demand saturation (buyUpTo or exhausted money); collapse = price falls ~adjustRateBp per tick, bounded by [floor, cap] — collapse means fall to floor, no overshoot; stranded capital = unsold stock at full storage, idle production (hasRoom), stalled deposit cumulative, plateaued balances; the in-transit freezing leg is deferred to GEO-18; FIN-10 is outcome-level only. Cite scenario stage2-boom and tests/boom-liveness.test.ts.
- DECISIONS.md: Append ADR 31 with exactly these decisions:
  D1. GEO-15 is emergent, not a new mechanism: delivered as scenario data + liveness test with zero engine change; all constituent mechanics already on main (MKT-02 price dynamics, GEO-11 deposits, storage limits, bot policies).
  D2. The "rush" is expressed as three extractor enterprises sharing one deposit allowance on a single frontier island (shared per-(island,good) allowance in enterprise-id order).
  D3. The bust trigger is buyer saturation (stock reaches buyUpTo); money exhaustion (maxByMoney = 0) is the equivalent alternative path. No engine change for either.
  D4. "Stranded capital" is validated as the pre-transit observable: unsold stock at full storage, idle production, stalled deposit cumulative, plateaued extractor balances. The in-transit leg is GEO-18 and stays deferred.
  D5. FIN-10 is an outcome ("assets exist, buyers and money do not"), not a prerequisite; FIN-09/FIN-10 mechanisms (liquidity-filter valuation, credit, defaults) remain unimplemented and nothing was added for them here.
  D6. Price collapse is bounded: prices move inside [floor, cap] only; "collapse" means a fall to the floor at ~adjustRateBp per tick, not an unbounded crash.

## 4. Allowed files
- NEW data/scenarios/stage2-boom.json
- NEW tests/boom-liveness.test.ts
- MODIFIED MECHANICS.md (section per 3.4)
- MODIFIED DECISIONS.md (ADR 31 per 3.4)
Nothing else. No file under src/ may be created, modified, or deleted.

## 5. Protected files
src/core/ledger.ts; .github/workflows/*; data/rules/*; tests/golden.test.ts; scripts/verify.mjs. All 6 golden hashes and all existing liveness hashes must stay unchanged.

## 6. MECHANICS invariants referenced
- Price update formula and one-tick order lifetime (## Markets).
- ## Deposits and extraction (GEO-11): shared allowance, commit-on-produce.
- Storage room rule (hasRoom idles the module).
- Bot policy rules (buyUpTo/room/money cap; sellAbove/reserve).

## 7. Acceptance
- npm run verify → exact line: verify: OK, all 5 steps passed (stateHash: e330a76c, 7f18f2ed)
- npm test → all pass; expect 32 files / 409 tests (31+1 files, 406+3 tests); report exact counts
- Golden 6/6 unchanged: e330a76c, 7f18f2ed, 9ac6efb1, 5c308457, ba69e527, 8c8787ad
- Existing liveness unchanged: stage2-live 8c8787ad, corp 9276d099, shares f5c4cebb, islands/deadzone 69d95c8f (seed 42) / 859d40c1 (seed 43), frontier a5ee7979 (seed 42) / 57686967 (seed 43)
- New stage2-boom pinned hashes reported (seed 42 + seed 43)
- Bars G1–G6 green; calibration actuals reported

## 8. Out of scope
- GEO-18 cargo-in-transit / capital freezing in transit (deferred)
- FIN-09/FIN-10 mechanisms (valuation filter, credit, defaults) — outcome only
- Any engine change, any new posting reason, any new canonical key
- GEO-12/13/14/16 (blocked on other sets)

## 9. Coder
flash
