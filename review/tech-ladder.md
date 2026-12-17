# Review: spec/tech-ladder.md (Spec C)

- Date: 2026-12-17
- Base SHA: eb0ed29f240a6b73d6dd4a6c1903548fa584a888 (main)
- Branch: work/tech-ladder, final SHA 232b44e
- Commits: afc65d9 (spec verbatim, sha256 e44e7445637064848f8b954baeb63d1889ced8cab89239b22365a9472bbced7b) + 232b44e (implementation)
- Reviewers: drift reviewer cell 1 (deepseek-v4.1-flash) and cell 4 (glm-5.3-flash), independent, both re-ran gates in /home/agora/worktrees/tech-ladder

## Verdict: ACCEPT (unanimous, both reviewers)

## Independent verification (both reviewers agree)

- `git diff --name-only eb0ed29..232b44e` = exactly the §6 allowed list (9 files): spec/tech-ladder.md, src/core/stage2.ts, src/core/tech.ts (new), src/core/action.ts, src/core/policy.ts, data/scenarios/stage2-techs.json (new), tests/tech.test.ts (new), MECHANICS.md, DECISIONS.md. Diff stat +1473/−12 (reviewer 1; orchestrator's +1361/−12 counts the same diff minus the 112-line spec file — counting discrepancy only, file lists identical).
- All §7 protected paths untouched: src/core/ledger.ts, planet.ts, bots.ts, kernel.ts, data/rules/*, .github/workflows/*, scripts/*, other scenarios/tests, package.json, STATE.md, review/*. No pre-existing test file in the diff, so all pre-existing pins are byte-identical by construction.
- Spec committed verbatim as the first commit (afc65d9), sha256 e44e7445…ced7b matches dispatch.
- Gates re-run on branch @ 232b44e: `npm run typecheck` clean; `npm test` 36 files / 492 tests passed; `npm run verify` → `verify: OK, all 5 steps passed (stateHash: e330a76c, 7f18f2ed)`; golden 6/6 with all pre-existing pins unchanged (5c308457, ba69e527, 8c8787ad, 81f9b6c8, 9ac6efb1, …). New pin stage2-techs seed42/1000t = 6731213f recorded in tests/tech.test.ts and asserted by T6/T7.

## Concept drift: none (both reviewers)

- TEC-01/02 lifecycle: planet opens tier k, tier k−1 becomes buyable in space; `isTechBuyable` = tier k opened AND tier k+1 exists and is opened; last tier never buyable (src/core/tech.ts, derived from totalReceived; no stored tier state, no RNG, no new system — D3/D9 honoured).
- TEC-03 price curve: basePrice, each next purchase 30% cheaper, iterative `max(priceFloor, trunc(price×7000/10000))`; buyer n+1 pays price(n) (techPrice/buyTech; unit curve test 50000→35000→24500→17150→12005→8403, iterative-trunc case 234→163).
- TEC-05 + owner ruling 17.12 00:22: payment burns to mint via `post(enterprise → MINT_ACCOUNT_ID, 'market_pay')`; never sellable, no sell action anywhere in the diff.
- PLN-04: development metric = cumulative planet-received over all goods.
- Sink measurability: T2 asserts exactly two postings (50000 then 35000, burn sum 85000).

## Mechanics drift: none (both reviewers)

- MECHANICS.md `## Technologies` and DECISIONS.md ADR 37 match the code point for point: scenario section `techs` + strict parseTechs validation with the exact RU strings from D2; D4 price chain; D5 `TechBuyAction` + `applyAction` case `'tech_buy'` + guard order (unknown_tech → not_buyable → already_owned → insufficient_funds, all before the posting, refusal mutates nothing); burn posting `'market_pay'` with deferred `'tech_pay'` note; D6 ownership registry rows [techId, n, ownersSorted] sorted by id; D7 policy hook techBuy (≤1 tech_buy per bot per tick, first buyable tier in scenario order, budget `trunc(balance×fractionBp/10000)` as guard only); D8 canonical `techs` key after `planet`, conditional presence, config not hashed; documented deferral list (island restriction, TEC-04/TEC-10 production effect, licences, TEC-07 superseded by Q25, infinite techs, engine-agnostic presentation).
- Liveness T1–T8 all present and passing, incl. T6 double-run determinism, T7 pin 6731213f, T8 old-scenario pins (8c8787ad, 81f9b6c8, 9ac6efb1).

## Reported deviations — all judged acceptable implementation seams (both reviewers)

1. `TechWorld` narrow structural type instead of `Stage2World` in §5 signatures — mirrors the PlanetWorld precedent; Stage2World structurally satisfies it; no semantic change.
2. Extra `tech.no_techs` / `tech.unknown_enterprise` guards ahead of the D5 guard list — same ordering precedent as planet.ts; the spec's four guards keep their stated relative order; additive.
3. `ActionWorld.techs?` optional seam and `BotDecision.quantity?` — required for compatibility with existing BotWorld / tests/policy.test.ts accessors; documented in code; no behaviour change.
4. `techBuy.fractionBp` validation in validatePolicy (integer 1..10000) — enforces exactly D7; hardening, not new semantics.
5. Buyers' policies carry `"goods": []` — BotPolicy.goods is a required field; the empty list is precisely D12's "no other policy fields".
6. Calibration: ore market price at 640 (not the 500 floor) when the miner sells on tick 3, purchases on tick 4 — only the spec's parenthetical estimate ("floor reached ~tick 3") was off; all binding D12 numbers and §8 acceptance numbers hold; reported, not improvised.
7. Two extra parseTechs messages (empty/non-string id; `openAtReceived` integer ≥ 1) — both directly enforce D1's declared field constraints; additive validation.
8. Dotted reason literals (`tech.not_buyable` vs spec's `tech_not_buyable`) — repo convention, explicitly allowed by §5; documented in MECHANICS/ADR.

## Non-blocking notes (for future specs, no action required now)

- policy.ts tech budget is computed from the full balance, not remainingMoney, and the tech action is appended after goods actions; if market settlement ever precedes the tech posting within a tick, a same-tick goods+tech combination could price off stale money. No risk in this scenario (T5: zero rejected postings). Worth a note for future specs.
- policy.ts calls `balance(world.ledger, enterprise.accountId)` unconditionally inside decideBotActions; buyTech guards with `ledger.accounts.has` — parity would be nice.
- techPrice recomputes the whole chain per call (O(n) per decision) — irrelevant at scenario scale; could cache per-counter value later.
- parseTechs does not reject an empty `techs: []` section — harmless (no tiers, no purchases) but an empty ladder would still add a `techs: []` canonical key.
- ADR 37 additionally lists a "technology UI/CLI presentation" deferral not named in spec §10 — additive documentation, not drift.

## Decision

ACCEPT. Merge work/tech-ladder into main per ADR 33 (review file first, merge --no-ff, gen:state separate commit, gates on main, no push).
