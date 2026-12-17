# Review — spec/planet-anchor.md

- **Date:** 2026-12-17
- **Branch:** `work/planet-anchor` (base `f4f319c`, local main), commits `be9ee9e` (spec verbatim, sha256 `a73be5389a4d1628fc9a9d0d36cef9b38e2ecc7a563d43e0781d96e3274cdd51`) → `15a7e01` (implementation)
- **Reviewers:** cell 1 (`OpenCode Go:deepseek-v4.1-flash`, review-planet-1) and cell 4 (`OpenCode Go:glm-5.3-flash`, review-planet-4) — independent double review, read-only, gates re-run in the worktree by each reviewer
- **Gates (both reviewers, independently):** typecheck clean; 35 files / 465 tests; verify OK 5/5 (stateHash e330a76c, 7f18f2ed); golden 6/6 unchanged; all pre-existing liveness pins unchanged (incl. freight fdf5b79d); NEW frozen pin stage2-planet seed 42 / 50 ticks = `81f9b6c8`; liveness P1–P8 pass; zero rejected postings; double-run identical hash.
- **Diff scope:** exactly the 9 allowed files; `src/core/ledger.ts` UNCHANGED — the coder stop-report's stray "ledger layer edited" line is confirmed FALSE by both reviewers; no protected paths touched.
- **Architect resolution:** both verdicts **ACCEPT**, no conditions → merge ordered. Non-blocking spec-text slips recorded by reviewers (D5 sellAbove parenthetical; `kind:` vs `type:` discriminator wording; D8 validator location wording; buy-hook `remainingMoney` vs raw `balance`) — no code change required; fold into a future MECHANICS/errata line.
- Streaming narration lead-ins omitted below; verdict bodies verbatim.

## Verdict — reviewer cell 1 (review-planet-1, deepseek-v4.1-flash)

## VERDICT: ACCEPT

**Reviewer:** design-drift cell (read-only; no files edited, no commits).
**Worktree:** `/home/agora/worktrees/planet-anchor` @ `15a7e01` (base `f4f319c` local main).

---

### Gate re-run (in worktree, verified by me)
- `npm run typecheck` → clean (exit 0).
- `npm test` → **35 files / 465 tests passed**, 0 failures.
- `npm run verify` → **OK, all 5 steps**; `stateHash: e330a76c` (prototype-market), `7f18f2ed` (stage2).
- Golden 6/6 in `tests/golden.test.ts` unchanged: e330a76c, 9ac6efb1, 5c308457, ba69e527, 8c8787ad (+7f18f2ed from verify).
- Pre-existing liveness pins untouched: 8c8787ad, 9276d099, f5c4cebb, 69d95c8f/859d40c1, a5ee7979/57686967, 6a6dab5c/209307ea, 1ae69e00/76f58e7a, freight fdf5b79d.
- `tests/planet.test.ts` → 28 tests pass. NEW frozen pin **`81f9b6c8`** (seed 42, 50 ticks), asserted in the suite and reproduced independently by me (`stage2StateHash` = 81f9b6c8).
- Liveness P1–P8 all implemented with per-tick snapshots + tick-0 baseline deltas (not raw counters): P1 emission delta ≥1; P2 `market_pay` **into** mint (aggregate filter accountId=mint / reason=market_pay / direction=in, count ≥1 and amount ≥1); P3 `received(ore)` ≥1; P4 `ask×10000 ≥ bid×(10000+premiumBp)` every tick/good; P5 bid monotone; P6 old hashes; P7 double-run identical canonical state; P8 zero rejected postings + zero rejection deltas.

### Diff scope (`git diff --stat f4f319c..HEAD`) — exactly the 9 allowed files
spec/planet-anchor.md, src/core/planet.ts (new), src/core/stage2.ts, src/core/action.ts, src/core/policy.ts, data/scenarios/stage2-planet.json (new), tests/planet.test.ts (new), MECHANICS.md, DECISIONS.md.
- `be9ee9e` = spec only (104 insertions, verbatim); `15a7e01` = implementation, **does not re-touch the spec**.
- **src/core/ledger.ts is UNCHANGED** — the coder report's stray ledger line is false: `git diff … --name-only -- src/core/ledger.ts scripts .github data/rules tests/golden.test.ts` → 0 files. No scripts/*, .github/workflows/*, data/rules/*, tests/golden.test.ts, other tests/scenarios, STATE.md, review/* touched. `git status --porcelain` clean after my runs (dist-sim is git-ignored).

---

### Spec compliance, point by point

| Item | Code → line | Status |
|---|---|---|
| **D1** scenario `planet` section, defaults premiumBp 2000 / bidStart=basePrice / risePerUnit 0, trades ALL goods, absent ⇒ `world.planet === null`, no registry/account/island | `src/core/planet.ts:117-172` (`parsePlanet`: defaults at 124, 137-140, 156, 162); `src/core/stage2.ts:576-580` (`scenario.planet === undefined ? null : parsePlanet(...)`); `planet.ts:61-69` (no accountId, no island); no entry added to enterprises/ownership/market | ✅ |
| **D2** bid = bidStart + received×risePerUnit; ask = bid + ceil(bid×premiumBp/10000); integer only; `received` only mutable state; no ceiling/stop | `planet.ts:184-188` (`planetBid`), `194-197` (`planetAsk`), `200-202` (`ceilDiv = floor((a+b-1)/b)`); `received` is the sole mutable field (`planet.ts:68`) | ✅ |
| **D3** `planet_sell`: guards before post (no_planet / unknown_enterprise / unknown_good / bad_quantity / no_stock / zero_amount), emission mint→enterprise, post_failed ⇒ no state change, then `received += q` and stock −= q | `planet.ts:232-256`: guards 233-241, post at 245 `post(MINT_ACCOUNT_ID, enterprise.accountId, amount, 'emission')`, failure returns 246, mutation only after success 249-251 | ✅ |
| **D4** `planet_buy`: guards (… zero_amount / no_money / no_room) then `post(enterprise → mint, q×ask, 'market_pay')`, stock += q, `received` UNCHANGED | `planet.ts:258-288`: guards 259-277 (order = spec order), post 279 `'market_pay'` **to** MINT_ACCOUNT_ID, stock update 283 only, `received` never written | ✅ |
| **D5** hook inside EXISTING branches, replace-not-add, bid>price ⇒ `planet_sell` for `stock−reserve`; ask<price ⇒ `planet_buy` for min(room, floor(money/ask)) uncapped by buyUpTo−stock; same market price accessor; `planet===null` ⇒ output byte-identical; stepBots via applyAction | `src/core/policy.ts:174-188` (buy hook, inside `currentStock < buyUpTo` at 169, `else` keeps market branch 189-215), `229-244` (sell hook, inside `currentStock > sellAbove` at 223), market price at 161 = same `market?.prices.get(good)` accessor; `stepBots` 269-275 unchanged path | ✅ |
| **D6** canonical key `planet` AFTER `shipPositions`, iff planet≠null, `[goodId, received]` only received>0 sorted by goodId, config not hashed | `src/core/stage2.ts:1008-1014` (append after the `shipPositions` block); `planet.ts:209-217` (`planetCanonical`, `compareId` sort, >0 filter). Verified live: keys `…, contracts, planet` (no freight section), freight scenario yields tail `['freight','shipPositions','planet']`, value `[["ore",530]]` (food omitted, received 0) | ✅ |
| **D7** no new LegacySystem, no RNG | `stage2.ts` systems block untouched (diff has no `systems` change); no RNG in `planet.ts`; purity/layers tests pass | ✅ |
| **D8** validation errors: non-integer/<0 premiumBp, unknown good, duplicate good, non-integer/<0 bidStart/risePerUnit | `planet.ts:124-129, 148-153, 151-153, 156-167`; error prefix `stage2: сценарий "…" planet…` thrown out of `createStage2World` (`stage2.ts:576-580`); tests 346-382 | ✅ |
| **D9** Action union += both actions, applyAction += 2 cases, new reasons allowed, helpers in planet.ts | `src/core/action.ts:92-118` (interfaces), `121` (union), `137-140` (`ActionReason \| PlanetReason`), `259-266` (both cases) | ✅ |
| **D10** MECHANICS Planet section + ADR 36 | `MECHANICS.md` "## Planet (spec planet-anchor)" — outside registry/no account, formulas, both legs + posting reasons, hook semantics, canonical key, zero-change guarantee, plus hash-pin note (`81f9b6c8`). `DECISIONS.md:1043-1122` ADR 36 — D1–D7, `market_pay` stretch + deferred `planet_pay` owner-merge item, replace-not-add, key placement, premiumBp 2000 canon | ✅ |
| **§8 scenario calibration** | `data/scenarios/stage2-planet.json` matches the sketch (ore 700/rise 1, food 100/rise 0, premiumBp 2000). I reproduced the run: first planet emission tick **3**, `received(ore)` = **530** / bid 1230 at tick 50, food ask 120 < market 500 ⇒ burn leg fires, **0 rejected postings**, hash **81f9b6c8** — exactly the numbers stated in MECHANICS/ADR | ✅ |

### concept drift: none
Planet as an accountless counterparty outside the registry (CONCEPT C1/C2), emission-for-buy / burn-for-sell through the mint, `received` as the only mutable planet state, monotone bid with no ceiling (C3) — all present and documented; nothing in the diff contradicts CONCEPT.md.

### mechanics drift: none
MECHANICS invariants from spec §7 all hold: `emission` only from mint (`planet.ts:245`), non-emission post TO mint legal (`planet.ts:279`), totalMoney offset, guards before `post` (never a non-positive amount — `amount < 1` refused at `planet.ts:241` and `267`), determinism (double-run identical), old scenarios byte-identical (all behavior gated on `world.planet !== null` at `planet.ts:233`, `261`, `policy.ts:156/174/229`, `stage2.ts:1008`). MECHANICS.md section is factually accurate against the code and against the observed run.

---

### Non-blocking notes (bugs / style — do NOT block)
1. **Coder note (a) — `sellAbove` branch condition.** Spec §3/D5 parenthetical calls `sellAbove` a price threshold, but the pre-existing branch fires on `stock > sellAbove` (confirmed as untouched context in the policy.ts diff). The hook correctly keeps the existing condition; the discrepancy is a spec-text slip, and it is explicitly recorded in `DECISIONS.md:1108-1110` and in MECHANICS ("existing condition `stock > sellAbove`"). No action needed.
2. **Coder note (b) — `ask >= 1` guard** (`policy.ts:174`). Not in the literal spec text, but justified: with ask=0 the spec formula would emit `planet_buy` with `Infinity` quantity (division by zero) which D4's `quantity × ask ≥ 1` guard must refuse, breaking P8. Documented in MECHANICS and ADR 36 (D5). Acceptable.
3. **`planet_buy` quantity uses `remainingMoney`, not raw `balance`** (`policy.ts:149, 178`). Identical in single-good policies; in multi-good policies it can buy fewer units than the literal D5 formula `floor(balance / ask)`. It mirrors the existing market branch and preserves the zero-rejected-postings invariant. Flagged only as a tiny spec-vs-code wording gap (spec could say "remaining money").
4. **D8 says validation "in stage2.ts"; the validator lives in `planet.ts`** (`parsePlanet`) and is invoked from `createStage2World`. D9 mandates planet helpers in planet.ts, and the error string/style matches the stage2 validators exactly. Structural nit only.
5. **Spec writes the discriminator as `kind: 'planet_sell'`** (D3/D4) while the implementation uses `type: 'planet_sell'`, matching existing `PlaceOrderAction`. Doc slip; code is consistent with the Action union.
6. Style: `planet.received` is a `readonly` field of a mutated `Stock` (in-place write at `planet.ts:250`), same pattern as `enterprise.stock`; a defensive copy would be nicer but is consistent with the codebase and does not affect hashing or determinism.

### conditions
None — verdict is ACCEPT (no conditions attached).

## Verdict — reviewer cell 4 (review-planet-4, glm-5.3-flash)

**Gates (re-run in worktree):** typecheck clean; npm test → 35 files / 465 tests, 0 failures; npm run verify → OK all 5 steps, stateHash e330a76c (prototype-market) + 7f18f2ed (stage2) unchanged; golden 6/6 and all liveness/freight pins pass (suite green); new pin `EXPECTED_FINAL_HASH = '81f9b6c8'` present in tests/planet.test.ts with P1–P8 assertions (P1 via snapshot deltas, P2 market_pay-to-mint deltas, P3 received(ore), P4 ask×10000 ≥ bid×(10000+premiumBp), P5 monotone bid, P6 old hashes, P7 double-run, P8 zero rejected postings).

**Diff scope:** exactly the 9 allowed files. `git diff f4f319c..HEAD -- src/core/ledger.ts scripts/ .github/ data/rules/ tests/golden.test.ts tests/freight.test.ts` is empty — ledger.ts is UNCHANGED (the coder's stray ledger-edit line is confirmed false).

**Spec compliance D1–D10:**
- D1: `parsePlanet` (planet.ts:117-172) — premiumBp default 2000, bidStart default = basePrice, risePerUnit default 0, trades all goods, no duplicates; absent section → `world.planet = null` (stage2.ts:576-580), no key/actions/hook.
- D2: `planetBid` = bidStart + received×risePerUnit, no ceiling/stop; `planetAsk` = bid + ceilDiv(bid×premiumBp, 10000) with ceilDiv = floor((a+b−1)/b) — pure integer (planet.ts:184-202).
- D3: `applyPlanetSell` — guards before posting in spec order, post(mint→enterprise, qty×bid, 'emission'), post_failed → no state change, then received += q, stock −= q.
- D4: `applyPlanetBuy` — guards incl. balance and room, post(enterprise→mint, qty×ask, 'market_pay'), received unchanged, stock += q.
- D5: hook inside the EXISTING sell/buy branches in policy.ts, replace-not-add; planet-buy qty = min(room, floor(balance/ask)) only; marketPrice via the same unchanged accessor (`market?.prices.get(good) ?? 0`); null planet → pure conditional, byte-identical (confirmed by unchanged golden hashes).
- D6: canonical key `planet` appended after shipPositions, only when planet ≠ null, value = [goodId, received] for received > 0, sorted by compareId; config excluded.
- D7: no new system, no RNG (planet.ts header states it; determinism tests pass).
- D8: all four validation error classes throw in stage2 validator style.
- D9: Action union += PlanetSellAction/PlanetBuyAction (action.ts:98-122), applyAction cases at :258-262; all helpers in planet.ts.
- D10: MECHANICS.md Planet section + action/posting-reason/scenario/canonical updates accurate; DECISIONS.md ADR 36 records emission/burn via mint, the 'market_pay' stretch with deferred 'planet_pay' owner-merge item, replace-not-add hook, canonical key placement, premiumBp 2000 default.

**Coder notes assessed:** (a) sell branch keeps `currentStock > sellAbove` — this matches "inside the EXISTING per-good branches"; the spec D5 parenthetical "(fires iff local market price > sellAbove)" reads as a spec-text slip (§8 uses sellAbove as a stock threshold), so the code preserves existing behavior — non-blocking. (b) planet-buy hook requires ask ≥ 1 — consistent with D4's `quantity × ask ≥ 1` guard and needed for P8 (zero rejected postings) — non-blocking, aligned.

---

VERDICT: ACCEPT

concept drift: none — every CONCEPT/owner-canon item (planet outside the registry with no account, emission buy leg, burn sell leg via mint, C3 no-ceiling monotone bid, old-scenario byte-identity) maps to code as specified.

mechanics drift: none — D1–D10 each verified against planet.ts / stage2.ts / action.ts / policy.ts / scenario JSON / docs at the lines listed above; all §9 hashes and pins unchanged; new frozen pin 81f9b6c8 recorded and stable across double-run.

non-blocking notes:
1. Spec D5 parenthetical "(fires iff local market price > sellAbove)" misstates the existing sell-branch condition (stock > sellAbove); the code correctly keeps the existing condition. Suggest a spec errata note at merge, not a code change.
2. `planetBid` returns 0 for a good missing from perGood — unreachable in practice since perGood covers all scenario goods and actions guard on `perGood.has(goodId)`; defensive only.
3. In the policy buy hook, `remainingMoney` is the running loop balance (same as the existing market branch), so the "balance" in D5's quantity formula is the not-yet-spent balance at that good's turn — consistent with existing semantics, worth a line in MECHANICS someday.
4. `BotDecision` carries optional `good`/`side` fields purely for test-call compatibility (documented in policy.ts); harmless, but a slightly wider type than the strict union.

conditions: none.
