# Spec licences — tradable tech licences: capacity slots (burn), paid issuance, resale chain, revocation cascade (TEC-06/08/09, Mile-3 part 4)

## 0. Dispatch protocol
- Base: 2c2d1beff2d6b3af5a5bd943bdf81f6c430d42d3 — local main AFTER the tech-ladder merge (architect fills this at dispatch).
- Branch `work/licences` from base. Commit this spec VERBATIM as `spec/licences.md` FIRST (message `Task: spec/licences.md`), then implement.
- Coder: flash (cell 0.1) DIRECTLY — no ping system, no test-pings, no GLM.
- On completion: stop-report (gates output verbatim, exact test counts, calibration numbers, new frozen hash, deviations), then STOP. NO merge, NO push, NO gen:state in the branch. Reviews are run by the architect after the stop-report.
- If any deviation from this spec is needed, STOP and report — do not improvise.
- BEFORE CODING: read spec/tech-ladder.md AND src/core/tech.ts on the base — this spec EXTENDS the tech register landed by tech-ladder. Where §3 sketches the merged API, the MERGED code wins; report any mismatch in the stop-report.

## 1. Goal (measurable)
Tech owners can hand out their technologies to other enterprises as PAID licences (no free grant), bounded by bought capacity slots (slot payment burns); licence holders can resell further, each link bounded by its own capacity; any issuer can revoke a licence, which cascades to all its descendants. New measurable channels: (a) new burn sink — money burned via capacity slot purchases > 0; (b) licence deal transfers between enterprises (ordinary postings, exact amounts); (c) licence register with exact tree observable in canonical state; (d) capacity invariant enforced (issuance beyond slots rejected, zero effect); (e) revocation cascade observable (descendants die, independent branches survive).

## 2. Canon and rulings (owner-confirmed)
- TEC-06 (§11.5): a licence is a tradable asset, sellable to others; the price to subsidiaries may be lower but need not; there is NO free grant.
- TEC-08 (§11.7): a technology has capacity (infrastructure) that grows from spending credits; the greater it is, the more can be applied inside the company and handed out to others; this prevents one owner from giving the technology to everybody.
- TEC-09 (§11.8): resale is allowed; each link is bounded by its own capacity.
- Owner ruling 2026-12-17 00:22: licences are sellable and revocable; the technology itself can ONLY be bought from the planet and can NEVER be sold — tech ownership transfer is FORBIDDEN (not in this spec, not later).
- Q22 ruling: capacity slot purchases BURN (owner: «вливания сгорают») — same sink class as TEC-05.
- Q4 ruling: resale is bounded by the capacity register; a slot is re-registered to the new holder, never duplicated.
- Q25 ruling: licences affect capacity, NOT the tech price curve — TEC-07 (price drift with active licences) is SUPERSEDED and NOT built.
- C6 ruling: a licence is NOT defined via holding/group membership; "price to subsidiaries may be lower" = the seller's price freedom (any price ≥ 1), no group concept needed.
- Architect conventions (this spec): capacity is per (enterprise, tech); one slot bounds one ACTIVE licence issued by that enterprise for that tech; issuance right = owning the tech OR holding ≥ 1 active licence of it; revocation is free and cascades over the licence tree.
- DEFERRED (documented, not built here): leasing with periodic payment as a contract kind (TEC-09 first half — needs a contract-kind extension, separate spec); tech effect on production/capabilities (TEC-10 — what bonuses modify is unnamed in canon, needs owner input); internal applications of capacity (slots currently bound to issued licences only — internal use arrives with the TEC-10 spec); planet-side licences (the planet is a special counterparty, C2, never issues/holds).

## 3. Context (current code on base)
- `src/core/tech.ts` (landed by tech-ladder): tech register on `world.techs`, `TechBuy`, price chain, tier status derived from planet `totalReceived`, canonical `techs` key after `planet`. READ the merged file for the exact world.techs shape, guard/error style, canonical encoding — this spec extends all three.
- `src/core/action.ts`: `Action` union + `applyAction` switch — `TechBuy` landed by tech-ladder; follow the same pattern for the three new actions.
- `src/core/policy.ts`: `decideBotActions` — the techBuy hook landed by tech-ladder; follow the same pattern for the licence hooks (emission order: existing hooks first, then capacity buy, then licence sell).
- `src/core/stage2.ts`: scenario validation, world creation, `stage2CanonicalState` — techs validation landed by tech-ladder; extend it with `slotPrice`.
- Ledger: `post(ledger, from, to, amount, reason)`; posting TO `mint` with a non-emission reason is legal (planet_buy/tech_buy precedent, ADR 36/37); `MINT_ACCOUNT_ID` auto-opened at world creation.
- `POSTING_REASONS` is a closed list of 9 in PROTECTED `src/core/ledger.ts` — licence payments REUSE `market_pay` (same stretch class; dedicated reasons are an owner-merge item, NOT this spec).

## 4. Design
- D1 Scenario: each `techs` entry gets optional `slotPrice: integer ≥ 1`. Absent → capacity/licences DISABLED for that tech (zero behavior change for every existing scenario, including stage2-techs). Present → enabled. Validation (RU, stage2 style): `slotPrice` < 1 → `stage2: сценарий "${scenario.id}": у технологии "${techId}" slotPrice должен быть ≥ 1`.
- D2 Per-tech runtime state (extends the tech-ladder per-tech state): `slots`: map enterpriseId → integer > 0 (bought capacity); `licences`: active licence records; `nextLicenceId`: integer ≥ 1 (monotone per tech, first id = 1).
- D3 Licence record `{ id, issuer, holder, parent }`: `parent` = `'own'` (the issuer owns the tech) or the id of the active licence the issuer held as issuance basis. Issuance right for tech T = the enterprise owns T (tech-ladder owners) OR holds ≥ 1 active licence of T. `usedSlots(E, T)` = number of active licences of T with `issuer === E`.
- D4 Actions (3 new in `applyAction`, guard names/error style EXACTLY as merged `TechBuy`):
  - `tech_capacity_buy { enterprise, tech, slots }` (slots ≥ 1): guards `unknown_tech` → `capacity_disabled` (tech has no slotPrice) → `invalid_slots` → `insufficient_funds` (cost = slots × slotPrice); success: `post(ent → MINT, cost, 'market_pay')` (BURN), `slots[ent] += slots`.
  - `tech_licence_sell { seller, buyer, tech, price }`: guards `unknown_tech` → `seller_no_right` → `no_free_grant` (price < 1) → `self_deal` (buyer === seller) → `capacity_disabled` → `capacity_full` (usedSlots(seller,T) ≥ slots(seller,T)) → `insufficient_funds` (buyer balance < price); success: `post(buyer → seller, price, 'market_pay')` (ordinary transfer), basis = `'own'` if seller owns T else the smallest-id active licence of T held by seller; create `{ id: nextLicenceId++, issuer: seller, holder: buyer, parent: basis }`.
  - `tech_licence_revoke { enterprise, tech, licenceId }`: guards `unknown_tech` → `unknown_licence` → `not_issuer` (action.enterprise ≠ licence.issuer); success: remove that licence AND all its descendants (transitive closure over `parent` among active licences of T); NO money movement.
- D5 Capacity invariant (MECHANICS): for every tech T and enterprise E: usedSlots(E,T) ≤ slots(E,T). Enforced at issuance; never violated by construction.
- D6 Bots (`decideBotActions`, deterministic): optional policy section `licence { capacityBuys: [{tech, slots}], licenceSells: [{tech, price, buyer}] }`. Per bot per tick: ≤ 1 capacity buy (first affordable entry in array order) and ≤ 1 licence sell (first entry passing all D4b guards in array order). Hooks run AFTER the existing techBuy hook. Absent section → zero change for all existing scenarios. NO bot rule for revocation (tested directly).
- D7 Canonical: per-tech value = tech-ladder `[techId, n, ownersSorted]` + conditional keys appended in fixed order: `slots` (sorted `[entId, count]` pairs, present iff ≥ 1 enterprise with slots > 0), `licences` (sorted by id: `[id, issuer, holder, parent]`, present iff ≥ 1 active licence), `nextLicenceId` (present iff > 0). Conditional presence keeps the stage2-techs pin BYTE-IDENTICAL — if that pin changes, STOP.
- D8 No RNG, no timers, no new systems; all transitions via the 3 actions; the planet never issues/holds licences (not an enterprise, C2).
- D9 Money conservation: burns follow the planet_buy/tech_buy class (mint may go negative; totalMoney === 0 holds); licence payments are ordinary enterprise↔enterprise postings.
- D10 Tech ownership is NEVER transferable (owner ruling): no action moves tech ownership; only the planet sells techs (tech-ladder).
- D11 No island/market restriction on licence deals (deferred, same as tech-ladder).
- D12 Docs: MECHANICS.md new `## Licences` (D3/D5 invariants, the 3 actions, burn class, TEC-07 superseded note); DECISIONS.md ADR 38 (licence register, market_pay stretch, deferred leasing/TEC-10/internal applications).

## 5. Scenario `data/scenarios/stage2-licences.json` (NEW)
Same island skeleton as stage2-techs.json (haven, goods ore/food, planet premiumBp 2000, ore bidStart 700 risePerUnit 1, food bidStart 100 risePerUnit 0):
- techs: `smelting { basePrice 50000, priceFloor 1000, openAtReceived 1000, slotPrice 5000 }`, `refining { basePrice 200000, priceFloor 2000, openAtReceived 3000, slotPrice 10000 }`.
- miner: stock 5000 ore, sellAbove 0 → sells all 5000 to the planet (received 5000 → both tiers open; smelting buyable, refining not — no third tier).
- buyer1: balance 300000; techBuy {fractionBp 5000} → buys smelting for 50000 (burn); licence { capacityBuys: [{smelting, 1}], licenceSells: [{smelting, price 20000, buyer: buyer2}] } → burns 5000 (1 slot), sells licence id 1 to buyer2 (buyer2 pays 20000); capacity now full → no further sells.
- buyer2: balance 300000; licence { capacityBuys: [{smelting, 1}], licenceSells: [{smelting, price 12000, buyer: buyer3}] } → burns 5000 (1 slot), resells licence id 2 (parent 1) to buyer3 (buyer3 pays 12000); capacity full → stops.
- buyer3: balance 300000, no policy.
- Expected end state: smelting n=1, owners [buyer1], slots {buyer1: 1, buyer2: 1}, active licences [id 1 (buyer1→buyer2, 'own'), id 2 (buyer2→buyer3, parent 1)], nextLicenceId 3; refining n=0, owners [], no conditional keys; burns {50000, 5000, 5000} total 60000; transfers {20000, 12000} total 32000.

## 6. Acceptance
- Gates: `npm run typecheck` exit 0; `npm test` all pass; `npm run verify` exit 0 — golden 6/6 UNCHANGED (e330a76c, 7f18f2ed, 9ac6efb1, 5c308457, ba69e527, 8c8787ad) + ALL pre-existing pins unchanged (geo-freight, planet-anchor incl. stage2-planet 81f9b6c8, tech-ladder pins — report verbatim).
- `tests/licence.test.ts` NEW (seed 42, patterns of tech.test.ts):
  - T1 pinned run stage2-licences, 1000 ticks: exactly 3 burn postings to mint with amounts {50000, 5000, 5000} (total 60000); exactly 2 licence transfer postings with amounts {20000, 12000} (total 32000); exact posting order recorded verbatim in the stop-report.
  - T2 final canonical techs EXACT: smelting `[smelting, 1, [buyer1], slots [[buyer1,1],[buyer2,1]], licences [[1,buyer1,buyer2,'own'],[2,buyer2,buyer3,1]], nextLicenceId 3]`; refining `[refining, 0, []]` with NO conditional keys.
  - T3 received(ore) final 5000 (planet still absorbs the miner's stock).
  - T4 double-run identical stateHash; new frozen pin stage2-licences recorded in licence.test.ts.
  - T5 direct applyAction guards (construct worlds/actions directly): unknown tech; seller without right; price 0 (no free grant); self deal; capacity_disabled (tech without slotPrice); capacity_full (second sell rejected, zero effect); insufficient buyer funds; revoke unknown id; revoke by non-issuer.
  - T6 revocation cascade (direct): build chain 'own'→id1→id2→id3 plus an independent id4 from another issuer; revoke id1 → id2 and id3 die, id4 survives; slots and nextLicenceId unchanged; no postings.
  - T7 stage2-techs pin BYTE-IDENTICAL (conditional canonical keys) — if it changed, STOP.
  - T8 zero rejected postings in the pinned run (guard failures leave no trace).
- STOP conditions: any golden hash change; any pre-existing pin change (esp. stage2-techs and planet pins); `src/core/ledger.ts` touched; any protected-file diff non-empty; 2 consecutive gate failures → stop and report.

## 7. Allowed / protected files
- ALLOWED: `spec/licences.md` (this file, verbatim), `src/core/licence.ts` (NEW — pure helpers: usedSlots, cascade, guards, apply functions; tech.ts may import it for the canonical parts), `src/core/tech.ts` (extend per-tech state + canonical value), `src/core/action.ts`, `src/core/policy.ts`, `src/core/stage2.ts`, `data/scenarios/stage2-licences.json` (NEW), `tests/licence.test.ts` (NEW), `MECHANICS.md` (## Licences), `DECISIONS.md` (ADR 38).
- PROTECTED (diff must be empty): all other `src/core/*` (incl. ledger.ts, planet.ts, freight.ts, market.ts, enterprise.ts, contracts.ts, geography.ts, sinks.ts, bots.ts, systems.ts, kernel.ts, islands.ts), `src/prototype/*`, `src/ui/*`, `data/rules/*`, all other scenarios, `.github/workflows/*`, `scripts/*`, all other tests, `package.json`, `tsconfig*`, `CONCEPT.md`, `STATE.md`, `spec/*` (except adding this file), `review/*`.
