# Spec ui-e1 — stage-3 shell: scenario loader, stage2 engine adapter, world screens, postings feed, money formatter, UI test setup (UI mile phase 1, part 1)

## 0. Dispatch protocol
- Base: 11a87edd6c8377cc84c0973863c81a47c6296031 — local main AFTER the licences merge (architect fills this at dispatch).
- Branch `work/ui-e1` from base. Commit this spec VERBATIM as `spec/ui-e1.md` FIRST (message `Task: spec/ui-e1.md`), then implement.
- Coder: flash (cell 0.1) DIRECTLY — no ping system, no test-pings, no GLM.
- On completion: stop-report (gates output verbatim, exact test counts, chosen devDep versions, snapshot type summary, deviations), then STOP. NO merge, NO push, NO gen:state in the branch. Reviews are run by the architect after the stop-report.
- If any deviation from this spec is needed, STOP and report — do not improvise.
- BEFORE CODING: read src/ui/engine.ts (the loop pattern to mirror), src/ui/app.tsx, src/core/stage2.ts (exports used below), src/core/ledger.ts read helpers, src/core/calendar.ts, tests/layers.test.ts, tests/purity.test.ts.

## 1. Goal (measurable)
The UI stops being a hardcoded prototype dashboard and becomes a shell over the REAL stage2 engine: the owner can pick ANY scenario from data/scenarios/, run it, watch the stage2 world (enterprises, markets, contracts, planet, techs, licences), read the full postings feed with filters, pause/step, and re-pick — all read-only towards the world. Measurable: (a) all 15 scenario files listed, 13 stage2 + 1 prototype playable, 1 unknown-format handled with a human error; (b) stage2 drive via stepStage2 is byte-equivalent to runStage2 (adapter hash test); (c) postings feed shows up to 200 records with working reason/account filters; (d) first UI test suite (4 files) green under happy-dom; (e) all pre-existing gates and pins unchanged.

## 2. Context (facts at base)
- UI today: src/ui/{main.tsx 18, app.tsx 179, engine.ts 217, styles.css 307}; scenario hardcoded prototype-market.json seed 42 (main.tsx:3,9,16); engine.ts drives ONLY src/prototype/market.ts; NO stage2 import anywhere in src/ui.
- engine.ts loop to mirror: rAF + accumulator, per-frame tick cap MAX_TICKS_PER_FRAME=600, elapsed cap 250ms, speeds 0|1|10|100, EngineOptions {scenario, seed, hoursPerSecond?} :80-85, snapshot built once per frame, subscribe/notify.
- Stage2 engine: createStage2World(scenario: Stage2Scenario, seed) — validation entry, throws RU Error strings on bad scenarios; stepStage2(world) runs DEFAULT_SYSTEMS (bots → world → enterprises → contracts → market → sinks) and returns the same world; runStage2(world, ticks); stage2StateHash(world) (fnv1a of canonical state); Stage2World fields: tick, seed, ledger, enterprises (e.id, e.stock Record<good,qty>), markets, contracts (c.from, c.to, c.good), geography: Geography|null, deposits, ownership, freight?, shipPositions?, planet: Planet|null, techs?: TechsState (licences extend techs state per spec licences D6/D7).
- Scenario detection (mirror src/sim/cli.ts:113-121, stage2 checked FIRST): stage2 = Array.isArray(json.enterprises); prototype = Array.isArray(json.markets); else unknown (base.json: only id/name/startEpochDay → unknown).
- Ledger reads: balance(ledger, id) THROWS on unknown account (guard with ledger.accounts.get); accountIds(ledger) sorted; recentPostings(ledger, limit) oldest-first, JOURNAL_LIMIT=200.
- Calendar: gameDate(startEpochDay, tick, hoursPerDay=24), formatGameDate(date).
- Tests: vitest 2.1.8, vite.config.ts:9-13 `test: { environment: 'node', include: ['tests/**/*.test.ts'] }`; NO DOM env, NO testing libs; deps: preact 10.24.3 only.
- Layer rules: ui = 'top' (layers.test.ts:95); top→core imports allowed (engine.ts already imports core/calendar, core/ledger); asserted edge ui/engine.ts → prototype/market.ts (:238) MUST remain true. purity.test.ts: src/core scanned for env APIs; ALL src scanned for `balances.set(` — never call it from UI.

## 3. Design decisions
- D1 Loader (NEW src/ui/loader.ts): `import.meta.glob('/data/scenarios/*.json', { eager: true })` → sorted list of `{ file, id, name, kind: 'stage2'|'prototype'|'unknown', data }`; kind per §2 detection, stage2 first. Pure, synchronous, no fetch. If import.meta.glob typing needs it, add src/ui/vite-env.d.ts with `/// <reference types="vite/client" />` (only this line).
- D2 Stage2 adapter (NEW src/ui/stage2Engine.ts): `createStage2Engine({ scenario: Stage2Scenario, seed }): Stage2Engine` mirroring engine.ts: same rAF/accumulator/600-tick/250ms caps, speeds 0|1|10|100, subscribe(cb) → unsubscribe, setSpeed(n), step() (advance exactly 1 tick + notify, works at any speed), stop(). Per tick: stepStage2(world). Snapshot built ONCE per frame (and on step), never per tick. NO new game loop abstractions — copy the engine.ts pattern.
- D3 Snapshot contract (hard fields): { seed, speed, tick, dateText: formatGameDate(gameDate(scenario.startEpochDay, world.tick, scenario.hoursPerDay ?? 24)), hash: stage2StateHash(world), totalMoney: totalMoney(ledger), enterprises[], markets[], contracts[], postings: recentPostings(ledger, 200) mapped {tick, fromName, toName, amountCents, reason} (names via ledger.accounts.get(id)?.name ?? id), planet|null, techs|undefined, geography|null, depositsCount, ownershipRows, freightContracts|undefined, shipPositions|undefined }. Screen-level field mapping (market/enterprise/planet/techs/licences display fields) follows the interfaces on base; report the final Stage2Snapshot type verbatim in the stop-report.
- D4 Shell (NEW src/ui/shell.tsx): scenario selector screen (list: file, id, name, kind badge; seed number input, default 42) → stage2: createStage2Engine + render Stage2App; prototype: createEngine({scenario: data as PrototypeScenario, seed}) + render existing <App engine/> UNCHANGED inside the shell with a «сменить сценарий» control; unknown: error card «Неизвестный формат сценария» + file name. createStage2World/createEngine throws are caught and rendered as error cards with the message (no unhandled exceptions, no blank screen).
- D5 Stage2 app (NEW src/ui/stage2App.tsx): header (name, seed, tick, dateText, hash 8-char prefix, totalMoney, speed buttons 0/1/10/100 + «шаг» button) + tabs: «Сводка», «Предприятия», «Рынки», «Договоры», «Проводки», «Планета и техи» (tab hidden iff no planet AND no techs). All tables read-only; no applyAction in this spec (actions are spec ui-e2).
- D6 Screens (semantic, map to real interfaces): Сводка: counts (goods, accounts, enterprises, contracts, islands, deposits), planet received totals, techs tiers/owners summary, licences active count. Предприятия: id, name, island (iff geography), balance (formatMoney), per-good stock columns, «бот»/«ручной» marker (policy presence). Рынки: island (iff geography), good, price, plus the display fields the Market interface actually carries (stock/capacity/last activity) — coder maps, reports choice. Договоры: from, to, good, quantityPerPeriod, pricePerUnit, periodTicks, remaining payments if carried. Проводки: feed below. Планета и техи: planet panel (premiumBp, per-good received/stock), techs table (tier id, basePrice, priceFloor, openAtReceived, opened?, purchases n, owners), licences tables (slots per enterprise, active licences id/issuer/holder/parent) — only from fields that exist on base.
- D7 Postings feed: newest-first, up to 200 records; filters: reason dropdown (distinct reasons present + «все»), account dropdown (distinct from/to names + «все»); line «N из M»; empty state «Проводок пока нет». Money via formatMoney, tick via integer format.
- D8 Money formatter (NEW src/ui/format.ts): `formatMoney(cents: number): string` → sign + space-thousands + comma decimals + « кр»: 0 → «0,00 кр», 123456789 → «1 234 567,89 кр», -50 → «-0,50 кр». ONE formatter for ALL new screens; prototype dashboard keeps its current money.format (do not touch app.tsx).
- D9 main.tsx: render <Shell/> only; no scenario import, no engine creation there.
- D10 UNCHANGED in this spec: src/ui/app.tsx, src/ui/engine.ts, src/prototype/*, src/core/*, src/sim/*, data/*. The prototype path stays byte-identical (layers edge preserved).
- D11 Test setup: vite.config.ts test block → `include: ['tests/**/*.test.{ts,tsx}']`, `environmentMatchGlobs: [['tests/ui/**', 'happy-dom']]` (node stays default elsewhere). devDeps added: `happy-dom`, `@testing-library/preact` (coder picks exact latest compatible versions for vitest 2.1.8, pins them, reports in stop-report; package-lock.json updated via npm install).
- D12 Docs: DECISIONS.md ADR 39 (stage-3 UI shell: loader, stage2 adapter, read-only screens, prototype kept as legacy mode, UI test setup). MECHANICS.md NOT touched (no mechanics change).

## 4. Contracts
- `loadScenarios(): ScenarioEntry[]` (loader.ts) — pure, deterministic order (sorted by file name).
- `createStage2Engine(options: { scenario: Stage2Scenario; seed: number }): Stage2Engine` with `subscribe(cb): () => void; setSpeed(n: 0|1|10|100): void; step(): void; stop(): void; getSnapshot(): Stage2Snapshot`.
- `formatMoney(cents: number): string` per D8.
- UI never mutates world state; the ONLY mutation path stays applyAction (MECHANICS invariant); UI reads via exported core helpers only.
- Money stays integer cents everywhere (MECHANICS invariant); formatMoney is display-only.

## 5. Allowed files (full paths)
- NEW: src/ui/loader.ts, src/ui/stage2Engine.ts, src/ui/shell.tsx, src/ui/stage2App.tsx, src/ui/format.ts, src/ui/vite-env.d.ts (only if needed, D1), tests/ui/loader.test.ts, tests/ui/format.test.ts, tests/ui/stage2Engine.test.ts, tests/ui/shell.test.tsx
- EDIT: src/ui/main.tsx, src/ui/styles.css, vite.config.ts, package.json, package-lock.json, DECISIONS.md
- NEW (spec commit): spec/ui-e1.md

## 6. Protected files (empty diff required)
src/core/*, src/prototype/*, src/sim/*, src/ui/app.tsx, src/ui/engine.ts, index.html, tsconfig.json, scripts/*, .github/*, data/* (scenarios are READ by the loader, never written), tests/* EXCEPT tests/ui/* (new files only), MECHANICS.md, STATE.md, review/*, all other spec/*.

## 7. Tests (all new, all passing)
- T1 loader.test.ts: detection matrix (stage2/prototype/unknown) over the real data/scenarios/*.json set: 15 entries, 13 stage2, 1 prototype, 1 unknown; sorted order; pure idempotence.
- T2 format.test.ts: formatMoney cases incl. 0, negatives, thousands boundaries, max safe integer cents.
- T3 stage2Engine.test.ts (liveness): for a real stage2 scenario file (pick stage2-planet.json): engine stepped N=50 via step() equals runStage2(world, 50) by stage2StateHash; speed 0 → no tick advance; snapshot fields tick/dateText/hash consistent.
- T4 shell.test.tsx (happy-dom + @testing-library/preact): renders selector listing scenarios; selecting a stage2 scenario renders the stage2 app header (tick 0, hash prefix visible); selecting the unknown entry renders the error card; no unhandled exceptions.
- Existing 36 test files / 492 tests: UNTOUCHED and green.

## 8. Acceptance (run in the worktree, report verbatim)
1. `npm run typecheck` — clean.
2. `npm test` — ALL green; report exact file count (expect 36 + 4 = 40) and test count (expect 492 + new; report the number).
3. `npm run verify` — `verify: OK, all 5 steps passed (stateHash: e330a76c, 7f18f2ed)` UNCHANGED.
4. Golden pins unchanged: stage2-live 8c8787ad, stage2-planet 81f9b6c8, stage2-techs 6731213f, prototype pins as-is.
5. `npm run build` succeeds (vite build with import.meta.glob).
6. tests/layers.test.ts and tests/purity.test.ts green WITHOUT edits to them.
7. `git diff --name-only base..HEAD` = exactly §5.
8. Stop-report: devDep versions chosen, Stage2Snapshot type verbatim, screen field mapping choices, deviations.

## 9. Deferrals (explicit, do not improvise)
- Player actions panel + refusal message map → spec ui-e2.
- Schematic SVG map, determinism panel (reproducibility check), speed slider + fast-forward → spec ui-e2.
- Metrics panel, aggregates tab, snapshot export/import, dark theme, viewport/contrast pass → spec ui-e3.
- Pixel-art pass (sprites, map styling) → UI mile phase 2.
- Editing tests/layers.test.ts / tests/purity.test.ts — forbidden here; if a new edge would fail layers, STOP and report.
