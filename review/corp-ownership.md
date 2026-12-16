# review/corp-ownership — verdict (canonical reviewer)

Verdict: ACCEPT

Reviewer note: I read the spec in full, the full diff `24b48fe..202080ec`, every new/changed file, and re-ran
the gates in the worktree (typecheck OK; `npm test` 24 files / 298 tests passed; `npm run verify` 5/5
`verify: OK, all 5 steps passed (stateHash: e330a76c, 7f18f2ed)`; golden table 6/6 exact). Nothing in the
worktree was modified except this file. I did not read `review/corp-ownership-b.md`.

## Spec compliance

Every contract of §3 and §4 is implemented as written; no silent deviations.

- **§3.1 `src/core/ownership.ts` (new, 248 lines)** — all 12 declared exports/constants/interfaces present with
  the exact signatures from the spec block (spec:35-113): `FULL_CAPITAL_BP` (ownership.ts:20),
  `Ownership` (:23), `ShareDeal` (:28), `createOwnership` (:40), `heldShares` (:45), `totalHeld` (:50),
  `freeFloat` (:59), `issueShares` (:89), `transferShares` (:108), `executeShareDeal` (:135),
  `validateOwnership` (:151), `hasHoldings` (:181), `ownershipCanonical` (:189), `OwnershipStats` (:204),
  `ownershipStats` (:216). Layer rules hold: the only import is `./ledger` (ownership.ts:17) — no `stage2`,
  no `prototype/sim/ui`, no Date/random/fs. Sorting is plain `<`/`>` comparison (ownership.ts:196-200), no
  `localeCompare`.
- **Atomicity (spec:11, spec:116)** — `executeShareDeal` runs every register-side check first (ownership.ts:138-143:
  non-integer/≤0 bp, non-integer/≤0 priceCents, buyer===seller, either === companyId, buyerAccount===sellerAccount,
  insufficient stake), then `post(ledger, buyerAccount, sellerAccount, priceCents, 'trade_buy')` (:146), and
  only on `true` the (already validated) transfer (:147). `priceCents` invalid → `false` without calling `post`.
  A rejected posting returns `false` before any register mutation; a bad register returns `false` before any
  posting. Matches "a failed side leaves BOTH sides untouched".
- **Zero-entry hygiene (spec:117)** — `writeHolding` (ownership.ts:64-83) deletes a 0 entry and the emptied inner
  `Map`; `issueShares`/`transferShares` both route through it, so `heldEntries` and the canonical form never
  contain zeros.
- **`validateOwnership` (spec:118)** — reports non-integer/≤0 bp (ownership.ts:158-161), self-holding (:162-164),
  and per-company `totalHeld > FULL_CAPITAL_BP` (:169-175); returns `[]` for a healthy register. Disclosure
  format is Russian and names holder/company/bp, which is what tests/golden expectations rely on.
- **`ownershipStats` (spec:100-112, spec:203-205)** — `companies`, `heldEntries`, `totalHeldBp`, `controlling`
  with the strict `> 5000` threshold (ownership.ts:239); documented as a metric, not a game rule
  (ownership.ts:215, MECHANICS.md:203-205).
- **§3.2 `src/core/stage2.ts`** — `OwnershipRow` added (stage2.ts:99-104), `ownership?: readonly OwnershipRow[]`
  on `Stage2Scenario` (:121), `readonly ownership: Ownership` on `Stage2World` with the exact spec doc comment
  «Реестр долей. В каноническое состояние входит только при наличии записей.» (:136-137). `createStage2World`
  builds the register from `scenario.ownership ?? []` via `createOwnership()` + `issueShares()` and throws in the
  existing `stage2: сценарий "…" ownership[i]: …` Russian style for: undeclared holder (:336-340), undeclared
  company (:341-345), and `issueShares` returning false (:346-350, covering non-integer/≤0 bp, self-holding,
  over-issue). The register is put on the world (:358). `stage2CanonicalState` builds the object first and then
  appends `canonical.ownership = ownershipCanonical(world.ownership)` **after** `contracts`, **only** when
  `hasHoldings(world.ownership)` (:509-551) — the first conditional key in canonical state, exactly as spec:134-140.
- **§3.3 `data/scenarios/stage2-corp.json`** — `id`/`name` header as specified, the four stage2 enterprises plus
  `holding-1` on new `acc-holding-1` (kind `player`, balance `5000000`), `acc-smelter-1` raised to `3000000`,
  no `sinks`/`contracts`/`policy`/`flags`, and the five `ownership` rows exactly as specified: 4000/5000 on
  `mine-1`, 5100/3000 on `mine-2`, 4000 on `factory-1` (stage2-corp.json:67-73).
- **§3.4 `tests/ownership.test.ts` (11 tests)** — all eight minimum items are covered: issue/`heldShares`/
  `totalHeld`/`freeFloat` consistency (:64-81); issue rejects non-integer, ≤0, self-holding, over-issue;
  `transferShares` rejects insufficient stake, self-transfer, non-integer bp, moves bp and removes emptied
  entries; `executeShareDeal` success moves money and shares and returns true (:146-163); unfunded buyer →
  `false`, register and balances unchanged, no posting (:165-180); unknown account → `false`, nothing changed
  (:182-194); register-side rejections never reach `post` (:196-216); `validateOwnership` `[]` on a good
  register plus each corruption of a hand-built bad register (:220-247); `ownershipStats` counts on a fixed
  register, including the strict `> 5000` boundary (:249-275); `ownershipCanonical` sorting/no-zeros (:277-300).
- **§3.5 `tests/corp-liveness.test.ts` (2 tests)** — `runStage2Scenario('stage2-corp', 42, 1000, onTick)`
  (:84-96); one deal on every `tick > 0 && tick % 10 === 0` with `k = tick / 10`, odd k → `holding-1` buys 100 bp
  of `mine-1` from `smelter-1`, even k → reverse, `priceCents = 50000`, accounts `acc-holding-1`/`acc-smelter-1`
  (:64-75); every tick `validateOwnership === []`, `totalHeldBp === 21100`, per-company free float constant
  `mine-1: 1000`, `mine-2: 1900`, `factory-1: 6000` (:91-95); final `executed === 100`, `rejected === 0`,
  `companies === 3`, `heldEntries === 5`, `controlling === 1` (:118-133); `EXPECTED_FINAL_HASH = '9276d099'`
  frozen and asserted (:48, :136); determinism: seed 42 twice identical, seed 43 different (:141-154).
- **§4 Docs** — `MECHANICS.md` gains «## Ownership register» immediately after «## Contracts» (MECHANICS.md:179-208)
  covering register-beside-ledger, bp semantics, `FULL_CAPITAL_BP`, the one atomic deal function, the
  canonical-only-when-non-empty rule, the `ownership` scenario key, and control as reporting-only (> 5000 bp);
  «Scenario contracts» gets the `ownership` paragraph (MECHANICS.md:290-293); «Golden hashes» states the six
  hashes are unchanged and records the new frozen `9276d099` (MECHANICS.md:335-338); «Invariants» gains the
  register invariants (MECHANICS.md:350-353). `DECISIONS.md` gains ADR 26 «Ownership register: shares in basis
  points beside the ledger» covering all six points required by spec:183 (DECISIONS.md:506-543).
- **§5 Acceptance** — re-run by me in the worktree: `npm run typecheck` clean; `npm test` 24 files / 298 tests
  passed (22+2 files, +13 tests = 11 ownership + 2 corp-liveness); `npm run verify` → `verify: OK, all 5 steps
  passed (stateHash: e330a76c, 7f18f2ed)`; golden table 6/6 exact. `git status --porcelain` in the worktree shows
  only the untracked reviewer files; the spec commit `91de873` and the implementation commit `202080e` are clean.
- **§5.2 Hashes** — `tests/golden.test.ts` untouched and still lists `e330a76c, 7f18f2ed, 9ac6efb1, 5c308457,
  ba69e527, 8c8787ad`; `scripts/verify.mjs` untouched with baselines `e330a76c`/`7f18f2ed`; `tests/liveness.test.ts`
  `EXPECTED_FINAL_HASH = '8c8787ad'` untouched; `tests/corp-liveness.test.ts` freezes its own `9276d099`
  (reproduced in my re-run).
- **§5.4 Protected files** — `git diff 24b48fe..202080e --stat` over `src/core/ledger.ts`, `.github/`,
  `data/rules/`, `tests/golden.test.ts`, `scripts/verify.mjs`, `tests/liveness.test.ts`, `src/core/market.ts`,
  `src/core/contracts.ts`, `src/core/systems.ts`, `src/core/islands.ts`, `CONCEPT.md`, `README.md`, `STATE.md`
  is **empty**. The whole diff is the 8 files of §3/§4 (1133 insertions, 3 deletions, no other file).
- **§6 Out of scope** — nothing added: no new posting reason (`POSTING_REASONS` and
  `data/rules/posting-reasons.json` untouched; deals post `'trade_buy'`), no new system in `DEFAULT_SYSTEMS`
  (stage2.ts:368+ unchanged), no player action, no market/contracts/bots/price/dividend/vote logic. The only
  private helper is the non-exported `writeHolding` (ownership.ts:64), which the spec's own notes imply
  (spec:117) — not a deviation.

## Concept drift

None.

- CONCEPT.md §5 (line 31): «Товары, акции, мощность хранятся в реестрах рядом с книгой. Запись в книгу и в
  реестр делает одна атомарная функция сделки.» → `Ownership` lives beside `Ledger` (ownership.ts:17,23-25), and
  `executeShareDeal` (ownership.ts:135-148) is that one atomic function: book and register move together or not at
  all. Direct match.
- CONCEPT.md §5 (line 30) «Деньги только проводками двойной записи, баланс всегда 0» → the register never touches
  balances itself (ownership.ts:145-147); money moves only through `post()` in `ledger.ts`, which is unmodified.
- CONCEPT.md §6 (line 37) «Доли дают голоса и контроль: дивиденды идут из прибыли, совет назначает управляющих,
  холдинг стоит над компаниями» → not contradicted: votes, dividends, managers and control effects are explicitly
  out of scope for this step (spec:214-215), and the code/MECHANICS say so out loud — the `> 5000 bp` control
  threshold is a *reported metric*, not a game rule (ownership.ts:211,215,239; MECHANICS.md:203-205). CONCEPT.md
  §6 line 36 and §7 line 43 put the implementation order as credits → shares → bonds/hierarchies, so an
  ownership substrate without political effects is the intended increment, not concept drift. Note only that the
  «доли без голоса как параметр доли» (CONCEPT.md:37) — a per-share voting flag — does not exist yet and is not
  deferred in writing (spec:214 mentions votes but not the no-vote share parameter); this is a future-mechanics
  gap, not a contradiction of canon in this step.
- CONCEPT.md naming: the register uses «доли/держатель/компания» (shares/holder/company) rather than
  «акции» (stock certificates) — consistent with §6's wording «доли владения» (CONCEPT.md:7).

## Mechanics drift

None. All MECHANICS invariants hold and the hash surface is untouched.

- **Sum of balances = 0** — no ledger change at all (ledger.ts is in the protected set and its diff is empty);
  `executeShareDeal` only calls the existing `post`, which already enforces the invariant, and my re-run of
  `tests/invariants.test.ts`, `tests/ledger.test.ts`, `tests/prototype.test.ts` and `npm run verify` kept it.
- **Determinism** — no clock, no `Math.random`, no `fs`, no timers in `src/core/ownership.ts` (single import,
  ownership.ts:17); all randomness still comes from `world.rng`. `ownershipCanonical` sorts by
  (holder, company) with plain string comparison (ownership.ts:189-201), so the canonical form is independent of
  `Map` insertion order. `tests/determinism.test.ts` and `tests/purity.test.ts` pass.
- **Golden-hash stability** — `stage2CanonicalState` keeps the existing key order (`tick … contracts`) and adds
  `ownership` **last, only when `hasHoldings` is true** (stage2.ts:509-551). Every golden scenario
  (prototype-market, stage2, stage2-bots, stage2-live) has no `ownership` rows, so their serialization is
  byte-identical: the golden table is untouched and passes 6/6 exact (`e330a76c, 7f18f2ed, 9ac6efb1, 5c308457,
  ba69e527, 8c8787ad`), `scripts/verify.mjs` baselines `e330a76c`/`7f18f2ed` match, `tests/liveness.test.ts`
  `8c8787ad` matches, and the new `stage2-corp` run pins its own `9276d099` (stable across my re-run and across
  the two seed-42 runs inside the test). No rotation-policy violation (D7): no existing hash changed.
- **Tick order / systems / market / contracts** — untouched; no system was added or reordered
  (stage2.ts:368-374 `DEFAULT_SYSTEMS` is byte-identical), so per-tick ordering and per-system application are
  unchanged. All 298 tests including `tests/layers.test.ts`, `tests/purity.test.ts`, `tests/kernel.test.ts` pass.
- **Protected paths** — empty diff, verified above.

## Non-drift bugs

None blocking; the following are notes only (gates are green and none of them changes intent).

1. **Placement of the ownership block** (stage2.ts:329-351) is *after the contracts loop*, while spec:133 says
   "after the enterprises loop". Pure ordering nit: `seenEnterprises` is already complete, and `contracts` does
   not read `ownership`, so the only observable difference is which error surfaces first in a doubly-broken
   scenario. No behavioural impact.
2. **`executeShareDeal` couples two functions implicitly** (ownership.ts:143 vs :147): the pre-checks duplicate
   the conditions inside `transferShares`, so the post cannot succeed and the transfer then fail. If
   `transferShares` were ever tightened (e.g. a new rule), the money would move without the share moving. Today
   the two are in sync; a comment or a shared validation helper (e.g. `canTransferShares(...)`) would keep them
   from drifting apart later. Style/robustness only.
3. **No unit test for the new scenario-validation throws** in `createStage2World` (undeclared holder, undeclared
   company, `issueShares === false` for non-integer/≤0 bp, self-holding, over-issue). §3.4's minimum list does
   not require it and `tests/stage2-validation.test.ts` was left untouched, so this is a coverage gap rather
   than a spec miss.
4. **`ownershipStats` silently skips invalid rows** (ownership.ts:222 `if (!Number.isInteger(bp) || bp <= 0)
   continue;`) while `validateOwnership` reports them. That is fine for a metric over a validated register, but
   the asymmetry is undocumented; a one-line comment would help.
5. **No write-side entry point for future mechanics.** `ownership` is on the world and serialized, but there is
   no action/system that calls `executeShareDeal` outside the test; that is correct for §6 (no player action, no
   new system), just noting that the register is currently read-only from the simulation's point of view.
6. Minor wording: `DECISIONS.md` ADR 26 says "the register is read-only observation for every existing
   mechanic" — true today; it will need an ADR amendment when a corp mechanic starts reading it for rules
   (control, dividends).

## Conditions (only if CONDITIONAL)

None — verdict is ACCEPT.
