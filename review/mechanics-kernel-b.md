# Review: mechanics-kernel — Reviewer B (blind)

- Spec (blind reformulation): /home/agora/specs/mechanics-kernel.b.md (sha256 4a13cf22720a082b6f0d35fb44232126195a307464c91e78eb649428b40b3caf)
- Branch: work/mechanics-kernel
- Base SHA: e4218a97650257f0928b77867ebbd57f7f515ffe
- Final SHA: 463de1b088bd0f0f30410e1dbe8fe73b32a8daef
- Reviewer: cell 4, OpenCode Go:glm-5.3-flash (blind: spec reformulation + SHAs only, no gate report)
- Date: 2026-12-17
- Verdict: ACCEPT

---

File list matches the §H allowlist; no §I protected paths appear. Now let me read the actual diff. The diff looks consistent so far. Let me read the omitted middle section of the spec (§C–F) and check the doc diffs. Now let me read the new source files and the stage2.ts diff in full. Coverage matches §L. Now running all acceptance gates. All checks complete. Here is my review verdict.

---

**VERDICT: ACCEPT**

## Gate results (run by me in /home/agora/worktrees/mechanics-kernel, HEAD = 463de1b088bd0f0f30410e1dbe8fe73b32a8daef, tree clean)

1. `npm run typecheck` → exit 0.
2. `npm test` → exit 0; **22 files / 285 tests, all passed, 0 skipped/focused** (grep for `.skip/.only/.todo` across tests/ and src/: none); duration 28.2 s (≤ 300 s budget).
3. `npm run build` → exit 0 (vite build succeeded).
4. `npm run verify` → `verify: OK, all 5 steps passed (stateHash: e330a76c, 7f18f2ed)`.
5. `npx vitest run tests/golden.test.ts` → 6/6 with exact hashes: e330a76c, 7f18f2ed, 9ac6efb1, 5c308457, ba69e527, 8c8787ad (verified via verbose reporter test names).
6. `npx vitest run tests/liveness.test.ts` → green (1/1); diff of liveness.test.ts is wiring-only (import + `stepBots` call removal + comment); `EXPECTED_FINAL_HASH 8c8787ad` and all L1–L9/S1–S4 thresholds untouched.
7. `git diff --name-only e4218a9..463de1b` → 14 files, all within §H allowlist (incl. `spec/mechanics-kernel.md`, permitted as the committed assignment text). **Zero protected paths**: no ledger.ts, no .github/workflows, no data/rules, no data/scenarios, no golden/determinism/invariants/purity/layers tests, no CONCEPT.md.

## Findings

1. **Allowed-files compliance** — PASS. Changed set = §H create/modify list exactly; STATE.md correctly not touched on the branch (§K.8 regenerates it on main after merge).
2. **Registry (§C/§E)** — PASS. `DEFAULT_SYSTEMS` in stage2.ts has exact ids/order `bots, world, enterprises, contracts, market, sinks`; `stepStage2` = `runSystems(world, world.systems ?? DEFAULT_SYSTEMS)`, signature unchanged; `stage2CanonicalState` has zero diff (flags/systems transient, kernel.test.ts:333 asserts it).
3. **Bots rewiring (§F)** — PASS. `stepBots` stays a LegacySystem (per-enterprise decide/apply interleaving preserved → hashes unchanged, proven by golden). Repo-wide grep: `stepBots` appears in src only in policy.ts:195 (definition) and stage2.ts:48,337 (registry); in tests only policy.test.ts:9,231,243,253 (unit tests of the definition kept). cli.ts, bench.ts, helpers/sim.ts, and the four test files rewired to a single `stepStage2` per tick; all five test diffs are wiring-only (no assertion/threshold/hash edits).
4. **mechanicRng (§C)** — PASS. Pinned derivation `createRng(parseInt(fnv1a(\`${seed}|${tick}|${mechanicId}\`), 16) >>> 0)` implemented verbatim (systems.ts:88); non-empty/no-`|` validation; never touches `world.rng` (kernel tests :251–291).
5. **Flags (§C/§E)** — PASS. `KNOWN_FLAGS` empty; `validateFlags` throws on unknown key / non-boolean; `createStage2World` stores transient `world.flags` (absent → `{}`); unknown flag → createStage2World throws (kernel.test.ts:303).
6. **Islands (§D/§E)** — PASS. `islands.ts` matches the contract (DEFAULT_ISLAND='', `:` separator, `/^[a-z0-9][a-z0-9-]*$/`, validateAccountIds throws on empty/`|`/duplicates); loader opens accounts under effective ids, translates enterprise `accountId` (the only scenario account reference in stage2.ts — grep confirmed), fail-loud on unknown reference; regression test asserts data/scenarios/stage2.json ids byte-identical and no `:` in opened ids.
7. **systems.ts import rule (§C)** — PASS. `import type { Stage2World } from './stage2'` — type-only, no runtime cycle.
8. **MECHANICS.md/DECISIONS.md (§J)** — PASS. Tick order updated (bots = registry system #1, relative order otherwise unchanged); mechanics-kernel section documents registry, decide/apply, mechanicRng, flags, islands, transient fields, and future parallelism as documented-not-implemented.
9. **Test coverage (§L)** — PASS. tests/kernel.test.ts (25 tests) covers every required item: registry ids/order, runSystems legacy order, decide purity (deep-equal before/after), intents applied in order, default apply = sequential applyAction, mechanicRng determinism/isolation, flags throw paths, islands identity/prefix/validation/loader-two-island-fixture (sum(balances)=0)/byte-identical regression.

## Non-blocking notes (bugs/style, not drift)

- Default registry wraps each step in an arrow function (`step: (world) => { stepBots(world); }`) instead of the spec pseudocode's direct references (`step: stepBots`) — semantically identical, cosmetic.
- `validateFlags` treats `null` like absent (returns `{}`); spec only mentions "absent" — harmless superset.
- `isDecidingSystem` discriminates via `'decide' in system`; a LegacySystem carrying a stray `decide` property would be misclassified — theoretical, no such system exists.
- `runSystems` applies intents via `applyAction` without checking the returned result (rejected intents are silently counted by the ledger) — documented in the code comment and consistent with existing applyAction semantics.

No behavior drift beyond the spec's stated goal was found; the "nothing changed" oracle (six golden hashes byte-exact, suite green with wiring-only diffs, liveness values intact) holds under my own re-run.
