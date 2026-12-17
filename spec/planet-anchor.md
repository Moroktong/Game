# Spec: planet-anchor (PLN — Set 3, Mile 3)

## 1. Identity
- id: planet-anchor
- author: architect
- base: f4f319cdca865d06b389b8103324f06923764443 (local main, post geo-freight merge)
- field coder: flash
- predecessor: geo-freight (merged at 3f18e6b; review/geo-freight.md; ACCEPT ×2)

## 2. Goal (measurable)
Introduce the planet: a special counterparty OUTSIDE the enterprise registry with NO account of its own (owner canon C1/C2), which buys any good at a monotonically rising bid (money emission) and sells any good at bid + premium (money burn), wired into bot policies so bots trade with it automatically when it beats the local market. Success is measured by the liveness suite P1–P8 (§9) on a new seeded scenario, with ALL pre-existing hashes unchanged.

## 3. Context and signatures (verified facts, scout 2026-12-17)
- post() (src/core/ledger.ts:148-203) returns bool; it rejects (returns false, no throw, no auto-create) on unknown account, unknown reason, or non-positive amount; only account kind 'mint' may go negative (ledger.ts:166); ledger.ts:163 ties reason 'emission' to from-kind 'mint'; posting TO the mint account with a NON-emission reason is legal (nothing does this today — this spec uses it for the burn leg).
- MINT_ACCOUNT_ID is auto-opened with zero balance at stage2.ts:258 (id 'mint'); scenario accounts may not use id 'mint'.
- AccountKind = 'mint' | 'treasury' | 'market' | 'player' (ledger.ts:38).
- Action = PlaceOrderAction | CreateContractAction (src/core/action.ts:75); applyAction switch at action.ts:205-212; ActionResult {ok, reason}; direct-call test pattern in tests/action.test.ts:60-82,137-152; liveness stepping pattern tests/liveness.test.ts:89-101.
- BotPolicy: buyUpTo is a QUANTITY target (market buy qty = buyUpTo − stock, capped by storage then money); sellAbove is a PRICE threshold (market sell qty = stock − reserve while price > sellAbove); decideBotActions (src/core/policy.ts:117-190) currently outputs only PlaceOrderActions; stepBots at policy.ts:197-217.
- storageLimit = Infinity when no storage module mentions the good.
- posting-reasons.json: emission «Выпуск денег (только со счёта mint)», market_pay «Оплата сделки на рынке» (also trade_buy/trade_sell/trade_fee, tax, upkeep, energy_pay, contract_pay).
- Canonical key order after geo-freight: …, contracts, deposits, ownership, freight, shipPositions — this spec appends 'planet' after 'shipPositions'.

## 4. Design contracts

D1. Scenario section 'planet' (data/scenarios/*.json, parsed in stage2.ts): optional object {premiumBp?: integer ≥ 0 (default 2000), goods?: array of {id: existing good id, bidStart?: integer ≥ 0 (default: good.basePrice), risePerUnit?: integer ≥ 0 (default 0)}}. The planet trades ALL goods; goods not listed use the defaults. No duplicate good entries. Section present → world.planet = {premiumBp, perGood: map goodId → {bidStart, risePerUnit}, received: Stock (per-good cumulative units bought by the planet, starts at 0)}; section absent → world.planet = null and behavior is byte-identical to today (no keys, no actions, no policy changes). The planet is GLOBAL: no island, no location checks; it is not an enterprise, has no accountId, never appears in the enterprise registry, ownership, or market logic.

D2. Formulas (integer arithmetic only, no floats):
- bid(g) = bidStart(g) + received(g) × risePerUnit(g) — monotone non-decreasing in received, NO ceiling, NO stop (owner canon C3).
- ask(g) = bid(g) + ceil_div(bid(g) × premiumBp, 10000), where ceil_div(a, b) := floor((a + b − 1) / b) — pure integer arithmetic; at premiumBp = 2000 this guarantees ask ≥ bid × 1.2 exactly (P4).
Both computed on demand in src/core/planet.ts; received is the ONLY mutable planet state.

D3. BUY leg — planet buys from an enterprise = EMISSION. New action planet_sell {kind: 'planet_sell', enterpriseId, goodId, quantity ≥ 1}:
- Guards (action-level, checked BEFORE any posting; failure → ActionResult {ok: false, reason: 'planet.*'} with NO state change): world.planet ≠ null ('planet.no_planet'); enterprise exists; good exists; quantity ≥ 1; enterprise stock ≥ quantity ('planet.no_stock'); quantity × bid(g) ≥ 1 ('planet.zero_amount').
- Effect: post(MINT_ACCOUNT_ID → enterprise.accountId, quantity × bid(g), 'emission') — legal per ledger.ts:163/166 (from = mint + reason 'emission'; mint may go negative). If post returns false → {ok: false, reason: 'planet.post_failed'}, NO state change (received and stock untouched). On success: received[g] += quantity; enterprise stock −= quantity.

D4. SELL leg — planet sells to an enterprise = BURN. New action planet_buy {kind: 'planet_buy', enterpriseId, goodId, quantity ≥ 1}:
- Guards: world.planet ≠ null; enterprise exists; good exists; quantity ≥ 1; quantity × ask(g) ≥ 1 ('planet.zero_amount'); enterprise balance ≥ quantity × ask(g) ('planet.no_money'); storage room for g ≥ quantity ('planet.no_room').
- Effect: post(enterprise.accountId → MINT_ACCOUNT_ID, quantity × ask(g), 'market_pay') — posting TO mint with a non-emission reason is legal; the mint balance rises (less negative) → net emitted money decreases → money leaves circulation = burn. On success: enterprise stock += quantity. received is UNCHANGED (bid rises only with units the planet has RECEIVED; its own sales never move the bid).
- REASON NOTE: 'market_pay' («Оплата сделки на рынке») is the closest existing reason and is used intentionally; a dedicated reason 'planet_pay' is DEFERRED because it requires touching protected paths (ledger.ts reason validation + data/rules/posting-reasons.json + tests/ledger.test.ts:120-128) → owner-merge item. ADR 36 must record this stretch and the deferred item.

D5. Policy hook (src/core/policy.ts, decideBotActions): when world.planet ≠ null, inside the EXISTING per-good branches (no new triggers):
- Sell branch (fires iff local market price > sellAbove): if bid(g) > local market price → emit PlanetSellAction{quantity = stock − reserve} (if > 0) INSTEAD of the market sell order. The sellAbove floor is inherently respected (bid > price > sellAbove).
- Buy branch (fires iff stock < buyUpTo): if ask(g) < local market price → emit PlanetBuyAction{quantity = min(storage room for g, floor(balance / ask(g)))} (if ≥ 1) INSTEAD of the market buy order. Note: the planet-buy quantity is bounded by room and balance only, NOT by buyUpTo − stock (owner-approved design: a cheap planet is drained to capacity).
- "local market price" = exactly the price value the existing market branches read for that good on the bot's island (same accessor, same tick) — no new price code.
- world.planet = null → decideBotActions output is byte-identical to today (the hook is a pure conditional).
- stepBots forwards PlanetSellAction/PlanetBuyAction through the same applyAction path as other actions (no special handling).

D6. Canonical state (stage2.ts): new conditional key 'planet' appended AFTER 'shipPositions' (full order: …, contracts, deposits, ownership, freight, shipPositions, planet). Present iff world.planet ≠ null. Value: array of [goodId, received] tuples, ONLY goods with received > 0, sorted by goodId. premiumBp/bidStart/risePerUnit are config, NOT canonical. Old scenarios (no planet section): key absent → all existing hashes unchanged.

D7. No new LegacySystem: bid/ask are computed on demand; received updates happen transactionally inside the actions; the hook runs inside stepBots via decideBotActions. NO RNG anywhere in the new code.

D8. Scenario validation (stage2.ts, throw in the existing validator style) on: premiumBp non-integer or < 0; goods entry referencing an unknown good; duplicate good entries; bidStart/risePerUnit non-integer or < 0.

D9. Actions (src/core/action.ts — NOT protected): Action union += PlanetSellAction | PlanetBuyAction (fields per D3/D4); applyAction switch += the two cases; new ActionReason strings are allowed in action.ts. All planet helpers (bid, ask, guards, received update) live in NEW src/core/planet.ts; stage2.ts only parses the section and emits the canonical key.

D10. Docs: MECHANICS.md — new Planet section (counterparty outside the registry, no account; formulas; both legs with their posting reasons; policy hook semantics; canonical key; zero-change guarantee for old scenarios). DECISIONS.md — ADR 36 (planet-anchor: emission/burn legs via mint; 'market_pay' stretch + deferred 'planet_pay' owner-merge item; hook replace-not-add semantics; canonical key placement; premiumBp defaults to 2000 per owner canon, configurable for scenario experiments).

## 5. Allowed files (branch work/planet-anchor; full paths)
- /home/agora/Game/spec/planet-anchor.md (this spec, committed verbatim, first commit)
- /home/agora/Game/src/core/planet.ts (NEW)
- /home/agora/Game/src/core/stage2.ts
- /home/agora/Game/src/core/action.ts
- /home/agora/Game/src/core/policy.ts
- /home/agora/Game/data/scenarios/stage2-planet.json (NEW)
- /home/agora/Game/tests/planet.test.ts (NEW)
- /home/agora/Game/MECHANICS.md
- /home/agora/Game/DECISIONS.md
review/planet-anchor.md and STATE.md are NOT touched on the branch: the review file lands on main at merge time after my review verdict; STATE.md is regenerated (gen:state) on main at merge.

## 6. Protected files (byte-identical; owner-merge only)
/home/agora/Game/src/core/ledger.ts, src/core/geography.ts, src/core/contracts.ts, src/core/sinks.ts, src/core/enterprise.ts, src/core/market.ts, src/core/freight.ts, scripts/verify.mjs, tests/golden.test.ts, tests/freight.test.ts and all other existing tests, .github/workflows/*, data/rules/*, existing scenarios, existing specs/reviews, CONCEPT.md, README.md, ARCHITECTURE.md, STATE.md.

## 7. MECHANICS invariants referenced
- Only 'mint' may go negative; 'emission' posts only from mint (ledger.ts:163,166); posting to mint with a non-emission reason is legal.
- totalMoney invariant: the mint balance offsets all money in circulation; burn = posting to mint.
- Determinism: no RNG; canonical state fully ordered; double-run identical hash.
- Zero rejected postings in healthy runs: guards run BEFORE post; post is never called with non-positive amounts.
- Old scenarios byte-identical: all new behavior behind world.planet ≠ null.

## 8. Scenario sketch (data/scenarios/stage2-planet.json)
Single island; goods: ore (basePrice 1000, floor 500), food (basePrice 500). planet: {premiumBp: 2000, goods: [{id: 'ore', bidStart: 700, risePerUnit: 1}, {id: 'food', bidStart: 100, risePerUnit: 0}]}. Miner bot: sells ore (sellAbove 0) → ore market price crashes to floor 500 < bid 700 → the hook sells its remaining stock to the planet: emission postings, received(ore) grows, bid(ore) = 700 + received(ore). Buyer bot: food market price stays ~500 > ask 120 → buys from the planet each tick until storage room or balance binds → burn postings. Give both bots enough opening balance/storage that no posting is ever rejected (upkeep included). Exact numbers may be adjusted to recorded behavior PROVIDED P1–P8 still hold. Tuning hint: if the market would absorb the miner's whole stock before the price falls below the planet bid, use production timing or a smaller opening stock so the planet leg actually fires (P1/P3 must hold); partial market sales before the crash are fine.

## 9. Acceptance
Commands (all in the worktree, all must pass):
- npm run typecheck — clean.
- npm test — 0 failures; expect 35 files (planet.test.ts added); report the exact test count.
- npm run verify — OK, all 5 steps; stateHash e330a76c (prototype-market) and 7f18f2ed (stage2) UNCHANGED.
- Golden 6/6 unchanged: e330a76c, 7f18f2ed, 9ac6efb1, 5c308457, ba69e527, 8c8787ad; ALL existing liveness pins unchanged (8c8787ad, 9276d099, f5c4cebb, 69d95c8f/859d40c1, a5ee7979/57686967, 6a6dab5c/209307ea, 1ae69e00/76f58e7a); freight frozen hash fdf5b79d unchanged.

Liveness (tests/planet.test.ts; stage2-planet.json; seed 42; 50 ticks; per-tick snapshots):
- P1 ≥ 1 'emission' posting during the run BEYOND opening balances (prove via snapshot deltas, not raw counts).
- P2 ≥ 1 'market_pay' posting TO the mint account (burn leg exercised).
- P3 received(ore) ≥ 1 by tick 50.
- P4 every tick, every good: ask(g) × 10000 ≥ bid(g) × (10000 + premiumBp).
- P5 bid(g) monotone non-decreasing per good across all ticks.
- P6 all pre-existing hashes unchanged (golden + liveness pins + verify stateHashes).
- P7 double-run: two fresh 50-tick runs, seed 42 → identical final stateHash.
- P8 zero rejected postings across the whole run.
- FROZEN HASH: record the final stateHash of the first green 50-tick run (seed 42), pin it as a named constant in tests/planet.test.ts, assert it in the suite, and report the value in the stop-report. It must be stable across the double-run.

## 10. Coder and review
- field coder: flash (no critical core; ledger.ts untouched). Orchestrator assigns per the current lineup (coder 5 unavailable).
- Review: DOUBLE, by the architect ONLY (cell 1 flash + cell 4 GLM flash) after a green stop-report. The orchestrator NEVER invokes reviewers — after the stop-report it STOPS and waits.
- STOP conditions: any protected file in the diff; 2 consecutive gate failures; any hash that §9 requires unchanged but moved. On any of these — stop and report.
