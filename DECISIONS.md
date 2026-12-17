# Decision Log

Process: legacy/docs/PROCESS.md

Format: decision — why — what was rejected.

The docs in the repository root are the source of truth; `legacy/` is a read-only archive.

## 1. A clean core with no environment

**Decision.** In `src/core` DOM, `Date.now`, `new Date`, `Math.random`, timers, `process` and file
APIs are forbidden. The ban is enforced by a test that reads the core sources with regular
expressions.

**Why.** Determinism cannot be maintained "on one's honour": a single `Math.random` or `Date.now`
in a formula breaks reproducibility and headless runs. A test over the sources catches a violation
before CI has time to assemble the build.

**Rejected alternatives.** ESLint rules with a restricted-globals plugin — a workable option, but it
needs a separate config and one more dependency; the test is simpler and does not depend on the
linter version.

## 2. State and randomness in a single world object

**Decision.** `World` contains `rng: { state }`. All `step` functions mutate the world in place.

**Why.** The generator state is simulation state just like a price or a stock; keeping it
separately creates a second source of truth that is easy to "lose" on save or rollback. In-place
mutation gives 10 000 steps without allocations and makes the equivalence of `run(w, 100)` and
100×`step` obvious.

**Rejected alternatives.** Immutable world updates (a new copy on every step) — predictable, but
expensive on long runs, and there is no gain in the skeleton.

> **Status (2026-12-12, architect).** Temporary exception for the prototype (src/prototype) until the prototype-out task. Canon (CONCEPT §14.2): randomness from the seed, the entity id and the tick; a shared generator in new mechanics is forbidden, do not use the world rng.

## 3. mulberry32 as the only PRNG

**Decision.** Our own mulberry32 in `src/core/rng.ts`, the state is 32 bits.

**Why.** Compact, fast, easy to fold into a hash, pulls in no dependencies and has no hidden state
outside the world. The stream quality is sufficient for simulating prices.

**Rejected alternatives.** `seedrandom` / `xoshiro` — an extra dependency and/or state of 128+ bits
that has to be serialized.

> **Status (2026-12-12, architect).** Temporary exception for the prototype (src/prototype) until the prototype-out task. Canon (CONCEPT §14.2): randomness from the seed, the entity id and the tick; a shared generator in new mechanics is forbidden, do not use the world rng.

## 4. FNV-1a 32 bits over UTF-16 code units

**Decision.** The hash is computed over the code units of the string, not over UTF-8 bytes.

**Why.** The report must not depend on the encoding or on the presence of `TextEncoder` in the
environment. For comparing runs 32 bits are enough; collisions in tests do not get in the way
because `tick` is compared as well.

**Rejected alternatives.** SHA-256 via WebCrypto — asynchrony in the pure core and uneven
availability across environments.

## 5. Rounding when serializing state

**Decision.** Numbers in `canonicalState` are rounded to 6 decimal places.

**Why.** `Math.pow` and transcendental functions can in theory produce results that differ by one
ulp across engines; rounding removes that risk without affecting the game.

**Rejected alternatives.** Rounding in the model itself — it affects the balance and makes the
formulas less honest.

## 6. 1 tick = 1 hour, a date without a system clock

**Decision.** `startEpochDay` (days since 1970-01-01) + `tick / hoursPerDay`, Hinnant's algorithm
for converting days to the calendar.

**Why.** The game date is part of the state, not the result of `new Date()`; otherwise saving and
reproducing a run would depend on the machine.

## 7. Scenarios in `data/`, not in code

**Decision.** All balance numbers live in `data/scenarios/base.json`; the core takes `Scenario` as
input and does not import JSON.

**Why.** Balancing should not require edits to TypeScript, and the core stays clean: it neither
imports data nor knows anything about the file format. The headless runner reads the JSON itself,
and the page gets the same JSON through Vite.

## 8. Headless runner as a separate tsc build

**Decision.** `src/sim/cli.ts` is compiled into `dist-sim/` (CommonJS) and run with `node`.
Script: `npm run sim -- --seed 42 --ticks 10000 --scenario base`.

**Why.** No extra dependencies such as `tsx` or `ts-node`: the compiler is already there, and the
report is written with plain `node:fs`.

**Rejected alternatives.** Running TS directly via `node --experimental-strip-types` — depends on
the Node version and portability is worse; `tsx` — one more package in the lockfile.

## 9. Preact + our own rAF loop

**Decision.** The adapter `src/ui/engine.ts` holds the world, accumulates real time and calls
`step` as many times as game hours have passed at the current speed; the UI re-renders on
notification.

**Why.** That way the UI cannot drift away from the core and does not hold game state. Limits: no
more than 600 ticks per frame (protection against a giant `dt` after the tab is collapsed) and `dt`
no more than 250 ms.

**Rejected alternatives.** `setInterval` per speed — it drifts and accumulates error when
background tabs are throttled.

## 10. GitHub Pages via Actions

**Decision.** One workflow: on push/PR — `npm ci`, `npm test`, `npm run build`; on push to `main` —
publishing `dist` via `actions/upload-pages-artifact` + `actions/deploy-pages`. `base: '/Game/'` in
the Vite config.

**Why.** The same artifact is tested and published; there is no `gh-pages` branch to keep in sync.

**Limitation.** Publishing requires that "GitHub Actions" be selected as the source in the
repository's Pages settings. Without it the `deploy` job fails at the deploy step (the build and the
tests stay green).

## 11. Price from flows, not from stock

**Decision (prototype, src/prototype).** The target price is computed from the ratio of flows over
an hour: `target = basePrice * (1 / ratio) ^ elasticity`, where
`ratio = clamp((production + delivered) / demand, 0.25, 4)`. The `referenceStockRatio` field was
removed from tuning and the scenario.

**Why.** The first version computed the price from the instantaneous stock
(`basePrice * (referenceStock / stock) ^ elasticity`). On a 10 000 hour run this pushed into the
`maxPriceFactor` ceiling: the warehouses of deficit ports are almost empty, because batches are
brought in rarely and consumed in the same hour. Stock as a deficit metric is noisy in such a model
and does not reflect the real shortage, and the price "sticks" to the boundaries. Flows (what was
produced and delivered in an hour versus what was eaten in an hour) are more stable: they show
directly whether demand is covered, and the arrival of a ship is visible in the price of the next
hour.

**Rejected alternatives.** Smoothing the stock (an EMA over the warehouse) — the same defect, only
slower; a price derived from the queue of unmet demand — more complex and duplicates
`unmetLastTick`.

> **Scope limit.** This is the prototype rule. The stage 2 core price is per legacy/docs/mechanics/stage2-core.md, decision 4: (demand−supply)/max(demand,supply,1), adjustRateBp, floor/cap, integer arithmetic.

## 12. step(world) mutates the world for speed

**Decision.** `step(world)` changes the world passed in, in place, and returns the same object. In
spec 00 the step was formulated as "a function returning a new state"; the mutating variant was
chosen here, and this difference is recorded explicitly.

**Why.** A run of 10 000 ticks and a per-frame call from the UI both go without copying the state:
no allocations per hour and no risk of desynchronizing a copy from the original. The equivalence of
`run(w, n)` and n×`step(w)` remains obvious.

**Rejected alternatives.** Immutable updates (a new copy of the world on every step) — predictable,
but expensive on long runs, and there is no gain in the skeleton.

## 13. Money is integer, in hundredths of a credit

**Decision.** All amounts in the ledger are integers in hundredths: 100 = 1.00 cr. The prototype's
fractional prices are rounded to an integer at the moment of posting.

**Why.** Floating point arithmetic accumulates error: 0.1 + 0.2 ≠ 0.3, and the invariant "the sum
of balances is 0" stops being exact. Integer amounts give an exact invariant, a reproducible hash
and identical reports on different machines.

**Rejected alternatives.** Float plus a tolerance in comparisons — a tolerance hides errors in
postings and makes the invariant check non-strict.

## 14. mint is the only account allowed to go negative

**Decision.** A negative balance is allowed only on the `mint` account; any other account rejects a
posting that would take it below zero: `post` returns `false`, balances do not change, and
`rejectedPostings` grows.

**Why.** A negative `mint` is exactly the money issued, and it must be visible as the ledger's debt.
A negative game account would mean money out of nowhere: a deal nobody paid for. Refusing instead
of auto-lending makes such places visible in the report.

**Rejected alternatives.** A credit line for markets and the player — that is a new mechanic and is
not part of this task.

## 15. Lockfile without `integrity` — the workflow exists, there were no runs

**Decision.** `package-lock.json` in the repository is minified and contains no `resolved` /
`integrity`. The workflow `.github/workflows/lockfile.yml` (01bfc) prepares the regeneration, but
the file was not touched in this task.

**Why.** The lockfile was generated in a sandbox without access to package mirrors, and CI (`npm
ci`) is already green on it. Regeneration is a separate manual run.

**State.** `lockfile.yml` exists but has never been run: its only trigger is `workflow_dispatch`. It
creates the branch `lockfile-regen-N` (`N` = `run_number`) and pushes a single `package-lock.json`
there without a PR. `package-lock.json` in `main` still has no `integrity`.

**TODO.** Run `lockfile.yml` manually, take the `lockfile-regen-N` branch into a PR.

## 16. Layers and performance

Rules for new mechanics. In task 01a they are only recorded; the code was not rewritten to follow
them.

1. **A mechanic is a separate module.** Every mechanic has its own state and its own data.
   Dependencies go only downwards: a lower layer knows nothing about the upper ones. Layers
   communicate through commands, events and postings; there are no direct calls between neighbouring
   mechanics.
2. **A layer is switched on by the scenario.** Any layer can be switched on and off in the scenario.
3. **Flat state.** Entities are stored in arrays indexed by a numeric id, not in an object graph.
4. **No allocations in `step`.** The hot loop does not create objects and arrays on every tick;
   buffers are allocated in advance.
5. **Money in `number`.** Amounts are integers in hundredths; we do not use `BigInt`.
6. **Heavy mechanics once per N ticks.** We do not compute them every tick.
7. **`stateHash` once per N ticks or at the end of the run.**
8. **The postings log is bounded.** The full log is folded into aggregates.

Speed baseline (GitHub Actions, prototype-market, seed 42, 10000 ticks): median 605914 ticks/s,
0.0017 ms per tick. The prototype barely computes anything; the number is a reference point, not a
measurement.

## 17. Enterprises, energy, scale

1. **Enterprise.** One entity instead of a station and a ship. A set of modules (production,
   warehouse, engine, weapons) plus a list of ships (which may be empty). An analogue of a county in
   CK2: a company is a lord, a holding above companies is a duke. Power through share holdings and
   offices, without character traits.
2. **Station.** One station = one enterprise. Capital-intensive, expensive even in the minimal
   configuration. A station is an enterprise with a "station hull" module. A fleet enterprise is an
   enterprise without it. There are no separate "station" and "fleet" types.
3. **Ships.** A sub-record inside an enterprise (hull, modules, its own power budget). Shared by the
   enterprise: money, warehouse, shares. Losing a ship removes the sub-record; the enterprise
   remains. A station may have assigned ships.
4. **Open question (stage 3).** Transport between own stations within one enterprise is free;
   between different ones it goes through a contract and a posting. A rule is needed for what counts
   as "own".
5. **Energy.** An enterprise has a power budget; the engine, workshop, weapons and shields draw from
   it. When there is a shortage everything works proportionally worse. Three sources: (1) an
   autonomous reactor: everywhere, expensive, mobile; (2) solar: cheap, depends on the star's
   luminosity and distance; (3) import by laser from another station: fast, power by contract,
   payment by posting. At stage 2 only the reactor and solar, with fixed power. Distances and import
   at stage 3. Verify by runs that a workshop ship is not more profitable than a station.
6. **Interaction of subjects.** The system's local market (prices are its own in each system) and
   contracts. In the stage 2 core a contract is a supply with payment on a schedule (§17a); freight
   and leasing come later, as separate descriptions.
7. **Budget.** 5000 ₽ is the API token limit. The estimate before beta is 300-600 ₽, and about 36 ₽
   was spent by the end of task 01. Expenses outside the API are not counted.
8. **Scale** (an assumption, to be revisited after stage 2). The stage 2 reference point is 50
   enterprises; the limit for a phone is 500 enterprises at a speed of 1 game day per second.
9. **Done (01bfc):** account `state` renamed to `treasury`; stateHash 5837027e → e330a76c.

## 17a. Stage 2 core, decided by the author, confirmed by the architect

Task 3a. A clarification to §17 for the stage 2 core code.

**Modules.** The core has only two modules: "production" (inputs, outputs, power demand per tick)
and "warehouse" (a quantity limit per good). The list from §17 item 1 remains a description of the
enterprise as a whole, but in the stage 2 core there are no engine, weapon or station hull modules.

**Warehouse.** A good's limit is the sum of the limits of all warehouse modules for that good; a
good that is not mentioned by any warehouse has no limit.

**Power.** Power does not accumulate per tick: a module's request either gets the whole demand or
idles; leftover power is lost. Allocation goes in ascending order of module id and stops at the
first request that could not be covered: it and all the following ones idle, even if their demand is
less than the remainder (confirmed by the architect on 2026-12-12, the rule of energy.ts grantPower).
A module that lacked inputs or warehouse space still occupies power: there is no redistribution
between modules and batches are not split. Fuel goes to reactors in ascending order of id. A reactor
spends one unit of fuel per tick whenever there is any, even if there is no one to hand the power to
or the reactor's declared power is zero.

**Deferred:** ships, engine, weapons, station hull, the "station/fleet" distinction, shares, offices,
laser energy import, transport between stations.

**Contract.** An obligation of the supplier to hand a good to the recipient on a schedule: per
period one atomic deal — the contract_pay posting and the transfer of the good (checks of money, good
and space before any changes). The recipient pays. Skipping a period (no money/good/space) increments
the consecutive-skips counter; after K consecutive skips (default 3, a contract parameter) the
contract is terminated. There are no penalties and no manual cancellation. The first payment is one
period after creation; the schedule does not shift because of skips. Supply, freight and leasing as
separate mechanics of §17 item 6 are not part of the stage 2 core.

**Currency.** Credit (cr), amounts are integers in hundredths per §13.

**Step mutates.** `stepEnterprise` changes the enterprise in place and returns the same one — like
`step(world)` per §12.

**Single entry point and initialization.** External changes to the world go only through applyAction
(placeOrder, createContract). Creating the world from a scenario (createStage2World: accounts by
emission, market, enterprises) is initialization, not an action; contracts and orders are not set in
the scenario. The `player` account kind is used by bots as well: it is the name of the account kind
from stage 1, not a privilege; there is no special player code. Superseded by ADR 21 for contracts: a
stage 2 scenario may seed `contracts[]` via the same `createContract` path; orders are still not set
in the scenario.

**Status.** §17a was confirmed by the architect on 2026-12-12 with the clarifications above.

## 18. The `sim` workflow — a manual simulation run

Task 01d, file `.github/workflows/sim.yml`.

**Decision.** Manual launch only (`workflow_dispatch`), permissions `contents: read`. Three inputs,
all strings and required: `seed` (default `42`), `ticks` (`10000`), `scenario`
(`prototype-market`). Steps: checkout, setup-node 20 with an npm cache, `npm ci`, `npm run sim` (log
to `sim.log`), `npm run bench` (log to `bench.log`), then parsing the logs into the summary.

**Summary.** `$GITHUB_STEP_SUMMARY` receives the heading "### Simulation" and a table "Parameter |
Value": `seed`, `ticks`, `scenario`, `stateHash`, postings, rejected, minted, sum of balances,
ticks/s. If any value could not be parsed from the log, the step fails before the table.

**Why.** The numbers of a run are visible in Actions without downloading artifacts. A run on every
PR is a separate task 01g.

## 19. The `treasury` account instead of `state`, the alias rule

**Decision.** The state's account is called `treasury`: `AccountKind`, the account id, the constant
`TREASURY_ACCOUNT_ID`, the display name "Treasury", the `treasuryCents` field in the adapter
snapshot (01bfc, PR #7). `stateHash`, `canonicalState` and `state` as the world state were not
renamed.

**Why.** One word meant both the state (polity) and the state of the world; different concepts are
easier not to confuse with different names.

**Alias rule.** A rename goes through a temporary alias; removing the alias is a separate commit
(legacy/docs/PROCESS.md).

## 20. Economic sinks in the stage 2 world: tax, upkeep, energy_pay

Task 1a, spec 1a.

**Decision.** A stage 2 scenario may declare `sinks: { taxRateBp, upkeepPerTick, energyPricePerUnit }`;
missing members are `0`, which means the sink is off — existing scenarios stay unchanged. The sinks
are applied at the end of the tick, after `stepMarket`, by `stepSinks` (`src/core/sinks.ts`): for
every enterprise in ascending id order, tax = round(gross sales this tick × taxRateBp / 10000) with
reason `tax`, a flat `upkeepPerTick` with reason `upkeep`, and `energyPricePerUnit` × power consumed
this tick with reason `energy_pay`; zero amounts are not posted. A scenario with any rate above zero
must declare exactly one `treasury` account, otherwise world creation fails. The tax base is market
sale revenue (`market_pay`) only; contract revenue (`contract_pay`) is untaxed — revisitable.
`energy_pay` is a utility charge on the power actually consumed by the enterprise's production
modules regardless of source (solar or reactor) — revisitable when energy becomes a traded good.

**Why.** The core world needs sinks to close the money loop, otherwise trading only grows balances.
The prototype already had ship tax and upkeep, and the core reuses the same posting reasons. Defaults
of zero keep every existing baseline hash bit-identical. Charging at the end of the tick keeps the
order deterministic and lets the tax read the tick's own `market_pay` aggregates. Power is a
distributed capability in `energy.ts`, not a traded good, so a charge per consumed unit independent
of the source is the honest model until energy becomes tradeable.

## 21. stage2-live: the stage 1 liveness world, scenario-seeded contracts

Task 1b, spec 1b.

**Decision.** `data/scenarios/stage2-live.json` is the stage 1 liveness world: 50 enterprises
(22 mines, 15 smelters, 12 factories, 1 external consumer), seeded long-term `contracts[]`, sinks
enabled. A stage 2 scenario may define a top-level `contracts` array; each entry
`{from, to, good, quantityPerPeriod, pricePerUnit, periodTicks, totalPayments?}` is applied at world
creation, in array order, with exactly the semantics of the `createContract` action (omitted
`totalPayments` means PERPETUAL, -1); seeding does not check enterprise solvency. Scenario
parameters — stocks, modules, bot policies, prices, contract terms, sink rates — are free tuning;
the structure above is fixed. `stage2-live`'s stateHash is not pinned by this spec; only the
liveness thresholds are asserted (the golden hash table arrives in spec 1d).

**Why.** Stages 0 and 1 shipped only small demo worlds; the project needs one living world that
proves the stage 2 core keeps trading, honours scheduled contracts and collects the sinks over 1000
ticks. Seeding contracts through the existing `createContract` path adds no new contract mechanics,
and an absent `contracts` field keeps every existing scenario and baseline hash bit-identical.
The external consumer is a player-kind account with a large opening balance funded by emission at
world creation: the protected ledger rule allows mint-kind accounts to debit only via `emission`,
so a literal mint-kind buyer is impossible and external demand is modelled as a pre-funded player
account.

**Supersedes.** The sentence in §17a that contracts and orders are not set in the scenario is
superseded for contracts by this decision; orders remain action-only.

## 22. North-star liveness metrics for stage2-live

Task 1c, spec 1c.

**Decision.** The north-star liveness instrument is a set of pure metric functions plus one test.
`src/core/metrics.ts` exports `hhi(values)` (normalized Herfindahl–Hirschman index
`Σ (xᵢ / Σx)²`), `atOrAboveShare(series, threshold)` (share of entries `>= threshold`),
`maxGrowthRatio(start, end)` (`maxᵢ endᵢ / max(startᵢ, 1)`) and
`marketActiveShareFromAggregates(ledger, fromTick, toTick)` (share of ticks in the half-open range
`[fromTick, toTick)` with at least one `market_pay` aggregate entry). The metrics are strictly
observational: they are never part of canonical state, sampling them cannot influence a hash, and
`src/sim/cli.ts` is untouched — 1c adds no CLI surface. Thresholds follow a two-tier policy:
pinned structural invariants S1–S4 (zero-sum balances on every sampled tick, non-negative
non-mint balances, no rejected postings after a grace period, the pinned final canonical state
hash), and liveness floors — L1–L3 continue the 1b thresholds (`market_pay` >= 200,
`contract_pay` >= 50, terminated contracts >= 1), L4 is calibrated at half the 1b-observed sink
baseline (`tax` >= 600, `upkeep` >= 25000, `energy_pay` >= 24500), and L5–L9 are new floors
(market-active share, `parts` price above 0.8 × its cap, HHI dispersal of non-mint balances, max
growth ratio, active contracts). The thresholds live in `tests/liveness.test.ts` and never in
`.github/workflows/ci.yml`: they are the calibration of one scenario, not a build invariant.

**Why.** The stage 2 world needs one place that proves over the whole 1000-tick run that the
world stays structurally sound and stays alive: money keeps moving, contracts keep paying, prices
keep responding, balances do not collapse into one account. Hand-written math in
`src/core/metrics.ts` adds no dependency, and keeping thresholds in the test leaves the CI
workflows and every baseline hash bit-identical.

**Orphan draft.** During 1c prep an uncommitted orphan draft (`src/sim/economicMetrics.ts` plus a
`cli.ts` patch) was found in the main clone working tree; no commit, branch or ref contains it. It
was archived outside the repo at `/home/agora/drafts/orphan-metrics-20261216/` and is out of scope
for 1c — nothing was copied, fixed or derived from it. Facts for specs must be verified against
committed state, not the working tree.

**Rejected alternatives.** Pinning liveness thresholds in `.github/workflows/ci.yml` — a
recalibration would turn into a CI change; adding a metrics block to the CLI — a human-readable
report layer is deferred to a future spec; extra assertions on hash-visible state — that would be
a mechanic, not an observation.

## 23. Golden hash table enforced in tests

Task 1d, spec 1d (Part C).

**Decision.** `tests/golden.test.ts` pins the six baseline hashes in a table-driven test:
prototype-market / 42 / 10000 = `e330a76c`, stage2 / 42 / 0 = `7f18f2ed`, stage2 / 42 / 1000 =
`9ac6efb1`, stage2-bots / 42 / 1000 = `5c308457`, stage2-bots / 42 / 10000 = `ba69e527`,
stage2-live / 42 / 1000 = `8c8787ad`. Shared runners live in `tests/helpers/sim.ts` and step
exactly as the CLI does (`stepBots` + `stepStage2` per tick for stage2 worlds;
`stepPrototype` for prototype worlds; `ticks = 0` performs no step). `scripts/verify.mjs`
keeps pinning `e330a76c` and `7f18f2ed` on the CLI path, and `tests/liveness.test.ts` pins
the stage2-live value. `MECHANICS.md` gains a `## Golden hashes` section documenting the
table, enforcement points and rotation policy D7: a deliberate hash change requires an ADR and an
isolated commit.

**Why.** Determinism is the simulation's core contract: the same seed and the same actions must
produce the same `stateHash`. Before 1d only two hashes were enforced on the CLI path and one in
a test; a regression in any other scenario would pass silently. An explicit golden table turns
any drift into a loud test failure, while the isolated-commit rule keeps intentional rotations
reviewable.

## 24. stage2-live contract fixture N5: over-committed ore contract

Task 1d, spec 1d (Part B); addresses reviewer note N5 of spec 1b.

**Decision.** Replace `contracts[49]` in `data/scenarios/stage2-live.json`. The old fixture was a
deliberately unfulfillable contract: `mine-01 -> smelter-02`, `metal`, 1 per 10 ticks at 1000.
`mine-01` produces only ore, so it could never deliver and terminated at tick 30 after three
misses with zero payments. The new fixture is an economically motivated over-committed ore
contract with the same fixed terms (`from: mine-01`, `to: smelter-02`, `good: ore`, `periodTicks:
10`, perpetual, `pricePerUnit: 1000`), `quantityPerPeriod: 6`. `mine-01` starts with an initial
stock of 30 ore (storage limit unchanged at 60). `mine-01` now contracts 36 ore per period against
production of 30 — 20 % over-commitment. Under seed 42, 1000 ticks, the contract delivers at
ticks 10, 20, 30, 40 and 50 (5 payments), misses first at tick 60, and terminates at tick 80;
`contracts[0]` survives throughout. The stage2-live canonical hash (seed 42, 1000 ticks) rotates
`124af1af` -> `8c8787ad`. All other baseline hashes are unchanged (`e330a76c`, `7f18f2ed`,
`9ac6efb1`, `5c308457`, `ba69e527`).

**Why.** A contract that fails because its seller cannot produce the good at all is a synthetic
crash fixture, not a living-world event. Over-commitment is an ordinary economic mistake: a mine
with two delivery obligations exceeding its output drains its initial stock, satisfies five
periods, then starves and terminates through the ordinary miss-counting path. The deliberate hash
change is isolated in its own commit with this ADR (rotation policy D7); the liveness thresholds
and all other scenarios are untouched.

**Hash rotation.** `124af1af` -> `8c8787ad` (stage2-live / seed 42 / 1000 ticks only).

## 25. Mechanics kernel: system registry, decide/apply, derived rng, flags, islands

Task mechanics-kernel, spec mechanics-kernel.

**Decision.** The stage2 tick becomes an ordered registry of systems executed by `stepStage2`
(`runSystems`, `src/core/systems.ts`). The default registry is a permanent API with exact ids and
order: `bots`, `world`, `enterprises`, `contracts`, `market`, `sinks`. Bots move INSIDE the tick as
registry system #1: `stepBots` is unchanged and stays a LegacySystem (per-enterprise decide/apply
interleaving preserved), and every runner now performs a single `stepStage2` call per tick. New
mechanics plug in as systems without rewriting the tick loop: a `DecidingSystem` exposes a pure
`decide(world) -> SystemIntent[]` (no mutation, no `world.rng`), then `apply(world, intents)` —
defaulting to sequential `applyAction` over the intents in array order. Per-mechanic randomness
comes from `mechanicRng(seed, tick, mechanicId)` with the pinned derivation
``createRng(parseInt(fnv1a(`${seed}|${tick}|${mechanicId}`), 16) >>> 0)`` — a pure derived stream
that never reads or advances `world.rng` and is never stored in the world. Scenarios gain
`flags?: Record<string, boolean>`, validated by `validateFlags` against the closed `KNOWN_FLAGS`
set (empty in this revision; a flag name is registered by the spec that owns its mechanic) and
stored as the transient `world.flags` (absent → `{}`). Accounts gain an optional `island`
(validated `/^[a-z0-9][a-z0-9-]*$/`): the ledger id becomes ```${island}:${accountId}``` via
`islandAccountId`, scenario references address raw ids and are translated by the loader, and
effective ids are checked by `validateAccountIds`; without an island the ids stay verbatim, so the
change is additive. `world.flags` and `world.systems` are transient and excluded from
`stage2CanonicalState`. Zero behavior change: all six golden hashes are unchanged.

**Why.** The kernel is infrastructure, not a mechanic: it lets a new mechanic arrive as a system
instead of another edit to the tick loop. The decide/apply contract keeps every external mutation
behind `applyAction` and makes purity testable. Derived streams give mechanics their own
deterministic randomness without consuming the shared world rng (canon: randomness from the seed,
the entity id and the tick; a shared generator in new mechanics is forbidden). A closed flag set
makes an unknown flag a loud load-time error instead of a silent no-op. Island namespacing is
additive, so existing scenarios, account ids and hashes stay byte-identical.

**R1 wiring.** Ruling mechanics-kernel-R1: the existing `stepBots` call sites — `src/sim/cli.ts`,
`src/sim/bench.ts`, `tests/helpers/sim.ts`, `tests/liveness.test.ts`, `tests/stage2-live.test.ts`,
`tests/report-aggregates.test.ts` and the three stage2 stepping loops of `tests/policy.test.ts` —
are updated wiring-only: the direct `stepBots` call and import are removed so each stage2 stepping
loop calls `stepStage2` only; no assertion, threshold or hash value is edited
(`EXPECTED_FINAL_HASH` = `8c8787ad` untouched), and the two direct unit tests of the `stepBots`
definition stay in `tests/policy.test.ts`. This supersedes the "`stepBots` + `stepStage2` per
tick" wiring sentence of §23.

**Rejected alternatives.** Decide-all-then-apply-all for bots — changes tick semantics and rotates
every hash; enterprise-id namespacing — deferred to the geography specs; threads/parallelism now —
the merge-by-sorted-system-id apply pass is documented in MECHANICS.md but deliberately not
implemented; storing mechanic rng state in the world — it would enter the canonical state and
change hashes; an open flag set — a typo in a scenario would silently do nothing instead of failing
loud at world creation.

## 26. Ownership register: shares in basis points beside the ledger

Task corp-ownership, spec corp-ownership.

**Decision.** A share register (`Ownership`, `src/core/ownership.ts`) is kept BESIDE the money book,
not inside it: `holdings` maps `holderId -> companyId -> bp` and is loaded once at world creation
from the new optional scenario key `ownership` (`{holder, company, bp}` rows, both ids must be
declared enterprises, each row applied with `issueShares`). A share is an integer number of basis
points with `FULL_CAPITAL_BP = 10000` as the full capital of a company. Registration, transfer and
canonical form never keep zero entries. Book and register change together through ONE atomic
function, `executeShareDeal(ledger, ownership, deal)`: it validates every register-side condition
first, then calls `post(..., 'trade_buy')`, then applies the already validated transfer, so a
rejected posting cannot leave a half-applied deal and a failed transfer cannot move money.
`stage2CanonicalState` appends `ownership` (rows sorted by holder, then company) as its LAST key and
ONLY when the register is non-empty, so the six golden hashes stay byte-identical. Share deals reuse
the existing posting reason `trade_buy`. No new system in the default registry, no new action, no
market or contracts change; the register is read-only observation for every existing mechanic.

**Why.** Money already has one book with one posting point; capital gets the same shape so that a
later corporate mechanic (dividends, votes, control) cannot invent a second, inconsistent way to move
ownership. Basis points keep shares integral like money — no floats, no rounding drift — and one
deal function makes "money moved but shares did not" structurally impossible. Appending the register
to the canonical state only when non-empty keeps determinism without rotating a single existing
hash: scenarios that declare no `ownership` rows serialize exactly as before.

**Deferred.** Dedicated `share_buy`/`share_sell` posting reasons — they would touch the protected
mirror `data/rules/posting-reasons.json` (`POSTING_REASONS` is a closed list of 9); share trading via
the market module or bots; share price, dividends, votes, control effects, holdings as gameplay
groups, licences, and any player action.

**Rejected alternatives.** Shares as money on dedicated ledger accounts — the ledger would mix
capital with credits and `totalMoney() === 0` would stop meaning what it says; shares in the
enterprise record — canonically adjacent but it would put a register inside every enterprise and
force a per-enterprise migration; unconditional `ownership: []` key in the canonical state — rotates
all six golden hashes for no gameplay gain; two separate calls (`post` then `transferShares`) left to
the caller — invites half-applied deals; a control threshold in the mechanics — a reporting-only
metric is enough until control rules exist.

## 27. Share market, slice 1: valuation price, no order book

Task share-market, spec share-market.

**Decision.** The first slice of FIN-03 is a new core module `src/core/shares.ts`: bot investors (the
enterprise ids listed in the scenario section `shareMarket`) trade shares DIRECTLY at a valuation
computed from the company's ledger flows, with no engine behind it — no order book, no matching, no
price discovery. One integer price per company per tick:
`clamp(trunc(baseValuationCents + profitMultipleBp * profit / 10000), floor, cap)`, where `profit` is
`operatingProfit(ledger, accountId, fromTick, toTick)` — income minus expense over the half-open
window `[max(0, tick - windowTicks), tick)` summed over every posting reason EXCEPT `trade_buy`.
That exclusion is the reflexivity rule: in core stage 2 `trade_buy` is posted exclusively by
`executeShareDeal`, so trading shares can never move its own price input. On ticks where
`tick % intervalTicks === 0` (investors then companies, both in `compareId` order) `profit > 0` buys
`lotBp` from the largest other holder of the company, `profit < 0` sells `lotBp` to that same
counterparty, `profit === 0` does nothing; a non-positive valuation or a missing counterparty skips
the company. Every deal goes through `executeShareDeal` with `priceCents = valuation` and a `false`
return is a silent no-op. The system is opt-in: `createStage2World` appends it AFTER the six default
systems only when the scenario declares `shareMarket`, so the default registry, all six golden hashes
and both verify baselines stay byte-identical. No new posting reason (deals post `trade_buy`), no new
canonical key (the share market is stateless and recomputes the valuation from the aggregates each
tick), no new action, no randomness.

**Why.** The register (`ownership.ts`) and the ledger already say everything a buyer needs: who holds
which bp and what the company earned. A single price derived from those flows is the smallest step
that makes shares actually trade between enterprises while keeping the book the only place money
moves, and it keeps the L5 metric, the sinks tax base (`market_pay` only) and the report buckets
untouched. Making the section opt-in and the system transient means the mechanic is proven on its own
scenario (`stage2-shares`) before it can rotate a single hash.

**Deferred.** Dedicated `share_buy`/`share_sell` posting reasons — they touch the protected mirror
`data/rules/posting-reasons.json` (owner decision); spread and fees; dividends, votes and control
effects; player actions on the share market; storing the valuation in the world or in the canonical
state (it is a pure function of the aggregates, so it would only churn hashes).

**Rejected alternatives.** Shares as pseudo-goods in the goods market — they would leak into the
`market_pay` tax base, into the report buckets and into the L5 liveness metric, and they would need
share-specific branches inside `market.ts` and `policy.ts`; a parallel order book with its own
matching — rejected FOR NOW, deferred until price discovery actually matters, because the register
and `shareValuationCents` are reusable verbatim when that moment comes, and an order book in slice 1
would add a second matching engine, a second price state and its own determinism surface for no
gameplay gain.

## 28. Geography skeleton: one market per island, routes as immutable data

Task geo-skeleton, spec geo-skeleton.

**Decision.** Islands become a first-class, validated scenario section. A scenario MAY declare
`islands: [{ id, name?, kind? }]` and `routes: [{ from, to, ticks }]`; `validateGeography`
(`src/core/geography.ts`) validates both (non-empty list, island grammar via `validateIslandId`,
no duplicates, declared endpoints, `from !== to`, integer `ticks >= 1`, no unordered route pair
twice) and returns sorted copies. The step keeps **one `Market` per island**: `ActionWorld.markets`
is a `Map<islandId, Market>` instead of a single `market`; a scenario without an `islands` section
keeps exactly one market keyed by `DEFAULT_ISLAND` (`''`) and steps byte for byte as before.
`Enterprise` gains `island` (from its account's `island`, default `DEFAULT_ISLAND`), and every
account in an islands scenario must name a declared island. An enterprise trades only on the market
of its island (GEO-04): `applyAction` `placeOrder` and `decideBotActions` read
`world.markets.get(enterprise.island)`, and the `market` system steps markets in ascending island
id order passing each only its own island's enterprises. Canonical `prices` and order tuples switch
shape only for islands worlds (`[island, good, price]` and `[island, enterpriseId, good, side,
quantity]`); there are no new canonical keys, no new posting reason, no new action. Routes are
immutable data: `islandDistance(geography, from, to)` is a Dijkstra helper (0 for the same island,
`null` for an unknown or unreachable island) consumed by nothing in the tick loop.

**Why.** A market keyed by island is the smallest change that gives every island its own price
level and order book without touching `market.ts`, `islands.ts' account namespace or a single
existing hash: the non-islands world is just the one-island world with the default id, so the same
step function, the same canonical serializer and the same golden hashes serve both. Conditional
tuple shapes keep the islands form unambiguous (two islands would otherwise produce colliding
`[good, price]` entries) while avoiding a new canonical key that would rotate all six golden
hashes. Keeping distances as pure data — a helper nothing in the tick loop calls — makes geography
load-bearing for validation and tests now, and leaves cargo movement, arrival times and price
knowledge for their own slices without pre-committing to a transport model.

**Interpretation recorded.** `islandDistance` checks membership first: an unknown island id
returns `null` even when `from === to`, because an undeclared island does not exist for the
geography (only a declared island is at distance `0` from itself).

**Deferred.** GEO-18/Q36 cargo movement and pay-on-delivery (goods in transit, arrival ticks),
GEO-20 price lag / price knowledge between islands, GEO-07..10 dead zones and blockades, freight
costs, per-island goods and floor/cap overrides, cross-island orders, per-island treasuries and
per-island sink rates. Route ticks are validated and reachable through `islandDistance` but no
mechanic reads them yet.

**Rejected alternatives.** A single market with an `island` tag per order — prices are per market,
so it would need per-island price bookkeeping inside `market.ts` (a protected, unchanged module);
a separate world per island — breaks the ledger's one book, `totalMoney(ledger) === 0` and every
cross-island invariant; an unconditional `[island, …]` canonical shape with `''` for the non-islands
world — rotates all six golden hashes for no gameplay gain; hashing `world.geography` — the
geography is an immutable scenario input; storing route distances on the world/state — they are a
pure function of the scenario.

**Verification.** All six golden hashes (`e330a76c`, `7f18f2ed`, `9ac6efb1`, `5c308457`,
`ba69e527`, `8c8787ad`), both `npm run verify` baselines and the existing liveness hashes
(`8c8787ad` stage2-live, `9276d099` stage2-corp, `f5c4cebb` stage2-shares) stayed byte-identical.
The new scenario `data/scenarios/stage2-islands.json` pins its own hash `69d95c8f` (seed 42,
1000 ticks) in `tests/islands-liveness.test.ts`; its calibration at that run: 1995 `market_pay`
trades on `haven`, 1496 on `outpost`, and a final-tick `ore` price divergence of 1500 (500 vs
2000) between the two islands.

## 29. Dead zones: empty nodes and crossing cost

Task geo-deadzones, spec geo-deadzones.md (GEO-07; GEO-08 near-term). Owner resolutions Q28 (a dead
zone is simply empty space — no market, population, anchor, resources, infrastructure) and Q29
(variant "в": a dead zone is BOTH a node property and an edge property, and it does NOT block).

**Decision.** A dead zone is represented by `IslandConfig.kind: 'dead'` (the kind union becomes
`'core' | 'frontier' | 'dead'`; a missing kind still means an alive island). At world creation
`createStage2World` reads `kind` once: an island with `kind === 'dead'` gets NO market
(`world.markets` holds exactly the declared alive islands, plus `DEFAULT_ISLAND` when geography is
null as before) and an account whose `island` is dead is rejected with exactly
`stage2: сценарий "${scenario.id}" счёт "${account.id}" не может находиться на мёртвом острове "${island}"`.
Enterprises inherit their account's island, so no separate enterprise check exists. Dead nodes are
full graph citizens: routes may end at them, `islandDistance` (unchanged) computes to, from and
through them, and they never block — the crossing cost/delay IS the route's `ticks` on the edges
incident to a dead node, with no separate dead-edge flag or surcharge. Nothing outside
`geography.ts` and those two checks in `stage2.ts` changed: no new posting reason, no RNG change,
no new core module, no canonical-state change.

**Why.** `kind: 'dead'` is the smallest representation that keeps dead space in the existing node
concept: endpoint validation, Dijkstra and sorting already treat every declared island alike, so a
dead waypoint needs no new section and no new graph code. Skipping market creation is what makes
the zone empty (Q28); rejecting accounts on it is what keeps it empty of enterprises through the
existing island-of-account rule. Because a dead island then contributes nothing canonical — no
market so no price triples, no accounts, no enterprises, geography transient — economic inertness
is checkable as a hash equality rather than a promise, and no existing hash rotates.

**Inertness invariant (D6).** The new scenario `data/scenarios/stage2-deadzone.json` is an exact
economic copy of `stage2-islands.json` (same goods, accounts, enterprises, policies, balances and
array order byte for byte) with only `id`, `name`, `islands` (haven core, rift dead, outpost
frontier) and `routes` (haven–rift 10, rift–outpost 10, haven–outpost 100) changed. Its canonical
hash MUST equal the islands one for the same seed: seed 42 → `69d95c8f`, seed 43 → `859d40c1`. A
mismatch would mean dead space leaked into canonical state — the slice would stop rather than
freeze a new hash. The new `tests/deadzone-liveness.test.ts` pins both hashes, asserts markets are
exactly `['haven', 'outpost']` (no market for `rift`), trades ≥ 20 on both alive islands, an `ore`
price divergence ≥ 1, and the distances 20 / 10 / 10 (the shortest haven–outpost path goes through
`rift`, not the 100-tick direct edge).

**Interpretation recorded.** An all-dead `islands` section needs no special validation: any
account placement fails via the dead-island error, and a scenario with no placeable accounts
cannot satisfy the treasury requirement, so rejection is emergent (D8). GEO-08's full economic
claim — avoided routes sustaining price divergence — only becomes mechanically meaningful with
cargo movement (GEO-18); this slice delivers the cost graph and the structural bars only, and
MECHANICS.md says so honestly (D9).

**Deferred.** GEO-09 law vacuum (needs SPC-03/POL-03), GEO-10 dead↔alive dynamics (needs POL-04),
risk/hazard on crossings (needs combat), blockades, per-island goods and price bounds, cargo
movement and pay-on-delivery (GEO-18/Q36), price lag / price knowledge (GEO-20), freight costs,
cross-island orders, per-island treasuries and sink rates. This supersedes ADR 28's deferred item
for dead zones; blockades remain deferred.

**Rejected alternatives.** A separate `deadZones` scenario section — duplicates the node concept
and endpoint validation; implicit deadness of marketless islands — ambiguous, every declared
island gets a market by design; blocking by dead nodes or a separate dead-edge surcharge — owner
Q29 chose cost/delay on incident edges, not a block; changing `islandDistance` — dead nodes are
ordinary nodes, the Dijkstra code needs no change at all; a separate enterprise dead-island check —
unreachable, since an enterprise's island is its account's island.

**Verification.** All six golden hashes (`e330a76c`, `7f18f2ed`, `9ac6efb1`, `5c308457`,
`ba69e527`, `8c8787ad`), both `npm run verify` baselines and the existing liveness hashes
(`8c8787ad` stage2-live, `9276d099` stage2-corp, `f5c4cebb` stage2-shares, `69d95c8f`
stage2-islands) stayed byte-identical. `tests/deadzone-liveness.test.ts` pins `69d95c8f` (seed 42,
1000 ticks) and `859d40c1` (seed 43, 1000 ticks); calibration at seed 42: 1995 `market_pay` trades
on `haven`, 1496 on `outpost`, final-tick `ore` divergence 1500 (500 vs 2000), distances 20
(haven–outpost through `rift`), 10 (haven–rift), 10 (rift–outpost).

## 30. Frontier deposits and extraction

Spec `spec/geo-frontier.md` (GEO-11). Owner Q38: deposits are infinite, yield diminishes to a
floor; the frontier undercuts the core on basic resources.

**D1. Deposits are optional scenario data.** `src/core/deposits.ts` owns the contract:
`DepositConfig = { island, good, initialYield, floorYield, decayStepUnits }`,
`Deposit extends DepositConfig { cumulative }`, `createDeposit(config)`, `depositYield(deposit)`,
`consumeYield(deposit, wanted)`. `Stage2Scenario.deposits?: readonly Stage2DepositConfig[]` (an
alias of `DepositConfig`) is validated in `createStage2World` after contracts and before ownership
(label `deposits[i]`, messages `stage2: scenario "<id>" deposits[i] ...`), and `world.deposits` is
sorted by (island, good), `[]` when the section is absent. A scenario without an `islands` section
declares no islands, so any deposit there is rejected as an unknown island. No new posting reason,
no action, no RNG, no clock.

**D2. Cap semantics: `min(declared, yield)`.** For a production module and output good G with
declared Q, if the enterprise's island has a deposit for G then `actual = min(Q, yield)`, else
`actual = Q`. The scenario keeps the declared output; the deposit only shrinks the batch. Per
module the order is: plan outputs -> `hasInputs` -> `hasRoom(actual)` -> produce (inputs
subtracted in full, actual outputs added); if all actual outputs are 0 the module produces nothing
and consumes no inputs. Planning is a pure preview and the allowance is committed with
`consumeYield` only when the module produces, so an idle module burns no cumulative (the spec's
"compute actual outputs -> hasInputs -> hasRoom(actual) -> produce" order is kept literally:
computing is not consuming).

**D3. Shared per-island allowance in deterministic order.** One `Deposit` object per
(island, good), shared by every module and enterprise of that island; consumed in enterprise-id
ascending, then module-id ascending order — the existing iteration order of `stepEnterprises`.
`stepEnterprises` builds an island -> deposits index once per tick and passes each enterprise only
its own island's deposits; `enterprise.ts` re-checks `deposit.island === enterprise.island` so a
foreign deposit can never cap a module. `enterprise.ts` imports `deposits.ts` (same layer, allowed
by `tests/layers.test.ts`) — no callback parameter.

**D4. Conditional canonical key `deposits`.** Array of `[island, good, cumulative]` tuples sorted
by (island, good), placed after `contracts` and before `ownership`, present only when the scenario
declares at least one deposit. No existing key moves, no new key for scenarios without deposits,
so all six golden hashes and all existing liveness hashes stay byte-identical.

**D5. "No local demand" is scenario data, not an engine rule.** Nothing in the engine knows about
`kind: 'frontier'`: a market without buy orders decays the price toward `floor` through the
ordinary price formula. The frontier scenario expresses the squeeze with policies (the extractor
sells, nobody buys on `fringe`, the core buyer bids persistently) and with a supply contract paid
from the core.

**D6. Infinite resource, diminishing yield to a floor.** `depositYield = max(floorYield,
initialYield - floor(cumulative / decayStepUnits))`; `consumeYield(deposit, wanted)` grants
`min(wanted, depositYield(deposit))` and adds the granted amount to `cumulative`. The resource is
never exhausted (owner Q38); only the per-tick allowance falls, and it never goes below
`floorYield`. Integer arithmetic only.

**New scenario `data/scenarios/stage2-frontier.json`.** Islands `core` (core) and `fringe`
(frontier), one route of 15 ticks, one good `ore` (copied from `stage2-islands`), accounts
`core:acc-treasury` (treasury, 0), `core:acc-miner`, `core:acc-buyer`, `core:acc-stock`,
`fringe:acc-extractor`; enterprises `core:miner` (produces 3 ore/tick, sells above 0),
`core:buyer` (storage 6000, buys up to 5000), `core:stock` (storage 3000, no policy),
`fringe:extractor` (produces 10 ore/tick, sells above 2 with reserve 2); deposit on `fringe`/`ore`
with `initialYield` 10, `floorYield` 2, `decayStepUnits` 100; perpetual contract
`fringe:extractor -> core:stock`, 2 ore per tick at 1000. No `sources` anywhere (powerPerTick 0).

**Calibration (seed 42, 1000 ticks).** Deposit cumulative 2516, final yield 2 (the floor, < 10);
final prices `core` 2000 vs `fringe` 500 (divergence 1500); `fringe:acc-extractor` balance
2,000,000 cents (1000 contract payments, 0 misses); `market_pay` trades per island: `core` 999,
`fringe` 0 (no local demand); contract volume delivered 2000 ore into `core:stock`; extractor ends
with 516 ore, buyer with 2997. Pinned hashes in `tests/frontier-liveness.test.ts`: seed 42 →
`a5ee7979`, seed 43 → `57686967`.

**Verification.** All six golden hashes (`e330a76c`, `7f18f2ed`, `9ac6efb1`, `5c308457`,
`ba69e527`, `8c8787ad`), both `npm run verify` baselines and the existing liveness hashes
(`8c8787ad` stage2-live, `9276d099` stage2-corp, `f5c4cebb` stage2-shares, `69d95c8f` /
`859d40c1` stage2-islands/deadzone) stayed byte-identical.

**Deviations recorded.** (1) The spec's frontier policy seed "sellAbove 0, reserve 2" is rejected
by `validatePolicy` (`reserve > sellAbove`); the scenario uses `sellAbove 2, reserve 2`, which is
the same intent (sell down to a reserve of 2) in a valid form. (2) `stepEnterprise` gained a third
parameter `deposits: readonly Deposit[] = []`; keeping it optional leaves existing callers
(`tests/report.test.ts`, `tests/enterprise.test.ts`) untouched.

**Deferred.** GEO-12 planetless economics, GEO-13/GEO-14 claims, GEO-15 boom/bust validation,
GEO-16 outpost vulnerability, GEO-18 cargo in transit and pay-on-delivery, cross-island orders,
per-island goods and price bounds, deposit discovery or depletion events, fuel logistics, UI.

## 31. Frontier boom/bust validation

Spec `spec/geo-boom.md` (GEO-15). Validation-only slice: the frontier business cycle
(rush -> oversupply -> price collapse -> stranded capital) is demonstrated with a new scenario and
a new liveness test, with zero engine change.

**D1. GEO-15 is emergent, not a new mechanism: delivered as scenario data + liveness test with
zero engine change; all constituent mechanics already on main (MKT-02 price dynamics, GEO-11
deposits, storage limits, bot policies).** No file under `src/` was created, modified or deleted;
no new posting reason, action, canonical key or RNG use.

**D2. The "rush" is expressed as three extractor enterprises sharing one deposit allowance on a
single frontier island (shared per-(island,good) allowance in enterprise-id order).**
`fringe:extractor-1/2/3` produce 10 ore per tick each; the one `Deposit` for (`fringe`, `ore`) is
consumed by them in ascending enterprise-id order, so the later extractors see the allowance
after the earlier ones.

**D3. The bust trigger is buyer saturation (stock reaches buyUpTo); money exhaustion
(maxByMoney = 0) is the equivalent alternative path. No engine change for either.**
The buyer `fringe:buyer` stops posting buy orders when its stock reaches `buyUpTo` 2000; from
then on `demand = 0` while `supply > 0`. The policy rule `maxByMoney = Math.floor(remainingMoney /
marketPrice)` is the other way demand disappears, and it needs no code either.

**D4. "Stranded capital" is validated as the pre-transit observable: unsold stock at full
storage, idle production, stalled deposit cumulative, plateaued extractor balances. The
in-transit leg is GEO-18 and stays deferred.** There is no cargo/transit state on main, so the
"working capital locked for the duration of transit" leg cannot be shown today.

**D5. FIN-10 is an outcome ("assets exist, buyers and money do not"), not a prerequisite;
FIN-09/FIN-10 mechanisms (liquidity-filter valuation, credit, defaults) remain unimplemented and
nothing was added for them here.** The bust produces that outcome with the current engine alone.

**D6. Price collapse is bounded: prices move inside [floor, cap] only; "collapse" means a fall to
the floor at ~adjustRateBp per tick, not an unbounded crash.** `stepMarket` clamps the new price
into `[floor, cap]`, so the collapse in `stage2-boom` ends exactly at the floor 500 with no
overshoot.

**New scenario `data/scenarios/stage2-boom.json`.** One island `fringe` (kind `frontier`), no
routes; one good `ore` (basePrice 1000, adjustRateBp 200, floor 500, cap 2000); accounts
`acc-treasury` (treasury, 0), `acc-extractor-1/2/3` (0 each) and `acc-buyer` (10,000,000), all on
`fringe`; enterprises `fringe:extractor-1/2/3` (production 10 ore/tick, `powerPerTick` 0, storage
limit 300, policy `sellAbove 0` / `reserve 0`) and `fringe:buyer` (storage limit 3000, policy
`buyUpTo 2000`); deposit `fringe`/`ore` with `initialYield` 30, `floorYield` 3, `decayStepUnits`
50. No contracts, no sinks, no sources, no ownership, no shareMarket.

**Calibration (seed 42, 1000 ticks).** Peak price 2000 (the cap, G1 >= 1900), final price 500 (the
floor, G2), 900 ore stranded over the three extractors (3 x 300, G3 >= 600), deposit cumulative
2900 at t = 500 and at t = 1000 (G4), final yield 3 === `floorYield` < `initialYield` 30 (G5),
extractor balances 1,142,803 / 1,136,803 / 1,128,803 cents, each >= 100,000 and identical at
t = 500 and t = 1000 (G6); buyer final stock 2000 (saturation). Pinned hashes in
`tests/boom-liveness.test.ts`: seed 42 -> `6a6dab5c`, seed 43 -> `209307ea`.

**Verification.** All six golden hashes (`e330a76c`, `7f18f2ed`, `9ac6efb1`, `5c308457`,
`ba69e527`, `8c8787ad`), both `npm run verify` baselines and the existing liveness hashes
(`8c8787ad` stage2-live, `9276d099` stage2-corp, `f5c4cebb` stage2-shares, `69d95c8f` /
`859d40c1` stage2-islands/deadzone, `a5ee7979` / `57686967` stage2-frontier) stayed
byte-identical: the slice adds a scenario and a test, and touches no existing scenario.

**Deferred.** GEO-18 cargo in transit and pay-on-delivery (the frozen-in-transit leg), FIN-09 /
FIN-10 mechanisms (liquidity-filter valuation, credit, defaults), GEO-12 planetless economics,
GEO-13/GEO-14 claims, GEO-16 outpost vulnerability.

## 32. Island money metrics and price wedge

Spec `spec/geo-money.md` (GEO-22). Observation-only slice: two pure derived metrics — money stock
per island and the inter-island price wedge — plus a new liveness scenario that exhibits the
deficit-drain loop, with zero engine change and zero canonical-state change.

**D1. Derived-only observation layer: zero canonical change, zero engine behaviour change, all
existing hashes unchanged.** Both functions live in `src/core/metrics.ts` and are imported by
tests only — nothing under `src/` calls them. No key was added to `stage2CanonicalState`, no
system was registered, no RNG or tick order changed, and the six golden hashes plus every
liveness hash stayed byte-identical.

**D2. Island attribution is the account-id prefix before the first `:`; an id without `:` is
`DEFAULT_ISLAND` `''`.** `islandMoneyStocks(balances)` splits each ledger account id at its first
`:`, so `${island}:${accountId}` inverts exactly (islands.ts forbids `:` in island ids). The
partition is total: the unprefixed `mint` and every account of an island-less scenario belong to
`''`, and the sum over the returned map equals the sum of all input balances (`totalMoney` is 0
on a closed ledger, so the per-island stocks of `stage2-money` sum to 0 on every tick). No
reverse helper was added to `islands.ts`: the metrics module reads the map directly and its only
new import is `DEFAULT_ISLAND`.

**D3. The wedge is per good `max − min` across island markets; goods priced on fewer than two
islands are omitted; it is reported, not enforced.** `islandPriceWedge(markets)` takes a
structural type (`ReadonlyMap<string, { readonly prices: ReadonlyMap<string, number> }>`) on
purpose: `world.markets` is assignable as is and `metrics.ts` does not import `market.ts`. A
single price is no spread, so a good priced on one island drops out of the result. GEO-05 stays
a metric: no wedge bound is enforced anywhere.

**D4. The loop is validated by data only: one cross-island `contract_pay`, no sinks, no faucet.**
Money crosses islands solely through the supply contract `fringe:exporter` -> `core:importer`
(sinks off, no `treasury` account, no `sources`); a dry buyer posts no order (`maxByMoney = 0`),
so the deficit island's market sees demand 0 against supply 10/tick and the surplus island's
market sees demand against supply 0 — the ordinary MKT-02 formula does the rest. No new posting
reason, action or system was introduced.

**D5. `totalPayments` 60 exceeds the 50 affordable payments so the contract ends by miss
termination (MKT-03); the importer balance is an exact multiple of the payment.** 500,000 cents
= 50 × 10,000, so payment 50 empties the account exactly and payments 51–53 miss on money; three
consecutive misses terminate the contract on tick 53, well before the 60th payment would have
been due. This exercises the miss-termination path instead of exhausting the payment counter.

**D6. G-C9 «displayed» is deferred to the stage 3 UI; this slice delivers «tracked».** The
metrics exist as pure functions with pinned tests; no CLI or UI surface was added.

**Rejected.** (a) Adding the metrics to canonical state — it would rotate every pinned hash for
an observation nothing consumes; (b) per-island treasuries — a new mechanism outside the slice,
and the drain works through the existing contract payments; (c) enforcing a wedge bound — GEO-05
is a reported metric, not an invariant, and pricing stays local until cargo movement (GEO-18).

**New scenario `data/scenarios/stage2-money.json`.** Islands `core` (kind `core`) and `fringe`
(kind `frontier`), one route of 15 ticks (decorative — contracts do not check distance); one
good `ore` (basePrice 1000, adjustRateBp 200, floor 500, cap 2000); accounts `importer` (core,
500,000), `localseller` (core, 0), `exporter` (fringe, 0), `localbuyer` (fringe, 30,000,000) —
ledger ids `core:importer`, `core:localseller`, `fringe:exporter`, `fringe:localbuyer`;
enterprises `core:importer` (storage 5000, no policy), `core:localseller` (10 ore/tick,
`sellAbove 0` / `reserve 0`, storage 3000), `fringe:exporter` (the same on fringe),
`fringe:localbuyer` (storage 20000, `buyUpTo 20000`); one contract `fringe:exporter` ->
`core:importer`, good `ore`, 10 per period at 1000, `periodTicks` 1, `totalPayments` 60. No
sinks, sources, ownership, shareMarket, deposits or treasury account.

**Calibration (seed 42, 1000 ticks).** Contract: 50 payments made, then 3 consecutive misses,
terminated on tick 53; importer balance 0 (G6). Prices: `core` hits the floor 500 on tick 37
(G2), `fringe` hits the cap 2000 on tick 36 (G3). Wedge: 20 on tick 1 (G4 ≤ 100), 1500 =
cap − floor on the final tick. Money: `core` 0 (G1 ≤ 100,000, down from 500,000), `fringe`
30,500,000, `''` (mint) −30,500,000 — the partition sums to the same value (0) on every tick
(G5). Balances: importer 0, exporter 19,480,000, localbuyer 11,020,000. Stocks: localbuyer 9490
(G7 > 1000), localseller 3000 (storage full), importer 500, exporter 10. Pinned hashes in
`tests/money-liveness.test.ts`: seed 42 -> `1ae69e00`, seed 43 -> `76f58e7a`.

**Verification.** All six golden hashes (`e330a76c`, `7f18f2ed`, `9ac6efb1`, `5c308457`,
`ba69e527`, `8c8787ad`), both `npm run verify` baselines and the existing liveness hashes
(`8c8787ad` stage2-live, `9276d099` stage2-corp, `f5c4cebb` stage2-shares, `69d95c8f` /
`859d40c1` stage2-islands/deadzone, `a5ee7979` / `57686967` stage2-frontier, `6a6dab5c` /
`209307ea` stage2-boom) stayed byte-identical: the slice adds two metrics, one scenario and one
test, and touches no existing scenario or engine file.

**Deferred.** G-C9 display of the metrics (stage 3 UI), wedge-bound enforcement, per-island
treasuries and fiscal transfers, cargo in transit and pay-on-delivery (GEO-18), cross-island
orders, multi-good island pricing.

## 33. Commit convention and historical records (spec 0e)

**Decision.**
1. Commit convention on a spec branch `work/<id>`: (1) the spec committed verbatim (`Task: spec/<id>.md`); (2) the implementation, possibly touching several files, gates green; (3) the review files verbatim; (4) `npm run gen:state` as a separate commit. Every commit must keep the gates green; main moves only by fast-forward after review ACCEPT. Supersedes the legacy "one file per commit" rule (legacy/docs/PROCESS.md), which stays in the legacy archive.
2. Historical records — `spec/`, `review/`, `legacy/` — are never rewritten after merge. Corrections are appended as a dated erratum section at the end of the file (first application: the spec/1d.md erratum in this spec).
3. Legacy AUTO-DECISIONS А-1 ("contracts are not part of the scenario schema") is superseded by ADR 21 (scenario `contracts[]`); recorded here because `legacy/` is read-only.
4. Legacy AUTO-DECISIONS А-5 is carried over: there is no `check:invariants` npm script; the invariant gate command is `npx vitest run tests/invariants.test.ts` (part of `npm test`); an alias remains optional and may be added incidentally in a future tooling update.

**Why.** The commit flow and the history rules lived only in legacy docs; the root docs must be the single source of truth. One-file-per-commit does not fit the spec → implementation → review → state flow.

**Rejected.** Reviving one-file-per-commit (splits atomic implementations); rewriting historical specs in place (destroys the review trail); adding a `check:invariants` alias now (no value while `npm test` covers it).

## ADR 34: Sync PR #38 merged via squash (owner misclick); local main aligned to origin/main

Date: 2026-12-17. Status: accepted (operational record).

PR #38 (head branch task-sync-2026-12-17, 87 commits, head 6ad2e1499860afd47e74236c82d84945d23dfb85) was merged into main by the owner via GitHub «Squash and merge» — a misclick; at that moment the repository offered only squash. Result: origin/main = e96bf987d5e6e8ec8d7a3756eda38e8948931c4a, a single-parent squash commit (parent 36e8af970d10e35bcdcff047df7d92a20b46d754) titled "Sync main: stage 2 geography + documentation cleanup (87 commits) (#38)".

Content integrity was verified before any action: tree of e96bf987 equals tree of 6ad2e149 (8551150b147333dfeb31c6cba83c8d00158b78c6); after aligning local main, `npm run verify` passed all 5 steps (stateHash e330a76c, 7f18f2ed) and `npm test` passed 33 files / 421 tests. No content was lost.

History: the 87-commit chain (spec → impl → review per slice) is preserved locally by tag `archive/pre-squash-2026-12-17` → 6ad2e149 and remains viewable on GitHub in PR #38 (Commits tab). The first-parent line of main carries one squashed commit instead. Undo was impossible (the repository ruleset forbids force-pushes to main) and unnecessary (trees are equal).

Decisions: (1) local main was reset to origin/main (e96bf987) so future PRs diff cleanly; future slices build on e96bf987. (2) For future sync PRs the owner should enable «Allow merge commits» in repository settings (Settings → General → Pull Requests) — pending owner action. (3) The remote head branch was auto-deleted by GitHub after merge; its full history stays reachable via PR #38.

## ADR 35: GEO-18 freight — ships as enterprises, cargo in transit, pay on arrival

Spec `spec/geo-freight.md` (GEO-18 + the ENT-01 slice, owner canon 17.12). First cargo-transit
mechanic: goods get weight and volume, freight contracts move them between islands with travel
time, and money for goods and freight posts only on arrival. Zero behaviour change for every
existing scenario: all six golden hashes and every liveness pin stayed byte-identical.

**D1. A ship is an ordinary enterprise with a `ShipModule`; there is no new top-level entity.**
`ShipModule = {kind: 'ship', id, capacityWeight, capacityVolume}` (integers `>= 1`) joins the
`EnterpriseModule` union, so ships are created, stepped, taxed and charged upkeep by the existing
enterprise and sink code. `Enterprise.island` stays the HOME island and is never mutated (the
GEO-04 account-derivation invariant is untouched); the actual position lives in the transient
`world.shipPositions` (`shipId -> islandId`), initialized to the home island and changed only by a
delivery. Ships never hold cargo in their own stock (carrier model) and never trade or produce.

**D2. Goods carry optional integer `weightPerUnit` / `volumePerUnit`, default `1`.** Both are
optional fields of `GoodConfig`, validated as integers `>= 1` by `createMarket`; a ship loads at
most `floor(capacityWeight / weightPerUnit)` and `floor(capacityVolume / volumePerUnit)` units.
Existing scenarios declare neither field, so their market config and every hash are unchanged.

**D3. A freight contract IS the cargo-in-transit record (CONCEPT §14).** At departure the quantity
leaves the supplier's stock and exists only inside the contract; at arrival it enters the
receiver's stock. `FreightContract = {id, ship, from, to, good, quantity, pricePerUnit, feePerUnit,
departTick, arrivalTick, state}`, `state` in `scheduled | in_transit | delivered | failed`. Seeded
ids are explicit and must not start with `auto-`; AI ids are `auto-${tick}-${shipId}`.

**D4. Pay on arrival, no escrow, no prepayment, no new posting reason.** At the arrival tick the
receiver pays `quantity × pricePerUnit` to the supplier and `quantity × feePerUnit` to the ship,
both with the existing reason `contract_pay`; nothing is posted at departure. A zero fee posts
nothing at all: `post()` rejects non-positive amounts, so the fee posting is skipped when
`feePerUnit === 0` instead of counting a rejected posting (L8 requires zero rejections). The
balance pre-check plus both postings are assumed atomic, exactly like the existing contract
execution (contracts.ts:121-170).

**D5. Ship AI is the standing framework order «make profit» — deterministic, no RNG, no direct
orders in this slice.** Every idle ship (no `scheduled` / `in_transit` contract) scans candidates in
a fixed order — goods in declared config order, suppliers on the ship's current island by
`compareId`, receivers on other islands by `compareId` — keeps the strictly greatest fee (first in
scan order on ties) and departs immediately. A haul is profitable when `receiverPrice >=
supplierPrice + feePerUnit` with `feePerUnit = feePerUnitPerTick × islandDistance`; the quantity is
`min(supplier stock, receiver room, weight bound, volume bound, floor(receiverBalance / (supplier
price + feePerUnit)))`. The system consumes no randomness, so the same seed gives the same
`stateHash`.

**D6. Failure semantics: a short supplier fails the contract permanently; a blocked arrival waits
without a timeout.** A `scheduled` contract whose supplier lacks the stock at `departTick` becomes
`failed` (no goods move, no postings). An `in_transit` contract whose receiver has no room for the
whole quantity or cannot cover `quantity × (pricePerUnit + feePerUnit)` stays `in_transit` and is
retried every tick — no timeout, no partial delivery, no cancellation in this slice (documented
limitation, not an oversight).

**D7. Opt-in system and conditional canonical keys: every existing hash is unchanged.** The `ships`
system (`LegacySystem`, id `ships`) is appended after the six default systems only when the scenario
has a `freight` section; `stage2CanonicalState` appends `freight` (contract tuples in array order)
and `shipPositions` (`[shipId, island]` sorted by ship id) after `ownership`, and only when the
section exists — even for an empty contract array. Scenarios without the section serialize exactly
as before.

**D8. Scenario `data/scenarios/stage2-freight.json` (seed 42, 300 ticks) — calibration.** Islands
`core` / `fringe`, one route of 3 ticks, one good `ore` (weight 2, volume 3), ships `ship-01` /
`ship-02` (capacity 40 weight / 90 volume), one seeded contract `seed-1` (10 units at 900, fee 30,
`departTick` 1). Recorded behaviour: `seed-1` departs on tick 1 and delivers on tick 4; the wedge
`fringe − core` is 20 on tick 1 (below the fee 30, so no AI haul) and 40 on tick 2, where `ship-01`
creates `auto-2-ship-01` with quantity 20 (weight-bound: `floor(40/2) = 20 < floor(90/3) = 30`),
which delivers on tick 5. Freight fees posted to the two ship accounts total 900 (300 + 600), no
posting is rejected, and both ships idle at `fringe` afterwards (no back-haul: the core price is
below the fringe price plus the fee). Frozen hash: `fdf5b79d` (`tests/freight.test.ts`).

**Erratum to spec §6 wording (not a behaviour change).** §6 says "seeded haul departs tick 1, both
deliver at tick 4". The seeded haul does deliver on tick 4, but the AI haul cannot exist on tick 1
(the wedge 20 is below the fee 30) and therefore delivers on tick 5; §9 already allows the test to
follow the recorded deterministic behaviour. The spec file is left verbatim.

**Verification.** `npm run typecheck` clean; `npm test` 34 files / 437 tests green (16 of them in
the new `tests/freight.test.ts`); `npm run verify` all 5 steps ok with `stateHash: e330a76c,
7f18f2ed`. All six golden hashes (`e330a76c`, `7f18f2ed`, `9ac6efb1`, `5c308457`, `ba69e527`,
`8c8787ad`) and every liveness pin (`8c8787ad` stage2-live, `9276d099` stage2-corp, `f5c4cebb`
stage2-shares, `69d95c8f` / `859d40c1` stage2-islands/deadzone, `a5ee7979` / `57686967`
stage2-frontier, `6a6dab5c` / `209307ea` stage2-boom, `1ae69e00` / `76f58e7a` stage2-money) stayed
byte-identical.

**Deferred.** Direct ship orders and player-controlled routing; escrow or prepayment; arrival
timeouts, cancellation and partial delivery; multi-leg routes and transshipment; ship fuel, energy
or wear; cargo insurance and piracy; freight price discovery (the fee is a scenario rate); the
freight UI.

## ADR 36: planet-anchor (PLN) — planet outside the registry, emission buy leg, burn sell leg

**Status.** Accepted by the architect spec `spec/planet-anchor.md` (base `f4f319c`); implementation
on branch `work/planet-anchor`.

**D1. The planet is a special counterparty outside the enterprise registry, with no account.**
A scenario MAY declare `planet: {premiumBp?, goods?: [{id, bidStart?, risePerUnit?}]}`. Missing
section → `world.planet === null` and behavior byte-identical to before. The planet has no ledger
account, no island/location check, is not an enterprise and never enters ownership or market
machinery: it trades with any enterprise on any island. The planet trades ALL declared goods;
unlisted goods use `bidStart = good.basePrice`, `risePerUnit = 0`. `premiumBp` defaults to `2000`
(owner canon C1/C2/C3; configurable for scenario experiments) and must be an integer `>= 0`.

**D2. Prices are integer-only and derived on demand; `received` is the only mutable planet state.**
`bid(g) = bidStart(g) + received(g) × risePerUnit(g)` (monotone non-decreasing, no ceiling, no
stop); `ask(g) = bid(g) + ceil(bid(g) × premiumBp / 10000)` with
`ceil(a / b) = floor((a + b − 1) / b)`. No RNG, no new LegacySystem, no cached price state.

**D3. Planet BUYS from an enterprise = emission; action `planet_sell`.**
Guards run before any posting: `world.planet !== null`, enterprise exists, good exists,
`quantity >= 1`, enterprise stock `>= quantity`, `quantity × bid(g) >= 1`; failures return
`planet.*` with no state change. Effect:
`post(mint → enterprise.accountId, quantity × bid(g), 'emission')` — legal because the source is
mint and the reason is emission (mint may go negative). If `post` returns false →
`planet.post_failed` with no state change. On success `received[g] += quantity` and the
enterprise's stock decreases by quantity.

**D4. Planet SELLS to an enterprise = burn; action `planet_buy`.**
Guards: `world.planet !== null`, enterprise exists, good exists, `quantity >= 1`,
`quantity × ask(g) >= 1`, enterprise balance `>= quantity × ask(g)`, storage room `>= quantity`
(failures: `planet.no_money`, `planet.no_room`, etc., no state change). Effect:
`post(enterprise.accountId → mint, quantity × ask(g), 'market_pay')` — posting TO mint with a
non-emission reason is legal in the existing ledger; the mint balance rises (less negative), so net
emitted money decreases and money leaves circulation. On success enterprise stock increases by
quantity; `received` is UNCHANGED (the bid rises only from units the planet has bought, never from
its own sales).

**Posting-reason stretch and deferred item (owner-merge).** The burn leg intentionally reuses the
existing reason `market_pay` («Оплата сделки на рынке») because introducing a dedicated
`planet_pay` reason requires touching protected paths (`src/core/ledger.ts`, reason validation,
`data/rules/posting-reasons.json`, `tests/ledger.test.ts`). That is a deliberate stretch recorded
here as an owner-merge follow-up: add `planet_pay` when protected files may be changed.

**D5. Policy hook is replace-not-add inside the existing per-good branches.**
When `world.planet !== null`, in `decideBotActions`:
- sell branch (existing condition `stock > sellAbove`): if `bid(g) > local market price`, emit
  `planet_sell` for `stock − reserve` (if `> 0`) INSTEAD of the market sell order;
- buy branch (existing condition `stock < buyUpTo`): if `ask(g) < local market price` (and
  `ask(g) >= 1`), emit `planet_buy` for
  `min(storage room, floor(balance / ask(g)))` (if `>= 1`) INSTEAD of the market buy order. The
  planet-buy quantity is bounded only by room and balance, NOT by `buyUpTo − stock` (owner-approved:
  a cheap planet is drained to capacity).
With `world.planet === null`, `decideBotActions` output is byte-identical to before. `stepBots`
forwards both planet actions through the same `applyAction` path as other actions.

**D6. Canonical state: conditional key `planet` appended last after `shipPositions`.**
Key order: `…, contracts, deposits, ownership, freight, shipPositions, planet`. Present iff
`world.planet !== null` (even when empty `[]`); value is `[goodId, received]` tuples only for goods
with `received > 0`, sorted by goodId. `premiumBp`, `bidStart` and `risePerUnit` are config and not
hashed. Old scenarios have no key and keep all existing hashes.

**D7. Scenario `data/scenarios/stage2-planet.json` (seed 42, 50 ticks) — calibration.**
Ore market price crashes below the planet bid; planet emission postings begin on tick 3 and
`received(ore)` reaches 530 by tick 50. Bots buy food from the planet (ask 120 below local price
500), exercising the `market_pay` burn leg to mint. Zero rejected postings across the run. Frozen
hash: `81f9b6c8` (`tests/planet.test.ts`). Note: spec §3/D5 parenthetical describes `sellAbove` as
a price threshold, but the existing policy branch (preserved byte-identically) fires on
`stock > sellAbove`; the hook follows the existing branch condition.

**Verification.** `npm run typecheck` clean; `npm test` 35 files / 465 tests green (28 of them in
the new `tests/planet.test.ts`); `npm run verify` all 5 steps ok with `stateHash: e330a76c,
7f18f2ed`. All six golden hashes (`e330a76c`, `7f18f2ed`, `9ac6efb1`, `5c308457`, `ba69e527`,
`8c8787ad`) and every liveness pin (`8c8787ad` stage2-live, `9276d099` stage2-corp, `f5c4cebb`
stage2-shares, `69d95c8f` / `859d40c1` stage2-islands/deadzone, `a5ee7979` / `57686967`
stage2-frontier, `6a6dab5c` / `209307ea` stage2-boom, `1ae69e00` / `76f58e7a` stage2-money) and
the freight frozen hash `fdf5b79d` stayed byte-identical.

**Deferred.** Dedicated `planet_pay` reason (owner-merge, needs protected ledger/reason files);
planet UI/CLI scenario presentation; multiple planets or location-scoped planets; planet inventory
and logistics; dynamic premium; planet-driven price discovery.

## ADR 37: tech-ladder — planet tech tiers, burn purchases, 0.7^n price curve (TEC-01/02/03/05)

**Context.** Canon TEC-01/02/03/05 makes the planet the sole source of technologies: a
technology is first opened at the planet, becomes buyable in space once it is obsolete there,
the first purchase is astronomical and each next one 30 % cheaper, and payment burns (owner C1).
Owner rulings: Q3 (obsolescence = the planet has opened the NEXT tier, not a timer), Q12/Q25
(price counter `n` = accumulated purchases per technology, monotone, decoupled from licence
lifecycle; floor = scenario `priceFloor`), 2026-12-17 00:22 (a technology can only be bought
from the planet and can never be sold), PLN-04 (planet development metric = cumulative received
volume in units over all goods, `totalReceived`).

**Decisions D1–D12.**

- D1 Scenario section `techs: [{id, basePrice, priceFloor, openAtReceived}]` — world-level,
  sibling of `planet`, in planet-opening order; `basePrice >= 1`, `1 <= priceFloor <= basePrice`,
  `openAtReceived >= 1`, thresholds strictly increasing, ids unique. Section present →
  `world.techs` initialized; absent → `world.techs === undefined` and zero behaviour change for
  all existing scenarios.
- D2 Validation in `stage2` (Russian messages in the style of existing stage2 errors): `techs`
  without a `planet` section; duplicate tech id; non-increasing threshold; `basePrice` /
  `priceFloor` out of range (plus non-empty id and integer `openAtReceived >= 1`, checked in
  `parseTechs`).
- D3 Tier status is a PURE DERIVED function — no stored transition, no new system, no RNG.
  `totalReceived(world)` = sum over goods of the planet's `received` (0 without a planet).
  Tier k is opened iff `totalReceived >= openAtReceived[k]`; tier k is buyable in space iff tier
  k is opened AND tier k+1 exists and is opened. The last tier can be opened but is never
  buyable (no successor).
- D4 Price curve per technology, integers only: `price(0) = basePrice`;
  `price(n+1) = max(priceFloor, trunc(price(n) × 7000 / 10000))` (iterative trunc). Buyer n+1
  pays `price(n)`; `n` = per-tech purchase counter, monotone, never reset.
- D5 Action `TechBuyAction {type: 'tech_buy', enterprise, tech}` added to the `Action` union;
  `applyAction` case `'tech_buy'` delegates to `buyTech` in the new `src/core/tech.ts`. Guards
  in order: techs section present (`tech.no_techs`), enterprise (`tech.unknown_enterprise`),
  `tech.unknown_tech`, `tech.not_buyable`, `tech.already_owned`, `tech.insufficient_funds`,
  then `post(enterprise.account → mint, cost, 'market_pay')` (burn class, planet_buy
  precedent); posting failure is `tech.post_failed`. Success increments the purchase counter
  and adds the enterprise to the technology's owner set.
- D6 Ownership registry: per tech a set of owning enterprise ids; canonical rows sort owners;
  duplicates rejected.
- D7 Bot policy hook `BotPolicy.techBuy?: {fractionBp}` (integer 1..10000, validated in
  `validatePolicy`). If present and `world.techs` exists, at most ONE `tech_buy` per enterprise
  per tick: the first tech in scenario array order that is buyable, not already owned, and
  costs no more than `trunc(balance × fractionBp / 10000)` (budget is a guard only; the
  remaining-money bookkeeping for orders is untouched). Absent field or absent `world.techs` →
  no tech actions and byte-identical behaviour for all existing scenarios.
- D8 Canonical state: conditional key `techs` appended LAST after `planet`, present iff the
  scenario has a `techs` section; value sorted by tech id, rows `[techId, n, ownersSorted]`.
  Tier status is not stored and the technology configuration is not hashed.
- D9 No new system, no RNG, no tick-loop change: purchases only via `applyAction`; the policy
  hook emits at most one action per bot per tick.
- D10 No island restriction this slice (the planet is world-level, single-island scenario) —
  documented deferral.
- D11 No effect on production/capabilities this slice — a pure sink; TEC-10 effect design waits
  for owner input on what bonuses modify.
- D12 Scenario `data/scenarios/stage2-techs.json` — calibration below.

**Posting-reason stretch.** Technology purchase reuses the existing reason `market_pay` (same
deliberate stretch as `planet_buy`, ADR 36) because `POSTING_REASONS` is a closed list of 9 in
the protected ledger and `data/rules/posting-reasons.json`; a dedicated `tech_pay` reason is an
owner-merge follow-up, not part of this slice.

**Calibration (`stage2-techs`, seed 42, 1000 ticks).** The miner's 5000 ore crashes the local
ore price below the planet bid and sells everything to the planet on tick 3 (`received(ore) =
5000`, `totalReceived` crosses 1000 and 3000 on tick 3); the two buyers (`techBuy: {fractionBp:
5000}`, 300000 each) buy `smelting` on tick 4: 50000 then 35000 (burn sum 85000, exactly 2
`market_pay` postings to mint); `refining` (last tier) is never buyable. Final canonical
`techs` = `[['refining', 0, []], ['smelting', 2, ['buyer1', 'buyer2']]]`. Zero rejected
postings across the run. Frozen hash: `6731213f` (`tests/tech.test.ts`).

**Verification.** `npm run typecheck` clean; `npm test` 36 files / 492 tests green (27 of them
in the new `tests/tech.test.ts`); `npm run verify` all 5 steps ok with `stateHash: e330a76c,
7f18f2ed`. All six golden hashes (`e330a76c`, `7f18f2ed`, `9ac6efb1`, `5c308457`, `ba69e527`,
`8c8787ad`) and every pre-existing pin (`8c8787ad` stage2-live, `9276d099` stage2-corp,
`f5c4cebb` stage2-shares, `69d95c8f` / `859d40c1` islands/deadzone, frontier, boom, money,
geo-freight pins, `81f9b6c8` stage2-planet) stayed byte-identical.

**Deferred.** Island restriction; technology effect on production/capabilities (TEC-04/TEC-10,
owner input pending); licences (TEC-06/08/09 — sellable, revocable; separate spec); TEC-07
price drift superseded by Q25 (licences affect capacity, not price); infinite technologies
(engine agnostic, any number of tiers in scenario data; owner confirm #5 pending); dedicated
`tech_pay` reason (owner-merge); technology UI/CLI presentation.

## ADR 38: licences — capacity slots (burn), paid issuance, resale chain, revocation cascade (TEC-06/08/09)

**Context.** Canon TEC-06 (a licence is a tradable asset, sellable to others, the price to
subsidiaries may be lower but need not, there is NO free grant), TEC-08 (a technology has
capacity that grows from spending credits; the greater it is, the more can be applied inside the
company and handed out to others — this prevents one owner from giving the technology to
everybody), TEC-09 (resale is allowed; each link is bounded by its own capacity). Owner rulings:
2026-12-17 00:22 (licences are sellable and revocable; the technology itself can only be bought
from the planet and can NEVER be sold — ownership transfer is forbidden, now and later), Q22
(capacity slot purchases BURN: «вливания сгорают», the same sink class as TEC-05), Q4 (resale is
bounded by the capacity register — a slot is re-registered to the new holder, never duplicated),
Q25 (licences affect CAPACITY, not the tech price curve — TEC-07 price drift is superseded),
C6 (a licence is not defined via holding/group membership; "price to subsidiaries may be lower"
is just the seller's price freedom, any price ≥ 1). Architect conventions for this spec: capacity
is per (enterprise, tech); one slot bounds one ACTIVE licence issued by that enterprise; the
issuance right is owning the tech OR holding ≥ 1 active licence of it; revocation is free and
cascades over the licence tree.

**Decisions D1–D12.**

- D1 Scenario: each `techs` entry gets an optional `slotPrice` (integer `>= 1`); absent →
  capacity/licences are DISABLED for that tech (`licence.capacity_disabled`) and every existing
  scenario stays byte-identical; present → enabled. Validation message (stage2 style, checked in
  `parseTechs`): `stage2: сценарий "${scenario.id}": у технологии "${techId}" slotPrice должен
  быть ≥ 1`.
- D2 Per-tech runtime state extends the tech-ladder register: `slots` (`enterpriseId ->
  integer > 0`), `licences` (active records, plus `nextLicenceId` — monotone per tech, first
  id `= 1`, stored as the NEXT id so it is absent/`0` until the first licence is issued).
- D3 A licence record is `{id, issuer, holder, parent}`; `parent` is `'own'` (the issuer owns the
  tech) or the id of the active licence held as the issuance basis. Issuance right = owns the
  tech OR holds ≥ 1 active licence of it. `usedSlots(E, T)` = number of active licences of `T`
  with `issuer === E`.
- D4 Three new actions in `applyAction`, guard names/error style as merged `TechBuy` (reason
  codes prefixed `licence.`): `tech_capacity_buy {enterprise, tech, slots}` (`unknown_tech` →
  `capacity_disabled` → `invalid_slots` → `insufficient_funds`, cost `slots × slotPrice`;
  success: `post(ent → mint, cost, 'market_pay')` BURN, `slots[ent] += slots`);
  `tech_licence_sell {seller, buyer, tech, price}` (`seller_no_right` → `no_free_grant` →
  `self_deal` → `capacity_disabled` → `capacity_full` → `insufficient_funds`; success:
  `post(buyer → seller, price, 'market_pay')` ordinary transfer, basis `'own'` or the smallest-id
  active licence the seller holds, new record `{id: nextLicenceId++, issuer: seller, holder:
  buyer, parent: basis}`); `tech_licence_revoke {enterprise, tech, licenceId}` (`unknown_licence`
  → `not_issuer`; success: the licence and all its descendants over `parent` are removed, no
  money movement). Registry check (`licence.no_techs`) and enterprise existence
  (`licence.unknown_enterprise`) run first, exactly like the merged `buyTech`, which added
  `tech.unknown_enterprise` before the guards listed in ADR 37 D5.
- D5 Capacity invariant: for every tech `T` and enterprise `E`, `usedSlots(E, T) <= slots(E, T)`;
  enforced at issuance, never violated by construction.
- D6 Bot hook `BotPolicy.licence?: {capacityBuys: [{tech, slots}], licenceSells: [{tech, price,
  buyer}]}`, validated in `validatePolicy` (unknown tech via an optional `techIds` argument
  passed by stage2, `slots >= 1`, `price >= 1`, non-empty `buyer` different from the seller).
  Hooks run AFTER the existing `techBuy` hook, at most ONE capacity buy and ONE licence sell per
  bot per tick — the first entry in array order whose guards pass, checked by the same pure
  functions the actions use, so a bot never emits an action that would be rejected. A
  `capacityBuys` entry `{tech, slots: N}` is the DESIRED TOTAL capacity: the hook buys
  `N − slots(E, T)` in one action. (Reading note: the literal "≤ 1 capacity buy per tick, first
  affordable entry" would re-buy a slot every tick forever — buyer1 would burn 5000 credits per
  tick and the §5/§6 expected burns `{50000, 5000, 5000}` and slots `{buyer1: 1, buyer2: 1}`
  could never be reached; the target-capacity reading reproduces §5/§6 exactly.) Absent section
  or absent `world.techs` → zero change for all existing scenarios. No bot rule for revocation.
- D7 Canonical: a tech row stays the tech-ladder triple `[techId, n, ownersSorted]` and gains a
  fourth element — an object with conditional keys in fixed order: `slots` (sorted
  `[entId, count]` pairs, iff ≥ 1 enterprise with slots > 0), `licences` (sorted by id
  `[id, issuer, holder, parent]`, iff ≥ 1 active licence), `nextLicenceId` (iff > 0). No
  conditional key → the plain triple, so the `stage2-techs` pin stays BYTE-IDENTICAL (verified).
  The conditional `techs` key still sits last, after `planet`.
- D8 No RNG, no timers, no new system; all transitions go through the three actions; the planet
  never issues or holds licences (it is not an enterprise, C2).
- D9 Money conservation: capacity purchases follow the `planet_buy`/`tech_buy` burn class (mint
  may go negative, `totalMoney() === 0` holds); licence payments are ordinary
  enterprise-to-enterprise postings and never touch `mint`.
- D10 Tech ownership is NEVER transferable: no action moves tech ownership; only the planet sells
  technologies (tech-ladder).
- D11 No island/market restriction on licence deals (same deferral as tech-ladder).
- D12 Docs: `MECHANICS.md` `## Licences` (D3/D5 invariants, the three actions, burn class,
  TEC-07 superseded note, deferrals) and this ADR.

**Posting-reason stretch.** Capacity purchases and licence deals reuse `market_pay` (same
deliberate stretch as `planet_buy`/`tech_buy`, ADR 36/37) because `POSTING_REASONS` is a closed
list of 9 in the protected ledger and `data/rules/posting-reasons.json`; dedicated
`capacity_pay` / `licence_pay` reasons are owner-merge follow-ups. Burns and licence deals are
told apart by the counterparty: a burn lands on `mint`, a licence deal moves money between two
enterprise accounts.

**Calibration (`stage2-licences`, seed 42, 1000 ticks).** Capacity buys on tick 1 (buyer1 −5000,
buyer2 −5000, both to `mint`), the miner sells its 5000 ore to the planet on tick 3
(`received(ore) = 5000`, both tiers open), buyer1 buys `smelting` on tick 4 (−50000 burn, the
buyer2 policy has no `techBuy`), and on tick 5 the chain runs: buyer2 pays buyer1 20000 (licence
id 1, parent `'own'`), then buyer3 pays buyer2 12000 (licence id 2, parent 1). Capacity is full
for both issuers afterwards, so the hooks stop. Burns `{50000, 5000, 5000}` (sum 60000), licence
transfers `{20000, 12000}` (sum 32000). Final canonical `techs` =
`[['refining', 0, []], ['smelting', 1, ['buyer1'], {slots: [['buyer1', 1], ['buyer2', 1]],
licences: [[1, 'buyer1', 'buyer2', 'own'], [2, 'buyer2', 'buyer3', 1]], nextLicenceId: 3}]]`;
balances buyer1 265000, buyer2 287000, buyer3 288000, `totalMoney() === 0`; zero rejected
postings. Frozen hash: `6749a0b9` (`tests/licence.test.ts`).

**Verification.** `npm run typecheck` clean; `npm test` 37 files / 507 tests green (15 of them in
the new `tests/licence.test.ts`); `npm run verify` all 5 steps ok with `stateHash: e330a76c,
7f18f2ed`. All six golden hashes (`e330a76c`, `7f18f2ed`, `9ac6efb1`, `5c308457`, `ba69e527`,
`8c8787ad`) and every pre-existing pin (`8c8787ad` stage2-live, `9276d099` stage2-corp,
`f5c4cebb` stage2-shares, `69d95c8f` / `859d40c1` islands/deadzone, frontier, boom, money,
geo-freight pins, `81f9b6c8` stage2-planet, `6731213f` stage2-techs) stayed byte-identical.

**Deferred.** Leasing with periodic payment as a contract kind (TEC-09 first half — needs a
contract-kind extension, separate spec); technology effect on production/capabilities (TEC-10 —
what bonuses modify is unnamed in canon, owner input pending); internal applications of capacity
(slots are bound to issued licences only); island/market restriction on licence deals; planet-side
licences (C2); dedicated `capacity_pay`/`licence_pay` posting reasons (owner-merge); licence
UI/CLI presentation.

## ADR 39: stage-3 UI shell — scenario loader, stage2 adapter, read-only screens (spec ui-e1)

**Decision.** The UI is a shell over the real stage2 engine; the prototype dashboard stays as a
legacy mode rendered UNCHANGED.

- **Loader (`src/ui/loader.ts`).** `import.meta.glob('/data/scenarios/*.json', { eager: true })`:
  synchronous, no fetch, pure, deterministic order by file name. Kind is detected by data shape
  exactly like `src/sim/cli.ts`, stage2 checked FIRST: `Array.isArray(json.enterprises)` →
  `stage2`, `Array.isArray(json.markets)` → `prototype`, else `unknown`. All 16 files present at
  base are listed: 14 `stage2`, 1 `prototype` (`prototype-market.json`), 1 `unknown`
  (`base.json`). (The spec text says 15 entries / 13 stage2 — stale count written before
  `stage2-licences.json` landed; the matrix follows the real directory.)
- **Stage2 adapter (`src/ui/stage2Engine.ts`).** `createStage2Engine({ scenario, seed })` mirrors
  `src/ui/engine.ts`: rAF + accumulator, `MAX_TICKS_PER_FRAME = 600`, elapsed cap 250 ms, speeds
  `0|1|10|100`, `subscribe` → unsubscribe, `setSpeed`, `step()` (exactly 1 tick via `stepStage2`,
  works at any speed), `stop()`. One `Stage2Snapshot` per frame and per `step()`, never per tick;
  `hash = stage2StateHash(world)`, `totalMoney = totalMoney(ledger)`. Adapter equivalence: 50
  `step()` calls equal `runStage2(world, 50)` by `stage2StateHash` on `stage2-planet.json`
  (`tests/ui/stage2Engine.test.ts`).
- **Snapshot.** Single read-only contract: `seed, speed, tick, dateText, hash, totalMoney, goods,
  accountsCount, enterprises[], markets[], contracts[], postings[] (recentPostings(ledger, 200),
  names via ledger.accounts.get(id)?.name ?? id), planet|null, techs|undefined, geography|null,
  depositsCount, ownershipRows[], freightContracts|undefined, shipPositions|undefined`.
  Balances/prices/payments stay integer cents; formatting is display-only.
- **Shell (`src/ui/shell.tsx`, `src/ui/main.tsx`).** Selector lists file/id/name/kind badge with a
  seed input (default 42); stage2 → `createStage2Engine` + `Stage2App`; prototype →
  `createEngine` + existing `<App engine/>`; unknown → error card «Неизвестный формат сценария» +
  file name; engine/world construction throws are caught and shown as error cards with the
  message; «сменить сценарий» returns to the selector and disposes the engine on change/unmount.
  `main.tsx` renders only `<Shell/>`.
- **Stage2 app (`src/ui/stage2App.tsx`).** Header (scenario name, seed, tick, dateText, 8-char
  hash prefix, totalMoney, speed buttons, «шаг») and tabs: «Сводка», «Предприятия», «Рынки»,
  «Договоры», «Проводки», «Планета и техи» (hidden iff no planet AND no techs). All tables are
  read-only; `applyAction` is not called anywhere in the UI (player actions → spec ui-e2).
  Postings feed: newest-first, up to 200 records, reason and account dropdowns («все» + distinct
  values present), line «N из M», empty state «Проводок пока нет», `formatMoney`, integer ticks.
  Screen field mapping follows core interfaces only: enterprise `name` is the ledger account
  name, `balanceCents` guarded via `ledger.accounts.has`, `isBot = world.policies.has(id)`,
  `island` present iff geography; `Market` carries no stock/capacity, so market rows show price,
  basePrice, floor, cap and current-tick buy/sell order counts and quantities; `Planet` has
  `received` and per-good bidStart/risePerUnit (no stock field); techs show tier id, basePrice,
  priceFloor, openAtReceived, opened (totalReceived >= openAtReceived), purchases, owners,
  optional slotPrice, plus per-tech slots and active licences (id/issuer/holder/parent).
- **Money formatter (`src/ui/format.ts`).** `formatMoney(cents)` → sign + space thousands +
  comma decimals + « кр»; `0 → «0,00 кр»`, `123456789 → «1 234 567,89 кр»`, `-50 → «-0,50 кр»`;
  string arithmetic keeps `MAX_SAFE_INTEGER` exact. One formatter for all new screens; the
  prototype dashboard keeps its own `money.format` (app.tsx untouched).
- **Test setup (`vite.config.ts`).** `include: ['tests/**/*.test.{ts,tsx}']`,
  `environmentMatchGlobs: [['tests/ui/**', 'happy-dom']]`, node stays the default environment.
  devDeps pinned: `happy-dom@21.0.4`, `@testing-library/preact@3.2.6`.
- **Unchanged.** `src/core/*`, `src/prototype/*`, `src/sim/*`, `src/ui/app.tsx`,
  `src/ui/engine.ts`, `data/*`, `MECHANICS.md`, existing tests (including layers/purity) —
  zero diff; the `ui/engine.ts → prototype/market.ts` layer edge is preserved. Golden hashes and
  pins byte-identical.

**Why.** The owner must be able to open any real scenario and watch the stage2 world read-only
before any action UI exists; a single adapter and snapshot keep the world behind core helpers and
make future player actions (ui-e2) the only mutation path.

**Rejected alternatives.** Async `fetch` of scenario files (breaks the static Vite build);
a generic engine loop abstraction (duplicates nothing yet; the engine.ts pattern is copied as
specified); changing the prototype dashboard to the new formatter (app.tsx must stay byte-
identical); player actions, metrics/aggregates, theme or map in this slice (deferred to ui-e2 /
ui-e3); editing layers/purity tests (forbidden).

**Verification.** `npm run typecheck` clean; `npm test` 41 files / 522 tests green (37 files /
507 tests pre-existing untouched + 4 new UI files / 15 tests); `npm run verify` — `verify: OK,
all 5 steps passed (stateHash: e330a76c, 7f18f2ed)`; `npm run build` succeeds (vite build with
import.meta.glob); `tests/layers.test.ts` and `tests/purity.test.ts` green unedited; golden pins
unchanged (`8c8787ad`, `81f9b6c8`, `6731213f`, `6749a0b9`).

**Deferred.** Player actions panel + refusal message map (ui-e2); schematic SVG map,
determinism panel, speed slider + fast-forward (ui-e2); metrics panel, aggregates tab, snapshot
export/import, dark theme, viewport/contrast pass (ui-e3); pixel-art pass (UI mile phase 2).

## ADR 40: stage-3 UI actions, refusal map, schematic map, determinism panel, speed 0..1000 (spec ui-e2)

**Decision.** The UI becomes a player surface over the real stage2 world: all eight Action types
have forms, every core refusal literal has a Russian message, geography renders as a schematic
SVG without coordinates, determinism is checked by seed-replay, and time is controlled by a
0..1000 speed and fast-forward to a tick.

- **Engine (`src/ui/stage2Engine.ts`).** `act(action: Action): ActionResult` is the ONLY mutation
  path from the UI: synchronous `applyAction(world, action)` + snapshot rebuild + `notify()`,
  sets `playerActed = true` on `ok`. `setSpeed(n: number)` clamps `Math.trunc` to 0..1000
  (`Stage2Speed` is now `number`). `fastForwardTo(targetTick)` validates integer
  `target > world.tick` and `≤ world.tick + 100000` (invalid targets are ignored, no throw),
  forces `speed = 0`, exposes the goal in `snapshot.fastForwardTarget`, runs pure batches
  `fastForwardBatch(world, target, MAX_TICKS_PER_FRAME = 600)` in the existing rAF loop until the
  tick is reached, then restores the previous speed. `MAX_TICKS_PER_FRAME` stays 600 (per-frame
  cap only). `getScenario()` exposes the scenario for the determinism panel (shell.tsx stays
  byte-identical, so the scenario cannot come through props). Snapshot gains `playerActed`,
  `fastForwardTarget`, and `deposits: {island, good}[]` (map markers; `depositsCount` stays).
- **Actions panel (`src/ui/actions.tsx`, tab «Действия»).** One form per Action type selected by a
  type dropdown: placeOrder (enterprise, good, side, quantity), createContract (from, to, good,
  quantityPerPeriod, pricePerUnit in cents with hint «копейки за единицу», periodTicks, optional
  totalPayments), planet_sell / planet_buy (enterprise, good, quantity), tech_buy (enterprise,
  tech from snapshot techs), tech_capacity_buy (enterprise, tech, slots), tech_licence_sell
  (seller, buyer, tech, price in cents), tech_licence_revoke (issuer, tech, licenceId from active
  licences in the snapshot). Dropdowns come from the snapshot only. Client-side validation checks
  INTEGER SHAPE only (fractional/empty number → inline hint «нужно целое число», submit blocked);
  range guards (≥ 1, funds, rights, capacity) stay in the core so its refusal is shown honestly:
  result line is «Принято» (green) or «Отказ: <русское сообщение> (<литерал>)» (red). All action
  objects match `src/core/action.ts` field names (`enterpriseId` for placeOrder/planet_*,
  `enterprise` for tech_*, `seller`/`buyer` for licence sell, `goodId` for planet_*).
- **Refusal map (`src/ui/refusal.ts`).** `REFUSAL_MESSAGES: Record<string, string>` covers all
  43 literals found in the core: 14 from `ActionReason` (13 base + 'ok'), 9 `planet.*`, 7
  `tech.*`, 13 `licence.*`; `refusalMessage(reason)` returns the map value or the literal itself
  (`'nonsense.code' → 'nonsense.code'`). T2 greps `'x.y'` literals from
  `src/core/{planet,tech,licence}.ts` plus the `ActionReason` declaration from `action.ts` and
  asserts both directions (no uncovered literal, no extra key).
- **Schematic map (`src/ui/map.tsx`, tab «Карта», absent when `geography === null`).**
  `renderMapGeometry(islands, routes)` is a pure function: N islands → N nodes on a circle
  (viewBox 800×600, center 400×300, radius 240), sorted by id so input order does not matter;
  M routes → M edges `{from, to}`. `SchematicMap` draws `rect` background, `line` per route,
  `circle` node per island with `name ?? id` label, a distinct top-right «Планета» badge when
  `planet !== null`, small dots at ship islands (`shipPositions`), and square markers with the
  good id for each deposit on its island. Four colors only, via CSS classes: `--bg` (background),
  `--surface-alt` (node fill / planet badge), `--accent` (lines, node stroke, deposit), `--text`
  (labels, ship dots). No RNG, no coordinates, no libraries.
- **Determinism panel (`src/ui/determinism.tsx`, block inside «Сводка»).** `replayHash(scenario,
  seed, ticks, onProgress?)` is exported and chunked: fresh `createStage2World(scenario, seed)`,
  steps `stepStage2` in chunks of `REPLAY_CHUNK_TICKS = 500`, calls `onProgress(done)` per chunk,
  returns `stage2StateHash(world)`. The panel shows seed, tick and the full 8-hex hash; the
  button «Проверить воспроизводимость» rebuilds the world and replays to the tick/hash captured
  at click time in rAF chunks ≤ 500 ticks (progress % in the button label) and reports
  «Совпадает ✓» / «НЕ совпадает ✗». Disabled with honest hints: after any successful player
  action — «После ваших действий проверка недоступна — перезапустите сценарий» (there is no
  action log in this slice), and above tick 2000 — «Доступно до тика 2000». Because replay is
  asynchronous, if the engine advances while it runs the comparison can legitimately mismatch;
  the panel reports exactly what was compared.
- **Speed controls (`src/ui/stage2App.tsx`, D6).** Range slider 0..1000 (integer, default 1)
  plus presets 0/1/10/100 (existing labels «Пауза», «x1», «x10», «x100»), «шаг» kept, and a
  «До тика» number input + «ускорить до тика» button (client hint for target ≤ tick and >
  tick + 100000). Tab order (D10): Сводка, Предприятия, Рынки, Договоры, Проводки, Планета и
  техи, Карта, Действия. The planet tab keeps the merged ui-e1 label «Планета и техи» (spec
  D10 writes «Планета-Техи-Лицензии», but `tests/ui/shell.test.tsx` is a protected pre-existing
  test asserting the merged label; merged code wins).
- **Unchanged / architecture.** No core, prototype, sim, data, scripts, workflow or other UI
  files touched; no new dependencies; `purity.test.ts` green (no `balances.set`, only
  `engine.act → applyAction` mutates the world outside `stepStage2`); `layers.test.ts` green
  (ui imports core and ui only). `MECHANICS.md` untouched — no mechanics change.

**Why.** The owner is the main beta tester and must be able to act through the one sanctioned
mutation path, read every refusal in Russian, see island worlds schematically, verify that the
seed reproduces the hash when nothing interfered, and control time precisely without waiting for
real seconds.

**Rejected alternatives.** Direct world access from UI components (forbidden by the purity and
`applyAction`-only invariant); adding a scenario prop to `Stage2App` (would require editing the
protected `shell.tsx`); passing a real `ships` list through new snapshot state for the map beyond
`shipPositions`/`deposits` (kept minimal and additive); pixel coordinates in geography (deferred
to phase 2); replaying the player's action log after interference (deferred, hence the honest
disabled state); renaming the planet tab to the D10 sketch label (would break a protected test).

**Verification.** `npm run typecheck` exit 0; `npm test` 45 files / 556 tests green (41 files /
522 tests pre-existing untouched + 4 new UI files / 34 tests); `npm run verify` — `verify: OK,
all 5 steps passed (stateHash: e330a76c, 7f18f2ed)`; `npm run build` exit 0; `tests/layers.test.ts`
and `tests/purity.test.ts` green unedited; golden pins unchanged (`8c8787ad`, `81f9b6c8`,
`6731213f`, `6749a0b9`).

**Deferred (phase 2 candidates).** Player action log/replay for the determinism check after
interference; zoom/pan and pixel-art sprites on the map; mobile/touch layout.

## ADR 41: in-app seed change and bug-report export (spec ui-e2b)

**Request.** Owner hotfix (2026-12-17 ~22:52): on the phone beta the owner must be able to change
the seed and save a bug report without leaving the running app.

**Decision.** The running stage2 screen gets a «Зерно» control that restarts the world
deterministically, and a «Баг» button that saves a plain-text report through a browser download.
No new dependencies, no network, no localStorage; core/sim/prototype untouched.

- **Seed restart (`src/ui/stage2App.tsx`, D1).** Header input «Зерно» + button «Применить». The
  input is strict: trimmed `/^-?\d+$/` and `Number.isSafeInteger`; anything else (e.g. «abc»,
  empty) shows the RU hint «Некорректное зерно: нужно целое число» and does NOT restart. A valid
  seed disposes the current engine (`engine.stop()`), creates a fresh
  `createStage2Engine({ scenario, seed })` with the SAME scenario, tick 0 and speed x1 (engine
  default), swaps the local engine state and normalises the seed input to the parsed integer.
  The engine has no reseed API; a deterministic restart is the honest path and also resets
  `playerActed`/`fastForwardTarget` — correct for a new world. `Stage2App` now owns the active
  engine in state (the `engine` prop is the initial one); `src/ui/shell.tsx` stays byte-identical
  — no scenario-id plumbing was needed because `scenario.id` already equals the loader's `id` for
  every file in `data/scenarios/`. On unmount the current engine is stopped through a ref, so a
  reseeded engine never leaks even though the shell only knows the original one (`stop()` is
  idempotent; shell's own cleanup may stop the original a second time).
- **Snapshot (`src/ui/stage2Engine.ts`, D2).** `Stage2Snapshot` gains read-only
  `scenarioId: string` (= `scenario.id`) next to the existing `seed`. Additive only:
  `buildSnapshot` fills it, and the two pre-existing tests that build a snapshot spread a real
  snapshot (`actions.test.tsx`, `determinism.test.ts`), so they compile untouched.
- **Bug report (`src/ui/stage2App.tsx`, D3).** Header button «Баг» opens an inline panel:
  textarea «Что не так» (RU placeholder and label), «Сохранить отчёт», «Отмена». On save the
  panel builds one plain-text file from the CURRENT snapshot and the note, downloads it via
  `Blob` + `URL.createObjectURL` + `<a download>` click and revokes the URL in a `finally`
  block. Pure builders are exported for tests: `bugReportText(snapshot, note)` and
  `bugReportFileName(snapshot)`. Exact text (note verbatim, multiline allowed, trailing LF):

  ```
  scenario: <scenarioId>
  seed: <seed>
  tick: <tick>
  date: <dateText>
  hash: <hash>
  totalMoney: <totalMoney>
  speed: <speed>
  note:
  <user text, multiline, verbatim>
  ```

  Filename: `bugreport-<scenarioId>-seed<seed>-tick<tick>.txt`. No network, no localStorage;
  the report is display data only and never mutates the world (no `applyAction`, no
  `balances.set` in `src/ui`).
- **Styles (`src/ui/styles.css`, D4).** `.header__top`, `.header__date`, `.header__bug`,
  `.header__seed`, `.header__seed-field`, `.field__hint--error`, `.bug-report`,
  `.bug-report__note`, `.bug-report__actions`. Touch targets use the existing 44 px `.button`
  minimum; the textarea is resizable; the action buttons wrap on narrow screens.

**Why.** The owner is the phone beta tester: switching the seed without reloading the page is
the fastest way to compare worlds, and a note-to-file report works offline on a phone (download
one text file per report, batch-send later) without adding backend or storage code.

**Rejected alternatives.** A `reseed()` API on the engine (the world is rebuilt from scratch, so
a fresh engine is simpler and leaves no stale `playerActed`/fast-forward/accumulator state);
routing the new engine back to the shell (would require editing `shell.tsx` and its selection
state beyond scenario-id plumbing); clipboard/Web Share/network submission (not available or not
wanted offline; localStorage forbidden); JSON report format (spec asks for plain text); wiring
`scenarioId` from `ScenarioEntry.id` through shell props (redundant — the data id equals the
loader id in all 16 scenario files).

**Verification.** `npm run typecheck` exit 0; `npm test` 46 files / 563 tests green (45 files /
556 tests baseline + new `tests/ui/stage2App.test.tsx` 6 tests: T1 seed change, determinism
guard, T3 report text/filename, T3 panel save via Blob/<a download>/revoke, cancel, T4 invalid
seed «abc»/«»; + 1 new test in `tests/ui/stage2Engine.test.ts`: T2 `scenarioId`+`seed`);
`npm run verify` — `verify: OK, all 5 steps passed (stateHash: e330a76c, 7f18f2ed)`; golden 6/6
and pins unchanged (`8c8787ad`, `81f9b6c8`, `6731213f`, `6749a0b9`, `5c308457`, `ba69e527`,
`9ac6efb1`); `tests/layers.test.ts` and `tests/purity.test.ts` green unedited; `npm run build`
exit 0.

**Deviations / notes.** Input type is `text` + `inputMode="numeric"` (not `type="number"`) so an
invalid value like «abc» is visible and can be rejected with the RU hint. `shell.tsx` was not
touched. The unmount stop uses a ref instead of stopping on every `[engine]` change to avoid a
second `stop()` on the already-disposed engine.

**Deferred.** Sending multiple reports as a batch, report attachments/screenshots, server-side
collection.
