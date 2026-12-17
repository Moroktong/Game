# Review: mechanics-kernel — Reviewer A (canonical)

- Spec: spec/mechanics-kernel.md (with R1 addendum), branch work/mechanics-kernel
- Base SHA: e4218a97650257f0928b77867ebbd57f7f515ffe
- Final SHA: 463de1b088bd0f0f30410e1dbe8fe73b32a8daef
- Reviewer: cell 1, OpenCode Go:deepseek-v4.1-flash (canonical spec + orchestrator gate report)
- Date: 2026-12-17
- Verdict: ACCEPT

---

I'll start by verifying the worktree state and the commit chain, then re-run all gates.

VERDICT: ACCEPT

**concept drift:** none. CONCEPT.md is zero-diff (§5), and the diff adds no game mechanics, no new posting reasons, no canonical-state change, no threads/parallelism — it is infrastructure only, exactly the kernel described in spec/mechanics-kernel.md §1/§3.

**mechanics drift:** none. MECHANICS.md §Tick order and the new §Mechanics kernel match the code exactly: default registry ids/order `bots → world → enterprises → contracts → market → sinks` (`src/core/stage2.ts:329-367`), `stepStage2` = `runSystems(world, world.systems ?? DEFAULT_SYSTEMS)` (`src/core/stage2.ts:391-394`), `mechanicRng` pinned derivation `createRng(parseInt(fnv1a(\`${seed}|${tick}|${mechanicId}\`),16) >>> 0)` (`src/core/systems.ts:83`), `KNOWN_FLAGS = []` + `validateFlags` (`src/core/systems.ts:93-114`), islands additive with `DEFAULT_ISLAND = ''` (`src/core/islands.ts:14-57`), transient `world.flags` / `world.systems` excluded from `stage2CanonicalState` (explicit field enumeration, `src/core/stage2.ts:466-497`). Tick semantics preserved byte-for-byte: at base `stepBots(world)` ran *before* the tick increment inside `stepStage2`; now bots is registry system #1 *before* the `world` system, so bots still see tick T and world.rng/postings/hashes are identical — proven by 6/6 EXACT golden hashes.

**Conditions:** none (not CONDITIONAL).

## Numbered findings

1. **No drift found (info).** Every changed file is inside the spec §4 allowlist as amended by R1: `DECISIONS.md, MECHANICS.md, spec/mechanics-kernel.md, src/core/islands.ts, src/core/stage2.ts, src/core/systems.ts, src/sim/bench.ts, src/sim/cli.ts, tests/helpers/sim.ts, tests/kernel.test.ts, tests/liveness.test.ts, tests/policy.test.ts, tests/report-aggregates.test.ts, tests/stage2-live.test.ts` (14 files). STATE.md untouched, which matches §7.8 (regen on main after merge via `npm run gen:state`).
2. **Protected paths zero-diff (info, §5 verified).** `git diff --stat base..HEAD -- src/core/ledger.ts .github/workflows data/rules data/scenarios tests/golden.test.ts tests/determinism.test.ts tests/invariants.test.ts tests/purity.test.ts tests/layers.test.ts CONCEPT.md` → empty. `data/scenarios/*.json` byte-identical; aggregates key constraint (`|` forbidden) untouched.
3. **tests/liveness.test.ts is wiring-only (info, R1 §5 protected-by-value verified).** Full diff = 3 hunks: header comment, removal of `import { stepBots }` (:18 base), removal of the `stepBots(world);` call before `stepStage2(world)` (:91 base → :90 HEAD). `EXPECTED_FINAL_HASH = '8c8787ad'` (line 33 HEAD / 34 base), all L1–L9/S1–S4 thresholds and every assertion unchanged.
4. **R1 wiring exactly as ruled (info).** Removed `stepBots` import+call in `tests/helpers/sim.ts`, `tests/stage2-live.test.ts:399`, `tests/report-aggregates.test.ts:228`, `tests/liveness.test.ts:90`; `tests/policy.test.ts` removed it only from the three stage2 loops (`runBots` :266-269, 500-tick loop :286-289, 10000-tick loop :299-302) and kept the two direct unit tests of the definition at :243/:253 intact.
5. **Grep rule satisfied (info, §3.4).** Repo-wide `stepBots` at HEAD: `src/core/policy.ts:195` (definition), `src/core/stage2.ts:8,48,337` (comment/import/registry call), `tests/policy.test.ts:9,231,243,253` only. All other hits are historical prose in specs/reviews/DECISIONS/ARCHITECTURE/legacy docs.
6. **Non-blocking (style/robustness, tests/kernel.test.ts:317-331).** The non-boolean-flag test pushes a probe name into the exported `KNOWN_FLAGS` (cast to mutable) and pops it in a `finally`. It works (final assertion checks the set is empty again) and kernel.test.ts is the only file touching `KNOWN_FLAGS`, but it is brittle under test concurrency or import-order changes. No production code is affected. Not a condition.
7. **Non-blocking (spec §3.1 snippet vs code, src/core/systems.ts:14-17).** §3.1 sketch shows `import type { Action } from './action'` / `import type { Rng } from './rng'`; implementation imports runtime values `applyAction` and `createRng` — required to implement the mandated default-apply and pinned derivation. The rule that actually matters (§3.1: "`systems.ts` must not import from `stage2.ts` at runtime — type-only") holds: `import type { Stage2World }` only, no runtime cycle (`action.ts` imports ledger/enterprise/market/contracts/type-only world), `tests/layers.test.ts` green.
8. **Non-blocking (spec §3.3 wording, src/core/stage2.ts:333-338).** Spec writes `{ id: 'bots', step: stepBots }`; code wraps it in an arrow (`step: (world) => { stepBots(world); }`) because `stepBots` returns `number` while `LegacySystem.step` returns `void`. Behaviorally identical (return value was always discarded by `src/sim/*`).
9. **Non-blocking (observation, tests/stage2.test.ts + tests/sinks.test.ts).** These files were not in the R1 wiring list and still call `stepStage2` directly; they now implicitly run the bots system. No behavior change in practice: their scenarios declare no `policy` (`grep policy tests/stage2.test.ts tests/sinks.test.ts` → none), so `stepBots` is a no-op with no rng/postings consumed. Suite green.
10. **Non-blocking (docs).** `DECISIONS.md:419` (ADR 23) still says runners do "`stepBots` + `stepStage2` per tick"; ADR 25 explicitly supersedes that sentence (`DECISIONS.md:490-496`). `ARCHITECTURE.md:70` mentions `stepBots` only as a description of `policy.ts`; ARCHITECTURE.md is outside the allowlist and correctly untouched.
11. **Declared deviations all benign (judged on final code).** (a) misrouted flash coder stopped early, files completed+reviewed by GLM: final tree is consistent, typechecks, 6/6 golden exact, 285 tests green — no residue. (b) `KNOWN_FLAGS` probe push/pop: see finding 6, test-only, no production impact. (c) `src/core/stage2.ts:7` header comment path `legacy/docs/mechanics/stage2-core.md`: that file exists; comment-only change.
12. **No canonical-state / rng / posting-reason drift (info).** `src/core/ledger.ts`, `src/core/aggregates.ts`, `src/core/action.ts`, `src/core/policy.ts` have zero diff; `stage2CanonicalState` fields unchanged (§3.3 FROZEN respected); `world.flags` and `world.systems` are transient and never hashed.

## Gate results I observed (re-run myself in /home/agora/worktrees/mechanics-kernel, tree clean at 463de1b088bd0f0f30410e1dbe8fe73b32a8daef, base e4218a97650257f0928b77867ebbd57f7f515ffe; main still at e4218a9)

1. `npm run typecheck` → **exit 0**, 6.4 s, no output.
2. `npm test` → **exit 0**, 27.4 s wall (≤ 300 s), **Test Files 22 passed (22)**, **Tests 285 passed (285)**, 0 skipped/focused. Per-file highlights: kernel.test.ts 25/70 ms, golden.test.ts 6/1960 ms, liveness.test.ts 1/970 ms, stage2-live.test.ts 13/2172 ms, invariants.test.ts 6/963 ms, policy.test.ts 20/801 ms, sinks.test.ts 13/652 ms, stage2.test.ts 16/47 ms.
3. `npm run build` → **exit 0**, 9.6 s (vite 796 ms, 17 modules).
4. `npm run verify` → **exit 0**, 59.5 s: `[1/5] typecheck ok 9.8s; [2/5] test ok 28.9s; [3/5] build ok 8.0s; [4/5] sim prototype-market ok 6.8s e330a76c; [5/5] sim stage2 ok 5.1s 7f18f2ed` → **`verify: OK, all 5 steps passed (stateHash: e330a76c, 7f18f2ed)`**.
5. `npx vitest run tests/golden.test.ts --reporter=verbose` → **exit 0**, 6/6 EXACT: prototype-market 10000т = `e330a76c`, stage2 0т = `7f18f2ed`, stage2 1000т = `9ac6efb1`, stage2-bots 1000т = `5c308457`, stage2-bots 10000т = `ba69e527`, stage2-live 1000т = `8c8787ad`.
6. `npx vitest run tests/liveness.test.ts` → **exit 0**, 1/1 green (S1–S4, L1–L9), `EXPECTED_FINAL_HASH = '8c8787ad'`.
7. Commit chain confirmed: `e056770` (spec verbatim) → `37a51d6` ("spec-fix R1: wiring allowlist for stepBots call sites", spec only, +14/−7) → `463de1b` (implementation, 14 files). Worktree clean before and after my run; nothing merged, nothing pushed.

**Summary: the intent of spec/mechanics-kernel.md (with R1) is implemented, behavior-preserving, oracle-clean (6/6 golden exact, liveness protected-by-value intact, 22 files / 285 tests green, verify 5/5). ACCEPT.**
