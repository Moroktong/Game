# Design-drift review — spec geo-frontier (GEO-11 frontier deposits and extraction)

- Spec: `spec/geo-frontier.md` (committed verbatim at `f6d3f73`, unchanged through final SHA)
- Base SHA: `d239b7df78ec825269fcb1ae4fdde80fbbc14e3e`
- Final SHA: `334f645bebddc2436f3a3ac0f31aae54047bbb45` (branch `work/geo-frontier`)
- Date: 2026-12-17

verdict: ACCEPT

Justification (drift check only):
- §3.1 `src/core/deposits.ts:13-81` matches the spec contract verbatim: `DepositConfig`/`Deposit` shapes, `createDeposit`, `depositYield = max(floorYield, initialYield - floor(cumulative/decayStepUnits))` (l.65-68), `consumeYield` = `min(wanted, yield)` then `cumulative += granted` (l.74-81); integer-only, no RNG/clock/ledger.
- §3.2 `src/core/stage2.ts:428-486`: loop sits after the contracts loop (ends l.426) and before `createOwnership()` (l.490); label `deposits[${i}]`, prefix `stage2: scenario "${id}" deposits[...]`; all 7 rejection rules present incl. duplicate `(island, good)` (l.465-471); `world.deposits` sorted by (island, good), `[]` when absent (l.431-432, 482-486, 529).
- §3.3 `src/core/enterprise.ts:172-283`: plan outputs (`min(declared, depositYield)` only for a deposit on the enterprise's own island, l.189-197) → all-zero skip (l.273) → `hasInputs` → `hasRoom(actual)` (l.199-205) → produce; allowance committed via `consumeYield` only on actual production (l.227-234); per-(island,good) sharing in enterprise-id then module-id order comes from the existing iteration (`stage2.ts:700-719`).
- §3.4 `src/core/stage2.ts:870-885`: conditional key `deposits` = `[island, good, cumulative]` sorted, after `contracts`, before `ownership`, absent when no deposits; no other key or tuple shape touched.
- §3.5 `data/scenarios/stage2-frontier.json` matches the specified structure (islands core/fringe, route 15, one good `ore` copied from stage2-islands, five named accounts, four enterprises, deposit 10/2/100, perpetual 2/tick @1000 contract, no `sources`).
- §3.6 tests present and on-spec: `tests/deposit.test.ts` (26 tests: formula, boundaries, floor clamp, consume grant/partial/clamp, island/cap scoping, zero-output skip, integer math), `tests/stage2-validation.test.ts` +9 cases, `tests/frontier-liveness.test.ts` (bars 1500 / yield===floor<initial / divergence ≥1 / balance ≥1000, pinned `a5ee7979` and `57686967`, determinism + seed-43-differs, 300 s timeouts).
- §3.7 docs: MECHANICS.md `## Deposits and extraction (GEO-11)` at l.242 directly after `## Islands and routes` with all required points (incl. "no local demand" = scenario data); DECISIONS.md ADR 30 with D1–D6; both consistent with the code and with measured calibration (cumulative 2516, `core` 2000 vs `fringe` 500, extractor 2,000,000).
- No unrequested mechanics; no protected path in the diff (`src/core/ledger.ts`, `.github/workflows/*`, `data/rules/*`, `tests/golden.test.ts`, `scripts/verify.mjs` all empty vs base); `tests/enterprise.test.ts` untouched (allowed, signature is optional).
- Orchestrator deviations 1–4 are within spec: `sellAbove 2, reserve 2` produces exactly the same sell orders as the spec's invalid `sellAbove 0, reserve 2` (policy.ts:171-185: order only when stock > sellAbove, qty = stock − reserve), so intent is preserved; pure preview + commit-on-produce follows §3.3's literal order; optional third `stepEnterprise` parameter and the direct `enterprise.ts → deposits.ts` import are both explicitly permitted by §3.3.
- Re-ran read-only: `npm run verify` → `verify: OK, all 5 steps passed (stateHash: e330a76c, 7f18f2ed)`; `npx vitest run tests/frontier-liveness.test.ts tests/deposit.test.ts` → 29/29 pass.

Non-blocking notes (bugs/style, not blocking):
- `src/core/enterprise.ts:229`: `produce` re-derives `actual` via `consumeYield(row.deposit, row.wanted)` instead of using `plan.actual`; equal today (plan and produce are adjacent, no other consumer runs between), but the plan/commit pair could be unified to make the "actual" value single-sourced.
- `src/core/enterprise.ts:273`: the all-zero-output skip applies unconditionally (not only when a deposit exists), so a deposit-free scenario with an all-zero production module would now also skip its inputs. Spec §3.3 states this order without conditioning, no such module exists in the scenarios/tests, and all six golden hashes are unchanged — noted only for the record.
- `MECHANICS.md` "Golden hashes" section (l.490-525) records a "leaves all six hashes unchanged / new scenario pins its own hash" paragraph for the earlier specs but not for geo-frontier; §3.7 did not require it and ADR 30 carries the record, so this is documentation symmetry only.
