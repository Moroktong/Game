# Spec ui-e2 — stage-3 actions, schematic map, determinism panel, speed upgrade (UI mile phase 1, part 2)

## 0. Dispatch protocol
- Base: 1b3eeb33247eb773251d0c4a6892095895a15920 — local main AFTER the ui-e1 merge (architect fills this at dispatch).
- Branch `work/ui-e2` from base. Commit this spec VERBATIM as `spec/ui-e2.md` FIRST (message `Task: spec/ui-e2.md`), then implement.
- Coder: flash (cell 0.1) DIRECTLY — no ping system, no test-pings, no GLM.
- On completion: result only (gates verbatim, exact test counts, deviations), then STOP. NO merge, NO push, NO gen:state. Reviews are run by the architect after the result.
- Any deviation needed → STOP and report — do not improvise.
- BEFORE CODING: read the MERGED ui-e1 code (src/ui/shell.tsx, stage2App.tsx, stage2Engine.ts, format.ts, loader.ts) — this spec EXTENDS it; merged code wins over sketches below; report mismatches. Read src/core/action.ts (Action union, applyAction), src/core/{planet,tech,licence}.ts (reason literals), src/core/stage2.ts (createStage2World, runStage2, stage2StateHash), src/core/geography.ts (islands/routes shape).

## 1. Goal (measurable)
The owner stops being a spectator and becomes the main beta tester: he can ACT in the stage2 world through applyAction with readable Russian refusals, see the world as a schematic map, verify determinism, and control time precisely. Measurable: (a) all 8 Action types on base have working forms; (b) every refusal reason literal in src/core has a Russian message (completeness test); (c) island worlds render a schematic SVG map (node per island, line per route, planet marker, ship dots); (d) determinism check reproduces the hash on an untouched world and reports interference honestly; (e) speed 0..1000 slider + fast-forward to tick N; (f) all pre-existing gates and pins unchanged.

## 2. Context (facts @ base)
- Action union (src/core/action.ts): placeOrder, createContract, planet_sell, planet_buy, tech_buy + licence actions from spec licences (tech_licence_capacity_buy, tech_licence_sell, tech_licence_revoke). applyAction(world, action): ActionResult {ok, reason} — the ONLY mutation path (MECHANICS invariant).
- Reason literals: base 13 + 'ok' (action.ts), planet.* 9 (planet.ts), tech.* 7 (tech.ts), licence.* set (licence.ts) — enumerate ALL from source at implementation time; the map must cover every literal found.
- Geography: IslandConfig {id, name?, kind?} — NO coordinates; Geography = islands + routes; distance = Dijkstra (islandDistance). world.shipPositions?: Map<shipEntId, islandId>; world.deposits: Deposit[] (island, good).
- stage2: createStage2World(scenario, seed) throws RU errors; runStage2(world, ticks); stage2StateHash(world).
- ui-e1 (merged): shell.tsx (scenario select), stage2App.tsx (tabs: Сводка/Предприятия/Рынки/Договоры/Проводки/Планета-Техи-Лицензии), stage2Engine.ts (rAF loop, MAX_TICKS_PER_FRAME=600, speeds 0|1|10|100, subscribe/snapshot), format.ts (formatMoney cents → «1 234 567,89 кр»).

## 3. Design decisions
- D1 Engine extensions (src/ui/stage2Engine.ts EDIT): `act(action: Action): ActionResult` — synchronous applyAction(world, action) + snapshot rebuild + notify; sets `playerActed = true` on ok. `setSpeed(n: number)` — integer 0..1000 (clamp). `fastForwardTo(targetTick: number)` — validates target > world.tick and ≤ world.tick + 100000; the rAF loop runs batches of ≤ MAX_TICKS_PER_FRAME per frame until reached, then restores previous speed; progress exposed in snapshot (`fastForwardTarget: number | null`). No other loop changes; stepStage2 remains the only world advancer.
- D2 Action panel (src/ui/actions.tsx NEW, tab «Действия» in stage2App): one form per Action type, selected by a type dropdown. Fields:
  - placeOrder: enterprise (dropdown all), good (dropdown), side buy/sell, quantity ≥ 1.
  - createContract: from, to (dropdowns, from ≠ to), good, quantityPerPeriod ≥ 1, pricePerUnit ≥ 1 (integer cents, hint «копейки за единицу»), periodTicks ≥ 1, totalPayments optional ≥ 1.
  - planet_sell / planet_buy: enterprise, good, quantity ≥ 1.
  - tech_buy: enterprise, tech (dropdown from snapshot techs).
  - tech_licence_capacity_buy: enterprise, tech, slots ≥ 1.
  - tech_licence_sell: enterprise (seller), tech, price ≥ 1 (cents), buyer (dropdown).
  - tech_licence_revoke: enterprise (issuer), tech, licenceId (dropdown of active licences from snapshot).
  All inputs integer-validated client-side with inline hints; submit → engine.act(action); result line «Принято» (green) or «Отказ: <message>» (red) — exact reason literal shown in parentheses after the message. No direct world access anywhere in src/ui outside engine.act.
- D3 Refusal map (src/ui/refusal.ts NEW): `refusalMessage(reason: string): string` — Russian message per literal; unknown literal → the literal itself. Export `REFUSAL_MESSAGES: Record<string, string>`. Messages short, plain, no jargon (e.g. 'no_money' → «Недостаточно денег на счёте», 'tech.not_buyable' → «Технология ещё не открыта для покупки», 'licence.capacity_full' → «Все слоты мощности уже заняты»).
- D4 Schematic map (src/ui/map.tsx NEW, tab «Карта», hidden when world.geography === null): pure SVG, code-drawn, no libraries. Layout: islands on a circle (sorted by id, fixed viewBox 800×600, radius 240, center 400×300); island = circle node + id/name label; routes = straight lines between nodes; planet = distinct marker (top-right corner badge «Планета»); ship positions = small dots at their island nodes; deposits = small square markers at island nodes with good id label. Colors: ≤ 4 (background, node fill, line stroke, text) from styles.css classes. Deterministic: pure function of sorted ids — no RNG, no Math.random.
- D5 Determinism panel (src/ui/determinism.tsx NEW, block inside «Сводка»): shows seed, current tick, full stage2StateHash. Button «Проверить воспроизводимость»: if playerActed → disabled with hint «После ваших действий проверка недоступна — перезапустите сценарий»; else re-create world via createStage2World(scenario, seed), replay in chunks ≤ 500 ticks per frame (rAF batches, progress % in the button label), compare stage2StateHash(newWorld at tick N) vs current hash → «Совпадает ✓» / «НЕ совпадает ✗». Cap: tick ≤ 2000, above → disabled with hint «Доступно до тика 2000».
- D6 Speed controls (stage2App EDIT): slider 0..1000 (integer, default 1) + preset buttons 1/10/100 + existing «шаг +1» kept. Slider → engine.setSpeed. MAX_TICKS_PER_FRAME stays 600 (per-frame cap only).
- D7 No new deps; no changes to package.json/vite.config (test setup landed in ui-e1).
- D8 Docs: DECISIONS.md ADR 40 (UI actions via applyAction only; refusal map; schematic map without coordinates; determinism check semantics: seed-replay, disabled after player interference; speed 0..1000). MECHANICS.md untouched — no mechanics change.
- D9 All new UI code read-only towards the world except engine.act → applyAction. purity.test.ts must stay green (no balances.set anywhere).
- D10 Tab order in stage2App: Сводка, Предприятия, Рынки, Договори, Проводки, Планета-Техи-Лицензии, Карта, Действия.

## 4. Contracts
- stage2Engine: `act(action: Action): ActionResult`; `setSpeed(n: number): void`; `fastForwardTo(targetTick: number): void`; snapshot gains `playerActed: boolean`, `fastForwardTarget: number | null`.
- refusal.ts: `REFUSAL_MESSAGES: Record<string, string>`; `refusalMessage(reason: string): string`.
- map.tsx: `renderMapGeometry(islands: readonly {id: string; name?: string}[], routes: readonly {from: string; to: string}[]): {nodes: {id, x, y}[], edges: {from, to}[]}` — exported pure layout function (testable without DOM); component consumes it.
- determinism.tsx: `replayHash(scenario: Stage2Scenario, seed: number, ticks: number, onProgress?: (done: number) => void): string` — exported, chunked; testable headless.

## 5. Allowed files (full paths)
- NEW: src/ui/actions.tsx, src/ui/refusal.ts, src/ui/map.tsx, src/ui/determinism.tsx, tests/ui/actions.test.tsx, tests/ui/refusal.test.ts, tests/ui/map.test.tsx, tests/ui/determinism.test.ts
- EDIT: src/ui/stage2App.tsx, src/ui/stage2Engine.ts, src/ui/styles.css, DECISIONS.md
- Spec commit itself: spec/ui-e2.md

## 6. Protected files (diff must be 0)
- src/core/*, src/prototype/*, src/sim/*, scripts/*, .github/workflows/*, data/rules/*, data/scenarios/*
- src/ui/app.tsx, src/ui/engine.ts, src/ui/shell.tsx, src/ui/main.tsx, src/ui/loader.ts, src/ui/format.ts (byte-identical)
- index.html, vite.config.ts, package.json, package-lock.json, tsconfig.json
- MECHANICS.md, STATE.md, review/*, all other tests, all other specs

## 7. Tests (all green, happy-dom where DOM needed)
- T1 actions: real small scenario world; for each of the 8 action types: happy path → act returns ok and world reflects it (balance/posting/registry per type); one refusal path per family (unknown tech → tech.unknown_tech; licence sell without right → licence.seller_no_right; placeOrder bad quantity → bad_quantity) with the Russian message rendered.
- T2 refusal completeness: grep dotted literals `'[a-z_]+\.[a-z_]+'` in src/core/{planet,tech,licence}.ts + the base list from src/core/action.ts ActionReason — every found literal is a key of REFUSAL_MESSAGES; refusalMessage('nonsense.code') === 'nonsense.code'.
- T3 map: renderMapGeometry — N islands → N nodes on circle, sorted-id order stable across calls; M routes → M edges; geography null → «Карта» tab absent.
- T4 determinism: replayHash(scenario, seed, ticks) === stage2StateHash of a runStage2 world at same ticks (no player actions); playerActed flag flips after one successful act.
- T5 fast-forward: fastForwardTo(N) on a paused engine reaches exactly tick N via the batch function (test the pure batch stepper, not rAF timing).

## 8. Acceptance
- npm run typecheck: exit 0.
- npm test: all files green (ui-e1 count + 4 new files); exact counts in the result; ZERO changes to pre-existing test files.
- npm run verify: 5/5, stateHash e330a76c / 7f18f2ed.
- Golden 6/6; pins stage2-licences 6749a0b9, stage2-techs 6731213f, stage2-planet 81f9b6c8, stage2-live 8c8787ad byte-identical.
- tests/layers.test.ts + tests/purity.test.ts green WITHOUT edits.
- npm run build: exit 0.
- T2 completeness check passes (no uncovered literal).

## 9. Deferrals (explicit, do not implement)
- Player action log/replay for determinism check after interference (phase 2 candidate).
- Zoom/pan on the map; pixel-art sprites (phase 2).
- Mobile/touch layout.
- Any new mechanics, any core changes.
