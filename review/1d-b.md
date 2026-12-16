verdict: ACCEPT

Blind drift review 1d-b — branch work/1d, base 2b84835c61866ce4b5aa91092302f9cb22f62295, final 2ae0b16c1537a4f1297b8b4d2b301f14491f70b1. Judged only against /home/agora/specs/1d.b.md, the diff, and gates run in /home/agora/worktrees/1d. spec/1d.md, review/*, and legacy docs were not read.

## Evidence per acceptance criterion from the brief

1. `npm run typecheck` — exit 0 (wall 6.61 s).
2. `npm test` — exit 0, 21 files / 260 tests passed, wall 32.64 s ≤ 240 s. Includes tests/stage2-live.test.ts (13 tests, unmodified file) and tests/liveness.test.ts (1 test, passed with the rotated hash).
3. `npm run build` — exit 0 (wall 7.77 s).
4. `npm run verify` — exit 0, 5/5 steps ok, stateHashes `e330a76c` (prototype-market) and `7f18f2ed` (stage2, 0 ticks) as required (wall 52.86 s).
5. `npm run sim -- --scenario stage2-live --seed 42 --ticks 1000` — exit 0, wall 6.03 s ≤ 15 s, `stateHash: 8c8787ad` = X.
6. Allowlist: `git diff --name-only base..final` = DECISIONS.md, MECHANICS.md, data/scenarios/stage2-live.json, spec/1d.md, src/core/sinks.ts, tests/golden.test.ts, tests/helpers/sim.ts, tests/invariants.test.ts, tests/liveness.test.ts — all on the allowlist (STATE.md is merge-time, correctly absent). Protected paths src/core/ledger.ts, .github/workflows/*, data/rules/* have zero diff. Forbidden files (src/core/aggregates.ts, src/core/stage2.ts, src/core/contracts.ts, src/prototype/**, src/sim/**, scripts/**, package.json, tests/stage2-live.test.ts) unchanged. Worktree clean at the final SHA.

Part A (src/core/sinks.ts) — only allowed change, verified equivalent:
- Old: `aggregateTotals(world.ledger.aggregates, accountId, world.tick, world.tick + 1, ['market_pay'])` → `incomeByReason['market_pay']`. Reading src/core/aggregates.ts: `aggregateTotals` filters `tick ∈ [fromTick, toTick)` and direction `in`, summing per reason; since the aggregates map is uniquely keyed `tick|accountId|reason|direction`, the half-open range `[tick, tick+1)` contains exactly the single aggregate `aggregateKey(world.tick, accountId, 'market_pay', 'in')`. New code `world.ledger.aggregates.get(marketPayKey)?.amount ?? 0` (sinks.ts:101-107) is therefore value-identical, absent → 0. O(1) lookup as required.
- Preserved exactly (sinks.ts line numbers): zero-rate early return 83-85; exactly-one-treasury throw 91-95; ascending enterprise id order 98 (`compareId` sort); posting order tax → upkeep → energy_pay 109-121; zero amounts not posted (`if (tax > 0)`, `if (upkeep > 0)`, `if (energyPay > 0)`); tax formula `Math.round((grossMarketPay * rates.taxRateBp) / 10000)` line 108; energy from `world.powerConsumedThisTick` line 118; rejections counted not thrown (post() contract, doc lines 78-79). No other src file changed.

Part B (data/scenarios/stage2-live.json + hash rotation) — observables measured empirically (node script against compiled dist-sim, seed 42, 1000 ticks):
- contracts[49] now `{from: mine-01, to: smelter-02, good: ore, quantityPerPeriod: 6, pricePerUnit: 1000, periodTicks: 10}`; perpetual (paymentCount −1 default, unchanged schema); fixed terms match the brief.
- Tuning within limits: Q = 6 ∈ [6, 15]; mine-01 initial ore stock S = 30 ≥ 5·Q = 30; storage limit ore = 60 (unchanged), S + 30 = 60 ≤ 60.
- paymentsMade(contracts[49]) = 5 ≥ 5 (delivers ticks 10..50).
- First miss at tick 60 ≥ 50; mine-01 ore stock at first miss = 0 < Q = 6.
- contracts[49] terminated at tick 80 ∈ [50, 500] (3 consecutive misses: 60, 70, 80).
- At tick 1000: exactly 1 terminated contract, and it is contracts[49]; the other 49 (incl. contracts[0], which takes 30/period ≤ 30/period production) not terminated.
- tests/stage2-live.test.ts passes unmodified; tests/liveness.test.ts changed only at line 34: `EXPECTED_FINAL_HASH = '124af1af'` → `'8c8787ad'` (single hunk, nothing else).
- DECISIONS.md gains ADR-24 documenting the rotation with old → new hash.

Part C (golden table + invariants):
- tests/golden.test.ts: table-driven, six cases with exactly the brief's values — prototype-market/42/10000 = e330a76c, stage2/42/0 = 7f18f2ed, stage2/42/1000 = 9ac6efb1, stage2-bots/42/1000 = 5c308457, stage2-bots/42/10000 = ba69e527, stage2-live/42/1000 = 8c8787ad. X is byte-identical in tests/golden.test.ts and tests/liveness.test.ts:34. Explicit per-test timeout 30 000 ms ≥ 3× observed (slowest observed case 2.46 s); total golden runtime 4.58 s ≤ 60 s; no single case > 25 s. Hash functions match the CLI (`stage2StateHash` / `prototypeStateHash`, per src/sim/cli.ts createSimulation).
- tests/helpers/sim.ts: runPrototypeScenario / runStage2Scenario step exactly as the CLI (verified against src/sim/cli.ts: stage2 = `stepBots(world)` + `stepStage2(world)` per tick; prototype = `stepPrototype(world)`; `ticks = 0` performs no step — loop `for tick < ticks`).
- tests/invariants.test.ts: stage2, stage2-bots, stage2-live (seed 42, 1000 ticks) checked after every tick via onTick: totalMoney === 0; balances finite; market prices / goods config (basePrice, adjustRateBp, floor, cap) / order quantities finite; enterprise stock finite, ≥ 0, ≤ storageLimit; rng.state finite; recentPostings reasons ∈ POSTING_REASONS. Prototype section untouched (diff is pure addition; existing checks not weakened).
- MECHANICS.md gains `## Golden hashes` (table of the six hashes, enforcement points, D7 rotation policy); DECISIONS.md gains ADR-23 (golden table) and ADR-24 (fixture N5 rotation).

Hash policy: exactly one hash changes on the branch — stage2-live/42/1000: 124af1af → 8c8787ad (confirmed by golden table values, verify output, and the sim run). The five other hashes are unchanged and pinned.

## Drift

concept drift: none. No new mechanic, no invariant/formula change, no determinism or ordering change. Part A is a provably value-identical lookup replacement (see equivalence argument above); Part B is data-only within the brief's tuning bounds; Part C is test/documentation-only.

mechanics drift: none against MECHANICS.md. Protected paths untouched. The single hash rotation is deliberate, ADR-backed (ADR-24), and isolated to stage2-live as the hash policy requires.

One literal deviation from the brief, judged non-drift (documented, intent-preserving, and the literal text is unsatisfiable): the brief asks the stage2 invariants to assert "market fields finite (stock, price, producedLastTick, deliveredLastTick, soldLastTick, unmetLastTick, totalSold, totalUnmet, capacity); stock ≥ 0; capacity ≥ stock". Those fields exist only on the prototype market (src/prototype/market.ts:39-115); the stage-2 core `Market` (src/core/market.ts) has only `prices`, `goods`, `buyOrders`, `sellOrders` — no stock/capacity/counters. The implementation asserts the closest available stage-2 analogues (prices, goods config, order quantities finite; enterprise stock finite, ≥ 0, ≤ storageLimit) and documents the substitution in a comment (tests/invariants.test.ts, new describe block). The intent — finite market state, non-negative stock, capacity respected, every tick — is fully covered; the named fields cannot exist in a stage-2 world, so no test could assert them literally.

Inventiveness: the Part B tuning (Q = 6, S = 30) relies only on parameters the brief explicitly allows; no hidden behavior changes: sinks lookup is semantics-preserving, scenario change is data, helpers/golden/invariants are test-only, docs are additive. Nothing claimed is unverifiable — every observable was reproduced independently.

## Non-blocking bugs / style

- tests/helpers/sim.ts `loadScenario` treats any name containing `/` as a path; a scenario file name containing `/` would resolve differently than the CLI (cosmetic; no such scenario exists).
- tests/golden.test.ts hardcodes a single `CASE_TIMEOUT_MS = 30_000` for all cases rather than per-case timeouts scaled to each case's observed time; with the slowest case at ~2.5 s the ≥ 3× rule holds, but the constant will silently become too tight if a case slows ~10×.
- The dead loop in my own probe script aside: in tests/invariants.test.ts the per-violation messages are collected across all ticks into one array — a failure report does not say at which scenario run configuration beyond the tick; acceptable.
- ADR-24 states "contracts[0] survives throughout" — verified true (contracts[0] takes 30/period against 30/period production and never misses).

## Conditions

None.

## Independent gate results

| Gate | Exit code | Wall |
| --- | --- | --- |
| npm run typecheck | 0 | 6.61 s |
| npm test | 0 (260/260) | 32.64 s |
| npm run build | 0 | 7.77 s |
| npm run verify | 0 (5/5, e330a76c + 7f18f2ed) | 52.86 s |
| npm run sim -- --scenario stage2-live --seed 42 --ticks 1000 | 0 (stateHash 8c8787ad) | 6.03 s |
| Part B observables script (seed 42, 1000 ticks) | 0 | < 1 s |
