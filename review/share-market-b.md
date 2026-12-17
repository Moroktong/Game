# Drift review — spec share-market (Set 1, FIN-03 slice 1)

- Spec id: share-market (rev.2, commit f90c6dd)
- Base SHA: bad0beab3c1878cf84bf135570e43f8dfb9695e0
- Final SHA: 7ea18b8e50a6ffb649b27a67500934b2663bcf2b
- Date: 2025-07-22 (review run)
- Reviewer role: blind independent drift reviewer (share-market-b)
- Spec sha256: d2e4060c8271a6ee74d55f1a7439541f7a1a568f54c9b034e3a0491265775e0a

## Verdict

**ACCEPT** — the intent of spec rev.2 is implemented; no concept or mechanics drift found.

## Gate re-run results (worktree /home/agora/worktrees/share-market)

- `npm run typecheck` — exit 0 (tsc --noEmit, clean).
- `npm test` — exit 0; **26 test files / 329 tests passed** (matches spec §5.2: 24 + 2 new).
- `npm run verify` — prints exactly `verify: OK, all 5 steps passed (stateHash: e330a76c, 7f18f2ed)` (matches spec §5.3).
- Golden hashes unchanged (tests/golden.test.ts green: e330a76c, 7f18f2ed, 9ac6efb1, 5c308457, ba69e527, 8c8787ad); shares-liveness green with frozen hash `f5c4cebb`, seed 43 diverges.

## Drift findings

### Concept drift: none

- CONCEPT.md untouched (protected diff empty); FIN-03 slice-1 intent (bot investors trade shares at a ledger-derived valuation, no order book) is exactly what `src/core/shares.ts` implements.
- Reflexivity rule (spec §1.2): `PROFIT_REASONS = POSTING_REASONS.filter(r => r !== 'trade_buy')` (shares.ts:57-59) and `operatingProfit` sums only those reasons (shares.ts:70-88). `trade_buy` remains posted only by `executeShareDeal` (ownership.ts, protected/unchanged). Unit test shares.test.ts:147-150 proves trade_buy flows do not move the valuation input.

### Mechanics drift: none

Checked item by item against spec §3.1–§3.6 and MECHANICS.md:

- `shareValuationCents` = `clamp(trunc(base + profitMultipleBp*profit/10000), floor, cap)`, inclusive, `Math.trunc` — shares.ts:96-105; matches spec §3.1 and MECHANICS.md "Share market".
- `largestOtherHolder`: max bp excluding the investor, tie → smaller id via `compareId`, `undefined` when alone — shares.ts:112-131.
- `createShareMarketSystem`: LegacySystem `id: 'shares'` (shares.ts:145); interval gate `tick % intervalTicks !== 0 → return` (shares.ts:149-150); investors then companies in `compareId` order (shares.ts:143-144, 154, 160); profit > 0 → buy `lotBp` from largest other holder; profit < 0 → sell `lotBp` (skip if `heldShares < lotBp`); profit === 0 → nothing (shares.ts:172-200); skip on `price <= 0` and missing counterparty (shares.ts:166-171); every deal via `executeShareDeal` with `priceCents = price`, silent no-op on refusal, no randomness, no persistent state — matches spec §3.1 steps 1-5 verbatim.
- stage2.ts wiring: `shareMarket?: ShareMarketConfig` on `Stage2Scenario` (stage2.ts:124-128); validation after ownership validation with the exact rule set of spec §3.2 (`validateShareMarket`, stage2.ts:384-455, throws `stage2: сценарий "…" shareMarket…`); `systems: shareSystem ? [...DEFAULT_SYSTEMS, shareSystem] : DEFAULT_SYSTEMS` (stage2.ts:381); `DEFAULT_SYSTEMS` and `stage2CanonicalState` unmodified.
- Scenario `data/scenarios/stage2-shares.json`: verified byte-identical to stage2-corp except `id`, `name`, added `policy` blocks, and `shareMarket` (diff + structural comparison). Policies = stage2-bots verbatim for smelter-1/factory-1 (checked equal) and mines with exactly the one ruling-R1 change: ore `sellAbove: 9, reserve: 0` (bots have 20/10). `holding-1` has no policy. `shareMarket` block matches spec §3.3 JSON exactly (investors [holding-1], windowTicks 100, intervalTicks 10, lotBp 100, three companies base 20000 / multiple 5000 / floor 1000 / cap 200000). totalHeldBp base 21100 preserved.
- Tests: `tests/shares.test.ts` covers every §3.4 bullet (valuation zero/±/both clamps/truncation; operatingProfit sees market_pay both ways, excludes trade_buy, half-open window; largestOtherHolder max/tie/exclude/alone; trade rule buy/sell/zero/interval/price≤0/no counterparty/lot shortfall; wiring 7-vs-6 systems; all 10 validation throws). `tests/shares-liveness.test.ts` mirrors §3.5: seed 42, 1000 ticks via `runStage2Scenario`, metric = sum of `count` over `trade_buy` aggregates on `acc-holding-1` ≥ 40, `totalHeldBp === 21100` every tick, frozen `EXPECTED_FINAL_HASH = 'f5c4cebb'`, seed 43 diverges.
- Docs: MECHANICS.md gains `## Share market` (after Ownership register), Scenario contracts `shareMarket` paragraph, Golden-hashes note (six unchanged; stage2-shares pins its own hash), Invariants additions — all consistent with the code. DECISIONS.md ADR 27 records the chosen design, the rejected pseudo-goods and order-book alternatives, and the deferred items — matches spec §3.6.
- No new posting reason (ledger.ts untouched; `POSTING_REASONS` unchanged), no new canonical key, no new action, no randomness (purity tests green).

## Protected-path check

`git diff bad0bea..HEAD -- src/core/ledger.ts src/core/market.ts src/core/systems.ts src/core/contracts.ts src/core/islands.ts src/core/ownership.ts src/core/report.ts src/core/policy.ts src/core/action.ts src/core/sinks.ts src/core/metrics.ts src/core/aggregates.ts .github/workflows/* data/rules/* tests/golden.test.ts tests/liveness.test.ts tests/corp-liveness.test.ts tests/kernel.test.ts scripts/verify.mjs CONCEPT.md README.md` → **empty**. Confirmed directly.

## Invariant check

- New mechanic has a liveness test: yes (`tests/shares-liveness.test.ts`, metric = executed share deals ≥ 40; green).
- Determinism: frozen seed-42 hash `f5c4cebb` matches; seed 43 diverges (test green).
- Conservation: `totalHeldBp === 21100` asserted on every tick of the 1000-tick run (green); `totalMoney === 0` also asserted every tick.
- Dormancy: without `shareMarket` the registry is the six defaults (unit test shares.test.ts:265-271) and all six golden hashes + both verify baselines are byte-identical — the DEFAULT_SYSTEMS path is untouched.

## Non-blocking notes (bugs/style, not drift)

1. shares.ts:149 — `config.intervalTicks <= 0` guard is redundant: `validateShareMarket` already rejects `intervalTicks <= 0`, so the system can never be built with a non-positive interval. Harmless defensive code.
2. shares.ts:166 — the `price <= 0` skip is unreachable for loader-validated scenarios (`floor ≥ 1` and `cap ≥ floor` force `price ≥ 1`). The spec explicitly mandates the check, and the unit test reaches it only by constructing a config that bypasses the loader — per spec, not drift.
3. shares-liveness.test.ts asserts `totalMoney === 0` every tick in addition to the spec's minimum — extra coverage, no issue.
4. The liveness test's 300_000 ms per-test timeout is generous but consistent with corp-liveness style; no action needed.

## Conditions

None (ACCEPT).
