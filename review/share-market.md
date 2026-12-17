# Review — spec share-market (Set 1, FIN-03 slice 1)

- Spec id: `share-market` (rev.2)
- Spec file: `spec/share-market.md`, sha256 `d2e4060c8271a6ee74d55f1a7439541f7a1a568f54c9b034e3a0491265775e0a`
  (identical at commit `f90c6dd` and in the working tree at review time)
- Base SHA: `bad0beab3c1878cf84bf135570e43f8dfb9695e0` (main)
- Final SHA (branch `work/share-market` HEAD): `7ea18b8e50a6ffb649b27a67500934b2663bcf2b`
- Commits base..HEAD: `b7913d4` (spec verbatim rev.1), `f90c6dd` (spec rev.2, architect ruling R1),
  `7ea18b8` (implementation)
- Date: 2026-12-16 (UTC)
- Reviewer role: design-drift reviewer (final checkpoint; drift only — bugs/style/perf are non-blocking notes)

## Verdict

**ACCEPT**

The diff implements the intent of the rev.2 spec, MECHANICS.md and CONCEPT.md. No drift found.

## Gate re-run (worktree `/home/agora/worktrees/share-market`, HEAD `7ea18b8`)

- `npm run typecheck` → exit 0.
- `npm run verify` → exit 0, printed verbatim:
  `verify: OK, all 5 steps passed (stateHash: e330a76c, 7f18f2ed)`
  ([1/5] typecheck 6.7s, [2/5] test 28.9s, [3/5] build 8.1s, [4/5] sim prototype-market 5.7s `e330a76c`,
  [5/5] sim stage2 5.6s `7f18f2ed`).
- `npm test` → exit 0, `Test Files 26 passed (26)`, `Tests 329 passed (329)`, duration 30.59s.
  Golden 6/6 exact and unchanged: `e330a76c`, `7f18f2ed`, `9ac6efb1`, `5c308457`, `ba69e527`, `8c8787ad`
  (tests/golden.test.ts passes unmodified); `tests/liveness.test.ts` (`8c8787ad`) and
  `tests/corp-liveness.test.ts` (`9276d099`) pass unmodified.
- Independent probe over the compiled `dist-sim` modules (`stage2-shares`, via
  `createStage2World`/`stepStage2`, no test helpers):
  - seed 42 / 1000 ticks → `stage2StateHash = f5c4cebb`, executed share deals
    (`trade_buy` count on `acc-holding-1`) = **108**, `market_pay` postings = 1334 (= 667 trades × 2 sides),
    `totalHeldBp = 21100` on every tick, `totalMoney = 0` on every tick, `validateOwnership` = `[]` on every tick.
  - seed 43 / 1000 ticks → `stage2StateHash = 0222ba71` (≠ `f5c4cebb`), same invariants hold.
  - `world.systems` ids = `['bots','world','enterprises','contracts','market','sinks','shares']`
    (7 systems, `shares` appended last).
- Gate report from the orchestrator reproduced in full; nothing to dispute.

## Concept drift

none

Checked against CONCEPT.md:
- §5/§6 «Товары, акции, мощность хранятся в реестрах рядом с книгой. Запись в книгу и в реестр делает
  одна атомарная функция сделки» → shares stay in the existing register (`src/core/ownership.ts`,
  unmodified) and every deal goes through `executeShareDeal`
  (`src/core/shares.ts:182`, `src/core/shares.ts:205`).
- §6 «у каждой компании финансовые показатели (выручка, расходы, прибыль). Цена акции строится от
  показателей … и от торгов ботов-инвесторов» → fundamentals-only price
  (`src/core/shares.ts:99`) plus bot investors actually trading it
  (`src/core/shares.ts:147`). The «от торгов» feedback into the price (price discovery / order book) is
  deliberately NOT in slice 1: CONCEPT.md:38 leaves concrete rules «[не решено]», and `DECISIONS.md`
  ADR 27 records the order book as «rejected FOR NOW … deferred until price discovery actually matters».
  Intentional, documented deferral — not drift.
- §6 «Доли дают голоса и контроль: дивиденды …» → out of scope for slice 1 per spec §6 and the
  CONCEPT ordering (кредиты → акции → облигации → иерархии); deferred in ADR 27.
- §6 «Случайные события … через единый вход» → no randomness introduced (`src/core/shares.ts` has no
  `Math.random`/`world.rng`); `tests/purity.test.ts` passes.

## Mechanics drift

none

Checked item by item against `spec/share-market.md` §3.1–§3.6 and MECHANICS.md «Share market»:

| Spec / MECHANICS item | Code | Line |
| --- | --- | --- |
| `ShareCompanyConfig` (company, baseValuationCents, profitMultipleBp, floor, cap) | `src/core/shares.ts` | 30 |
| `ShareMarketConfig` (investors, windowTicks, intervalTicks, lotBp, companies) | `src/core/shares.ts` | 44 |
| `operatingProfit` = Σ(income−expense) over ALL `POSTING_REASONS` EXCEPT `trade_buy`, via `aggregateTotals`, each key read with `?? 0` | `PROFIT_REASONS` filter `src/core/shares.ts:62`; `operatingProfit` `src/core/shares.ts:72`; `incomeByReason[…] ?? 0` at 88-90 | 62 / 72 |
| Reflexivity rule (input excludes `trade_buy`, posted only by `executeShareDeal`) | `src/core/shares.ts:62`; `data/rules/posting-reasons.json` untouched | 62 |
| `shareValuationCents` = `clamp(trunc(base + profitMultipleBp*profit/10000), floor, cap)` | `src/core/shares.ts:99-108`; same `Math.trunc`+inclusive-clamp convention as `stepMarket` (`src/core/market.ts:288-295`) | 99 |
| `largestOtherHolder`: max bp, tie → smaller id (`compareId`), excluded holder skipped, `undefined` if alone | `src/core/shares.ts:113-136` | 113 |
| `createShareMarketSystem`: LegacySystem `id: 'shares'`, interval gate `tick % intervalTicks !== 0` | `src/core/shares.ts:147-156` | 153 / 156 |
| investors then companies in `compareId` order (independent of scenario row order) | `src/core/shares.ts:149-150` | 149 |
| window `[max(0, tick−windowTicks), tick)`; `profit === 0` → nothing; `price <= 0` → skip | `src/core/shares.ts:162`, `170`, `173` | 162-173 |
| `profit > 0` → buy `lotBp` from largest other holder; `profit < 0` → sell `lotBp` (needs `heldShares ≥ lotBp`) to the same counterparty; no counterparty → skip | `src/core/shares.ts:177-206` (`largestOtherHolder` 177, buy 182, `heldShares` gate 195, sell 205) | 177-206 |
| every deal through `executeShareDeal` with `priceCents = price`; `false` return is a silent no-op (no retry/throw/partial) | `src/core/shares.ts:182-191`, `205` (`executeShareDeal` return ignored) | 182 / 205 |
| module imports limited to aggregates/ledger/energy/ownership (+ type-only systems & stage2); no action/market/report/policy/sinks import | `src/core/shares.ts:19-28` | 19 |
| `Stage2Scenario.shareMarket?` optional | `src/core/stage2.ts:128` | 128 |
| validation after ownership rows, throwing `stage2: сценарий "…" shareMarket…` with the full rule list (investors non-empty/unique/declared; companies non-empty/unique/declared; windowTicks & intervalTicks ints > 0; lotBp int > 0 and ≤ FULL_CAPITAL_BP = 10000; per company base ≥ 0, multiple ≥ 0, floor ≥ 1, cap ≥ floor, base within [floor, cap]) | `src/core/stage2.ts:363-367`, `validateShareMarket` 396-484 | 396 |
| wiring `systems: shareSystem ? [...DEFAULT_SYSTEMS, shareSystem] : DEFAULT_SYSTEMS`; `DEFAULT_SYSTEMS` itself unmodified; `stage2CanonicalState` untouched | `src/core/stage2.ts:366-381`; `DEFAULT_SYSTEMS` at 487 unchanged | 381 |
| scenario `data/scenarios/stage2-shares.json` = stage2-corp verbatim + `id`/`name` + rev.2 policies + `shareMarket` block (investors `["holding-1"]`, 100/10/100, mine-1/mine-2/factory-1 with 20000/5000/1000/200000) | verified programmatically: `goods`, `accounts`, `ownership`, `hoursPerDay`, `startEpochDay` and every non-policy enterprise field byte-equal; factory-1 and smelter-1 policies equal to stage2-bots; mines differ from stage2-bots in exactly `sellAbove: 9, reserve: 0` (`data/scenarios/stage2-shares.json:31`, `:47`); `holding-1` has no policy; `shareMarket` at `:98` matches the spec JSON verbatim | 31 / 47 / 98 |
| `tests/shares.test.ts` coverage: valuation (zero, ±, both clamps, trunc of the sum), `operatingProfit` (sees `market_pay` both ways, blind to `trade_buy`, half-open window, empty window), `largestOtherHolder` (max, tie→smaller id, sole holder), trade rule (buy / sell / zero / interval / price≤0 / no counterparty / <lot), wiring (7 systems, last `shares`, six defaults without the section), 10 validation throws | `tests/shares.test.ts:115-327` | 115-327 |
| `tests/shares-liveness.test.ts`: `stage2-shares`, seed 42, 1000 ticks; metric = Σ count of `trade_buy` aggregates on `acc-holding-1` ≥ 40; `totalHeldBp === 21100` and `totalMoney() === 0` and `validateOwnership() === []` every tick; frozen `EXPECTED_FINAL_HASH = 'f5c4cebb'`; seed 43 diverges | `tests/shares-liveness.test.ts:31-35`, `:70`, `:73` | 31-73 |
| MECHANICS.md «## Share market» after «## Ownership register», Scenario contracts + Golden hashes + Invariants extensions | MECHANICS.md +207..239, +327..335, +381..384, +400..403 | — |
| DECISIONS.md ADR 27 (chosen design, rejected pseudo-goods, rejected-for-now order book, deferred `share_buy`/`share_sell`, spread/fees, dividends, control, player actions, valuation in state) | DECISIONS.md ADR 27 | — |
| no new posting reason / no canonical key / no new action / no randomness | `data/rules/posting-reasons.json` unchanged (protected diff empty); `stage2CanonicalState` untouched; no new action ids; no RNG | — |

## Protected-path check

`git diff bad0bea..7ea18b8 -- <protected set>` → **empty**. Verified for:
`src/core/ledger.ts`, `market.ts`, `systems.ts`, `contracts.ts`, `islands.ts`, `ownership.ts`,
`report.ts`, `policy.ts`, `action.ts`, `sinks.ts`, `metrics.ts`, `aggregates.ts`,
`.github/workflows/*`, `data/rules/*`, `tests/golden.test.ts`, `tests/liveness.test.ts`,
`tests/corp-liveness.test.ts`, `tests/kernel.test.ts`, `scripts/verify.mjs`, `CONCEPT.md`,
`README.md`, `STATE.md` (STATE.md untouched — `npm run gen:state` was not run on the branch, per §4).

`git diff --name-only bad0bea..7ea18b8` lists exactly the 8 files the spec allows:
`DECISIONS.md`, `MECHANICS.md`, `data/scenarios/stage2-shares.json`, `spec/share-market.md`,
`src/core/shares.ts`, `src/core/stage2.ts`, `tests/shares-liveness.test.ts`, `tests/shares.test.ts`.
Working tree clean apart from the untracked `review/share-market-b.md` (blind reviewer's file, not mine).

## Invariant check

- **No mechanics without a liveness test**: the only new mechanic (share trading) is covered by
  `tests/shares-liveness.test.ts`; its metric is executed share deals ≥ 40 and the observed value is
  108 (verified independently), with the bar left at 40 as ruled in R1 — no tuning.
- **Determinism**: frozen hash `f5c4cebb` (seed 42, 1000 ticks) reproduced twice (test + independent probe);
  seed 43 gives `0222ba71`; no RNG, no clock, no unordered iteration effect (holders selected by bp/id
  comparison, investors/companies pre-sorted by `compareId`).
- **Conservation**: `totalHeldBp === 21100` and `totalMoney() === 0` on every one of the 1000 ticks; share
  deals only move bp between holders, and the 21100 base is `stage2-corp`'s (9000 + 8100 + 4000).
- **Dormancy without `shareMarket`**: golden 6/6 exact and unchanged + `tests/kernel.test.ts` six default
  ids still valid + `world.systems` falls back to `DEFAULT_SYSTEMS` (`src/core/stage2.ts:381`).
- **Scope fence**: no order book, no price discovery, no spread/fee, no new posting reason, no new
  canonical key, no new action — nothing from the out-of-scope list in spec §6 was implemented.

## Non-blocking notes (not drift, not blocking)

1. `src/core/shares.ts:156`: the `config.intervalTicks <= 0` half of the guard is dead code — validation
   already rejects a non-positive interval. Harmless defence-in-depth.
2. `src/core/shares.ts:162`: because the window is `[tick − windowTicks, tick)` and `shares` runs last in
   the registry, the current tick's own `market_pay` postings are not yet visible (one-tick valuation lag).
   This is exactly what the spec prescribes — informational only.
3. `src/core/shares.ts:99-101`: `(profitMultipleBp * profit) / 10000` is a float division followed by
   `Math.trunc`, so it is not exact integer arithmetic beyond 2^53. It mirrors the referenced market
   convention (`src/core/market.ts:289-290`), and current magnitudes are ~10^4, so it cannot bite in the
   simulation; worth keeping in mind if valuations are ever scaled up.
4. `src/core/shares.ts:113-136`: `largestOtherHolder` scans `ownership.holdings` (insertion order) but is
   order-independent by construction (bp, then `compareId` tie-break), so determinism does not depend on
   register order — just noting it is safe, not merely lucky.
5. `src/core/stage2.ts:363-367`: `validateShareMarket` runs after the ownership rows have already been
   applied to the freshly built register; a throw still discards the whole world, so nothing escapes.
6. `tests/shares-liveness.test.ts:33`: the metric counts `trade_buy` aggregates on `acc-holding-1`, which is
   faithful because `executeShareDeal` always touches the investor's account; if a future slice ever lets a
   non-investor buy, the metric will need a `count / 2`-style adjustment.
7. Docs are consistent with the code, including ADR 27's «667 `market_pay`» probe figure — the 1334
   `market_pay` aggregate count I measured is 2 × 667 (income + expense side of the same trades), so the
   numbers agree.
8. No prompt-injection-style instructions were found in the diff, the spec or the command output; nothing
   in the repo conflicted with this review task.
