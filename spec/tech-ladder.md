# Spec tech-ladder — first technologies: planet tech ladder, burn purchases, 0.7^n price curve (TEC-01/02/03/05, Mile-3 part 3)

## 0. Dispatch protocol
- Base: eb0ed29f240a6b73d6dd4a6c1903548fa584a888 — local main AFTER the planet-anchor merge (filled by architect at dispatch).
- Branch `work/tech-ladder` from base. Commit this spec VERBATIM as `spec/tech-ladder.md` FIRST (message `Task: spec/tech-ladder.md`), then implement.
- Coder: flash (cell 0.1) DIRECTLY — owner directive 17.12 16:05: the priority-coder ping system is DROPPED (coders 4/5/6 turned out to be an older, weaker model); no test-pings; GLM not needed for this spec.
- On completion: stop-report (gates output verbatim, exact test counts, calibration numbers, new frozen hash, deviations), then STOP. NO merge, NO push, NO gen:state in the branch. Reviews are run by the architect after the stop-report.
- If any deviation from this spec is needed, STOP and report — do not improvise.

## 1. Goal (measurable)
The planet becomes the sole source of technologies. It opens tech tiers as it develops (accumulated received volume); a tier becomes buyable in space only when the planet has opened the NEXT tier (obsolete at planet). Enterprises buy techs from the planet; the payment BURNS (posting to mint — same class as planet_buy). The price of a tech starts at an astronomical basePrice and each next purchase of that tech is 30% cheaper down to a floor. New measurable sink channel: money burned via tech purchases > 0; exact price chain observable; lifecycle gate observable (no purchase before the next tier opens).

## 2. Canon and rulings (owner-confirmed)
- TEC-01 (§11.1): a technology is first opened at the planet for itself; when it becomes obsolete there, it can be bought in space.
- TEC-02 / owner Q3 answer: obsolescence = the planet opened the next tier of that technology (not a timer).
- TEC-03 (§11.2): first purchase astronomical, each next 30% cheaper along a curve, until everyone can afford it. Owner Q12/Q25 ruling: n = accumulated PURCHASES per technology (monotone, deterministic, decoupled from licence lifecycle); price floor = this spec.
- TEC-05 / owner C1 ruling: payment for a technology burns (leaves circulation). Implementation class: posting to `mint` (planet_buy precedent, ADR 36).
- Owner ruling 2026-12-17 00:22: a technology can ONLY be bought from the planet and can NEVER be sold.
- PLN-04: the planet opens technologies as it develops. Development metric (architect convention, this spec): cumulative received volume in units, summed over all goods (`totalReceived`).
- DEFERRED (documented, not built here): tech effect on production/capabilities (TEC-04/TEC-10 — what bonuses modify is unnamed in canon; needs owner input); licences (TEC-06/08/09 — sellable + revocable per owner ruling, separate spec); TEC-07 price drift with active licences is SUPERSEDED by the Q25 ruling (licences affect capacity, not price); infinite techs (TEC-04, owner confirm #5 pending) — engine stays agnostic: the scenario may list any number of tiers.

## 3. Context (current code on base)
- `src/core/action.ts`: `Action` union + `applyAction` switch — planet-anchor (spec/planet-anchor.md) added `PlanetSell`/`PlanetBuy` there; follow the same pattern for `TechBuy`.
- `src/core/planet.ts` (landed by planet-anchor): planet state on `world.planet` — per-good `received` stock, bid/ask helpers. READ spec/planet-anchor.md on the base for the exact API before coding; re-verify field names against the merged code.
- `src/core/policy.ts`: `decideBotActions` — planet-anchor added a planet hook; follow the same pattern for the techBuy hook.
- `src/core/stage2.ts`: scenario validation, world creation, `stage2CanonicalState` — conditional keys in order `deposits` → `ownership` → `freight` + `shipPositions` → `planet` (planet-anchor). New `techs` key goes AFTER `planet`.
- Ledger: `post(ledger, from, to, amount, reason)`; posting TO `mint` with a non-emission reason is legal (planet_buy precedent); `MINT_ACCOUNT_ID` auto-opened at world creation.
- `POSTING_REASONS` is a closed list of 9 in PROTECTED `src/core/ledger.ts` — tech purchase REUSES `market_pay` (same stretch class as planet_buy; ADR 36 flagged the deferred dedicated reason). A dedicated `tech_pay` reason is an owner-merge item, NOT this spec.

## 4. Design
- D1 Scenario section `techs` (world-level, sibling of `planet`): array of tiers in planet-opening order:
  `techs: [{ id: string; basePrice: integer ≥ 1; priceFloor: integer, 1 ≤ priceFloor ≤ basePrice; openAtReceived: integer ≥ 1 }]`
  Thresholds MUST strictly increase down the array. Section present → `world.techs` initialized; absent → `world.techs === undefined`, zero behavior change for all existing scenarios.
- D2 VALIDATION (stage2, Russian error strings, style of existing validate errors):
  - techs section present but planet section absent → `stage2: сценарий "${scenario.id}" содержит секцию techs без секции planet`;
  - duplicate tech id → `stage2: сценарий "${scenario.id}" содержит повторение идентификатора технологии "${techId}"`;
  - non-increasing thresholds → `stage2: сценарий "${scenario.id}": порог открытия технологии "${techId}" должен быть больше предыдущего`;
  - basePrice < 1 or priceFloor out of range → `stage2: сценарий "${scenario.id}": у технологии "${techId}" basePrice должен быть ≥ 1, а priceFloor — от 1 до basePrice`.
- D3 Tier status is a PURE DERIVED function (no stored transition, no new system, no RNG):
  `totalReceived(world) = sum over goods of world.planet received units (0 if no planet)`;
  tier k (1-based array order) is OPENED iff `totalReceived ≥ openAtReceived[k]`;
  tier k is BUYABLE in space iff tier k is opened AND tier k+1 EXISTS and is opened (TEC-01/02: buyable only once obsolete at the planet). The last tier can be opened but is never buyable (no successor).
- D4 Price curve (integer, deterministic, per tech):
  `price(0) = basePrice`; after each successful purchase `price = max(priceFloor, trunc(prevPrice × 7000 / 10000))` (30% cheaper, iterative trunc — same trunc discipline as market deltas).
  Cost charged to buyer n+1 = `price(n)` (first buyer pays basePrice, second pays trunc(base×0.7), …). `n` = per-tech purchase counter, monotone, never reset.
- D5 Action `TechBuyAction { type: 'tech_buy'; enterprise: string; tech: string }` — added to the Action union; `applyAction` case `'tech_buy'` → helper in NEW `src/core/tech.ts`. Guards in order: tech exists (`unknown_tech`), buyable (`tech_not_buyable`), enterprise does not already own it (`tech_already_owned`), balance ≥ cost (`insufficient_funds`). On success: `post(enterprise.accountId → MINT_ACCOUNT_ID, cost, 'market_pay')` (burn class), add enterprise to the tech's owner set, `n += 1`. ActionResult `{ok, reason}` follows existing conventions.
- D6 Ownership registry: per tech a set of owning enterprise ids. Canonical value (see D8) uses sorted owner arrays. An enterprise may hold many techs; a tech may have many owners; duplicates rejected (D5).
- D7 Bot policy hook (in `decideBotActions`, planet-hook pattern): optional `BotPolicy.techBuy?: { fractionBp: integer 1..10000 }`. If present and `world.techs` exists: at most ONE `tech_buy` action per enterprise per tick — the FIRST tech in scenario array order that is buyable, not already owned, and satisfies `cost ≤ trunc(balance × fractionBp / 10000)`. Absent field or absent `world.techs` → no tech actions (all existing scenarios byte-identical behavior).
- D8 Canonical state: new conditional key `techs` AFTER `planet`, present iff the scenario has a `techs` section. Value: array sorted by tech id of `[techId, n, ownersSorted]` (owners = owning enterprise ids sorted lexicographically). Tier status is NOT stored (derivable from planet received, already canonical). Update the canonical-order doc comment in stage2.ts accordingly.
- D9 No new system, no RNG, no tick-loop change: purchases happen only via applyAction; the policy hook emits at most one tech_buy per bot per tick.
- D10 No island restriction this slice (planet is world-level; single-island scenario anyway) — document the deferral in MECHANICS.
- D11 No effect on production/capabilities this slice (pure sink — the owner's stated purpose: techs as sink). TEC-10 effect design waits for owner input on what bonuses modify.
- D12 Scenario `data/scenarios/stage2-techs.json` (NEW) — follow the structure of `stage2-planet.json` on the base. Sketch/calibration intent:
  - single island `haven`; goods: `ore` (basePrice 1000, floor 500) + `food` (basePrice 500, floor 250);
  - `planet`: `{ premiumBp: 2000, goods: [{ id: 'ore', bidStart: 700, risePerUnit: 1 }, { id: 'food', bidStart: 100, risePerUnit: 0 }] }`;
  - `techs`: `[{ id: 'smelting', basePrice: 50000, priceFloor: 1000, openAtReceived: 1000 }, { id: 'refining', basePrice: 200000, priceFloor: 2000, openAtReceived: 3000 }]`;
  - miner bot: initial stock 5000 ore, NO production module (stock only depletes — keeps T4's exact final received(ore) = 5000), `sellAbove: 0` → planet bid 700 beats crashed market price (floor reached ~tick 3, per planet-anchor observed run) → sells all 5000 to the planet (emission; received(ore) → 5000, totalReceived crosses 1000 then 3000);
  - two buyer bots: opening balances 300000 each, `techBuy: { fractionBp: 5000 }`, no other policy fields → they only buy techs. buyer1 buys smelting at 50000, buyer2 at 35000; refining never buyable (no third tier) — exercises the D3 gate;
  - calibration targets (report actuals): totalReceived ≥ 3000 well before tick 200; exactly 2 tech purchases; zero rejected postings. If the planet-anchor merge report shows materially different planet calibration, the architect will adjust these numbers at dispatch — do not silently re-tune.

## 5. Contracts (signatures, no implementation)
```ts
// src/core/tech.ts (NEW)
export interface TechConfig { id: string; basePrice: number; priceFloor: number; openAtReceived: number; }
export interface TechsState { techs: TechConfig[]; purchases: Map<string, number>; owners: Map<string, Set<string>>; }
export function totalReceived(world: Stage2World): number;
export function isTechBuyable(world: Stage2World, techId: string): boolean; // D3
export function techPrice(world: Stage2World, techId: string): number;      // D4
export function buyTech(world: Stage2World, ledger: Ledger, action: TechBuyAction): ActionResult; // D5
```
Exact field/type names may follow repo conventions; semantics per D1–D12 are binding. `Stage2World` gains `techs?: TechsState` (transient, canonical via D8).

## 6. Allowed files (full paths; diff vs base must be exactly these)
- `spec/tech-ladder.md` (this spec, verbatim, first commit)
- `src/core/stage2.ts` (validation D2, world init, canonical D8 + doc comment)
- `src/core/tech.ts` (NEW)
- `src/core/action.ts` (union + case)
- `src/core/policy.ts` (techBuy hook D7)
- `data/scenarios/stage2-techs.json` (NEW)
- `tests/tech.test.ts` (NEW)
- `MECHANICS.md` (new `## Technologies` section, see §10)
- `DECISIONS.md` (ADR 37, see §10)

## 7. Protected (diff must be EMPTY)
`src/core/ledger.ts`, `src/core/planet.ts`, `src/core/geography.ts`, `src/core/contracts.ts`, `src/core/sinks.ts`, `src/core/enterprise.ts`, `src/core/market.ts`, `src/core/bots.ts`, `src/core/systems.ts`, `src/core/kernel.ts`, `src/core/islands.ts`, `src/core/freight.ts`, every other `src/core/*.ts` not in §6, `src/prototype/*`, `src/ui/*`, `data/rules/*`, `data/scenarios/*` except the new file, `.github/workflows/*`, `scripts/*`, `tests/*` except `tests/tech.test.ts`, `package.json`, `tsconfig*`, `CONCEPT.md`, `STATE.md`, `spec/*`, `review/*`.

## 8. Acceptance
1. `npm run typecheck` (or repo equivalent) clean.
2. `npm test` ALL green; report exact file/test counts; expect previous count + `tech.test.ts`.
3. `npm run verify` prints exactly `verify: OK, all 5 steps passed (stateHash: e330a76c, 7f18f2ed)`.
4. Golden 6/6 unchanged: `e330a76c`, `7f18f2ed`, `9ac6efb1`, `5c308457`, `ba69e527`, `8c8787ad`.
5. EVERY pre-existing hash pin unchanged (live `8c8787ad`, corp `9276d099`, shares `f5c4cebb`, islands `69d95c8f`, deadzone `69d95c8f`/`859d40c1`, frontier, boom, money, geo-freight pins, planet-anchor pins) — report each verbatim; diff of pin lines in pre-existing test files must be empty.
6. `tests/tech.test.ts` (seed 42, 1000 ticks, per-tick snapshots, patterns from `tests/planet.test.ts`):
   - T1 final canonical `techs` = `[['refining', 0, []], ['smelting', 2, ['buyer1', 'buyer2']]]` (sorted by id; use the actual enterprise ids from the scenario);
   - T2 exactly 2 tech purchase postings to mint, amounts exactly 50000 then 35000 (burn sum 85000);
   - T3 lifecycle gate: zero tech purchases on every tick before the first tick where totalReceived ≥ 3000; first purchase strictly after it;
   - T4 received(ore) final = 5000 (totalReceived crossed both thresholds 1000 and 3000 during the run);
   - T5 zero rejected postings across the whole run;
   - T6 double-run same seed → identical stateHash;
   - T7 new frozen hash: stage2-techs, seed 42, 1000 ticks — record in `tests/tech.test.ts` (own pin, allowed; changing any OTHER pin is a stop condition);
   - T8 old scenarios: stage2-live and stage2-planet runs unchanged (covered by their pins; state explicitly in report).
7. `git diff --name-only <BASE_SHA>..HEAD` = exactly the §6 list.
8. Stop-report: gates verbatim, exact counts, calibration actuals (first totalReceived ≥ 3000 tick, purchase ticks, burn sum), new frozen hash, deviations.

## 9. Stop conditions (freeze, report, do not proceed)
- Any protected file touched; any pre-existing pin/hash changed; verify line ≠ §8.3.
- Any deviation from D1–D12 needed (including planet API mismatch vs spec/planet-anchor.md as merged).
- 2 consecutive gate failures → stop and report.

## 10. Docs
- `MECHANICS.md` new `## Technologies` section: lifecycle (tiers opened by totalReceived; buyable iff successor tier opened — TEC-01/02); price curve (basePrice, ×0.7 iterative trunc per purchase, floor — TEC-03/Q25); purchase = burn via `market_pay` to mint (stretch note; dedicated `tech_pay` deferred as owner-merge item); ownership registry + canonical `techs` key after `planet`; policy `techBuy`; explicit deferrals: no island restriction, no production effect (TEC-10 pending owner input), licences = separate spec (sellable + revocable per owner ruling 17.12), TEC-07 drift superseded by Q25 (licences affect capacity, not price), infinite techs = scenario data, engine agnostic (owner confirm #5 pending).
- `DECISIONS.md` new `## ADR 37: tech-ladder — planet tech tiers, burn purchases, 0.7^n price curve (TEC-01/02/03/05)`: records D1–D12 decisions, the Q3/Q12/Q25/C1/00:22-ruling basis, the `market_pay` stretch + deferred `tech_pay`, and the deferral list.
