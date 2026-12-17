# spec/corp-ownership — ownership register beside the ledger

- **ID:** corp-ownership
- **Base SHA:** 24b48fe2ab49db1a2c00d926ea835d72bcfa2d20 (main; not pushed)
- **Coder:** flash
- **Review:** double (cell 1 canonical + cell 4 blind)

## 1. Goal

1. New core module `src/core/ownership.ts`: a share register kept beside the money book (MON-03 substrate, FIN-05 data model). Shares are integer basis points (bp); a company's total capital is `FULL_CAPITAL_BP = 10000`.
2. One atomic deal function `executeShareDeal(ledger, ownership, deal)` that writes book and register together: money moves only if the share transfer is valid, and shares move only if the posting succeeded. A failed side leaves BOTH sides untouched.
3. Scenario schema: optional top-level `ownership` array, validated at world creation.
4. Canonical state: `ownership` is appended to `stage2CanonicalState` ONLY when the register is non-empty. All six golden hashes and both verify baselines stay byte-identical.
5. New scenario `data/scenarios/stage2-corp.json`, new liveness test `tests/corp-liveness.test.ts` (metric changed: `ownershipStats`), new unit tests `tests/ownership.test.ts`.

The spec adds NO new system to the default registry, NO new posting reason, NO change to market/contracts semantics, and NO player action. Oracle: all six golden hashes are EXACTLY unchanged (§5.2). Liveness-rule compliance: the new mechanic gets its own liveness test with a frozen hash and explicit thresholds (§5.3).

## 2. Context (facts at base SHA)

- `post(ledger, from, to, amount, reason)` (`src/core/ledger.ts:141`) rejects unknown reason, non-integer or non-positive amount, unknown accounts, mint-rule violations, and overdrafts; it returns `false` and mutates nothing on rejection. `balance(ledger, id)` (`ledger.ts:205`) throws on unknown account.
- `POSTING_REASONS` (`ledger.ts:23`) is a closed list of 9: `emission, trade_buy, trade_sell, trade_fee, tax, upkeep, market_pay, contract_pay, energy_pay`. Share deals in this spec post with the existing reason `'trade_buy'`. A dedicated `share_buy`/`share_sell` reason would touch the protected mirror `data/rules/posting-reasons.json` and is explicitly deferred (see §6).
- `stage2CanonicalState` (`src/core/stage2.ts:441`) builds one inline object for `JSON.stringify` with fixed key order `tick, seed, rng, balances, postings, rejected, prices, enterprises, buyOrders, sellOrders, contracts`. There is no conditional key today; this spec adds the first one.
- `Stage2World` (`stage2.ts:108`) extends `BotWorld`; transient fields (`flags`, `systems`, `powerConsumedThisTick`) are documented as excluded from canonical state. `world.ownership` is NOT transient: it is canonical whenever non-empty.
- Scenario validation lives in `createStage2World` (`stage2.ts:147`); unknown top-level scenario keys are silently ignored today. `seenEnterprises` (a `Set<string>` of enterprise ids) is available where the ownership rows must be validated.
- `tests/layers.test.ts` auto-discovers every `src/core/*.ts` as a core mechanic file (`:44-57`, comment `:224-225`); `tests/purity.test.ts` scans the directory (`:6`, `:26-57`) and forbids `balances.set(` outside `ledger.ts` (`:60-69`). Adding `src/core/ownership.ts` requires NO edit to either test.
- `tests/helpers/sim.ts` exports `runStage2Scenario(scenarioFile, seed, ticks, onTick?)` (`:49-55`); `onTick(world, tick)` runs after each `stepStage2`.
- `npm test` at base: 22 files / 285 tests. `npm run verify` = 5 steps, baselines `prototype-market|42|10000|e330a76c` and `stage2|42|0|7f18f2ed`.

## 3. Contracts

### 3.1 New file `src/core/ownership.ts`

Layer `core` (may import `base` + `core`; must NOT import `prototype/`, `sim/`, `ui/`, and must NOT import `stage2.ts` — stage2 imports ownership, not vice versa). All functions pure except that they mutate the `Ownership` register passed in. No forbidden APIs (no Date/random/fs/…). Sorting uses plain lexicographic string comparison, no `localeCompare`.

```ts
/** Полная капитализация компании в базисных пунктах. */
export const FULL_CAPITAL_BP = 10000;

/** Реестр долей: holderId → companyId → базисные пункты. */
export interface Ownership {
  readonly holdings: Map<string, Map<string, number>>;
}

/** Сделка купли-продажи доли: деньги и акции меняются местами атомарно. */
export interface ShareDeal {
  readonly buyerHolder: string;
  readonly sellerHolder: string;
  readonly buyerAccount: string;
  readonly sellerAccount: string;
  readonly companyId: string;
  /** Сколько базисных пунктов покупается. */
  readonly bp: number;
  /** Полная цена в сотых долях кредита (целая, > 0). */
  readonly priceCents: number;
}

export function createOwnership(): Ownership;

/** Сколько bp компании держит holder (0, если ничего). */
export function heldShares(ownership: Ownership, holderId: string, companyId: string): number;

/** Сумма всех размещённых bp компании. */
export function totalHeld(ownership: Ownership, companyId: string): number;

/** Свободный остаток: FULL_CAPITAL_BP − totalHeld. */
export function freeFloat(ownership: Ownership, companyId: string): number;

/**
 * Размещает долю из свободного остатка. Откатывается целиком.
 * false: bp не целое или ≤ 0; holder === company; totalHeld + bp > FULL_CAPITAL_BP.
 */
export function issueShares(ownership: Ownership, holderId: string, companyId: string, bp: number): boolean;

/**
 * Переносит bp между держателями. Откатывается целиком.
 * false: bp не целое или ≤ 0; from === to; from === company; to === company;
 * у from недостаточно доли. Пустые записи (bp = 0) удаляются из реестра.
 */
export function transferShares(ownership: Ownership, fromHolder: string, toHolder: string, companyId: string, bp: number): boolean;

/**
 * Атомарная сделка: сначала все проверки реестра, затем post(), затем перенос доли.
 * Проводка идёт с причиной 'trade_buy' от buyerAccount к sellerAccount.
 * false (без любых изменений книги и реестра): bp не целое или ≤ 0;
 * buyerHolder === sellerHolder; buyerHolder === companyId; sellerHolder === companyId;
 * buyerAccount === sellerAccount; у продавца недостаточно доли;
 * post() отклонил проводку (неизвестный счёт, недостаточно денег).
 */
export function executeShareDeal(ledger: Ledger, ownership: Ownership, deal: ShareDeal): boolean;

/** Список нарушений инвариантов реестра (пустой список = всё хорошо). */
export function validateOwnership(ownership: Ownership): string[];

/** Есть ли хотя бы одна запись в реестре. */
export function hasHoldings(ownership: Ownership): boolean;

/** Канонический вид реестра: [holder, company, bp], отсортировано по (holder, company). */
export function ownershipCanonical(ownership: Ownership): [string, string, number][];

export interface OwnershipStats {
  /** Сколько компаний имеют хотя бы одного держателя. */
  companies: number;
  /** Сколько записей (holder, company) с bp > 0. */
  heldEntries: number;
  /** Сумма всех размещённых bp. */
  totalHeldBp: number;
  /** Сколько компаний, где один держатель имеет строго больше 5000 bp. */
  controlling: number;
}

/** Метрика реестра. Порог контроля (> 5000 bp) — отчётная величина, не игровое правило. */
export function ownershipStats(ownership: Ownership): OwnershipStats;
```

Implementation notes:
- `executeShareDeal` must validate every register-side condition BEFORE calling `post` (so a rejected posting can never leave a half-applied deal), then call `post(ledger, deal.buyerAccount, deal.sellerAccount, deal.priceCents, 'trade_buy')`, and only on `true` apply the (already validated) transfer. `priceCents` is not integer or `≤ 0` → return `false` without calling `post`.
- `transferShares`/`issueShares` delete zero entries: after a transfer that empties a holder's stake in a company, the inner entry must be removed (and an empty inner `Map` removed too), so `heldEntries` and the canonical form never contain zeros.
- `validateOwnership` reports: non-integer or `≤ 0` bp values; per-company `totalHeld > FULL_CAPITAL_BP`; `holder === company`.
- `ownershipCanonical` sorts by holder, then company, using plain string comparison.

### 3.2 `src/core/stage2.ts` (modify)

1. Scenario schema: add
   ```ts
   export interface OwnershipRow {
     readonly holder: string;
     readonly company: string;
     readonly bp: number;
   }
   ```
   and `ownership?: readonly OwnershipRow[]` on `Stage2Scenario`.
2. `Stage2World` gains `readonly ownership: Ownership;` with a doc comment: «Реестр долей. В каноническое состояние входит только при наличии записей.»
3. `createStage2World`: after the enterprises loop, build the register from `scenario.ownership ?? []` with `createOwnership()` + `issueShares()`. Validation errors throw in the existing style (`stage2: …`, Russian): row holder not a declared enterprise; row company not a declared enterprise; `issueShares` returned false (covers non-integer/≤0 bp, self-holding, over-issue). Put the register on the world.
4. `stage2CanonicalState`: keep the existing key order and append one conditional key AFTER `contracts`:
   ```ts
   if (hasHoldings(world.ownership)) {
     canonical.ownership = ownershipCanonical(world.ownership);
     }
   ```
   (Build the object first, then conditionally add the key, then `JSON.stringify` — the six golden hashes must stay byte-identical because their scenarios have no ownership rows.)

### 3.3 New file `data/scenarios/stage2-corp.json`

Copy of `data/scenarios/stage2.json` (same `id`-renamed header, goods, accounts, four enterprises) with these changes:
- `id`: `"stage2-corp"`, `name`: "Stage 2 corporate substrate".
- Add account `acc-holding-1` (kind `"player"`, balance `5000000`) and enterprise `holding-1` bound to it, with empty `stock`, no `sources`, no `modules`.
- Raise `smelter-1`'s account opening balance to `3000000` (funds the buy-back turns in the liveness schedule).
- Add top-level key:
  ```json
  "ownership": [
    { "holder": "holding-1", "company": "mine-1", "bp": 4000 },
    { "holder": "smelter-1", "company": "mine-1", "bp": 5000 },
    { "holder": "holding-1", "company": "mine-2", "bp": 5100 },
    { "holder": "mine-1", "company": "mine-2", "bp": 3000 },
    { "holder": "smelter-1", "company": "factory-1", "bp": 4000 }
  ]
  ```
- No `sinks`, no `contracts`, no `policy`, no `flags`.

### 3.4 New file `tests/ownership.test.ts` (unit)

At minimum:
1. `issueShares` then `heldShares`/`totalHeld`/`freeFloat` are consistent; `freeFloat = 10000 − totalHeld`.
2. `issueShares` rejects non-integer, `≤ 0`, `holder === company`, and over-issue past `FULL_CAPITAL_BP`.
3. `transferShares` rejects insufficient stake, self-transfer, non-integer bp; moves bp; removes emptied entries.
4. `executeShareDeal` success: money moves (`balance` changed by `priceCents`), shares move, returns `true`.
5. `executeShareDeal` with unfunded buyer: `post` rejects, returns `false`, register AND balances unchanged.
6. `executeShareDeal` with unknown account: `false`, nothing changed.
7. `validateOwnership` returns `[]` for a valid register and lists each corruption of a hand-built bad register.
8. `ownershipStats` counts `companies`, `heldEntries`, `totalHeldBp`, `controlling` on a fixed register.

### 3.5 New file `tests/corp-liveness.test.ts` (liveness)

- Load `stage2-corp` with `runStage2Scenario('stage2-corp', 42, 1000, onTick)`.
- In `onTick`, at every tick where `tick > 0 && tick % 10 === 0` execute exactly one deal via `executeShareDeal` on `world.ledger` + `world.ownership`: deal number `k = tick / 10`; odd `k` → `holding-1` buys `100` bp of `mine-1` from `smelter-1`; even `k` → `smelter-1` buys `100` bp of `mine-1` back from `holding-1`. `priceCents = 50000`, accounts `acc-holding-1` / `acc-smelter-1`.
- Every tick: `expect(validateOwnership(world.ownership)).toEqual([])`; `totalHeldBp === 21100`; per-company free float constant (`mine-1: 1000`, `mine-2: 1900`, `factory-1: 6000`).
- Final: all 100 deals succeeded (`executed === 100`, `rejected === 0`), `ownershipStats` gives `companies === 3`, `heldEntries === 5`, `controlling === 1`.
- Determinism: two runs seed 42 → identical `stage2StateHash`; a run with seed 43 → different hash. Freeze the seed-42 final hash as `EXPECTED_FINAL_HASH` (8 hex chars) after the first green run and assert it.

## 4. Docs

- `MECHANICS.md`: new section «Ownership register» (after «Contracts»): register beside the ledger, bp semantics, `FULL_CAPITAL_BP`, the atomic deal function, canonical-state rule (appended only when non-empty), scenario key `ownership`, reporting-only control threshold (> 5000 bp). Update «Scenario contracts» (new key) and «Invariants» (register invariants). In «Golden hashes» state that the six hashes are unchanged by this spec.
- `DECISIONS.md`: new ADR «26. Ownership register»: shares in basis points beside the ledger; one atomic deal function; canonical only when non-empty; share deals reuse posting reason `trade_buy`; dedicated `share_buy`/`share_sell` reasons deferred (protected mirror); no new system, no player action.

## 5. Acceptance

### 5.1 Commands

- `npm run typecheck` — clean.
- `npm test` — all pass; 24 test files (22 + 2 new).
- `npm run verify` — «verify: OK, all 5 steps passed».
- `git status --porcelain` clean before the gen:state commit; the diff touches ONLY the files listed in §3 and the two docs in §4.

### 5.2 Hashes

- Golden table (`tests/golden.test.ts`) UNTOUCHED: 6/6 EXACT `e330a76c, 7f18f2ed, 9ac6efb1, 5c308457, ba69e527, 8c8787ad`.
- `scripts/verify.mjs` UNTOUCHED: baselines `e330a76c` and `7f18f2ed`.
- `tests/liveness.test.ts` `EXPECTED_FINAL_HASH` UNTOUCHED: `8c8787ad`.
- `tests/corp-liveness.test.ts` freezes its own new `EXPECTED_FINAL_HASH` (value filled after the first green run; must reproduce on re-run).

### 5.3 Liveness thresholds

- 100/100 scheduled deals executed, 0 rejected.
- `totalHeldBp === 21100` and `validateOwnership === []` at every tick.
- Final stats: `companies === 3`, `heldEntries === 5`, `controlling === 1`.
- Same-seed determinism + different-seed divergence (§3.5).

### 5.4 Protected files (do not touch)

`src/core/ledger.ts`, `.github/workflows/*`, `data/rules/*`, `tests/golden.test.ts`, `scripts/verify.mjs`, `tests/liveness.test.ts`, `src/core/market.ts`, `src/core/contracts.ts`, `src/core/systems.ts`, `src/core/islands.ts`, `CONCEPT.md`, `README.md`. `STATE.md` changes only via the gen:state script, as a separate final commit.

## 6. Out of scope / Deviations

- Out of scope: share trading via the market module or bots, share price, dividends, votes, control effects, groups/holdings as gameplay, licences, new posting reasons, new systems, player actions.
- If any contract above cannot be implemented as specified — STOP and report; do not improvise. In particular: if keeping the six golden hashes byte-identical turns out to be impossible, stop (that is a spec error, not an implementation choice).
