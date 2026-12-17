# Review: geo-freight (GEO-18, spec A)

- Spec: spec/geo-freight.md — committed verbatim on the branch at 65ffbf9.
- Base: 48254e8 (local main at review time).
- Branch under review: work/geo-freight @ c66e26f (chain 65ffbf9 → c66e26f).
- Review 1 (Deepseek Flash): ACCEPT — 7 non-critical notes.
- Review 2 (GLM Flash, cell 4; owner-mandated second review, 2026-12-17): ACCEPT — no conditions; all 7 notes dispositioned below as confirmed non-blocking; no concept drift; no mechanics drift.

## Review 2 verdict (verbatim)

**VERDICT: ACCEPT**

**Gates observed (re-run by me in /home/agora/worktrees/geo-freight, HEAD c66e26f, clean tree):**
- `npm run typecheck`: clean (tsc --noEmit, no errors).
- `npm test`: **34 files / 437 tests passed**, 0 failures (matches gate report; tests/freight.test.ts green, including the frozen-hash and L7 double-run assertions).
- `npm run verify`: OK, all 5 steps; stateHash **e330a76c** (prototype-market), **7f18f2ed** (stage2) — identical to the gate report.
- Golden 6/6 passed inside npm test (e330a76c, 5c308457, ba69e527, 8c8787ad visible in output; all 6 golden tests green).
- No deviation from the orchestrator's gate report.

**Diff scope:** exactly 9 files, all on the allowed list (DECISIONS.md, MECHANICS.md, data/scenarios/stage2-freight.json, spec/geo-freight.md, src/core/enterprise.ts, src/core/freight.ts, src/core/market.ts, src/core/stage2.ts, tests/freight.test.ts; +1848/−4). All protected paths (ledger.ts, geography.ts, contracts.ts, policy.ts, action.ts, sinks.ts, verify.mjs, golden.test.ts, workflows, data/rules, existing scenarios/tests/specs/reviews, CONCEPT/README/ARCHITECTURE) byte-identical. STATE.md and review/geo-freight.md absent — permitted at this checkpoint.

**Spec-compliance findings:**
1. ShipModule on Enterprise (spec §4, D1): enterprise.ts adds `ShipModule {kind:'ship', id, capacityWeight, capacityVolume}` with integer ≥1 validation (`checkCapacity`), joins the `EnterpriseModule` union; `Enterprise.island` never mutated; position in `world.shipPositions` initialized from home islands (stage2.ts `createShipPositions`). ✔
2. GoodConfig optional `weightPerUnit`/`volumePerUnit`, integer ≥1, default 1 (market.ts:109-118 + freight.ts `?? 1`). ✔
3. Carrier model (D3, CONCEPT §14): `depart()` (freight.ts:236-260) moves quantity out of supplier stock into the record only; `arrive()` (freight.ts:270-312) adds to receiver stock; ships never hold cargo. ✔
4. Pay-on-arrival only (D4, R4): both postings reason `contract_pay`, receiver→supplier q×price, receiver→ship q×fee, only at arrivalTick; room pre-check then balance pre-check (`quantity × (pricePerUnit + feePerUnit)`), skip-and-retry, no timeout. ✔
5. Seeded contracts (R1, R3): full validation set implemented verbatim (unique id, no `auto-` prefix, declared ship/from/to, ShipModule present, from.island ≠ to.island, ship home = from.island, good exists, quantity/price/fee/departTick ranges, route exists, one seed per ship); departure at first tick ≥ departTick; short supplier stock → permanent `'failed'`, no goods move, no postings (tested, freight.test.ts:618-647). ✔
6. AI auto contracts (R5): id `auto-${tick}-${shipId}`, created and departed same tick, deterministic scan exactly as specified (goods in declared order → suppliers id-sorted → receivers id-sorted; supplierPrice = local market price, skip ≤0; feePerUnit = feePerUnitPerTick × distance; receiver rule `receiverPrice ≥ supplierPrice + feePerUnit`; q = min(stock, room, capW, capV, afford); strictly greatest fee, first wins ties). No RNG anywhere (`NO_RNG` grep clean; purity tests pass). ✔
7. Canonical (D8): `freight` tuples in exact specified field order, array order; `shipPositions` sorted by shipId; both after `ownership`, present iff the freight section exists (even with empty contracts — tested at freight.test.ts:404-405); `freightConfig` transient, excluded. Old scenarios: keys absent → hashes unchanged (all golden/liveness pins green). ✔
8. System append (D7): `ships` system (LegacySystem, id 'ships') appended after DEFAULT_SYSTEMS (after shareSystem when present) iff freight section exists; step order depart→arrive→createHauls (R2). ✔
9. Tests L1–L8 (§9): all present and correct — L1 ≥2 delivered, L2 ≥1 `auto-`, L3 ≥900 fees to ship accounts, L4 zero contract_pay strictly between depart and arrival, L5 postings = q×(price+fee) in the arrivalTick snapshot delta (plus stock delta = quantity at arrivalTick), L6 quantity ≤ both capacity floors, L7 double-run identical hash, L8 zero rejected postings. Frozen hash `fdf5b79d` asserted (freight.test.ts:39, :366, :375) and stable across runs. Unit tests cover: no auto- while wedge < fee (tick 1 wedge 20 < 30 → none; tick 2 wedge 40 → `auto-2-ship-01`, matching the spec's "adjust to recorded behavior" clause), unreachable receiver → no contract (with reachable control), seeded failure, room-wait delivery after blocker clears, balance-wait stays in_transit with no postings. ✔
10. Docs: MECHANICS.md :91 wording fixed (`stepMarkets(world) — for each island in ascending id…`), new Freight section matches implementation including "A zero fee posts nothing"; DECISIONS.md ADR 35 present and accurate; spec committed verbatim (git show 65ffbf9:spec/geo-freight.md ≡ worktree file, diff empty). ✔

**Disposition of the first reviewer's 7 notes (all confirmed, none blocking):**
1. **Confirmed, non-blocking (spec erratum, not code drift).** Spec §6 says "both deliver at tick 4", but the spec's own numbers make that impossible: at tick 1 the wedge is 1020−1000=20 < fee 30, so the AI haul cannot depart at tick 1; it departs tick 2 and delivers tick 5 (freight.test.ts:513-514). §6 is a narrative walkthrough; the normative §9 acceptance (≥2 delivered by tick 300, ≥1 auto-, ≥900 fees) is fully met. The seeded haul does deliver at tick 4 (depart 1 + 3).
2. **Confirmed, non-blocking (justified deviation).** R4's literal text posts unconditionally, but `post()` rejects non-positive amounts, which would break L8 (zero rejects) for feePerUnit = 0. The guards `if (goodsAmount > 0)` / `if (feeAmount > 0)` (freight.ts, arrive()) reconcile R4 with L8 and are exercised by the feePerUnitPerTick:0 tests. MECHANICS.md documents it ("A zero fee posts nothing").
3. **Confirmed, non-blocking.** Canonical keys are emitted iff `world.freight !== undefined` (stage2.ts, stage2CanonicalState), matching D8's "present iff the freight section exists"; `freightConfig` is documented transient and excluded from the canonical state.
4. **Confirmed, non-blocking.** `validateFreight` additionally throws when geography is null ("секция freight требует секции islands с маршрутами"). Not in R1's list, but R1 requires `islandDistance(...) ≠ null`, which is undefined without geography — a necessary, sensible guard.
5. **Confirmed, non-blocking (latent SPEC gap, not an implementation defect).** R1 does not forbid `seed.from === seed.ship` or `seed.to === seed.ship`; the implementation faithfully implements R1 as written. A self-haul would be odd but not state-corrupting (departure would move the ship's own stock into its own contract). Recommend a future spec amendment; no action now.
6. **Confirmed, non-blocking.** L3 lands exactly at 900 (seeded 10×30=300 + auto 20×30=600). The assertion is ≥900 so it passes deterministically; the margin is zero but the behavior is frozen by the hash pin.
7. **Confirmed, non-blocking.** `shipModuleOf` (freight.ts:95-100) returns the first `kind:'ship'` module in declaration order. The spec is silent on multiple ship modules per enterprise; behavior is deterministic and harmless.

**Concept drift:** none. Every CONCEPT-facing intent (ships as ordinary enterprises, cargo-in-transit record per §14, pay on arrival, GEO-04 home-island invariant untouched, zero behavior change for existing scenarios) is implemented as specified.

**Mechanics drift:** none. R1–R6 implemented point by point; the only literal-text deviations (zero-fee posting guard, extra geography check) are required or entailed by the spec's own rules (L8, islandDistance) and are documented in MECHANICS.md.

**Non-blocking notes (bugs/style, for the record):**
- `depart()`/`arrive()` handle "enterprise not found" defensively (`failed` / `continue`) — unreachable after R1 validation; harmless dead code.
- L3's exact-900 margin means any future tweak to fee or quantity in the scenario would break the threshold; the frozen hash pin already guards this.
- STATE.md regeneration and review/geo-freight.md are still pending, as the orchestrator stated — allowed at this checkpoint, must land before merge per §7/§9.

No conditions. The intent of spec geo-freight is implemented; recommend ACCEPT.
