# spec/share-market — bot investors trade company shares at a financials-based valuation

ID: share-market
Base SHA: bad0beab3c1878cf84bf135570e43f8dfb9695e0 (main; not pushed)
Coder: flash
Review: double (cell 1 canonical + cell 4 blind)

## 1. Goal

1. New core module `src/core/shares.ts`: the first slice of FIN-03. Bot investors
   (enterprises named in the scenario) trade company shares at a per-company valuation
   computed from the company's ledger flows. No order book, no price discovery:
   one integer price per company per tick, a pure function of the ledger.
2. Reflexivity rule: the valuation input EXCLUDES the posting reason `trade_buy`
   entirely. In core stage2, `trade_buy` is posted exclusively by `executeShareDeal`
   (src/core/ownership.ts), so share trading can never move its own price input.
3. Opt-in wiring: a new optional scenario section `shareMarket`. When present,
   `createStage2World` appends exactly one system (id `shares`) AFTER the six default
   systems via `world.systems`. When absent, nothing changes: the default registry,
   all six golden hashes and both verify baselines stay byte-identical.
4. New scenario `data/scenarios/stage2-shares.json` (stage2-corp + goods-economy
   policies + `shareMarket`), new liveness test `tests/shares-liveness.test.ts`
   (metric: executed share deals), new unit tests `tests/shares.test.ts`.
5. NO new posting reason (deals go through `executeShareDeal` → `trade_buy`), NO
   change to market/contracts/policy/sinks/report semantics, NO new action, NO new
   canonical-state key, NO randomness.

## 2. Context facts (verified at base SHA)

- `executeShareDeal(ledger, ownership, deal)` (src/core/ownership.ts) is the ONLY
  atomic money+shares path: full register validation, then `post(..., 'trade_buy')`,
  then `transferShares`; a failed side leaves both sides untouched. `priceCents` is a
  caller-supplied integer > 0. No fee, spread or partial fills exist.
- Holders and companies are enterprise ids only; an enterprise can never hold its own
  shares; zero entries are deleted; `heldShares(ownership, holder, company)` exists.
- `aggregateTotals(aggregates, accountId, fromTick, toTick, reasons)`
  (src/core/aggregates.ts) returns `incomeByReason`/`expenseByReason` records whose
  keys may be absent — always read with `?? 0`. `computeFinancials` in report.ts is
  private; this spec does NOT edit report.ts — shares.ts calls `aggregateTotals`
  directly.
- `trade_buy` has no dedicated reader in sinks/metrics/report: the sinks tax base
  reads `market_pay` only (sinks.ts:101-107), the L5 metric reads `market_pay` only
  (metrics.ts:72), `SEPARATE_REASONS` excludes `trade_buy` (report.ts:14). Share
  deals therefore do not inflate the tax base, L5 or the separate report buckets.
- The default registry (stage2.ts) is six LegacySystems; `stepStage2` runs
  `world.systems ?? DEFAULT_SYSTEMS`; `world.systems` and `world.flags` are transient
  (excluded from canonical state). tests/kernel.test.ts:95-107 pins the six default
  ids and must remain valid for every scenario without `shareMarket`.
- systems.ts imports `Stage2World` as a type while stage2.ts imports systems values —
  mirror this type-only pattern for shares.ts ↔ stage2.ts (no runtime cycle).
- `stage2CanonicalState` ends with `ownership` (present only when non-empty). This
  spec adds NO new canonical key: the share market is stateless (the valuation is
  recomputed from aggregates each tick) and acts only through ledger + ownership.
- The scenario loader validates rows against `seenEnterprises`; unknown scenario keys
  are ignored, so `shareMarket` affects only scenarios that declare it.
- Code comments in new/edited files follow the existing repo style (Russian).

## 3. Contracts

### 3.1 NEW `src/core/shares.ts`

Types:

```ts
export interface ShareCompanyConfig {
  /** id предприятия-компании (enterprise id). */
  readonly company: string;
  /** База оценки, сотые доли кредита (целое ≥ 0). */
  readonly baseValuationCents: number;
  /** Множитель операционной прибыли, bp (целое ≥ 0). */
  readonly profitMultipleBp: number;
  /** Нижняя граница оценки (целое ≥ 1). */
  readonly floor: number;
  /** Верхняя граница оценки (целое ≥ floor). */
  readonly cap: number;
}

export interface ShareMarketConfig {
  /** Инвесторы: id предприятий (≥ 1, без повторов). */
  readonly investors: readonly string[];
  /** Окно прибыли в тиках (целое > 0). */
  readonly windowTicks: number;
  /** Интервал сделок в тиках (целое > 0). */
  readonly intervalTicks: number;
  /** Размер лота в базисных пунктах (целое > 0, ≤ 10000). */
  readonly lotBp: number;
  /** Торгуемые компании (≥ 1, id без повторов). */
  readonly companies: readonly ShareCompanyConfig[];
}
```

Functions (all deterministic, no randomness, no `world.rng`):

- `operatingProfit(ledger, accountId, fromTick, toTick): number` — sum over ALL
  `POSTING_REASONS` EXCEPT `trade_buy` of (income − expense) for the account over
  `[fromTick, toTick)`, via `aggregateTotals`, reading each key with `?? 0`.
- `shareValuationCents(profit, config): number` — pure:
  `clamp(trunc(baseValuationCents + profitMultipleBp * profit / 10000), floor, cap)`.
  Integer arithmetic, `Math.trunc`, clamp inclusive — same conventions as
  `stepMarket` (market.ts:286-294).
- `largestOtherHolder(ownership, companyId, excludeHolder): string | undefined` —
  the holder with the most bp of `companyId` among all holders except
  `excludeHolder`; ties resolved by smaller holder id (`compareId`); `undefined`
  when no other holder exists.
- `createShareMarketSystem(config): MechanicsSystem` — a LegacySystem with
  `id: 'shares'` and `step(world)`:
  1. If `world.tick % intervalTicks !== 0` → return (no deals this tick).
  2. Iterate investors in `compareId` order; for each investor iterate companies in
     `compareId` order (by company id).
  3. Per company: `profit = operatingProfit(world.ledger, company.accountId,
     max(0, world.tick - windowTicks), world.tick)`;
     `price = shareValuationCents(profit, config)`. Skip if `price <= 0`.
  4. `profit > 0` → buy `lotBp` from `largestOtherHolder(...)` (skip if none);
     `profit < 0` → sell `lotBp` (skip if the investor holds `< lotBp`) to
     `largestOtherHolder(...)` (skip if none); `profit === 0` → do nothing.
  5. Every deal goes through `executeShareDeal` with `priceCents = price` and the
     enterprises' account ids. A `false` return is a no-op (the book counts
     nothing); never throw, never retry, never partial-fill.
- Module imports: `aggregateTotals` (aggregates), `POSTING_REASONS` (ledger),
  `compareId` (energy), `heldShares`, `executeShareDeal`, `Ownership` (ownership),
  `import type { MechanicsSystem }` (systems), `import type { Stage2World }`
  (stage2). Do NOT import action.ts, market.ts, report.ts, policy.ts, sinks.ts.

### 3.2 EDIT `src/core/stage2.ts`

- `Stage2Scenario` gains `readonly shareMarket?: ShareMarketConfig;` (comment in
  repo style: share-market section, absent → no system).
- `createStage2World`: after ownership validation, validate `shareMarket` and build
  `const shareSystem = scenario.shareMarket
    ? createShareMarketSystem(scenario.shareMarket) : undefined;`. The returned world
  must set `systems: shareSystem ? [...DEFAULT_SYSTEMS, shareSystem] : DEFAULT_SYSTEMS`.
- Validation (throw `stage2: сценарий "…" shareMarket…`, existing style):
  `investors` non-empty, unique, all in `seenEnterprises`; `companies` non-empty,
  `company` ids unique and in `seenEnterprises`; `windowTicks` and `intervalTicks`
  integers > 0; `lotBp` integer > 0 and ≤ 10000; per company: `baseValuationCents`
  integer ≥ 0, `profitMultipleBp` integer ≥ 0, `floor` integer ≥ 1, `cap ≥ floor`,
  `baseValuationCents` within `[floor, cap]` (mirror `createMarket` validation
  style, market.ts:106-119).
- `DEFAULT_SYSTEMS` itself is NOT modified; `stage2CanonicalState` is NOT modified.

### 3.3 NEW `data/scenarios/stage2-shares.json`

- Start from `data/scenarios/stage2-corp.json` VERBATIM, changing only `id` to
  `"stage2-shares"` and `name` to `"Stage 2 share market"`. Goods, accounts,
  enterprises and `ownership` rows stay byte-identical (totalHeldBp 21100).
- Per-enterprise policies: copy the `policy` blocks verbatim from
  `data/scenarios/stage2-bots.json` for `mine-1`, `mine-2`, `smelter-1`,
  `factory-1` (mines: buy parts upTo 20, sell ore; smelter: buy ore upTo 40,
  sell metal sellAbove 10 reserve 5; factory: buy metal upTo 30, sell parts
  sellAbove 4 reserve 2; `holding-1` has no policy), with exactly one change:
  the mines' ore sell policy is `sellAbove: 9, reserve: 0` (stage2-bots has
  `sellAbove: 20, reserve: 10`). Rationale: `stage2-corp` mines start with ore
  stock 10; with stage2-bots thresholds the sellable amount is 0 forever and
  the goods chain never starts (0 `market_pay` in 1000 ticks, only 25
  emission-window share deals). With the change the chain is live (probe: 667
  `market_pay`, 108 share deals per 1000 ticks, seed 42).
- Add the top-level section:

```json
"shareMarket": {
  "investors": ["holding-1"],
  "windowTicks": 100,
  "intervalTicks": 10,
  "lotBp": 100,
  "companies": [
    { "company": "mine-1",   "baseValuationCents": 20000, "profitMultipleBp": 5000, "floor": 1000, "cap": 200000 },
    { "company": "mine-2",   "baseValuationCents": 20000, "profitMultipleBp": 5000, "floor": 1000, "cap": 200000 },
    { "company": "factory-1","baseValuationCents": 20000, "profitMultipleBp": 5000, "floor": 1000, "cap": 200000 }
  ]
}
```

### 3.4 NEW `tests/shares.test.ts` (unit)

Cover at minimum:
- `shareValuationCents`: zero profit → base; positive/negative profit; both clamps;
  truncation toward zero.
- `operatingProfit`: excludes `trade_buy` flows but includes `market_pay` flows
  (post via `post(...)` in the test; both directions).
- `largestOtherHolder`: picks max bp; tie → smaller id; excludes the excluded
  holder; `undefined` when alone.
- The system's trade rule: profit > 0 → one buy deal from the largest other holder;
  profit < 0 → one sell deal; profit === 0 → nothing; interval gating
  (`tick % intervalTicks !== 0` → no deals); `price <= 0` → skip; missing
  counterparty → skip; investor holds < lotBp → skip.
- Wiring: a scenario with `shareMarket` → `world.systems` has length 7 with last id
  `'shares'` and the first six ids unchanged; without → the six defaults.
- Validation throws: unknown investor; unknown company; duplicate company;
  `lotBp > 10000`; `floor > cap`; base outside `[floor, cap]`; `windowTicks <= 0`;
  empty `investors`; empty `companies`.

### 3.5 NEW `tests/shares-liveness.test.ts` (liveness)

- Load `stage2-shares` via `runStage2Scenario`, seed 42, 1000 ticks. Mirror the
  structure of `tests/corp-liveness.test.ts`.
- METRIC (the mechanic this spec adds): executed share deals = the sum of `count`
  over `ledger.aggregates` entries with reason `'trade_buy'` and accountId
  `'acc-holding-1'` (every deal touches that account exactly once) MUST be ≥ 40.
  If the actual count is < 40, STOP and report a deviation — do not tune the
  scenario or the thresholds to force the number.
- Liveness dynamics: during the first `windowTicks` the emission-start balances keep
  company operating profit positive, so the investor buys until its cash is
  exhausted; afterwards the live goods economy keeps profits non-zero and
  profit-sign alternation drives further deals (sells refill the investor's cash,
  enabling later buys). Probe on the final scenario shape: ~108 deals per 1000
  ticks, seed 42. The bar `deals >= 40` keeps margin against implementation-detail
  drift. If the observed count is < 40, STOP and report a deviation — never tune
  thresholds or the bar to pass.
- Conservation: `totalHeldBp === 21100` on every tick (same ownership base as
  stage2-corp).
- Determinism: freeze `EXPECTED_FINAL_HASH` (canonical state hash, seed 42) in the
  test file; a seed-43 run must produce a different hash. `EXPECTED_FINAL_HASH` is
  the hash observed on the final committed scenario (indicative probe value
  `f5c4cebb`; freeze the value the actual test run prints).

### 3.6 Docs

- MECHANICS.md: new section `## Share market` (after `## Ownership register`;
  source `src/core/shares.ts`): opt-in via the scenario `shareMarket` section; the
  valuation formula; the reflexivity rule (the input excludes `trade_buy`; in core
  stage2 `trade_buy` is posted exclusively by `executeShareDeal`); the trade rule
  (profit sign, lot, interval, largest-other-holder counterparty, single price, no
  spread/fee); wiring (appended after sinks; the default registry is unchanged); no
  new posting reason; no canonical-state key; no randomness. Extend "Scenario
  contracts" with the `shareMarket` section. Extend "Golden hashes" with: all six
  hashes unchanged; `stage2-shares` pins its own hash in its own test. Extend
  "Invariants": the valuation is a pure function of non-share-deal flows; every
  share transfer goes through `executeShareDeal`; bp conservation.
- DECISIONS.md: new ADR 27 `## 27. Share market, slice 1: valuation price, no order
  book` (task share-market). Record: design chosen — direct deals at a
  financials-based valuation (no engine); rejected: shares as pseudo-goods in the
  goods market (leaks into the `market_pay` tax base, report buckets and the L5
  metric; needs share-specific branches in market/policy); rejected for now: a
  parallel order book (deferred until price discovery matters; register + valuation
  reusable verbatim); deferred: dedicated `share_buy`/`share_sell` posting reasons
  (protected path, owner decision), spread/fees, dividends, control effects, player
  actions, storing valuation in world/canonical state.

## 4. Protected files (must have ZERO diff)

`src/core/ledger.ts`, `src/core/market.ts`, `src/core/systems.ts`,
`src/core/contracts.ts`, `src/core/islands.ts`, `src/core/ownership.ts`,
`src/core/report.ts`, `src/core/policy.ts`, `src/core/action.ts`,
`src/core/sinks.ts`, `src/core/metrics.ts`, `src/core/aggregates.ts`,
`.github/workflows/*`, `data/rules/*`, `tests/golden.test.ts`,
`tests/liveness.test.ts`, `tests/corp-liveness.test.ts`, `tests/kernel.test.ts`,
`scripts/verify.mjs`, `CONCEPT.md`, `README.md`. `STATE.md` changes only via
`npm run gen:state` as a separate final commit during the merge (do NOT run it on
the branch).

## 5. Acceptance

Run from the repo root on branch `work/share-market`:

1. `npm run typecheck` — exit 0.
2. `npm test` — exit 0; 26 test files expected (24 + 2 new); report the test count.
3. `npm run verify` — must print exactly:
   `verify: OK, all 5 steps passed (stateHash: e330a76c, 7f18f2ed)`
4. Golden: all six hashes exact and unchanged — `e330a76c`, `7f18f2ed`, `9ac6efb1`,
   `5c308457`, `ba69e527`, `8c8787ad`. Liveness `EXPECTED_FINAL_HASH` `8c8787ad`
   unchanged; corp-liveness `9276d099` unchanged.
5. shares-liveness: deals ≥ 40, totalHeldBp 21100, frozen hash reported, seed 43
   diverges.
6. `git diff <base>..HEAD -- <protected paths>` → empty.
7. Report: final SHA, commit list, files changed, gate outputs verbatim, the actual
   deal count, the frozen hash. REPORT AND WAIT — no merge, no push.

## 6. Out of scope / deviations

Out of scope: order book, price discovery, spread/fees, dedicated
`share_buy`/`share_sell` posting reasons, dividends, votes, control effects,
player actions, UI, storing valuation in world or canonical state. Any deviation
from the contracts above → stop and report; do not improvise.
