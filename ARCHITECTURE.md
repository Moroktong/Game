# Architecture

Real-time space economic simulation. Stage 1 core, a temporary market prototype and the
stage 2 core on top of the ledger. Detailed rules and constants live in `MECHANICS.md`;
this file describes structure, layers and modules.

## Layers

Layering is `base -> core -> prototype -> top`, exactly as enforced by `tests/layers.test.ts`:

| Layer | Files |
| --- | --- |
| base | `src/core/rng.ts`, `hash.ts`, `calendar.ts`, `ledger.ts`, `types.ts`, `aggregates.ts` |
| core | `src/core/world.ts`, `enterprise.ts`, `energy.ts`, `market.ts`, `contracts.ts`, `report.ts`, `stage2.ts`, `action.ts`, `policy.ts` (and future mechanics) |
| prototype | `src/prototype/*` |
| top | `src/sim/*`, `src/ui/*` |

Rules checked by the test:

- A file may import only files of its own layer or of a lower layer; **upward imports are
  forbidden** (`kind: 'up'`).
- Base files must not import `core/world.ts` (`kind: 'base-world'`).
- `ui` and `sim` never import each other (`kind: 'sim-ui'`).
- Any new `.ts` file in `src/core/` that is not in the base list and is not `world.ts`
  automatically becomes a core mechanic, so it may only import base files, `world.ts` and other
  core mechanics.
- `src/core` purity is enforced by `tests/purity.test.ts`: no `Date.now`, `new Date`,
  `Math.random`, `performance.`, `window`, `document`, `localStorage`, `fetch(`, `setTimeout`,
  `setInterval`, `node:fs`, `process.`, and no import of `prototype`.

The dependency graph is one-way: `src/ui` and `src/sim` (top) import `src/prototype` and
`src/core`; `src/prototype` imports `src/core`; `src/core` imports nothing above it. No cycles, no
upward imports.

## Principles

1. **Core without an environment.** `src/core` has no DOM, no `Date.now`, no `new Date`, no
   `Math.random`, no timers, no `process`, no file system, no real clock, and no imports from
   `src/prototype`, `src/ui` or `src/sim`: the core knows nothing about the interface, the file
   system, wall-clock time or the prototype. This is a test, not a convention.
2. **Determinism by seed.** All randomness goes through `src/core/rng.ts` (mulberry32). The
   generator state is part of the world and part of the hash. Same seed + same number of ticks =
   same `stateHash`.
3. **1 tick = 1 game hour.** The game date is computed from `startEpochDay + tick / hoursPerDay`
   (`hoursPerDay` defaults to 24) with no system clock (`src/core/calendar.ts`).
4. **State lives only in the core.** The UI stores no game data: it receives immutable snapshots
   through the adapter and sends commands (`setSpeed`, `newGame`).
5. **Money changes only through postings.** An account balance changes only inside `post()`;
   the sum of all balances is always zero. See `MECHANICS.md`.
6. **Data, not code, for economics.** Scenario numbers and tuning live in `data/scenarios/*.json`
   and are read as data; the core contains mechanics, not balance formulas.
7. **Real time only in the adapter.** `requestAnimationFrame`, hour accumulation and the cap on
   catching-up ticks live in `src/ui/engine.ts`.
8. **One action entry point.** Player and bot actions go only through `applyAction`
   (`src/core/action.ts`); there is no second path that mutates the world from outside a step.

## Module map

### `src/core/` — pure core

| File | Responsibility |
| --- | --- |
| `types.ts` | `CoreScenario`: id, name, startEpochDay, hoursPerDay |
| `rng.ts` | mulberry32: `createRng`, `nextFloat`, `mulberry32`, `nextRange`, `nextInt`, `pick` |
| `hash.ts` | FNV-1a over UTF-16 code units and `round` for canonical state |
| `calendar.ts` | `civilFromDays`, `daysFromCivil`, `gameDate`, `formatGameDate` (Hinnant) |
| `ledger.ts` | ledger: accounts, `post`, invariant, journal ring buffer, `byReason` counters |
| `aggregates.ts` | posting aggregates per (tick, account, reason, direction) for reports; not part of canonical state; zero imports |
| `world.ts` | `createWorld`, `step`, `run`, `canonicalState`, `stateHash`, `HOURS_PER_DAY` |
| `enterprise.ts` | enterprise: account id, stock, modules (production, storage), `stepEnterprise`, `stockOf`, `storageLimit` |
| `energy.ts` | sources (fuel reactor, solar), `drawPower`, `grantPower`, `compareId` |
| `market.ts` | system market: per-tick orders, atomic trades, price from demand/supply, `stepMarket` |
| `contracts.ts` | supply contracts: schedule, misses, termination, `stepContracts` |
| `geography.ts` | islands and routes: the world geography graph |
| `islands.ts` | island helpers: `DEFAULT_ISLAND` and island/account id utilities |
| `deposits.ts` | deposits and extraction limits (GEO-11) |
| `sinks.ts` | scenario-configured money sinks (periodic removal from accounts) |
| `systems.ts` | `MechanicsSystem` contract (`decide`/`apply`) and `runSystems`: runs the world's system list in its fixed order each tick; per-mechanic deterministic RNG (`mechanicRng`), scenario flags |
| `ownership.ts` | ownership register: records which account owns which enterprise (`issueShares`, `executeShareDeal`, `validateOwnership`) |
| `shares.ts` | share market: share trading at a valuation recomputed from ledger aggregates (`createShareMarketSystem`) |
| `metrics.ts` | derived read-only metrics for tests, never part of the canonical state, incl. `islandMoneyStocks` and `islandPriceWedge` (GEO-22) |
| `action.ts` | single external action entry point: `applyAction` (`placeOrder`, `createContract`) |
| `policy.ts` | bot policy: declarative per-good rules, `validatePolicy`, `stepBots` (bots act through `applyAction`) |
| `report.ts` | enterprise report from the ledger: financials, downtime diagnosis on a copy |
| `stage2.ts` | stage 2 world assembly from a scenario, tick `stepEnterprise -> stepContracts -> stepMarket`, `stage2StateHash` |

### Other source files

| File | Responsibility |
| --- | --- |
| `src/prototype/market.ts` | temporary market prototype: markets, ships, trading, price formula, `prototypeStateHash` |
| `src/sim/cli.ts` | headless runner: read a scenario, run ticks, write `reports/latest.md` |
| `src/sim/bench.ts` | step benchmark: 1 warm-up run + 5 measured runs, writes `reports/bench.md` |
| `src/ui/engine.ts` | adapter between the prototype and the interface: the single junction |
| `src/ui/app.tsx` | Preact UI: renders the snapshot, sends `setSpeed` / `newGame` |
| `src/ui/main.tsx` | entry point: loads `data/scenarios/prototype-market.json`, mounts `App` |
| `src/ui/styles.css` | mobile-first styles (one column, large touch targets) |

### Non-source trees

| Path | Contents |
| --- | --- |
| `data/scenarios/` | balance numbers: `base.json`, `prototype-market.json`, `stage2.json`, `stage2-bots.json`, `stage2-live.json`, `stage2-corp.json`, `stage2-shares.json`, `stage2-islands.json`, `stage2-deadzone.json`, `stage2-frontier.json`, `stage2-boom.json`, `stage2-money.json` |
| `data/rules/` | reference lists: `posting-reasons.json` (mirror of `POSTING_REASONS`) |
| `tests/` | 33 vitest suites (`tests/*.test.ts`), incl. golden hashes, liveness, layers and purity guards |
| `scripts/` | `check-allowed-files.sh`, `gen-state.mjs` (regenerates `STATE.md`), `verify.mjs` (the 5-step verify gate) |
| `.github/workflows/` | CI workflows: `ci.yml`, `sim.yml`, `bench.yml`, `lockfile.yml`, `allowed-files.yml` |

## Stage 1 core

The stage 1 core is the subset `{ types, rng, hash, calendar, ledger, world }` of the module map
above; responsibilities are listed there once. It is the deterministic ledger-and-world base that
everything else builds on.

`World = { tick, seed, rng, ledger, hoursPerDay, startEpochDay, scenario }`.
`step(world)` mutates the world and returns it: `tick += 1` and `ledger.tick = world.tick`.
The core itself does nothing else in a tick — the prototype economy lives above it.
Rules of the ledger (integer cents, `post()` as the only mutation point, `mint` the only account
that may go negative, zero-sum invariant, `JOURNAL_LIMIT = 200`) are in `MECHANICS.md`.

## State hash

`stateHash` = FNV-1a of `canonicalState`: `tick`, `seed`, the rng state, balances of all accounts
(sorted by id) and the posting counter. The posting journal is not hashed, and neither is the
scenario: it is an immutable input. Numeric fields are rounded to 6 digits before hashing.

## Market prototype (`src/prototype/market.ts`)

Temporary code, not part of the core: markets, ships, trading and the price formula. The core
knows nothing about it and does not import it.

Prototype accounts: `mint` (emission), `treasury` (taxes, fees, upkeep), `player` (the player's
cash) and one `market` account per scenario market (account id = market id).

Start: emission gives `player` `PLAYER_OPENING_BALANCE = 100_000_000` cents (1 000 000.00 credits)
and each market `MARKET_OPENING_BALANCE = 20_000_000` cents (200 000.00 credits). Data:
`data/scenarios/prototype-market.json`.

Every money movement is a posting:

| Event | Posting | Reason |
| --- | --- | --- |
| a ship buys goods from a market | player -> market | `trade_buy` |
| a ship sells goods to a market | market -> player | `trade_sell` |
| trade commission | player -> treasury | `trade_fee` |
| tax on ship revenue | player -> treasury | `tax` |
| fleet upkeep | player -> treasury | `upkeep` |

If a market has no money to buy the goods back, or the player cannot afford a purchase, the
posting is rejected and the trade does not happen — expected prototype behaviour, not an error.

Prototype tick model: markets (production -> consumption -> price from the `supply / demand`
ratio -> step limit -> noise) -> ships (sell/buy/travel) -> tax -> fleet upkeep.

`prototypeStateHash` = FNV-1a of the canonical core view plus markets and ships (values rounded
to 6 digits). Scenarios without markets (for example `base`) live on the core alone.

The prototype is temporary and is scheduled for removal by the `prototype-out` task; after that
the reference is stage 2.

## Stage 2 core (src/core, on top of the ledger)

The stage 2 core extends the stage 1 subset with `enterprise`, `energy`, `market`, `contracts`,
`action`, `policy`, `report`, `stage2` and the later mechanics (`geography`, `islands`, `deposits`,
`sinks`, `systems`, `ownership`, `shares`, `metrics`). Responsibilities are listed once in
`## Module map`.

Layer rules inside the core: `enterprise`/`energy` know nothing about money or the market;
`market` and `contracts` do not import each other; `action` reads `market`, `contracts`,
`enterprise` and the ledger; `report` reads the lower layers; nobody imports `action` except
`policy` and the top layer. Data: `data/scenarios/stage2.json` and `data/scenarios/stage2-bots.json`.

## Interface

`src/ui/engine.ts` is the single junction:

- `getSnapshot(): EngineSnapshot` — date, tick, ledger balances of `player`/`treasury`, issued
  money, posting and rejection counters, the last 20 postings, markets, ships, hash;
- `subscribe(listener)` — subscribe to changes;
- `setSpeed(0 | 1 | 10 | 100)` — pause and multipliers;
- `newGame(seed)` — a new world with another seed;
- `dispose()` — stop the frame loop and drop listeners.

The page loads `data/scenarios/prototype-market.json`: date, tick, speed buttons, a seed field,
"new game", ledger balances, the list of recent postings, market and ship tables, hash. The
layout is mobile-first (one column, large buttons, touch targets >= 44px).

## Headless runs

```
npm run sim -- --seed 42 --ticks 10000 --scenario prototype-market
npm run sim -- --seed 42 --ticks 1000 --scenario base
npm run bench
npm run bench -- --seed 42 --ticks 1000 --enterprises 50
npm run bench -- --seed 42 --ticks 1000 --scenario prototype-market
```

`npm run sim` compiles with `tsconfig.sim.json` into `dist-sim/` and runs `dist-sim/sim/cli.js`
(defaults: `--seed 1 --ticks 1000 --scenario base`). The scenario is read from
`data/scenarios/<scenario>.json`; a scenario with `markets` runs the prototype, one with
`enterprises` runs stage 2 (with bots), anything else runs the bare core. The report is written to
`reports/latest.md`: money issued, sum of all balances, balances of `player`, `treasury` and all
markets, postings and rejections, postings by reason, the first tick of an invariant violation.
If the invariant breaks, the process exits with a non-zero code.

`npm run bench` measures the tick loop (1 warm-up run, then 5 measured runs) and writes
`reports/bench.md`; timing never enters tests or the state hash.

## Build and deploy

- `npm run build` = `tsc --noEmit` + `vite build`; `vite.config.ts` sets `base: '/Game/'` for
  GitHub Pages, `build.target: 'es2020'`, `build.outDir: 'dist'`.
- `npm test` = `vitest run` (`environment: 'node'`, `tests/**/*.test.ts`).
- `npm run typecheck` = `tsc --noEmit`; `npm run dev` / `npm run preview` = vite dev/preview.
- `npm run verify` = the 5-step gate (`scripts/verify.mjs`): typecheck → test → build → sim
  prototype-market → sim stage2, checking the pinned state hashes; run it before every merge.
  `npm run gen:state` regenerates `STATE.md`. The invariant gate is
  `npx vitest run tests/invariants.test.ts` (part of `npm test`); there is no separate
  `check:invariants` script (legacy А-5: an alias may be added incidentally in a future tooling
  update).
- CI (`.github/workflows/ci.yml`) on every push and pull request: `npm ci` -> `npm test` ->
  `npm run build`. On a push to `main` the `dist` artifact is published through
  `actions/deploy-pages`.
- Auxiliary workflows, all manual (`workflow_dispatch`): `sim.yml` (runs `npm run sim` and
  `npm run bench` with inputs and writes a summary), `bench.yml` (bench for `prototype-market`),
  `lockfile.yml` (lockfile regeneration without version changes), plus `allowed-files.yml` on pull
  requests (checks that changed files are within the task's allowed list, using
  `scripts/check-allowed-files.sh`).

## Document map

The root documentation is the source of truth:

| Document | Role |
| --- | --- |
| `CONCEPT.md` | the owner's canon: what the game is; untouchable |
| `MECHANICS.md` | rules and invariants reference (constants, tick order, action reasons) |
| `ARCHITECTURE.md` | this file: layers, principles, module map, commands |
| `DECISIONS.md` | ADR log: accepted decisions and their reasons |
| `STATE.md` | generated by `npm run gen:state` (spec 0b) — do not edit by hand |
| `spec/` | task specs |
| `review/` | review records |
| `legacy/` | read-only archive of the old Russian docs tree; never a source of truth |

For the detailed rules — money and the ledger, world and time, determinism, tick order, market,
contracts, energy, actions, posting reasons and invariants — see `MECHANICS.md`.
