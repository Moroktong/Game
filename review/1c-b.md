# Review 1c-b — blind compliance audit of branch work/1c

VERDICT: ACCEPT

- Brief: `/home/agora/specs/1c.b.md`, sha256 `5eaf757a9a8c1ed541c34e36d3274bceb02aa1435dbd60d6831f9b26e34c2e44` (verified with `sha256sum`, matches the hash supplied with the task).
- Base SHA (main): `c67e9bbfcee4cfe9a01bfa66b5d81ddc3d1d8282`
- Final SHA (work/1c): `01cef89a0b4f5c8e74550cca87f580a2c2b4da5f` — `git rev-parse HEAD` in `/home/agora/worktrees/1c` returned exactly this; working tree clean except the pre-existing untracked `review/1c.md` (not mine, not part of the branch diff).

## 1. Gate re-runs (all executed by me in the worktree)

1. `npm run typecheck` — **PASS**, exit 0. Raw tail:
   ```
   > game@0.1.0 typecheck
   > tsc --noEmit
   ```
2. `npm test` — **PASS**, exit 0. Raw summary:
   ```
   Test Files  20 passed (20)
        Tests  251 passed (251)
   Start at  12:23:27
   Duration  123.54s (transform 5.67s, setup 0ms, collect 66.65s, tests 191.04s, environment 27ms, prepare 23.22s)
   real	2m 6.08s
   test_exit=0
   ```
   20 test files = 18 pre-existing + `tests/metrics.test.ts` (13 tests) + `tests/liveness.test.ts` (1 test, 65312 ms). Measured wall time 2m 6.08s ≈ 126 s < 240 s. Cross-check: `npm run verify` ran the same suite twice internally at 176.8 s and 181.5 s, also < 240 s.
3. `npm run build` — **PASS**, exit 0. Raw tail:
   ```
   dist/assets/index-BPWC7dPm.js   30.00 kB │ gzip:  11.57 kB
   ✓ built in 981ms
   ```
4. `npm run verify` — **PASS**, exit 0, 5/5 steps. Raw output (two consecutive runs):
   ```
   [1/5] typecheck ... ok (7.3s)
   [2/5] test ... ok (176.8s)
   [3/5] build ... ok (8.7s)
   [4/5] sim prototype-market ... ok (5.7s)
   [5/5] sim stage2 ... ok (5.5s)
   step                        result  duration  stateHash
   [1/5] typecheck             ok      7.3s      -
   [2/5] test                  ok      176.8s    -
   [3/5] build                 ok      14.3s     -
   [4/5] sim prototype-market  ok      10.1s     e330a76c
   [5/5] sim stage2            ok      9.9s      7f18f2ed
   verify: OK, all 5 steps passed (stateHash: e330a76c, 7f18f2ed)
   ```
   Second run: `[2/5] test ... ok (181.5s)`, same hashes, `verify: OK, all 5 steps passed`.
5. `npm run sim -- --seed 42 --ticks 1000 --scenario stage2-live` — **PASS**. Raw output line:
   ```
   --- stage2-live ---
   stateHash: 124af1af
   ```
   Matches the required `124af1af`.

## 2. Diff scope

`git diff --name-only c67e9bbfcee4cfe9a01bfa66b5d81ddc3d1d8282..HEAD` returned exactly:

```
DECISIONS.md
MECHANICS.md
spec/1c.md
src/core/metrics.ts
tests/liveness.test.ts
tests/metrics.test.ts
```

`git diff --stat` tail: `6 files changed, 571 insertions(+)` — additions only, no deletions, no modifications to existing lines.

- Protected paths (`src/core/ledger.ts`, `.github/workflows/*`, `data/rules/*`): **untouched**. PASS.
- `vitest.config.ts`: does not exist, not added. PASS.
- `src/sim`: untouched. PASS.
- New dependencies: none (`package.json`, `package-lock.json` not in diff). PASS.
- Provenance guard: `src/sim/economicMetrics.ts` absent from tree and diff; `src/sim/cli.ts` untouched; nothing in the diff derives from the archived orphan draft. PASS.
- `STATE.md` correctly absent from the branch. PASS.

## 3. Acceptance criteria vs. code

- `src/core/metrics.ts` (79 lines, new): pure functions `hhi`, `atOrAboveShare`, `maxGrowthRatio`, `marketActiveShareFromAggregates`; no RNG, no I/O, no mutation; `grep -rn "core/metrics" src/` returns nothing — no production code imports it, only the two new test files. Observation layer confirmed.
- `tests/metrics.test.ts` (115 lines, new): 13 synthetic unit tests over the four functions, including the length-mismatch `Error`, empty-series zeros, and a read-only check that `marketActiveShareFromAggregates` leaves `ledger.aggregates`/`ledger.postings` unchanged.
- `tests/liveness.test.ts` (196 lines, new): one test stepping `stage2-live` seed 42 for 1000 ticks with `stepBots(world); stepStage2(world)` — the same order as `src/sim/cli.ts:130-131` — sampling only copies (`new Map(world.market.prices)`, `new Map(ledger.balances)`, counter read) after each tick, so sampling cannot influence `stage2StateHash`. Constants `LIVE_SEED=42`, `TICKS=1000`, `WARMUP=100`, `REJECT_GRACE_TICKS=50`, `EXPECTED_FINAL_HASH='124af1af'`, `EXPECTED_PARTS_CAP=10000`, `PARTS_CAP_FRACTION=0.8`.
  - S1 sum of ALL balances == 0 on every sampled tick (tests/liveness.test.ts:104-110) — PASS.
  - S2 every non-mint balance >= 0 on every sampled tick (:112-120) — PASS.
  - S3 rejectedPostings delta == 0 for every tick t > 50 (:122-126) — PASS.
  - S4 `stage2StateHash(world) === '124af1af'` (:128-129) — PASS (same function the CLI prints).
  - L1 `market_pay >= 200` (:138-139), L2 `contract_pay >= 50` (:141-142), L3 terminated >= 1, L4 `tax >= 600` / `upkeep >= 25000` / `energy_pay >= 24500`, L5 `marketActiveShareFromAggregates(ledger, WARMUP, TICKS) >= 0.05`, L6 post-warmup share of ticks with parts price >= 0.8 × cap >= 0.5, L7 `hhiFinal <= 1.25 × hhiWarmupEnd` plus >= 1 strict decrease between consecutive post-warmup samples, L8 `maxGrowthRatio` over player-kind accounts (ids sorted once, same deterministic order for both arrays) < 10, L9 active contracts >= 45 — all asserted, all green in the run above. PASS.
  - Parts cap read from the loaded `GoodConfig` at runtime and asserted equal to 10000 (:77-83). PASS.
  - `ore`/`metal`: no price-movement assertion; explanatory comment present at the L6 block ("они клирингуются контрактами — рыночных сделок по ним нет, цена статична"). PASS.
  - No thresholds beyond the table are asserted (the only extra assertion is the brief-mandated parts-cap equality). PASS.
- `MECHANICS.md`: new `## Metrics` section at lines 224-241, immediately after `## Scenario contracts` (line 217) and before `## Invariants` (line 243). States: pure observations, never part of canonical state, sampling cannot influence a hash, definitions of all four functions, thresholds live in `tests/liveness.test.ts` NOT in CI workflows, `ore`/`metal` carry no price-movement assertion, no CLI surface added (report layer deferred). PASS.
- `DECISIONS.md`: ADR-22 "North-star liveness metrics for stage2-live" at lines 373-409, directly after ADR-21 (line 347). Contains: the metric set and its location; two-tier threshold policy (pinned S1–S4; L1–L3 continuing 1b thresholds, L4 at half the observed baseline, L5–L9 new); thresholds in tests, never in `ci.yml`; strictly observational; the orphan-draft note (`/home/agora/drafts/orphan-metrics-20261216/`, out of scope). PASS.

## 4. Findings (non-blocking)

1. **Brief item 4 is only partially verifiable as written.** The brief says `npm run verify` must show "exactly these baselines: e330a76c, 7f18f2ed, 9ac6efb1, 5c308457, ba69e527", but `scripts/verify.mjs` (untouched by this branch, identical to main) defines 5 steps and pins only two hashes: `e330a76c` (prototype-market, seed 42, 10000 ticks) and `7f18f2ed` (stage2, seed 42, 0 ticks). Its output therefore can never contain five stateHashes. Of the five listed baselines I reproduced four by direct sim runs: `e330a76c`, `7f18f2ed` (via verify), and:
   ```
   --- stage2 ---        stateHash: 9ac6efb1   (seed 42, 1000 ticks)
   --- stage2-bots ---   stateHash: 5c308457   (seed 42, 1000 ticks)
   ```
   `ba69e527` I could not reproduce. Combos tried (all seed 42 unless noted): base 0/1000/10000 → 92f86652 / 6ab70b93 / e7c4095b; prototype-market 0/1000/10000 → f78dcaee / 43ed48aa / e330a76c; stage2 0/1000 → 7f18f2ed / 9ac6efb1; stage2-bots 0/1000 → 164e10b3 / 5c308457; stage2-live 0/1000 → 104c095b / 124af1af; stage2-live seed 1, 1000 → 00a9dbdd. The remaining plausible combo (stage2-live, 10000 ticks) was attempted twice and the sandbox stopped both long-running jobs before completion. This is a brief/reality mismatch, not branch drift: the branch adds no sim or verify code, and every hash I could check matches, so no baseline could have moved.
2. Style: `tests/liveness.test.ts` computes the L6 share inline (`partsPrices.filter(...).length / partsPrices.length`) instead of calling the exported `atOrAboveShare`, which is unit-tested in `tests/metrics.test.ts` but unused by the liveness test. Same semantics; cosmetic only.
3. Environment note: `file_grep` returned no matches on this sandbox for patterns that verifiably exist in the repo files; I verified doc content by direct reads instead. Repo-side impact: none.

## 5. Verdict

Every acceptance item that is checkable holds: all five gates green with the required counts, durations and hashes; the diff touches exactly the six permitted files; the metric module is purely observational and imported by nothing outside tests; the liveness test pins exactly S1–S4 and L1–L9 with the brief's constants and calibrations; both documentation changes are present and correctly placed; the provenance guard is clean. The single open point (baseline `ba69e527`) is a discrepancy in the brief's description of `npm run verify`, not in the branch, and cannot block acceptance.

VERDICT: ACCEPT
