# spec/geo-deadzones.md — Dead zones: empty nodes and crossing costs (GEO-07; GEO-08 near-term)

## Goal (measurable)

Make dead zones expressible and validated in the stage2 world: declared islands with `kind: 'dead'` are empty space — no market, no accounts, no enterprises — serving purely as routing waypoints whose incident edges carry the crossing cost/delay in ticks. Acceptance is measurable: dead islands are marketless, accounts on them are rejected, shortest paths route through them, and a new liveness scenario proves dead space is economically inert (canonical hash identical to the islands scenario for the same seed).

Owner resolutions applied: Q28 — a dead zone is simply empty space (no market, population, anchor, resources, infrastructure); Q29 — variant "в": a dead zone is BOTH a node property (empty, no market) and an edge property (cost/delay), and it does NOT block.

Out of scope (deferred, documentation only): GEO-09 law vacuum (needs SPC-03/POL-03), GEO-10 dead↔alive dynamics (needs POL-04), risk/hazard on crossings (needs combat), blockades, per-island goods and price bounds.

## Context (facts at base 6a5cae45)

- `src/core/geography.ts`: `IslandConfig { readonly id: string; readonly name?: string; readonly kind?: 'core' | 'frontier' }`; `RouteConfig { from; to; ticks }`; `validateGeography(islands, routes): Geography` (pure, sorted copies); `islandDistance(geography, from, to): number | null` (Dijkstra, undirected, null for unknown/unreachable, 0 only for declared from === to). Unknown-kind error: `geography: у острова "${id}" неизвестный kind "${String(entry.kind)}"`. Route endpoints must be declared islands. `ticks` must be an integer ≥ 1.
- `src/core/stage2.ts`: geography parsed ~224-230; account island membership validated ~249-259 (error `stage2: сценарий "${scenario.id}" счёт "${account.id}" не указывает остров из секции islands ("${island}")`); per-island markets created ~280-288 (`for (const island of geography.islands) markets.set(island.id, createMarket(marketConfig))`); enterprise island = its account's island ~312-313; canonical enterprises serialize `[id, sorted stock]` ~740-745; geography is transient; canonical prices are triples `[island, good, price]` in islands mode.
- `data/scenarios/stage2-islands.json`: islands haven (core) + outpost (frontier); route haven–outpost 48; 3 goods; 8 accounts (4 per island, `island` field on each); 8 enterprises (island inherited from account); no `bots` key.
- `tests/islands-liveness.test.ts`: seed 42, 1000 ticks, frozen hash `69d95c8f`; seed-43 calibration hash `859d40c1`; bars MIN_TRADES_PER_ISLAND=20, MIN_PRICE_DIVERGENCE=1, SHARED_GOOD='ore'; trades counted via `market_pay` out-aggregates with `${island}:` account-id prefix; asserts sorted `[...world.markets.keys()]` equals `['haven','outpost']`.
- MECHANICS.md `## Islands and routes` (~159-211): "kind is data only … never read by the tick loop"; scope boundary currently says "no dead zones or blockades". DECISIONS.md ADR 28 defers "GEO-07..10 dead zones and blockades".
- Nothing in src/ or data/ currently knows about dead/inactive/closed islands.

## Decisions

- D1 — Representation: dead zone = `IslandConfig.kind: 'dead'`. Rejected: a separate `deadZones` scenario section (duplicates the node concept and endpoint validation); implicit deadness of marketless islands (ambiguous — every declared island gets a market by design).
- D2 — Dead islands get NO market at world creation. `world.markets` contains exactly the declared non-dead islands (plus DEFAULT_ISLAND when geography is null — unchanged).
- D3 — Accounts on dead islands are a world-creation validation error, exact string: `stage2: сценарий "${scenario.id}" счёт "${account.id}" не может находиться на мёртвом острове "${island}"`. Enterprises inherit their account's island, so no enterprise can sit on a dead island; no separate enterprise check.
- D4 — Dead nodes are full graph citizens: routes may end at them; `islandDistance` computes normally to, from, and through them; no blocking, no extra penalty beyond edge ticks (owner Q29: cost/delay, not block). `islandDistance` code is NOT modified.
- D5 — Edge semantics: crossing dead space is modeled by edges incident to a dead node; the cost/delay IS the route's `ticks`. No separate dead-edge flag or surcharge.
- D6 — Economic inertness invariant: a dead island has no canonical footprint (no market → no price triples; no accounts; no enterprises; geography transient). The new liveness scenario is an exact economic copy of stage2-islands.json (same goods, accounts, enterprises, policies, balances, array order) with rift added as a dead island and routes rerouted; it MUST reproduce the islands-liveness hashes exactly (seed 42 → 69d95c8f, seed 43 → 859d40c1). If the observed hash differs: STOP, do not freeze anything, report — a mismatch means dead space leaked into canonical state.
- D7 — Minimal diff: `validateGeography` only widens the kind union; `stage2.ts` changes are limited to the market-creation skip and the account dead-island check; no other core file changes.
- D8 — An all-dead islands section needs no special check: any account placement fails via D3, and a scenario without placeable accounts cannot satisfy the treasury requirement — rejection is emergent.
- D9 — GEO-08's full economic claim (avoided routes sustain price divergence) becomes mechanically meaningful with cargo movement (GEO-18); this slice delivers the cost graph and structural bars only. State this honestly in MECHANICS.

## Contracts

- `IslandConfig.kind` becomes `'core' | 'frontier' | 'dead'` (still optional; a missing kind means the island is alive — current behavior unchanged).
- `validateGeography` accepts `kind: 'dead'`; all existing error strings unchanged; stays pure; still returns sorted copies.
- `createStage2World` (stage2.ts): (a) skips market creation for `kind === 'dead'` islands; (b) after the existing declared-island membership check, rejects accounts whose island is dead with the exact D3 string. Both run at world creation, before any tick.
- `islandDistance`: unchanged.
- Canonical state: unchanged shape and keys; dead islands contribute nothing. No new posting reasons; no RNG changes; no new core module; no changes to action.ts, policy.ts, market.ts, islands.ts.
- New scenario `data/scenarios/stage2-deadzone.json`: copy stage2-islands.json and change ONLY: `id` → "stage2-deadzone"; `name` → Russian, e.g. «Мёртвая зона»; islands → haven (core), rift (dead, name e.g. «Пустошь»), outpost (frontier); routes → haven–rift 10, rift–outpost 10, haven–outpost 100. Everything else (goods, accounts, enterprises, startEpochDay, hoursPerDay, array order) byte-identical to stage2-islands.json. No account or enterprise references rift.
- New test `tests/deadzone-liveness.test.ts`: run stage2-deadzone.json, seed 42, 1000 ticks → `stage2StateHash` === '69d95c8f'; seed 43, 1000 ticks → '859d40c1'; assert sorted `[...world.markets.keys()]` === ['haven','outpost']; trades per alive island ≥ 20 (same counting pattern as islands-liveness: `market_pay` out-aggregates with `${island}:` prefix); price divergence on 'ore' between haven and outpost ≥ 1; `islandDistance(world.geography,'haven','outpost')` === 20 (through rift, not the 100-tick direct edge); `islandDistance(...,'haven','rift')` === 10; `islandDistance(...,'rift','outpost')` === 10. No onTick hook needed (markets and geography are immutable after creation).
- `tests/geography.test.ts` additions: kind 'dead' accepted by validateGeography; a route with a dead endpoint is valid; distance through a dead intermediate node computes (waypoint semantics).
- `tests/stage2-validation.test.ts` additions: an account placed on a dead island is rejected with the exact D3 string; a dead island produces no market at world creation.

## Allowed files (full paths)

- /home/agora/Game/src/core/geography.ts
- /home/agora/Game/src/core/stage2.ts
- /home/agora/Game/data/scenarios/stage2-deadzone.json (NEW)
- /home/agora/Game/tests/deadzone-liveness.test.ts (NEW)
- /home/agora/Game/tests/geography.test.ts
- /home/agora/Game/tests/stage2-validation.test.ts
- /home/agora/Game/MECHANICS.md
- /home/agora/Game/DECISIONS.md

## Protected files (diff vs base must be empty for these)

- Every src/core/*.ts not listed as allowed (ledger.ts, market.ts, islands.ts, action.ts, policy.ts, enterprise.ts, contracts.ts, bots.ts, systems.ts, kernel.ts, pick.ts, sinks.ts, …)
- Every tests/*.ts not listed as allowed (golden.test.ts, liveness.test.ts, corp-liveness.test.ts, shares-liveness.test.ts, islands-liveness.test.ts, invariants.test.ts, layers.test.ts, purity.test.ts, …)
- data/scenarios/*.json except the NEW stage2-deadzone.json; data/rules/*
- .github/workflows/*, verify.mjs, scripts/*, package.json, tsconfig*, src/prototype/*, src/ui/*, CONCEPT.md, STATE.md, spec/*, review/*

## MECHANICS references

- Determinism: same scenario + seed → same canonical hash (all liveness tests).
- Purity: geography.ts stays pure; balances mutation only via ledger.ts (purity.test.ts).
- Validation-before-simulation: scenario errors throw at world creation.
- Canonical state: keys and tuple shapes per MECHANICS "Islands and routes"; geography transient; enterprises serialize id + stock only.
- Sorted iteration (compareId) in any new iterating code.
- MECHANICS.md `## Islands and routes` must be updated: kind union incl. 'dead' ('dead' is read once at world creation for market creation, never in the tick loop); dead islands marketless; accounts forbidden on them; waypoint/crossing-cost semantics (D4/D5); inertness invariant (D6); scope boundary rewritten — remove "no dead zones", keep deferring blockades, risk, law vacuum (GEO-09), dead↔alive dynamics (GEO-10), per-island goods.
- DECISIONS.md: new ADR (next number in sequence, expected ADR 29) recording D1–D9, owner resolutions Q28/Q29, and the deferred list.

## Acceptance

Commands (in the worktree, base 6a5cae45e48b110551d8b289779f22afc1b4e45d):
1. Typecheck gate: clean.
2. `npm test`: ALL green. Expected 29 test files (28 + deadzone-liveness); report the exact test count.
3. `npm run verify`: must print exactly `verify: OK, all 5 steps passed (stateHash: e330a76c, 7f18f2ed)`.
4. Golden hashes unchanged (6/6): e330a76c, 7f18f2ed, 9ac6efb1, 5c308457, ba69e527, 8c8787ad.
5. Liveness hashes unchanged: stage2-live 8c8787ad; corp 9276d099; shares f5c4cebb; islands seed 42 → 69d95c8f.
6. NEW deadzone-liveness: seed 42/1000 → 69d95c8f; seed 43/1000 → 859d40c1; bars: trades ≥ 20 on haven AND on outpost; ore divergence ≥ 1; markets.keys() sorted = ['haven','outpost']; distances 20/10/10.
7. Validation: account on dead island rejected with the exact D3 string; kind 'dead' accepted; dead-endpoint route accepted; dead island creates no market.
8. `git diff --name-only 6a5cae45..HEAD` → exactly the allowed files; protected set empty.
9. Report: deviations list, calibration (trades per island, ore divergence, the three distances), all hashes verbatim, test counts.

STOP conditions: deadzone hash ≠ 69d95c8f (seed 42) or ≠ 859d40c1 (seed 43); any protected file touched; any existing hash changed; ff-base moved. On STOP: report, change nothing else.

Field coder: flash.
