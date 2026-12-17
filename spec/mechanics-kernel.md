# spec/mechanics-kernel — mechanics kernel (behavior-preserving)

- **ID:** mechanics-kernel
- **Base SHA:** e4218a97650257f0928b77867ebbd57f7f515ffe (main; not pushed)
- **Coder:** glm (critical core: determinism-sensitive src/core wiring)
- **Review:** double (cell 1 canonical + cell 4 blind)

## 1. Goal

Introduce the mechanics kernel — the infrastructure that lets new mechanics plug in as systems without rewriting the tick loop — with ZERO behavior change:

1. ordered **registry of systems** executed by `stepStage2`;
2. **decide/apply contract** for new systems (pure decide → intents → `applyAction`);
3. deterministic **per-mechanic RNG streams** `mechanicRng(seed, tick, mechanicId)` that never touch `world.rng`;
4. **scenario feature flags** (closed set, validated, default-off);
5. **island namespace for account ids** (additive; existing scenarios byte-identical).

The kernel adds NO game mechanics, NO new posting reasons, NO canonical-state changes, NO threads. Oracle: all six golden hashes are EXACTLY unchanged (§7) and the existing suite (260 tests / 21 files) stays green with wiring-only diffs in `tests/helpers/sim.ts`, `tests/liveness.test.ts`, `tests/stage2-live.test.ts`, `tests/report-aggregates.test.ts`, and `tests/policy.test.ts` (ruling mechanics-kernel-R1; no assertion, threshold, or hash-value edits). Liveness-rule compliance: the kernel changes no metric by itself; its gate is the liveness suite (L1–L9, S1–S4, thresholds and assertions unchanged) plus the six golden hashes.

## 2. Context (facts at base SHA)

- Tick order today (`stepStage2`, stage2.ts:275, documented :5-12): `step` → `stepEnterprise` per enterprise asc id (+`powerConsumedThisTick`) → `stepContracts` → `stepMarket` → `stepSinks`. Bots run OUTSIDE `stepStage2` today: `stepBots` (policy.ts:195) is called before `stepStage2` every tick by `src/sim/cli.ts:130`, `src/sim/bench.ts:139`, `tests/helpers/sim.ts:58-62`, `tests/liveness.test.ts:91`, `tests/stage2-live.test.ts:403`, `tests/report-aggregates.test.ts:229`, and the stage2 stepping loops in `tests/policy.test.ts:268,289,303` (its direct unit tests at :243/:253 test the definition).
- `applyAction` (action.ts:193) is the single action entry; kinds `placeOrder` (:123) and `createContract` (:161); never throws. Bots already follow decide→apply: `decideBotActions` (policy.ts:117) → `stepBots` → `applyAction`, per enterprise, decide/apply interleaved per enterprise.
- Balance writes ONLY in ledger.ts:98 (enforced tests/purity.test.ts:60-69).
- src/core consumes NO rng today (rng use in src/ only in src/prototype/market.ts:232,236,257). `rng.state` is part of canonical state (world.ts:68, stage2.ts:367).
- rng.ts: mulberry32, `createRng(seed)` with `seed>>>0`, `Rng {state: number}`. hash.ts: `fnv1a(string)` → 8-hex FNV-1a 32-bit.
- Account ids are verbatim from scenario data (stage2.ts:138,149 `openAccount`); `Account {id, name, kind}`; `AccountKind 'mint'|'treasury'|'market'|'player'`. No island/namespace API exists. Aggregates key `` `${tick}|${accountId}|${reason}|${direction}` `` — `|` forbidden in ids/reasons (aggregates.ts:20-42).
- `stage2CanonicalState` (stage2.ts:344) = {tick, seed, rng, balances, postings, rejected, prices, enterprises, buyOrders, sellOrders, contracts}; `stage2StateHash` :399. ANY new field changes every hash.
- Scenario schema (stage2.ts:77): `Stage2Scenario` extends `CoreScenario {id, name, startEpochDay, hoursPerDay?}` + goods, accounts `{id, name, kind, balance}`, enterprises (+`sources?`, `policy?`), `contracts?`, `sinks?`. Opt-in today via optional fields (sinks zero=off, sinks.ts:75-77).
- layers.test.ts: BASE_FILES {core/rng, hash, calendar, ledger, types, aggregates}; every other src/core file is auto-classified as a mechanic (file-per-mechanic boundary). purity.test.ts bans Date.now/new Date/Math.random/performance/window/document/localStorage/fetch/timers/node:fs/process. in core and `balances.set(` outside ledger.ts.
- Golden table (tests/golden.test.ts:22-29): prototype-market 42/10000 `e330a76c` · stage2 42/0 `7f18f2ed` · stage2 42/1000 `9ac6efb1` · stage2-bots 42/1000 `5c308457` · stage2-bots 42/10000 `ba69e527` · stage2-live 42/1000 `8c8787ad`.

## 3. Contracts

### 3.1 New file `src/core/systems.ts`

```ts
import type { Action } from './action';
import type { Rng } from './rng';
import type { Stage2World } from './stage2'; // TYPE-ONLY import (no runtime cycle)

export type SystemIntent = Action; // future specs extend the Action union

export interface LegacySystem {
  readonly id: string;               // stable, lowercase; feeds mechanicRng streams
  step(world: Stage2World): void;    // mutates directly (existing mechanics)
}

export interface DecidingSystem {
  readonly id: string;
  decide(world: Readonly<Stage2World>): SystemIntent[]; // PURE: no mutation, no world rng
  apply?(world: Stage2World, intents: SystemIntent[]): void; // default: sequential applyAction
}

export type MechanicsSystem = LegacySystem | DecidingSystem;

export function runSystems(world: Stage2World, systems: readonly MechanicsSystem[]): void;
export function isDecidingSystem(s: MechanicsSystem): s is DecidingSystem;

// Deterministic per-mechanic stream. Contract:
// - pure function of (seed, tick, mechanicId); equal args -> identical sequences;
// - NEVER reads or advances world.rng (world.rng.state must be untouched);
// - mechanicId non-empty, no '|'.
// PINNED derivation (do not change later — streams must stay stable):
// createRng(parseInt(fnv1a(`${seed}|${tick}|${mechanicId}`), 16) >>> 0)
export function mechanicRng(seed: number, tick: number, mechanicId: string): Rng;

// Closed flag set; a flag name is registered by the spec that owns its mechanic. EMPTY in this spec.
export const KNOWN_FLAGS: readonly string[];
export function validateFlags(raw: unknown): Record<string, boolean>; // throws on unknown key / non-boolean
```

Rules:
- `runSystems` executes systems in array order. For a `DecidingSystem`: `decide` first (must not mutate), then `apply` (default: intents applied sequentially via `applyAction`, in array order). Future parallelism will merge by sorted system id — document in MECHANICS, do NOT implement here.
- `systems.ts` must not import from `stage2.ts` at runtime (type-only). If any runtime import cycle surfaces, resolve it with type-only imports; do not restructure modules.

### 3.2 New file `src/core/islands.ts`

```ts
export const DEFAULT_ISLAND = ''; // no island -> id stays verbatim (backward compat)
export function islandAccountId(island: string | undefined, accountId: string): string;
// island undefined or '' -> accountId unchanged; else `${island}:${accountId}`
export function validateIslandId(island: string): void;   // throws unless /^[a-z0-9][a-z0-9-]*$/
export function validateAccountIds(ids: Iterable<string>): void; // throws on empty, '|', duplicates
```

Separator `:`; island ids are restricted to `[a-z0-9-]` so prefixing is injective. Account ids keep the existing data conventions; `|` stays forbidden (aggregates key constraint).

### 3.3 `src/core/stage2.ts` (modify)

- `Stage2Scenario` gains `flags?: Record<string, boolean>`. `Stage2AccountConfig` gains `island?: string`.
- `createStage2World`:
  - validates flags via `validateFlags`, stores the result as a TRANSIENT `world.flags` field (absent → `{}`);
  - namespaces account ids: effective id = `islandAccountId(acc.island, acc.id)`; opens accounts under effective ids; translates EVERY account reference in the loader (grep `accountId` in stage2.ts; at minimum enterprise `accountId`) through the raw→effective map; unknown reference → throw (fail-loud);
  - validates effective ids via `validateAccountIds` and island ids via `validateIslandId`;
  - builds the default registry and stores it as a TRANSIENT `world.systems` field.
- Default registry — EXACT order, EXACT ids (permanent API):
  1. `{ id: 'bots', step: stepBots }` (policy.ts:195, unchanged — per-enterprise decide/apply interleaving is preserved by keeping it a LegacySystem)
  2. `{ id: 'world', step }` (world.ts:43)
  3. `{ id: 'enterprises', step: stepEnterprises }` (the existing per-enterprise asc-id loop incl. `powerConsumedThisTick`)
  4. `{ id: 'contracts', step: stepContracts }`
  5. `{ id: 'market', step: stepMarket }`
  6. `{ id: 'sinks', step: stepSinks }`
- `stepStage2(world)` = `runSystems(world, world.systems ?? defaultRegistry)`. Signature unchanged.
- FROZEN: `stage2CanonicalState` gains NO fields; `world.flags` and `world.systems` must NOT appear in it (same pattern as the transient `powerConsumedThisTick`).

### 3.4 Wiring (modify)

- `src/sim/cli.ts`: the stage2 branch calls `stepStage2` only (bots are now registry system #1). Prototype and base branches unchanged.
- `tests/helpers/sim.ts`: `runStage2Scenario` per-tick body calls `stepStage2` only.
- `src/sim/bench.ts`: same change (it calls `stepBots` at :139).
- `tests/liveness.test.ts`, `tests/stage2-live.test.ts`, `tests/report-aggregates.test.ts`: remove the `stepBots` import and call so each stage2 stepping loop calls `stepStage2` only; wiring-only — no assertion, threshold, or `EXPECTED_FINAL_HASH` value edits.
- `tests/policy.test.ts`: keep the two direct unit tests of the `stepBots` definition (:243, :253); change the three stage2 stepping loops (`runBots`, sum-balances loop, 10000-tick liveness) to call `stepStage2` only.
- Grep `stepBots` repo-wide after the change: in `src/` it may appear ONLY in `src/core/policy.ts` (definition) and `src/core/stage2.ts` (registry); in `tests/` only `tests/policy.test.ts` (unit tests of the definition) remains; no wiring callers remain. Report the full repo-wide grep result in the gate report.

### 3.5 Explicit non-goals

No new mechanics; no bots semantics change (no decide-all-then-apply-all — that would change hashes); no enterprise-id namespacing (deferred to the geography specs); no threads/parallelism; no canonical-state change; no new posting reasons; no UI changes; no scenario file changes.

## 4. Allowed files (full paths)

Create:
- src/core/systems.ts
- src/core/islands.ts
- tests/kernel.test.ts

Modify:
- src/core/stage2.ts
- src/sim/cli.ts
- src/sim/bench.ts (§3.4 condition)
- tests/helpers/sim.ts
- tests/liveness.test.ts
- tests/stage2-live.test.ts
- tests/report-aggregates.test.ts
- tests/policy.test.ts
- MECHANICS.md
- DECISIONS.md
- STATE.md (via `npm run gen:state` only)

Flow:
- spec/mechanics-kernel.md (this spec, committed verbatim)
- review/mechanics-kernel.md (verdict, after review)

## 5. Protected / frozen (zero diff)

- src/core/ledger.ts
- .github/workflows/*
- data/rules/*
- data/scenarios/* (byte-identical)
- tests/golden.test.ts, tests/determinism.test.ts, tests/invariants.test.ts, tests/purity.test.ts, tests/layers.test.ts
- CONCEPT.md (always)
- `tests/liveness.test.ts` is protected BY VALUE (ruling mechanics-kernel-R1): `EXPECTED_FINAL_HASH` = `8c8787ad`, every threshold (L1–L9, S1–S4) and every assertion unchanged; only the stepping wiring (removing the direct `stepBots` call/import) may differ.

## 6. MECHANICS invariants

- §Money & ledger: `post()` sole balance writer; `totalMoney() === 0`.
- §Determinism: same seed → same hash; RNG state lives in the world; core consumes no rng (mechanicRng streams are derived, never stored in the world).
- §Tick order: updated by this spec: bots documented as registry system #1 inside `stepStage2`; relative order otherwise unchanged.
- §Golden hashes: the six hashes change ONLY through the owner.
- §Invariants: closed POSTING_REASONS; finite values; sum zero every tick.

## 7. Acceptance (gate report = commands + outputs)

1. `npm run typecheck` → exit 0.
2. `npm test` → exit 0; 0 skipped/focused; all existing files green (wiring-only diffs in `tests/helpers/sim.ts`, `tests/liveness.test.ts`, `tests/stage2-live.test.ts`, `tests/report-aggregates.test.ts`, `tests/policy.test.ts` per ruling mechanics-kernel-R1; no assertion, threshold, or hash-value edits); tests/kernel.test.ts added; report final file/test counts (expected 22 files incl. tests/kernel.test.ts); hard budget ≤ 300 s.
3. `npm run build` → exit 0.
4. `npm run verify` → `verify: OK, all 5 steps passed`.
5. `npx vitest run tests/golden.test.ts` → 6/6 with EXACT hashes: e330a76c, 7f18f2ed, 9ac6efb1, 5c308457, ba69e527, 8c8787ad.
6. `npx vitest run tests/liveness.test.ts` → green; `EXPECTED_FINAL_HASH` value 8c8787ad and all thresholds/assertions unchanged (wiring-only diff allowed per ruling mechanics-kernel-R1).
7. `git diff --name-only <base>..HEAD` → no protected paths (§5).
8. STATE.md regenerated via `npm run gen:state` on main after merge (established flow).

tests/kernel.test.ts must cover at minimum:
- registry: default ids/order = bots, world, enterprises, contracts, market, sinks;
- runSystems: legacy execution order; deciding system: decide purity (world deep-equal before/after), intents applied in order, default apply = sequential applyAction;
- mechanicRng: equal args → identical sequences; different tick or id → different first draw; world.rng.state untouched;
- flags: unknown flag → createStage2World throws; absent flags → empty record;
- islands: identity for default island; prefix for named; validateIslandId / validateAccountIds throw paths; loader: two-island inline fixture → prefixed ids opened, enterprise wired to translated account, sum(balances)=0; regression: data/scenarios/stage2.json account ids byte-identical to pre-change.

## 8. Deviations

Stop-and-ask. A spec contradiction → stop before implementing and propose a spec-fix commit (as in 1a/1b). Do not improvise. Two consecutive gate failures on this spec → stop and escalate.
