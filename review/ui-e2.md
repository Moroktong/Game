# Review ui-e2 — player actions, schematic map, determinism panel, speed upgrade (double review)

- Spec: spec/ui-e2.md @ 032973f, sha256 1601243f0b4021bb09754e3c5bea12c18d855ba536807ef16155137128677bf3 (verbatim; spec diff 032973f..033fe5e = 0 bytes)
- Base 1b3eeb3 (= tag archive/pre-sync-2026-12-17, same tree as main ee23ea4d) → final 033fe5eccbbe208abf37900dc3761ef174069271 (branch work/ui-e2)
- Double review: two independent reviewers (DeepSeek Flash + GLM-5.3-Flash); both re-ran all gates in the worktree and read the full diff + the coder's detail report.
- Verdict: **ACCEPT** (both; no conditions)

## Gates (re-run by both reviewers, all green)
- `npm run typecheck` — exit 0.
- `npm test` — Test Files 45 passed (45), Tests 556 passed (556); 41 pre-existing test files byte-identical; +34 new tests (refusal 3, map 7, determinism 10, actions 14).
- `npm run verify` — `verify: OK, all 5 steps passed (stateHash: e330a76c, 7f18f2ed)`.
- `npm run build` — exit 0 (59 modules).
- layers/purity/golden + core files byte-identical to base; pins unchanged: 8c8787ad, 81f9b6c8, 6731213f, 6749a0b9, 5c308457, ba69e527, 9ac6efb1.

## Diff scope
Exactly the §5 allowlist (13 files, +2463/−24): spec/ui-e2.md, DECISIONS.md (ADR 40), NEW src/ui/{actions.tsx, determinism.tsx, map.tsx, refusal.ts}, EDIT src/ui/{stage2App.tsx, stage2Engine.ts, styles.css}, NEW tests/ui/{actions, determinism, map, refusal} tests. Protected diff = 0 (src/core, src/prototype, src/sim, scripts, .github, data, index.html, vite.config.ts, package.json, package-lock.json, tsconfig.json, MECHANICS.md, STATE.md, review/*, other tests/specs; src/ui/{app,engine,shell,main,loader,format} byte-identical). No new deps.

## Concept drift: none
- §14.3 single action entry: all 8 forms submit via engine.act → applyAction (src/ui/stage2Engine.ts:579 — the sole applyAction call site in src/ui).
- §14.9 adapter-only realtime + immutable snapshots + commands; rAF lives only in the adapter loop and the determinism chunked replay; core untouched.
- §14.2 determinism: replayHash chunked (≤500) equals runStage2 hash — asserted at 40 ticks AND across a chunk boundary (525 ticks); panel disabled after playerActed with honest RU hint; cap tick 2000; playerActed flips only on accepted actions, not refusals.
- §4 speeds: ui-e1 presets (пауза/x1/x10/x100) kept + spec-mandated slider 0..1000 (integer clamp).
- §5 integer cents: money inputs in cents with «копейки» hints; integer-shape-only client validation; all money movement in core postings.

## Mechanics drift: none
- MECHANICS.md 0-diff; no `balances.set` in src/ui (purity green, unedited).
- Refusal RU map covers ALL core refusal literals: 43/43 keys = 14 base ActionReason + 9 planet.* + 7 tech.* + 13 licence.*; the completeness test is REAL (reads src/core/{planet,tech,licence}.ts from disk, extracts dotted literals, asserts both directions, unknown literal passes through).
- Action forms map 1:1 to the 8 Action union members with exact core field names; result line «Принято» / «Отказ: <RU> (<literal>)».

## Spec compliance (both reviewers, item → code → line)
- D1 engine: act/setSpeed(number)/fastForwardTo + snapshot playerActed/fastForwardTarget; fast-forward via pure batch ≤600/frame, restores previous speed.
- D2 ActionsPanel: 8 forms, dropdowns from snapshot, RU hints; tab «Действия».
- D3 refusal.ts: REFUSAL_MESSAGES 43 keys + refusalMessage passthrough.
- D4 map.tsx: pure renderMapGeometry (sorted ids, circle 800×600 r240), routes/deposits/ships/planet badge, ≤4 CSS color vars, no RNG; «Карта» tab hidden iff geography null.
- D5 determinism panel: seed/tick/full hash, chunked replay with progress, honest match/mismatch.
- D6 speed controls: presets + slider + «шаг»; MAX_TICKS_PER_FRAME unchanged (600).
- D7 no new deps; D8 ADR 40 in DECISIONS.md; D9 read-only UI except engine.act; D10 tab order with «Планета и техи» kept (see deviations).
- T1–T5 all implemented and green (8 happy paths on a real inline world with balance/posting/registry assertions + 3 refusal paths via the form; grep completeness; map geometry + tab visibility; replay equality + playerActed semantics; pure fastForwardBatch exact-tick/no-overshoot).

## Coder's documented deviations 1–7 — all judged non-drift (both reviewers)
1. Tab label «Планета и техи» instead of the D10 sketch: protected tests/ui/shell.test.tsx asserts the merged ui-e1 label; merged code wins per spec §0. Correct resolution.
2. Additive Stage2Engine.getScenario() + Stage2Snapshot.deposits beyond §4: forced by protected shell.tsx (no scenario prop) and D4 deposit markers; no existing test affected.
3. DeterminismPanel takes {scenario, state} instead of engine: only those are needed; avoids unused-prop TS error.
4. fastForwardTo ignores invalid targets (void per contract): UI disables + inline hints.
5. Client validation checks integer shape only; range errors go to core so the Russian refusal renders (per D2/T1 and §14.3 core-owns-semantics).
6. T5 tests the exported pure fastForwardBatch, not rAF timing — exactly §7.
7. Map planet badge/deposits/ships from snapshot fields; no coordinate additions.

## Safety
No new deps; no fetch/network in src/ui; single applyAction call site; determinism guards real (chunked == sequential across the boundary; different seed differs; refusal completeness grepped at runtime).

## Non-blocking notes (backlog, not drift)
- Async determinism replay can honestly mismatch if the engine advances mid-check (documented in ADR 40; future refinement: pause engine during check).
- Up to 500 synchronous steps per rAF frame in the replay can drop frames on large scenarios (perf only, spec-permitted).
- pick() silently falls back to the first option when a selected id disappears from a fresh snapshot; getScenario() called per render (style).
- Spec D2 typo «tech_licence_capacity_buy» vs Action type `tech_capacity_buy` — coder followed the Action union (authoritative per §1a); no action needed.

## Verdict
ACCEPT — merge work/ui-e2 into main (--no-ff). No conditions.
