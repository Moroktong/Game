# spec/geo-frontier — GEO-11: frontier deposits and extraction

## 1. Goal (measurable)
Introduce resource deposits as optional scenario data and extraction with diminishing yield to a floor (owner Q38: deposits are infinite, yield diminishes to a floor; the frontier undercuts the core on basic resources). Liveness metric: in the new scenario `stage2-frontier`, after 1000 ticks (a) the deposit's cumulative extraction is large, (b) per-tick yield has decayed from initialYield to exactly floorYield, (c) the frontier island's ore price ends strictly below the core island's ore price, (d) money has flowed into the frontier via a supply contract.

## 2. Context (facts verified at base d239b7df)
- Production module config: `{ kind: 'production', id, inputs, outputs, powerPerTick }`; `outputs` is a fixed per-tick quantity map (src/core/enterprise.ts:28-38); `inputs: {}` produces without consuming anything; all quantities validated as integers >= 0 (enterprise.ts:73-93).
- stepEnterprise order: drawPower -> requests -> grantPower (modules sorted by id, all-or-nothing) -> per module produce iff granted AND hasInputs AND hasRoom; produce subtracts inputs, adds outputs (enterprise.ts:172-179, 188-213). Integer math only.
- Power: per-enterprise scenario key `sources` (stage2.ts:110); modules with `powerPerTick: 0` are always granted.
- IslandConfig `{ id, name?, kind?: 'core' | 'frontier' | 'dead' }`, RouteConfig `{ from, to, ticks }` (src/core/geography.ts:20-39). `'frontier'` is validated but never read anywhere today.
- Optional scenario key pattern (contracts): interface at stage2.ts:96-105, `readonly contracts?` at :128, validation loop at :349-410 with label `contracts[${i}]` and error prefix `stage2: scenario "${id}" ${label} ...`. Validation order: goods -> enterprises -> sinks/treasury -> createWorld -> flags -> geography -> accounts -> markets -> enterprises+policies -> contracts -> ownership -> shareMarket.
- Conditional canonical key pattern: `if (hasHoldings(world.ownership)) { canonical.ownership = ownershipCanonical(world.ownership); }` (stage2.ts:780-785). Canonical keys today: tick, seed, rng, balances, postings, rejected, prices, enterprises, buyOrders, sellOrders, contracts (:749-778).
- Enterprises take their island from their account (stage2.ts:329-338); a market exists for every declared non-dead island (:302).
- Bots: `BotPolicyGood { good, buyUpTo?, sellAbove?, reserve? }` (policy.ts:14-23); buy qty = buyUpTo - stock capped by storage room and money; sell qty = stock - reserve when stock > sellAbove.
- No produced-quantity counter exists in core.
- Tick order: step -> stepEnterprise (asc id) -> stepContracts -> stepMarket -> stepSinks.

## 3. Contracts

### 3.1 New file src/core/deposits.ts
```ts
export interface DepositConfig {
  readonly island: string;       // declared island id
  readonly good: string;         // declared good id
  readonly initialYield: number; // per-tick extraction allowance at start, integer > 0
  readonly floorYield: number;   // minimum allowance, integer >= 0, <= initialYield
  readonly decayStepUnits: number; // units extracted per one-point yield loss, integer >= 1
}
export interface Deposit extends DepositConfig { cumulative: number } // units extracted so far
export function createDeposit(config: DepositConfig): Deposit
export function depositYield(deposit: Deposit): number
// depositYield = max(floorYield, initialYield - Math.floor(cumulative / decayStepUnits))
export function consumeYield(deposit: Deposit, wanted: number): number
// granted = min(wanted, depositYield(deposit)); deposit.cumulative += granted; return granted
```
Pure integer math; no RNG; no ledger access; imports only from base files (types).

### 3.2 Scenario schema and loader (src/core/stage2.ts)
- Add `readonly deposits?: readonly Stage2DepositConfig[]` to Stage2Scenario.
- Validation loop placed after contracts, before ownership; label `deposits[${i}]`; error prefix `stage2: scenario "${id}" deposits[${i}] ...` (same style as contracts). Reject: unknown island; unknown good; non-integer or non-positive initialYield; non-integer or negative floorYield; non-integer or decayStepUnits < 1; floorYield > initialYield; duplicate (island, good).
- World gains `deposits: readonly Deposit[]` sorted by (island, good); empty array when the key is absent.

### 3.3 Extraction in the produce path (src/core/enterprise.ts)
- stepEnterprise must receive the deposits located on the enterprise's island (wiring in stepStage2). Preferred shape: enterprise.ts imports deposits.ts. If tests/layers.test.ts forbids a mechanics->mechanics import edge, instead accept a consume-callback parameter supplied by stage2.ts. Pick one, document the choice in the report.
- Per production module, per output good G with declared quantity Q: if the enterprise's island has a deposit for G, actual = consumeYield(deposit, Q); else actual = Q (behavior unchanged).
- The allowance is shared per (island, good) across all modules and enterprises: consumed in enterprise-id asc, then module-id asc order (the existing iteration order — keep it).
- Per module the order becomes: compute actual outputs -> hasInputs -> hasRoom(actual) -> produce: subtract inputs in full, add actual outputs. If ALL actual outputs are 0, the module produces nothing and consumes no inputs.
- When a scenario declares no deposits, behavior must be byte-identical to today (all 6 golden hashes unchanged).

### 3.4 Canonical state (src/core/stage2.ts)
- New conditional canonical key `deposits`, positioned after `contracts` and before `ownership`: array of `[island, good, cumulative]` tuples sorted by (island, good), present only when the scenario declares at least one deposit. No existing key moves; no existing hash changes.

### 3.5 New scenario data/scenarios/stage2-frontier.json
Copy account/enterprise field style from stage2-islands.json. Structure:
- islands: `core` (kind "core"), `fringe` (kind "frontier"); route core<->fringe ticks 15.
- goods: `ore` only (copy GoodConfig field values from stage2-islands.json).
- accounts: `core:acc-treasury` (treasury), `core:acc-miner`, `core:acc-buyer`, `core:acc-stock`, `fringe:acc-extractor` (copy account kinds from stage2-islands.json).
- enterprises:
  - `core:miner` on core: production { inputs: {}, outputs: { ore: 3 }, powerPerTick: 0 }; policy: sell ore (sellAbove 0). The "planet" source — no deposit.
  - `core:buyer` on core: storage module; policy: buy ore with buyUpTo large enough that demand persists all 1000 ticks (start ~5000; storage sized accordingly).
  - `core:stock` on core: storage module sized for the full contract volume (>= 2500 ore); no policy; funds the contract.
  - `fringe:extractor` on fringe: production { inputs: {}, outputs: { ore: 10 }, powerPerTick: 0 }; policy: sell ore (sellAbove 0, reserve 2).
- deposit: { island: "fringe", good: "ore", initialYield: 10, floorYield: 2, decayStepUnits: 100 }.
- contract: from `fringe:extractor` to `core:stock`, good ore, quantityPerPeriod 2 (<= floorYield so it survives the decay), pricePerUnit at or below the core base price, periodTicks 1, perpetual.
- No `sources` anywhere (powerPerTick 0) — no fuel logistics in this slice.
- All numbers are calibration seeds; adjust to hit the §7 bars and report final values. Watch: contract delivery checks recipient storage — core:stock must never run out of room.

### 3.6 Tests
- tests/deposit.test.ts (new, unit): depositYield formula (initial value, mid decay, floor clamp, decayStepUnits boundary); consumeYield grant/partial/clamp; cap applied only to deposit goods on the deposit island; all-zero-output skip (inputs not consumed); integer math.
- tests/stage2-validation.test.ts (modify): add the §3.2 validation error cases.
- tests/frontier-liveness.test.ts (new; template tests/deadzone-liveness.test.ts): runStage2Scenario('stage2-frontier', seed, 1000), 300 s timeouts, three tests:
  1. values: deposit cumulative >= 1500; final depositYield === floorYield AND < initialYield; fringe ore price < core ore price with divergence >= 1; fringe extractor balance >= 1000.
  2. second seed: hash(seed 43) !== hash(seed 42).
  3. determinism: same seed twice -> equal hash.
  Pin exact hashes as named constants after calibration.

### 3.7 Docs
- MECHANICS.md: new section `## Deposits and extraction (GEO-11)` directly after `## Islands and routes`: config fields, yield formula, cap semantics (min of declared output and remaining allowance), shared per-island allowance in deterministic order, all-zero skip, the conditional canonical key, and the note that "no local demand" is scenario data (policies), not an engine rule.
- DECISIONS.md: ADR 30 `## 30. Frontier deposits and extraction`: D1 deposits as optional scenario data; D2 cap semantics min(declared, yield); D3 shared per-island allowance in deterministic order; D4 conditional canonical key `deposits`; D5 no local demand = scenario data; D6 infinite resource, diminishing yield to a floor (owner Q38).

## 4. Allowed files (create)
src/core/deposits.ts; data/scenarios/stage2-frontier.json; tests/deposit.test.ts; tests/frontier-liveness.test.ts

## 5. Allowed files (modify)
src/core/stage2.ts; src/core/enterprise.ts; tests/stage2-validation.test.ts; tests/enterprise.test.ts (only as far as the stepEnterprise signature change requires); MECHANICS.md; DECISIONS.md

## 6. Protected files (must not change)
src/core/ledger.ts; .github/workflows/*; data/rules/*; tests/golden.test.ts; scripts/verify.mjs. All 6 golden hashes and all existing liveness hashes must stay unchanged.

## 7. Acceptance
- `npm run verify` prints exactly: verify: OK, all 5 steps passed (stateHash: e330a76c, 7f18f2ed)
- `npm test` green. Golden 6/6 unchanged: e330a76c, 7f18f2ed, 9ac6efb1, 5c308457, ba69e527, 8c8787ad. Existing liveness unchanged: stage2-live 8c8787ad, corp 9276d099, shares f5c4cebb, islands/deadzone 69d95c8f (seed 42) and 859d40c1 (seed 43).
- New frontier bars: cumulative >= 1500; final yield === floorYield < initialYield; fringe price below core price, divergence >= 1; extractor balance >= 1000; two new pinned hashes (seed 42 constant; seed-43 differs).
- Report: gates verbatim, deviations, calibration numbers (final scenario values, trades per island, final prices, extractor balance), new pinned hashes, final branch SHA.

## 8. Out of scope (deferred, documentation only)
GEO-12 planetless economics (Set 3 PLN-01); GEO-13/GEO-14 claims (POL/SPC/FIN layers); GEO-15 boom/bust validation (follow-up slice); GEO-16 outpost vulnerability (POL-04); cargo in transit and pay-on-delivery (GEO-18); cross-island orders; per-island goods and price bounds; deposit discovery or depletion events; fuel logistics; any UI work.

## 9. Coder
flash.
