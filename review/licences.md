# Review: spec/licences.md (Spec D)

- Date: 2026-12-17
- Base SHA: 2c2d1beff2d6b3af5a5bd943bdf81f6c430d42d3 (main)
- Branch: work/licences, final SHA 4eb736658508d8956f72c87b97672e5dc4841e13
- Commits: 9d07aca (spec verbatim, sha256 d2a39c82a2ae60bd929f1237d601d220e4ea7a6627cbb98aef4d85425a269a08) + 4eb7366 (implementation, 10 files +2061/−12)
- Reviewers: drift reviewer cell 1 (deepseek-v4.1-flash) and cell 4 (glm-5.3-flash), independent, both re-ran gates in /home/agora/worktrees/licences

## Verdict: ACCEPT (unanimous, both reviewers)

## Independent verification (both reviewers agree)

- Diff 2c2d1bef..4eb7366 = exactly the 10 allowed files: spec/licences.md, src/core/licence.ts (new +476), src/core/tech.ts, src/core/action.ts, src/core/policy.ts, src/core/stage2.ts, data/scenarios/stage2-licences.json (new), tests/licence.test.ts (new, 15 tests), MECHANICS.md, DECISIONS.md. Protected diff = 0 (ledger/planet/kernel, data/rules, scripts, .github, package.json, tsconfig, STATE.md, review/*, all other tests/scenarios). Spec committed verbatim first (9d07aca), sha256 d2a39c82… matches dispatch.
- Gates re-run on branch @ 4eb7366: typecheck exit 0; npm test 37 files / 507 tests passed; verify 5/5, stateHash e330a76c / 7f18f2ed; golden 6/6 unchanged (e330a76c, 7f18f2ed, 9ac6efb1, 5c308457, ba69e527, 8c8787ad); pins stage2-techs 6731213f and stage2-planet 81f9b6c8 byte-identical; NEW pin stage2-licences seed42/1000t = 6749a0b9 (tests/licence.test.ts:50, T4 double-run identical).
- §5 end state reproduced by both reviewers from the run: burns {50000, 5000, 5000} = 60000 to mint (3 postings), licence transfers {20000, 12000} = 32000 (2 postings), received(ore) = 5000, rejected postings = 0, totalMoney = 0; canonical techs exactly [['refining',0,[]],['smelting',1,['buyer1'],{slots:[['buyer1',1],['buyer2',1]],licences:[[1,'buyer1','buyer2','own'],[2,'buyer2','buyer3',1]],nextLicenceId:3}]]; refining plain triple, no conditional keys.

## Concept drift: none (both reviewers)

- TEC-06 paid issuance only: `licence.no_free_grant` guard rejects price < 1 (licence.ts:319–324); policy validation mirrors it (policy.ts:219).
- TEC-08 capacity from spending: slot purchase burns slots×slotPrice to mint via post(ent → mint, 'market_pay') (licence.ts:270–274).
- TEC-09 resale chain bounded by own capacity: basis = 'own' or smallest-id active licence held; new licence per link; `capacity_full` checks seller's usedSlots vs slots (licence.ts:324, 354–370).
- Revocation cascade: transitive closure over `parent`, free, no money movement (licence.ts:179–207, 428–441).
- Tech ownership never transferable: no licence path touches state.owners/purchases; only buyTech adds owners (tech.ts:299–305).
- Planet never issues/holds licences: no planet reference in licence.ts (D8). No RNG, no timers.
- Q25/TEC-07 superseded: techPrice untouched, never reads licence register.

## Mechanics drift: none (both reviewers)

- MECHANICS `## Licences` and DECISIONS ADR 38 match the code line-for-line: D1 slotPrice optional validated ≥ 1 (tech.ts:176–181); D2 state maps; D3 record/basis/usedSlots (licence.ts:111–172); D4 three actions dispatched in applyAction (action.ts:357–363) with guard order mirroring merged buyTech (no_techs → unknown_enterprise → unknown_tech → … → post_failed) and D4b sub-orders exact (sell: seller_no_right → no_free_grant → self_deal → capacity_disabled → capacity_full → insufficient_funds; revoke: unknown_licence → not_issuer); D5 invariant by construction; D6 hook after techBuy, ≤1 buy + ≤1 sell per bot per tick, absent section = zero change (policy.ts:376–410); D7 conditional keys in fixed order slots/licences/nextLicenceId, plain triple otherwise (licence.ts:440–475); D9 burn class vs ordinary transfer; D10/D11 hold; D12 docs present and consistent.
- T1–T8 all present and passing, incl. T4 double-run determinism, new pin 6749a0b9, T8 zero rejected postings over 1000 ticks.

## Reported deviations — judgments (both reviewers)

1. capacityBuys = desired total capacity (buy N − slots), not per-tick repeat — JUSTIFIED: per-tick reading makes §5/§6 unreachable (buyer1 would burn 5000/tick forever, capacity_full never fires); target reading reproduces the pinned end state exactly. Reasoning documented in ADR 38 / MECHANICS.
2. Guard order unknown_enterprise after no_techs + defensive post_failed — JUSTIFIED: spec D4 mandates "guard names/error style EXACTLY as merged TechBuy", which itself prepends these guards (tech.ts:277–303); relative order of the listed licence guards preserved.
3. Policy hooks emit only guard-passing actions — NOT A DEVIATION: D6 literally says "first entry passing all D4b guards"; checkCapacityBuy/checkLicenceSell implement exactly that; guarantees T8 zero rejections.
4. Canonical conditional keys as 4th array element {slots, licences, nextLicenceId} — NOT A DEVIATION: D7 verbatim; only reading satisfying both "conditional keys appended" and T2's exact expectation; stage2-techs triple byte-identical.
5. nextLicenceId = next id to assign, absent until first issuance — NOT A DEVIATION: D7 "present iff > 0"; yields 3 after ids 1,2 exactly as §5/T2.
6. validatePolicy optional 4th param techIds — JUSTIFIED: additive, all pre-existing 3-arg call sites compile; stage2 passes scenario tech ids (stage2.ts:429); protected files untouched.
7. Posting reason market_pay for capacity burns and licence payments — NOT A DEVIATION: D4 prescribes 'market_pay' literally for both; POSTING_REASONS closed and protected; dedicated reasons deferred to owner-merge per ADR 38.
8. STATE.md not regenerated — NOT A DEVIATION: §0 forbids gen:state in the branch; STATE.md diff empty as required.

## Non-blocking notes (no action required now)

- Doc nit: ADR 38 / MECHANICS calibration ticks are 1-based (1/3/4/5) while the journal `tick` field is 0-based (0/3/4). Cosmetic.
- `tech_capacity_buy` has no ownership/right guard — buyer1 buys smelting capacity on tick 0 before owning the tech; matches D4's guard list exactly (intended).
- `licence.unknown_enterprise` reused for both unknown seller and unknown buyer — consistent with merged TechBuy style.
- `resolveRevoke` scans the whole licence list, last-match-wins — harmless (ids unique by construction); a find-style early exit would be cleaner.
- `checkCapacityBuy`/`checkLicenceSell` duplicate resolve logic that `apply*` re-runs — acceptable; a shared resolve-and-apply path would remove duplication later.
- Calibration `console.log('CAL …')` lines left in tests/licence.test.ts:146–147 — fine as calibration output; consider removing after freeze.
- Between-hook note: licence-sell guard runs at decision-collection time; a same-tick earlier action changing balances could still get the action rejected at apply time. T8 (zero rejections over 1000 ticks) shows it does not occur in the pinned scenario. Worth a line in future specs if licence hooks combine with other same-tick money actions.
- No public/UI/STATE surface reads the licence register yet — out of scope here; the UI mile (spec ui-e1) will surface it.

## Decision

ACCEPT. Merge work/licences into main per ADR 33 (review file first, merge --no-ff, gen:state separate commit, gates on main, no push).
