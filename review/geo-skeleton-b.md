verdict: ACCEPT

concept drift: none. Spec items map to code as intended: optional `islands?[{id,name?,kind?}]` + `routes?[{from,to,ticks}]` → src/core/geography.ts:29-46,140-146; all D1 validation errors (empty islands, routes without islands, bad/duplicate ids, undeclared endpoints, from===to, non-integer ticks, duplicate pair either order, account island membership) → geography.ts:100-186 + stage2.ts:222-261, covered by tests/stage2-validation.test.ts:105-190. `world.markets: ReadonlyMap<string,Market>` replaces `world.market` everywhere; grep shows no leftover `world.market` reads in src/ (remaining `.market.` hits are local loop variables in stage2.ts:720-727). `world.geography` transient, absent from canonical state (stage2.ts:731-760, no new key). Enterprise gains `island` (DEFAULT_ISLAND default, enterprise.ts:130) and canonical enterprises serialize id+stock only (stage2.ts:745-752). Order routing: applyPlaceOrder uses `world.markets.get(enterprise.island)` (action.ts:135-160), decideBotActions likewise (policy.ts:127-131); stepMarkets iterates islands in compareId order with per-island enterprise subsets (stage2.ts:592-605). No-islands worlds byte-identical: golden 6/6 and verify reproduced locally.

mechanics drift: none. geography.ts is pure (no rng/clock/DOM); islandDistance is Dijkstra over undirected routes, null when unreachable, 0 only for declared from===to. No new posting reasons (ledger.ts protected, diff empty); no new rng consumption; sorted iteration throughout (markets, prices, orders, routes). Liveness bars intact: MIN_TRADES_PER_ISLAND=20, MIN_PRICE_DIVERGENCE=1, SHARED_GOOD='ore' (islands-liveness.test.ts:33-38). MECHANICS.md gains "## Islands and routes" (:159); DECISIONS.md ADR 28 is the next free number. Protected diff vs d9ef439 is empty (ledger.ts, workflows, data/rules, verify.mjs, golden.test.ts, prototype/sim/ui, existing scenarios, corp/shares-liveness, helpers/sim.ts, STATE.md, market.ts, islands.ts).

Gates re-run in the worktree: typecheck clean; 28 files / 360 tests pass; `verify: OK, all 5 steps passed (stateHash: e330a76c, 7f18f2ed)`. Islands-liveness frozen hash 69d95c8f reproduced (seed 42/1000); seed 43 diverges.

Deviations judged acceptable:
1. islandDistance checks island membership before from===to (undeclared id → null even when from===to) — documented in MECHANICS.md and ADR 28 with rationale; consistent with the spec's "null when unreachable/unknown" contract.
2. tests/liveness.test.ts: one extra import (DEFAULT_ISLAND) beside the mechanical migration — required by the `world.markets.get(DEFAULT_ISLAND)` migration itself; EXPECTED_FINAL_HASH stays 8c8787ad.
3. tests/islands-liveness.test.ts carries a local collectIslandViolations copy (importing invariants.test.ts would trigger its top-level prototype run) plus a GEO-04 island-ownership check — justified, and the copy is stricter than the original.

non-blocking notes (not drift):
- applyPlaceOrder throws on a missing island market instead of returning a reject reason; ADR 28 documents that applyAction's try/catch maps it to bad_action. Unreachable via scenario validation, but a future explicit reject reason would be cleaner.
- decideBotActions treats a missing island market as price 0 (bots silently skip); documented, same unreachable-path caveat.
- islands-liveness tradesByIsland keys on the `${island}:` account-id prefix from islandAccountId — couples the test to that naming convention; fine for now, brittle if the scheme changes.
- tests/geography.test.ts and islands-liveness tests are meaningful (error-message assertions, symmetry, unreachable/unknown cases, frozen hash, per-tick invariants), not tautological.

conditions: none.
