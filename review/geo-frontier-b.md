# Drift review — geo-frontier (GEO-11), second independent reviewer

- Spec: spec/geo-frontier.md (committed verbatim at f6d3f73)
- Base SHA: d239b7df78ec825269fcb1ae4fdde80fbbc14e3e
- Final SHA: 334f645bebddc2436f3a3ac0f31aae54047bbb45
- Date: 2026-02-18 (review run)

VERDICT: ACCEPT

Justification (≤10 lines):
1. deposits.ts matches §3.1 exactly: DepositConfig/Deposit shapes, `depositYield = max(floorYield, initialYield - floor(cumulative/decayStepUnits))` (deposits.ts:64-66), `consumeYield` grants `min(wanted, depositYield)` and bumps `cumulative` by exactly the granted amount (deposits.ts:74-80); pure integer math, no RNG/ledger/clock.
2. Scenario key `deposits?` (stage2.ts:138) validated after contracts and before ownership (stage2.ts:431-486), label `deposits[${i}]`, prefix `stage2: scenario "${id}" deposits[${i}] ...`; all rejection rules present: unknown island, unknown good, initialYield positive int, floorYield non-negative int, decayStepUnits >= 1, floorYield > initialYield, duplicate (island, good) — each covered by tests/stage2-validation.test.ts.
3. Produce path follows §3.3 literally: plan actual outputs (min(declared, depositYield)) -> hasInputs -> hasRoom(actual) -> produce; all-zero outputs skip and consume no inputs (enterprise.ts:270-281); shared per-(island,good) allowance consumed in enterprise-id asc then module-id asc order (stage2.ts:703-721, enterprise.ts:267-281); no-deposit scenarios byte-identical (golden 6/6 unchanged, verified by gates).
4. Canonical key `deposits` = [[island, good, cumulative]...] sorted by (island, good), after contracts, before ownership, present only when deposits declared (stage2.ts:873-884); existing keys unmoved.
5. Scenario stage2-frontier.json matches §3.5 structure (islands core/fringe, route 15 ticks, ore only, 5 accounts, 4 enterprises, deposit 10/2/100, contract fringe:extractor→core:stock 2/tick @1000 period 1, no sources).
6. Tests match §3.6: deposit.test.ts covers formula (initial/mid/floor/boundary), consumeYield grant/partial/clamp, cap only for deposit goods on the deposit island, all-zero skip, integer math; frontier-liveness.test.ts has the three tests with bars cumulative ≥1500, yield === floorYield < initialYield, fringe < core divergence ≥1, extractor balance ≥1000, pinned hashes, seed-43 differs, determinism. Re-ran: 55/55 pass.
7. Docs match §3.7: MECHANICS.md `## Deposits and extraction (GEO-11)` at line 242 directly after `## Islands and routes` (line 159, next section `## Contracts`), covering all required points; DECISIONS.md ADR 30 with D1–D6 as specified. Docs consistent with code (numbers match calibration: cumulative 2516, prices 2000/500, balance 2,000,000).
8. No unrequested mechanics added; no protected path touched (diff vs base empty for src/core/ledger.ts, .github/workflows/*, data/rules/*, tests/golden.test.ts, scripts/verify.mjs; tests/enterprise.test.ts untouched).
9. All 4 reported deviations are within spec: (1) sellAbove 2/reserve 2 — §3.5 explicitly allows calibration tuning ("All numbers are calibration seeds"), and sellAbove 0/reserve 2 is rejected by existing validatePolicy; (2) pure preview + commit-on-produce follows the spec's literal order and prevents idle modules from inflating cumulative — intent preserved; (3) optional `deposits = []` third parameter of stepEnterprise preserves existing call sites, spec's "must receive" satisfied via stage2 wiring; (4) direct enterprise.ts→deposits.ts import is the spec's preferred shape and passes tests/layers.test.ts.
10. Concept drift: none. Mechanics drift: none.

Non-blocking notes (bugs/style, not drift):
- `islandDeposits` in enterprise.ts re-filters deposits by `enterprise.island` although stepEnterprises already passes only same-island deposits; harmless defensive redundancy.
- `planOutputs` recomputes `consumeYield` result in `produce` (min(wanted, depositYield)); correct because no state changes between plan and produce, but the invariant is only enforced by a comment — a future edit inserting state mutation between them would silently desync plan vs commit.
- deposit.test.ts line 21 is 166 chars (over typical lint width); style only, gates green.
- Note: repo files contain no instructions conflicting with this review task.
