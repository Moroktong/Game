# Spec ui-e2b — owner hotfix: in-app seed change + bug-report export (UI mile phase 1, interlude)

## 0. Dispatch protocol
- Base: 089a34d3dfbbaa5df4a9a2ea257dd120edd54fe8 — local main after the ui-e2 merge (merge 381f43e + state regen).
- Branch `work/ui-e2b` from base. Commit this spec VERBATIM as `spec/ui-e2b.md` FIRST (message `Task: spec/ui-e2b.md`), then implement.
- Coder: flash (cell 0.1) DIRECTLY — no ping system, no test-pings, no GLM.
- On completion: stop-report per owner amendment 21:40 — SHORT result in chat (final branch SHA, gates verbatim, exact counts, deviation one-liners) + ALL detail → `/home/agora/notes/ui-e2b-report.md` + chat pointer. NO merge, NO push, NO gen:state. Deviations from this spec → STOP + report.

## 1. Goal (measurable)
The owner (phone beta) can, without leaving the running app:
(a) change the seed — the world restarts deterministically from the same scenario + new seed;
(b) press a «Баг» button, write a note, and save a bug-report file to the phone (browser download, one file per report, batch-sendable later).
Zero changes to core/sim/prototype; all gates stay green; determinism preserved.

## 2. Context (facts from ui-e1/ui-e2 as merged)
- `src/ui/shell.tsx`: selector holds scenario + seed (input, default '42'); «сменить сценарий» disposes the engine and returns to the selector.
- `src/ui/stage2Engine.ts`: `createStage2Engine(scenario, seed)` → engine with subscribe/setSpeed/step/stop/getSnapshot (+ ui-e2 additions act/fastForwardTo/playerActed); snapshot carries tick, dateText, hash, totalMoney, …
- `src/ui/stage2App.tsx`: header renders name, seed, tick, dateText, hash prefix, totalMoney, speed buttons.
- MECHANICS invariants in force: determinism (same scenario+seed ⇒ same hash chain); money integer cents; UI never mutates the world except via engine commands.

## 3. Design
- D1 Seed control in the running app (stage2App header): seed shown as a small input + apply button (RU label «Зерно»). On apply: dispose the current engine, create a new one with the SAME scenario + parsed seed, tick 0, speed reset to x1. Invalid/empty input → RU hint, no restart. Rationale: the engine has no reseed API; a deterministic restart is the honest path (also resets playerActed/fastForward state — correct for a new world).
- D2 Snapshot gains `scenarioId` + `seed` (stage2Engine.ts): expose the engine's scenario id (the loader's file id) and the seed it was created with. Read-only fields.
- D3 Bug-report button «Баг» in the header: opens an inline panel — textarea «Что не так» (RU placeholder) + «Сохранить отчёт» + «Отмена». On save, build a plain-text file:
  ```
  scenario: <scenarioId>
  seed: <seed>
  tick: <tick>
  date: <dateText>
  hash: <hash>
  totalMoney: <totalMoney>
  speed: <speed>
  note:
  <user text, multiline, verbatim>
  ```
  Filename: `bugreport-<scenarioId>-seed<seed>-tick<tick>.txt`. Download via Blob + URL.createObjectURL + `<a download>` click; revoke the URL after. No network, no localStorage.
- D4 Styles: minimal additions to styles.css (panel + buttons), mobile-friendly touch targets.
- D5 ADR 41 in DECISIONS.md: owner request (2026-12-17 ~22:52), scope, restart-on-reseed decision, report file format.

## 4. Contracts
- No new deps (package.json / package-lock / vite.config untouched).
- No changes to src/core/*, src/sim/*, src/prototype/*, data/*, scripts/*, .github/*.
- `src/ui/{app.tsx, engine.ts, loader.ts, format.ts, main.tsx}` byte-identical. (shell.tsx, stage2App.tsx, stage2Engine.ts, styles.css ARE editable here.)
- No applyAction calls, no balances.set in src/ui (purity test owns this).
- The report file is display data only; no world mutation.

## 5. Allowed files (full paths)
- src/ui/stage2App.tsx (EDIT)
- src/ui/stage2Engine.ts (EDIT)
- src/ui/shell.tsx (EDIT only if needed for scenario-id plumbing; selector behavior unchanged)
- src/ui/styles.css (EDIT)
- tests/ui/stage2App.test.tsx (NEW or EDIT)
- tests/ui/stage2Engine.test.ts (EDIT)
- DECISIONS.md (EDIT, ADR 41)
- spec/ui-e2b.md (NEW, this spec verbatim)

## 6. Protected files
Everything not listed in §5, notably: src/core/*, src/sim/*, src/prototype/*, data/*, scripts/*, .github/*, tests/* except tests/ui/*, MECHANICS.md, STATE.md, review/*, package.json, package-lock.json, vite.config.ts, src/ui/{app.tsx, engine.ts, loader.ts, format.ts, main.tsx}, spec/ui-e2.md, all other specs.

## 7. Acceptance
- `npm run typecheck` → 0 errors.
- `npm test` → all green; report exact file/test counts; the diff must add ≥4 new tests (T1–T4 below). Assert the real matrix; record counts in ADR 41.
- `npm run verify` → `verify: OK, all 5 steps passed (stateHash: e330a76c, 7f18f2ed)` — UNCHANGED.
- Golden 6/6; pins unchanged (8c8787ad, 81f9b6c8, 6731213f, 6749a0b9, 5c308457, ba69e527, 9ac6efb1).
- `tests/layers.test.ts` + `tests/purity.test.ts` green WITHOUT edits.
- `npm run build` → green.
- Liveness (new tests, happy-dom):
  - T1 seed change: applying a new seed produces a fresh engine — same scenario, tick 0, speed x1; hash at tick 0 differs between two seeds; the old engine is disposed (no leaked loop — assert stop/dispose path).
  - T2 snapshot: exposes scenarioId + seed matching constructor args.
  - T3 bug report: given a snapshot and note «деньги утекли», the produced text contains the scenario/seed/tick/hash lines and the note verbatim; filename matches the pattern.
  - T4 invalid seed («abc», «»): no restart, RU hint shown.
- Determinism guard: re-applying the SAME seed yields a world identical to a fresh launch (hash at tick N equal).

## 8. Field
Coder: flash.
