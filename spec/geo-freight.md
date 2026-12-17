# Spec geo-freight — GEO-18 freight: ships as enterprises, cargo in transit, pay on arrival

## 1. Goal
Implement the first cargo-transit mechanics (GEO-18 + ENT-01 slice, owner canon 17.12): ships are ordinary enterprises carrying a ShipModule; goods get weight/volume; freight contracts move goods between islands with travel time; money for goods and freight fees posts ONLY on arrival; every ship runs the standing framework order «make profit» (deterministic AI seeking profitable hauls; NO direct orders in this slice). Zero behavior change for existing scenarios: every existing golden/liveness hash stays byte-identical.
Measurable: new scenario data/scenarios/stage2-freight.json runs deterministically; by tick 300 it yields ≥2 delivered freight contracts (≥1 with an auto- id), ≥900 total freight fees posted to ship accounts, zero rejected postings.

## 2. Context (verified facts, HEAD 48254e8)
- GoodConfig = {id, basePrice, adjustRateBp, floor, cap} at src/core/market.ts:18-30; scenario goods carry exactly these 5 keys. No weight/volume anywhere yet.
- Enterprise = {id, accountId, island, stock, modules} (src/core/enterprise.ts:57-70); modules discriminated on kind; storageLimit(enterprise, good) at enterprise.ts:152-163 returns Number.POSITIVE_INFINITY when no storage module mentions the good.
- Contracts today: atomic instant transfer + contract_pay (src/core/contracts.ts:121-170); no transit/escrow; pay-on-delivery explicitly deferred (contracts.ts:622, :691, :788, :849-850, :930; ADR 32 D1).
- post(ledger, from, to, amount, reason) at src/core/ledger.ts:148-203 returns boolean; reject() (rejectedPostings += 1, no throw) on unknown account/reason/amount; only kind === 'mint' may go negative (:166); :163 ties reason 'emission' to from-kind 'mint'.
- islandDistance(geography, from, to) at src/core/geography.ts:163 (Dijkstra) returns travel ticks or null.
- DEFAULT_SYSTEMS order bots→world→enterprises→contracts→market→sinks (src/core/stage2.ts:641-679); optional-system append precedent stage2.ts:535 ([...DEFAULT_SYSTEMS, shareSystem]).
- stage2CanonicalState at stage2.ts:791-893; conditional keys deposits (:873-884) then ownership (:886-890).
- BotPolicy {goods: [{good, buyUpTo?, sellAbove?, reserve?}]} (src/core/policy.ts:14-29); buyUpTo = quantity target (buy qty = buyUpTo − stock, capped by storage space then money), sellAbove = price threshold (sell qty = stock − reserve while price > sellAbove); decideBotActions :117-190; stepBots :197-217 sorts enterprises by id.
- Liveness stepping pattern: tests/liveness.test.ts:89-101 (stepStage2 loop, copied per-tick snapshots).
- MECHANICS.md:91 stale wording "stepMarket(world.market…)" — fix while editing MECHANICS.md.

## 3. Design decisions
D1. Ships are enterprises (owner canon 17.12): no new top-level entity; a ship = an enterprise whose modules include a ShipModule. Enterprise.island stays the HOME island (never mutated; GEO-04 account-derivation invariant untouched); actual position tracked separately.
D2. Goods weight/volume (owner: «сделай базу сейчас»): GoodConfig gains optional integer weightPerUnit, volumePerUnit (default 1 when absent). Existing scenarios unchanged.
D3. Freight contract = the cargo-in-transit record (CONCEPT §14 invariant): at departure the quantity leaves supplier stock and exists ONLY inside the contract record; at arrival it enters receiver stock. Ships never hold cargo in their own stock (carrier model).
D4. Pay on arrival (owner Q36/G-C1: payment on completion after delivery, no prepayment): at the arrival tick post receiver→supplier quantity×pricePerUnit ('contract_pay') and receiver→ship quantity×feePerUnit ('contract_pay'). No escrow, no money at departure. Existing reasons reused — no protected-path change.
D5. Ship AI = standing framework order «make profit» (owner 12:05): every idle ship deterministically seeks the most profitable haul each tick. No direct-order mechanics in this slice.
D6. No RNG: the ships system consumes no randomness.
D7. System append: ships system (id 'ships', LegacySystem) appended after DEFAULT_SYSTEMS iff the scenario has a freight section (precedent shareSystem, stage2.ts:535). Ships without a freight section are inert enterprises.
D8. Canonical: two new conditional keys after ownership — freight (contract tuples, possibly empty) and shipPositions (sorted [shipId, island]) — present iff the freight section exists. Old scenarios: keys absent → hashes unchanged.
D9. Seeded freight contracts (explicit ids) give scenarios/tests deterministic control; AI-created ids = `auto-${tick}-${shipId}`; seeded ids must not start with 'auto-'.
D10. Failure semantics: seeded contract whose supplier lacks stock at departure → 'failed' (permanent, no goods move, no postings). Arrival blocked by receiver room or balance → wait one tick, retry (no timeout in this slice; documented limitation).
D11. One seeded contract per ship (validated); a ship with a 'scheduled' or 'in_transit' contract is busy: AI never assigns it another contract; a scheduled ship stays at its home island (= from-island, validated at creation).
D12. Doc fix folded in: MECHANICS.md:91 stepMarket wording corrected to the current systems description.

## 4. Contracts (exact shapes)
```ts
// src/core/market.ts — extend GoodConfig
export interface GoodConfig {
  readonly id: string;
  readonly basePrice: number;
  readonly adjustRateBp: number;
  readonly floor: number;
  readonly cap: number;
  readonly weightPerUnit?: number;  // NEW: integer >= 1, default 1
  readonly volumePerUnit?: number;  // NEW: integer >= 1, default 1
}

// src/core/enterprise.ts — new module kind
export interface ShipModule {
  readonly kind: 'ship';
  readonly id: string;                // module id, same convention as StorageModule
  readonly capacityWeight: number;   // integer >= 1
  readonly capacityVolume: number;   // integer >= 1
}
// ShipModule joins the EnterpriseModule union.

// src/core/freight.ts — NEW file
export type FreightState = 'scheduled' | 'in_transit' | 'delivered' | 'failed';
export interface FreightContract {
  readonly id: string;           // seeded: explicit; AI: `auto-${tick}-${shipId}`
  readonly ship: string;         // enterprise id
  readonly from: string;         // supplier enterprise id
  readonly to: string;           // receiver enterprise id
  readonly good: string;
  readonly quantity: number;     // integer >= 1
  readonly pricePerUnit: number;  // integer >= 1
  readonly feePerUnit: number;    // integer >= 0
  readonly departTick: number;
  readonly arrivalTick: number;   // departTick + islandDistance(from.island, to.island)
  state: FreightState;
}
export interface FreightSeed {
  readonly id: string; readonly ship: string; readonly from: string; readonly to: string;
  readonly good: string; readonly quantity: number; readonly pricePerUnit: number;
  readonly feePerUnit: number; readonly departTick: number;
}
export interface FreightConfig {
  readonly feePerUnitPerTick: number;        // integer >= 0
  readonly contracts?: readonly FreightSeed[];
}
export const shipsSystem: LegacySystem;       // id 'ships'
```
// src/core/stage2.ts
- Stage2Scenario gains optional `freight?: FreightConfig`.
- Stage2World gains `freight: FreightContract[]` and `shipPositions: Map<string, string>` (shipId → islandId), populated iff the freight section exists; shipPositions initialized from each ShipModule enterprise's home island.
- stage2CanonicalState appends after ownership, in order: `freight` = world.freight mapped to tuples [id, ship, from, to, good, quantity, pricePerUnit, feePerUnit, departTick, arrivalTick, state] in array order; `shipPositions` = entries sorted by shipId as [shipId, island]. Both keys present iff the freight section exists (even when the contracts array is empty).

## 5. Mechanics rules (exact, deterministic)
R1 Validation at world creation (existing scenario-error style): feePerUnitPerTick integer ≥ 0; per seed: unique id not starting with 'auto-'; ship/from/to are declared enterprises; ship has a ShipModule; from.island ≠ to.island; ship home island === from.island; good exists; quantity ≥ 1; pricePerUnit ≥ 1; feePerUnit ≥ 0; departTick ≥ 0; islandDistance(from.island, to.island) ≠ null; at most one seed per ship.
R2 shipsSystem step order per tick: (a) departures, (b) arrivals, (c) AI creation.
R3 Departures (iterate world.freight in array order): a 'scheduled' contract with departTick ≤ tick departs at the first such tick (its ship cannot be in_transit elsewhere, D11): if supplier stock[good] < quantity → state = 'failed'; else supplier stock[good] -= quantity, state = 'in_transit'.
R4 Arrivals (iterate world.freight in array order): an 'in_transit' contract with arrivalTick ≤ tick: room = storageLimit(receiver, good) − receiver stock[good]; if room < quantity → skip (retry next tick); total = quantity × (pricePerUnit + feePerUnit); if balance(receiver.accountId) < total → skip (retry next tick); else receiver stock[good] += quantity; post(receiver.accountId → supplier.accountId, quantity × pricePerUnit, 'contract_pay'); post(receiver.accountId → ship.accountId, quantity × feePerUnit, 'contract_pay'); state = 'delivered'; shipPositions.set(ship, receiver.island). Balance pre-check + both postings assumed atomic — same assumption as existing contract execution (contracts.ts:121-170).
R5 AI creation: for each enterprise with a ShipModule, sorted by id: skip if busy (contract in 'scheduled' or 'in_transit'); currentIsland = shipPositions.get(id); scan candidates in exact order — goods in declared config order; suppliers = enterprises with island === currentIsland, id ≠ ship id, sorted by id; receivers = enterprises with island ≠ currentIsland, id ≠ ship id, sorted by id. For each (good g, supplier s, receiver r): supplierPrice = current market price of g at currentIsland (skip if market/price missing or ≤ 0); dist = islandDistance(currentIsland, r.island) (skip if null or < 1); feePerUnit = feePerUnitPerTick × dist; receiverPrice = market price of g at r.island (skip if missing); skip if receiverPrice < supplierPrice + feePerUnit; room = storageLimit(r, g) − r.stock[g] (skip if < 1); capW = floor(capacityWeight / (weightPerUnit ?? 1)); capV = floor(capacityVolume / (volumePerUnit ?? 1)); afford = floor(balance(r.accountId) / (supplierPrice + feePerUnit)); q = min(s.stock[g], room, capW, capV, afford) (skip if < 1); fee = q × feePerUnit. Keep the candidate with the STRICTLY greatest fee (first in scan order wins ties). If a best candidate exists: append FreightContract {id: `auto-${tick}-${ship.id}`, ship: ship.id, from: s.id, to: r.id, good: g, quantity: q, pricePerUnit: supplierPrice, feePerUnit, departTick: tick, arrivalTick: tick + dist, state: 'in_transit'}; s.stock[g] -= q.
R6 Ships pay upkeep like any enterprise (sinks unchanged); ships never submit market orders (no policy), never produce (no production module).

## 6. Scenario data/scenarios/stage2-freight.json (new)
- islands: core, fringe; route core↔fringe ticks 3.
- goods: ore {basePrice 1000, adjustRateBp 200, floor 500, cap 2000, weightPerUnit 2, volumePerUnit 3}.
- accounts: treasury (kind treasury, island core, balance 0); core: mine-acc balance 10000, ship-acc-01 balance 1000, ship-acc-02 balance 1000; fringe: smelter-acc balance 1000000. (mint auto-opened.)
- enterprises: mine-01 (core, accountId mine-acc, stock {ore: 500}, policy {goods: [{good: ore, sellAbove: 800, reserve: 400}]}); smelter-01 (fringe, accountId smelter-acc, stock {}, modules: [storage with limit ore 1000], policy {goods: [{good: ore, buyUpTo: 300}]}); ship-01 (core, accountId ship-acc-01, modules: [{kind: ship, id: ship-01-mod, capacityWeight: 40, capacityVolume: 90}]); ship-02 (core, accountId ship-acc-02, modules: [{kind: ship, id: ship-02-mod, capacityWeight: 40, capacityVolume: 90}]).
- sinks: {taxRateBp: 0, upkeepPerTick: 2, energyPricePerUnit: 0}.
- freight: {feePerUnitPerTick: 10, contracts: [{id: seed-1, ship: ship-02, from: mine-01, to: smelter-01, good: ore, quantity: 10, pricePerUnit: 900, feePerUnit: 30, departTick: 1}]}.
- Expected dynamics: mine bot sells above 800 keeping reserve 400 (core price falls); smelter bot buys up to 300 units (fringe price rises); wedge ≥ fee 30 within the first ticks → ship-01 AI creates an auto- haul (quantity weight-bound at 20); seeded haul departs tick 1, both deliver at tick 4; no back-haul (core price < fringe price + fee); ships idle at fringe afterwards; upkeep covered by opening balances → zero rejected postings.

## 7. Allowed files (full paths; nothing else may change)
- /home/agora/Game/src/core/market.ts (GoodConfig fields only)
- /home/agora/Game/src/core/enterprise.ts (ShipModule + union only)
- /home/agora/Game/src/core/freight.ts (NEW)
- /home/agora/Game/src/core/stage2.ts (freight section schema, world fields, system append, canonical keys)
- /home/agora/Game/data/scenarios/stage2-freight.json (NEW)
- /home/agora/Game/tests/freight.test.ts (NEW)
- /home/agora/Game/MECHANICS.md (new Freight section + :91 wording fix)
- /home/agora/Game/DECISIONS.md (ADR 35: GEO-18 freight transit semantics)
- /home/agora/Game/spec/geo-freight.md (this spec, verbatim), /home/agora/Game/review/geo-freight.md (verdicts), /home/agora/Game/STATE.md (script-generated)

## 8. Protected (must remain byte-identical)
src/core/ledger.ts, .github/workflows/*, data/rules/*, tests/golden.test.ts, scripts/verify.mjs, src/core/geography.ts, src/core/contracts.ts, src/core/policy.ts, src/core/action.ts, src/core/sinks.ts, all existing data/scenarios/*.json, every existing test file, all earlier spec/*.md and review/*.md, CONCEPT.md, README.md, ARCHITECTURE.md.

## 9. Acceptance
Commands (all must pass): npm test; node scripts/verify.mjs; regenerate STATE.md (same step as previous slices).
- Existing hashes unchanged: golden 6/6 (e330a76c, 7f18f2ed, 9ac6efb1, 5c308457, ba69e527, 8c8787ad); liveness pins (live 8c8787ad, corp 9276d099, shares f5c4cebb, islands 69d95c8f, deadzone 69d95c8f/859d40c1, frontier a5ee7979/57686967, boom 6a6dab5c/209307ea, money 1ae69e00/76f58e7a); verify stateHash e330a76c, 7f18f2ed.
- New tests/freight.test.ts: runs stage2-freight (seed 42) 300 ticks with per-tick copied snapshots (liveness.test.ts:89-101 pattern); freezes the scenario's final stateHash (record at implementation, assert equality; reviewer re-verifies via double run); asserts L1 ≥ 2 delivered contracts; L2 ≥ 1 delivered with id starting 'auto-'; L3 total contract_pay posted to the two ship accounts ≥ 900; L4 zero contract_pay postings in the transit windows (ticks strictly between departTick and arrivalTick); L5 each delivered contract's postings (sum = quantity × (pricePerUnit + feePerUnit)) appear in the snapshot delta of its arrivalTick; L6 every contract quantity ≤ floor(capacityWeight / weightPerUnit) and ≤ floor(capacityVolume / volumePerUnit); L7 two consecutive full runs → identical stateHash; L8 zero rejected postings across the whole run.
- Unit tests in the same file: no auto- contract while wedge < fee (first ticks before divergence — assert none exists at tick 1 if prices have not diverged, else adjust assertion to the recorded deterministic behavior); unreachable receiver (no route) → no contract; seeded failure when supplier stock short at departTick ('failed', no goods move, no postings); arrival waits on room and on balance (stays 'in_transit', no postings, delivers after the blocker clears for the room case).
- Diff scope check: git diff touches only allowed files.
- Review: DOUBLE (reviewer cells 1 and 4) — code spec.

## 10. Coder
Owner directive 17.12 (12:36 + 12:42): BEFORE implementation send a short availability test ping to coder 4; no response → test ping coder 5; no response → your regular flash coders. If 4 or 5 responds → field the task to that coder. If the chosen priority coder hits its 200-requests/day limit mid-task → have it commit saved progress and hand over by the same priority (4 → 5 → regular). SPECIAL/critical core code is NEVER delegated to 4/5 — this spec contains none (protected files untouched, no ledger/determinism changes) → priority coders are eligible. GLM is NOT needed.
