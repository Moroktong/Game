# spec/geo-skeleton.md

**Status**: proposed · **Author**: architect · **Field coder**: flash · **Base SHA**: d9ef4394c2de3443a7446b269098497c8d98787d

## 1. Goal

Set 2 geography skeleton: declared islands, route distances as immutable data, and one Market per island with per-island prices and per-island order routing. Covers MKT-01 and the GEO-01..06 skeleton slice. Cargo movement, pay-on-delivery, price lag and dead zones are out of scope (§7).

Measurable goal — all must hold:
1. New scenario `data/scenarios/stage2-islands.json` (2 islands, asymmetric economies) runs seed 42 / 1000 ticks with **≥ 20 executed trades per island** and **final-tick price divergence ≥ 1** between the islands on at least one shared good.
2. The six golden hashes, both `verify` baselines, and the three existing liveness hashes (`8c8787ad`, `9276d099`, `f5c4cebb`) stay **byte-identical**.
3. New liveness test freezes the `stage2-islands` hash (seed 42 / 1000) and asserts same-seed determinism and seed-43 divergence.

## 2. Context (scout facts, main d9ef439)

- `src/core/islands.ts` (ADR 25): `DEFAULT_ISLAND = ''` (:13), `islandAccountId(island, accountId)` (:22), `validateIslandId` (:28), `validateAccountIds` (:38). Account config already has an optional `island` field (type-only, unused in data today).
- One Market per world today: created at `stage2.ts:232`; stepped by the `market` registry system (`stage2.ts:513-518`); `world.market` is read by `action.ts:123-158`, `policy.ts:131`, canonical state (`stage2.ts:604-605,628-638`), `tests/invariants.test.ts:111-166`, and 9 test files (market.test 12 hits, action.test 12, invariants.test 5, stage2.test 4, policy.test 4, kernel.test 4, liveness.test 3, stage2-validation.test 1, sinks.test 1).
- Canonical state (`stage2.ts:601-661`): key order `tick, seed, rng, balances, postings, rejected, prices, enterprises, buyOrders, sellOrders, contracts`, plus conditional `ownership` appended last when non-empty (:656-658). `prices` = `[[good, price]…]` sorted by good (:628-630); orders sorted by `compareOrder` (:585-593); **enterprises serialize id + stock only** (:614-619) — adding a type-level field to `Enterprise` is hash-neutral.
- `stepSinks` requires exactly one `treasury` account (`sinks.ts:88-96`) — the new scenario has no sinks.
- Precedents: conditional canonical key (`ownership`, `stage2.ts:656-658`); opt-in system (`shares`, `stage2.ts:360-368,381`); own-hash liveness tests (corp-liveness `9276d099`, shares-liveness `f5c4cebb`).
- `tests/layers.test.ts` auto-classifies any new `src/core/*.ts`; `tests/purity.test.ts` bans clock/random/DOM in core.
- Owner canon: islands are isolated economies (only cargo in transit crosses a boundary — later slice); each island has its own market and prices; distance converts to travel time (later slice); price knowledge travels with ships (later slice); law-of-one-price wedge = transport cost + time + risk premium (reported metric, not enforced).

## 3. Design decisions

### D1. Scenario schema
New optional top-level keys on `Stage2Scenario`:
```ts
islands?: ReadonlyArray<{ id: string; name?: string; kind?: 'core' | 'frontier' }>;
routes?: ReadonlyArray<{ from: string; to: string; ticks: number }>;
```
- `islands` present ⇒ "islands scenario". Empty array ⇒ validation error. `routes` without `islands` ⇒ validation error.
- Validation errors (thrown from `createStage2World`): invalid island id (reuse the `validateIslandId` grammar); duplicate island ids; route endpoint not declared; `from === to`; `ticks` not an integer ≥ 1; duplicate route pair (in either order).
- In an islands scenario, every account MUST declare an `island` that is in the declared list. No `islands` section ⇒ behavior exactly as today (accounts may still use island namespacing for ledger ids; one single market).

### D2. World shape
- `world.markets: ReadonlyMap<string, Market>` **replaces** `world.market` (removed). Key = island id; `DEFAULT_ISLAND` (`''`) for scenarios without islands. One Market per declared island, all created from the same `MarketConfig` (same goods, same floor/cap for every island in this slice).
- `world.geography: Geography | null` — transient, NOT hashed (same treatment as `sources`, `stage2.ts:598-599`). `null` when no `islands` section.
- `Enterprise` gains `readonly island: string` (`DEFAULT_ISLAND` when no islands). Canonical enterprise records serialize id + stock only — do NOT add `island` to the serializer.

### D3. Routing rule (GEO-04)
An enterprise trades only on the market of its island (derived at world creation from its account's island). `applyPlaceOrder` resolves `world.markets.get(enterprise.island)` (throw if missing — validation prevents it); `decideBotActions` reads prices from its own island's market. `createMarket`, `submitOrder`, `stepMarket` signatures unchanged; `market.ts` is expected to need no change.

### D4. Market system
The existing `market` registry system steps all markets in `compareId(island)` order, each with that island's enterprises (existing enterprise-id order). No new system, no `DEFAULT_SYSTEMS` change, no flags (`KNOWN_FLAGS` stays `[]`).

### D5. Canonical state
- No islands ⇒ `prices`, `buyOrders`, `sellOrders` byte-identical to today.
- Islands scenario ⇒ `prices` = `[[island, good, price]…]` sorted by (island, good) via `compareId`; `buyOrders`/`sellOrders` = `[[island, enterpriseId, good, side, quantity]…]` sorted by (island, then existing `compareOrder`). No new canonical keys; key order otherwise unchanged.

### D6. New module `src/core/geography.ts` (pure)
```ts
export interface IslandConfig { readonly id: string; readonly name?: string; readonly kind?: 'core' | 'frontier'; }
export interface RouteConfig { readonly from: string; readonly to: string; readonly ticks: number; }
export interface Geography { readonly islands: readonly IslandConfig[]; readonly routes: readonly RouteConfig[]; }
export function validateGeography(islands: unknown, routes: unknown): Geography;  // throws on D1 errors; returns sorted copies
export function islandDistance(geography: Geography, from: string, to: string): number | null;  // Dijkstra over ticks; 0 if from === to; null if unreachable or unknown id
```
Routes are undirected (symmetric). Distances are pure data in this slice — nothing in the tick loop consumes them.

### D7. New scenario `data/scenarios/stage2-islands.json`
- `id: "stage2-islands"`, `hoursPerDay: 24`, same `startEpochDay` and `goods` as `stage2-bots.json`.
- `islands`: `haven` (core), `outpost` (frontier). `routes`: haven↔outpost, `ticks: 48` (2 game days — GEO-02 stub magnitude).
- Enterprises: 3–4 per island, roles and policy idioms mirrored from `stage2-bots.json`, all accounts declaring their island. The two islands must have **different producer:consumer ratios for at least one shared good** (e.g. haven: 2 mines + 1 smelter; outpost: 1 mine + 2 smelters — adapt roles to the actual stage2-bots goods) so that good's price diverges. No `sinks`, no `contracts`.
- **Calibration protocol (2b lesson)**: before freezing the hash, run seed 42 / 1000 and record observed trades per island and divergence. The bars are FIXED (≥ 20 trades/island, ≥ 1 divergence). If a bar is not met, tune the scenario (policies, goods, balances) — never the bar. Target ≥ 2× margin (≥ 40 trades/island) before freezing. Record observed numbers in the report.

### D8. Tests
- NEW `tests/geography.test.ts`: `validateGeography` error cases; `islandDistance` (adjacent, multi-hop shortest path, unreachable → null, symmetry, from === to → 0); canonical shape switch (islands scenario → triple prices / 5-tuple orders; non-islands → today's shapes byte-identical); order routing (an order lands only in the enterprise's island market); `geography` absent from the canonical JSON.
- NEW `tests/islands-liveness.test.ts` (mirror corp/shares liveness): run `stage2-islands` seed 42 / 1000 ticks: (L1) final hash === frozen `EXPECTED_FINAL_HASH`; (L2) trades per island ≥ 20 (attribute each `market_pay` trade to the island of its accounts — both counterparties are on the same island by construction); (L3) final-tick divergence ≥ 1 on the designed shared good; (L4) seed 42 twice → identical hash, seed 43 → different hash; (L5) `collectStage2Violations` empty. Also add `stage2-islands` to the invariants loop in `tests/invariants.test.ts`.
- UPDATED: the 9 test files reading `world.market` migrate mechanically to `world.markets`; `collectStage2Violations` iterates all markets; `tests/stage2-validation.test.ts` gains the D1 validation cases.

### D9. Docs
- MECHANICS.md new section `## Islands and routes`: declaration, routing rule, canonical shapes (both variants), island iteration order (`compareId`), wedge as a reported metric (GEO-05, not enforced), scope boundary (no cargo movement; distances are data).
- DECISIONS.md new ADR 28 (verify it is the next free number): per-island markets via `world.markets` keyed by island id; `DEFAULT_ISLAND` single-market compatibility; conditional canonical tuple shapes; routes as immutable data; explicit deferrals (GEO-18/Q36 cargo + pay-on-delivery, GEO-20 price lag, GEO-07..10 dead zones).

## 4. Contracts (final signatures)
```ts
// src/core/geography.ts (NEW) — see D6
// src/core/stage2.ts (changed world shape)
export interface Stage2World { /* … */ readonly markets: ReadonlyMap<string, Market>; readonly geography: Geography | null; }
// src/core/enterprise.ts
export interface Enterprise { /* … */ readonly island: string; }
// src/core/action.ts, src/core/policy.ts: ActionWorld / BotWorld expose `markets` instead of `market`
```
Unchanged: `createMarket`, `submitOrder`, `stepMarket`, `applyAction`, `decideBotActions`, `stepBots`, `stage2CanonicalState` key order, `POSTING_REASONS` (no new reasons — trades still post `market_pay`).

## 5. Files

Allowed (full paths):
- `src/core/geography.ts` (NEW), `src/core/stage2.ts`, `src/core/action.ts`, `src/core/policy.ts`, `src/core/enterprise.ts`
- `src/core/market.ts`, `src/core/islands.ts` — expected UNCHANGED; any edit must be justified in the report
- `data/scenarios/stage2-islands.json` (NEW)
- `tests/geography.test.ts` (NEW), `tests/islands-liveness.test.ts` (NEW)
- `tests/market.test.ts`, `tests/action.test.ts`, `tests/policy.test.ts`, `tests/invariants.test.ts`, `tests/stage2.test.ts`, `tests/kernel.test.ts`, `tests/liveness.test.ts`, `tests/stage2-validation.test.ts`, `tests/sinks.test.ts` (mechanical `world.market` → `world.markets` migration + new cases)
- `MECHANICS.md`, `DECISIONS.md`

Protected (diff must stay empty vs base SHA):
- `src/core/ledger.ts`, `.github/workflows/*`, `data/rules/*`, `scripts/verify.mjs`, `tests/golden.test.ts`, `src/prototype/**`, `src/sim/**`, `src/ui/**`, all existing `data/scenarios/*.json`, `tests/corp-liveness.test.ts`, `tests/shares-liveness.test.ts`, `tests/helpers/sim.ts`, `STATE.md` (regenerated only at merge via `npm run gen:state`).
- `tests/liveness.test.ts` may be edited ONLY for the mechanical `world.market` → `world.markets` migration; `EXPECTED_FINAL_HASH` must stay `8c8787ad`.

## 6. Acceptance (gates)
1. `npm run typecheck` — clean.
2. `npm test` — all pass; expect 28 test files (26 + 2 new); report exact file/test counts.
3. `npm run verify` — prints exactly `verify: OK, all 5 steps passed (stateHash: e330a76c, 7f18f2ed)`.
4. Golden 6/6 byte-identical: `e330a76c`, `7f18f2ed`, `9ac6efb1`, `5c308457`, `ba69e527`, `8c8787ad`.
5. Liveness hashes unchanged: `8c8787ad`, `9276d099`, `f5c4cebb`; new `stage2-islands` hash frozen in `tests/islands-liveness.test.ts` and reproducing.
6. New liveness bars: ≥ 20 trades per island, divergence ≥ 1 (seed 42 / 1000 ticks).
7. Protected diff (§5) empty vs base SHA.
8. MECHANICS invariants hold: `totalMoney() === 0` every tick (the ledger is global — islands do not partition money), no new posting reasons, no rng in the new code path, sorted iteration everywhere.

## 7. Out of scope (explicit)
Cargo in transit and arrival mechanics (GEO-18), pay-on-delivery contracts (Q36/G-C1), freight (MKT-04), delayed price knowledge (GEO-20/Q30-a), dead zones (GEO-07..10), per-island floor/cap or per-island GoodConfig, cross-island orders, per-island treasuries/sinks, visual map, any UI work. Distances are data only.
