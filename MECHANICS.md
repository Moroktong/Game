# Mechanics

Reference for the rules and invariants of the simulation.

This document is normative English documentation. The root docs are the source of truth
(`CONCEPT.md`, `MECHANICS.md`, `ARCHITECTURE.md`, `DECISIONS.md`, `STATE.md`);
`legacy/` is a read-only archive of the old Russian docs and is never a source of truth.
Every claim below is verified against `src/**` and `tests/**`; when this file and the code
disagree, the code wins.

## Money & ledger

Source: `src/core/ledger.ts`.

- Money is **integer cents**: `100 = 1.00` credit. No floating point money.
- Account kinds: `AccountKind = 'mint' | 'treasury' | 'market' | 'player'`.
- `Account = { id, name, kind }`; `Posting = { tick, from, to, amount, reason }`; `amount` is an integer `> 0`.
- `post(ledger, from, to, amount, reason): boolean` is the **only** mutation point for balances.
  The balance writer (`writeBalance`) is private to `ledger.ts`; `tests/purity.test.ts` fails if
  `balances.set(` appears in any other file of `src/`.
- Only the `mint` account (id `MINT_ACCOUNT_ID = 'mint'`) may hold a negative balance.
  `post()` rejects any posting that takes a non-`mint` account below zero.
- `post()` also rejects: unknown reason, non-integer or non-positive `amount`, unknown `from`/`to`.
- Emission rule: `(fromAccount.kind === 'mint') !== (reason === 'emission')` rejects the posting.
  Money leaves `mint` only with reason `emission`, and `emission` is only allowed from `mint`.
- `openAccount(ledger, account, openingBalance = 0)` creates any non-zero opening balance by
  posting `mint -> account` with reason `emission`; the `mint` account must be opened with `0`.
- `totalMoney(ledger) === 0` at all times: the sum of all balances, including `mint`, is zero.
  `checkInvariant(ledger)` is exactly `totalMoney(ledger) === 0`. Issued money is `-balance(mint)`
  (`emittedMoney(ledger)`).
- The in-state posting journal is a **ring buffer** with `JOURNAL_LIMIT = 200`:
  entries are appended until the limit, then `journal[ledger.postings % JOURNAL_LIMIT]` is
  overwritten. `recentPostings(ledger, limit = JOURNAL_LIMIT)` returns postings chronologically
  (oldest first).
- Counters: `ledger.postings` (successful postings), `ledger.rejectedPostings` (rejected attempts),
  and `ledger.byReason` — one counter per `PostingReason`, incremented for **successful** postings
  only. Rejected postings are counted in `rejectedPostings` only.
- `ledger.aggregates` holds per-`(tick, account, reason, direction)` sums (`src/core/aggregates.ts`);
  it is not part of the canonical state, so it does not change any hash.
- Period sums for any time range MUST be computed from `ledger.aggregates` (per
  `(tick, account, reason, direction)`), never by summing the ring journal: the journal is capped at
  `JOURNAL_LIMIT = 200` entries and is not a complete history (rule carried from legacy
  DECISIONS §16.8; see legacy task `fix-report-aggregates`).

## World & time

Sources: `src/core/world.ts`, `src/core/calendar.ts`, `src/core/types.ts`.

- 1 tick = 1 game hour. `HOURS_PER_DAY = 24` is the default; a scenario may override it
  (`CoreScenario.hoursPerDay`).
- `World = { tick, seed, rng, ledger, hoursPerDay, startEpochDay, scenario }`.
  `CoreScenario = { id, name, startEpochDay, hoursPerDay? }`; `startEpochDay` is days since 1970-01-01.
- The civil calendar is the Hinnant algorithm (`src/core/calendar.ts`):
  `civilFromDays`, `daysFromCivil` (proleptic Gregorian, epoch 1970-01-01, `DAYS_PER_ERA = 146097`).
  `gameDate(startEpochDay, tick, hoursPerDay = 24)` computes
  `dayIndex = startEpochDay + floor(tick / hoursPerDay)` and `hour = tick % hoursPerDay`;
  `formatGameDate` renders `YYYY-MM-DD HH:00`. No system clock is read anywhere in `src/core`.
- `step(world)` mutates the world **in place** (it returns the same object): `tick += 1` and
  `ledger.tick = world.tick`. `run(world, ticks)` calls `step` the given number of times.

## Determinism

Sources: `src/core/rng.ts`, `src/core/hash.ts`, `src/core/world.ts` (`canonicalState`, `stateHash`).

- The only source of randomness is mulberry32 in `src/core/rng.ts`:
  `createRng(seed)`, `nextFloat(rng)`, `mulberry32(seed)` (closure over the same algorithm),
  `nextRange`, `nextInt`, `pick`.
- The PRNG state is a **number** stored inside the world object: `world.rng = { state: number }`.
  It is part of the world state and part of the state hash.
- The state hash is FNV-1a 32-bit over UTF-16 code units
  (`charCodeAt`, `Math.imul`, offset basis `0x811c9dc5`, prime `0x01000193`,
  rendered as 8 lowercase hex digits).
- `canonicalState(world)` is `JSON` of `tick`, `seed`, `rng` state, balances of all accounts
  (sorted by account id) and `ledger.postings`. The journal and the scenario are not hashed:
  the scenario is an immutable input.
- Numeric state is rounded to 6 digits before hashing via `round(value, digits = 6)`
  (`src/core/hash.ts`, non-finite -> `0`, `-0` -> `0`). Core state fields are integers, so this
  matters for the float-valued prototype state (`prototypeCanonicalState`).
- Consequence: the same seed and the same list of actions give the same `stateHash`.

## Tick order

Source: `src/core/stage2.ts` (`stepStage2`), which executes the default system registry of the
mechanics kernel (`src/core/systems.ts`, `runSystems`) strictly in array order:

```
bots: stepBots(world)   — registry system #1, inside the tick
  -> world: step(world)
  -> enterprises: for each enterprise in ascending id: stepEnterprise(enterprise, sources of that enterprise)
  -> contracts: stepContracts(world.contracts, enterprisesById, world.ledger, world.tick)
  -> market: stepMarkets(world) — for each island in ascending id: stepMarket(market, enterprises of that island, world.ledger, world.tick)
  -> sinks: stepSinks(world)
  -> ships: stepShips(world)   — only when the scenario has a freight section (appended after the six defaults)
```

- Bots are registry system #1 **inside** `stepStage2`: every runner (CLI, bench, tests) performs a
  single `stepStage2(world)` call per tick, and bots only call `applyAction`. The relative order of
  the other systems is unchanged.
- Enterprises are processed in ascending `enterprise.id` (`compareId`, code-unit comparison,
  independent of locale).
- Contracts are settled before open market trading, so contract deliveries use their contracted
  price and happen earlier in the tick than market orders.
- The market executes orders at the price valid at the start of the tick and recomputes prices at
  the end of the tick; the new price applies from the next tick.

## Mechanics kernel

Sources: `src/core/systems.ts`, `src/core/islands.ts`.

- The tick is an **ordered registry of systems** (`MechanicsSystem`). `stepStage2` runs
  `runSystems(world, world.systems ?? DEFAULT_SYSTEMS)` in array order; the default registry and its
  ids are a permanent API (§Tick order). A world may carry its own transient `world.systems`.
- A system is either a `LegacySystem` — `step(world)` mutates the world directly (all six default
  systems today) — or a `DecidingSystem`: a **pure** `decide(world)` that returns intents
  (`SystemIntent = Action`) without mutating the world or touching `world.rng`, followed by
  `apply(world, intents)`; the default apply applies the intents sequentially via `applyAction` in
  array order. New mechanics plug in as systems instead of rewriting the tick loop.
- `mechanicRng(seed, tick, mechanicId)` is the deterministic per-mechanic random stream with the
  pinned derivation ``createRng(parseInt(fnv1a(`${seed}|${tick}|${mechanicId}`), 16) >>> 0)``.
  It is a pure function of its arguments, is never stored in the world, and **never reads or
  advances `world.rng`**. `mechanicId` must be non-empty and contain no `|`.
- Scenario feature flags: `flags?: Record<string, boolean>`, validated at world creation by
  `validateFlags` against the closed `KNOWN_FLAGS` set (empty in this revision — a flag name is
  registered by the spec that owns its mechanic); unknown names and non-boolean values throw. The
  validated record is stored as the transient `world.flags` (absent → `{}`).
- Islands namespace account ids additively: an account may declare `island`
  (validated `/^[a-z0-9][a-z0-9-]*$/`); the ledger id becomes ```${island}:${accountId}``` via
  `islandAccountId`, while `DEFAULT_ISLAND = ''` leaves the id verbatim. Scenario references
  (enterprise `accountId`) address the raw id and are translated by the loader; effective ids are
  checked by `validateAccountIds` (non-empty, no `|`, no duplicates). Scenarios without islands are
  byte-identical.
- `world.flags` and `world.systems` are transient fields like `powerConsumedThisTick`: they are NOT
  part of `stage2CanonicalState` and never change a hash.
- Future parallelism (NOT implemented): deciders may run concurrently and merge their intents by
  sorted system id before one apply pass; the sequential contract above stays the reference
  semantics.

## Market

Source: `src/core/market.ts`.

- A market (`Market = { prices, goods, buyOrders, sellOrders }`) is configured by `GoodConfig`:
  `{ id, basePrice, adjustRateBp, floor, cap }`, all integers. Prices start at `basePrice`.
- Orders live exactly **1 tick**: `stepMarket` executes them and then clears `buyOrders` and
  `sellOrders`. Orders are submitted with `submitOrder(market, order)`.
- `tryExecuteTrade` is **atomic**: all checks happen before any mutation. It rejects
  `buyerId === sellerId`, missing enterprises, `balance(buyer) < quantity * price`,
  `stockOf(seller) < quantity`, and a buyer storage limit overflow. Only then does it post
  `buyer -> seller` with reason `market_pay` and move the goods between stocks.
- Matching: buyers and sellers of a good are ordered by ascending enterprise id; trades execute at
  the price at the start of the tick; on a failed trade the loop moves to the next seller.
- Price update per good, with `demand` = sum of buy order quantities and `supply` = sum of sell
  order quantities of that tick:

```
newPrice = oldPrice + oldPrice * (demand - supply) / max(demand, supply, 1) * adjustRateBp / 10000
```

  The implementation is integer arithmetic:
  `delta = Math.trunc(oldPrice * (demand - supply) * adjustRateBp / (max(demand, supply, 1) * 10000))`,
  `newPrice = oldPrice + delta`, then the price is clamped to `[floor, cap]`.
- No commission at the market level; there is no self-trading.

## Islands and routes

Source: `src/core/geography.ts`, `src/core/islands.ts`, `src/core/stage2.ts`.

- A stage2 scenario MAY declare `islands: [{ id, name?, kind? }]` and
  `routes: [{ from, to, ticks }]` (`IslandConfig`, `RouteConfig`). `kind` is
  `'core' | 'frontier' | 'dead'` (optional; a missing kind means the island is alive) and is data
  read once at world creation — `'dead'` decides market creation — never read by the tick loop.
  `routes` without `islands` is a
  validation error. Both sections are validated by `validateGeography` at world creation;
  violations throw `geography: …` (island id grammar violations throw `islands: …` from
  `validateIslandId`).
- Validation rules: `islands` is a non-empty array of objects with a string `id` matching the
  island grammar (`^[a-z0-9][a-z0-9-]*$`) and no duplicate ids; `name` (if present) is a string;
  `kind` (if present) is `'core'`, `'frontier'` or `'dead'`. Each route names two **declared** islands,
  `from !== to`, `ticks` is an integer `>= 1`, and no unordered pair of islands is declared twice
  (`from|to` and `to|from` are the same route). `validateGeography` returns sorted copies
  (islands by `compareId(id)`, routes by `from` then `to`).
- **One market per alive island.** `world.markets` is a `Map<islandId, Market>` (inherited from
  `ActionWorld`). A scenario without an `islands` section keeps exactly one market on
  `DEFAULT_ISLAND` (`''`, `src/core/islands.ts`) and `world.geography === null`, so its step and
  hashes are byte-identical to before. An islands scenario gets one market per declared island
  with `kind !== 'dead'`, created in island-id order, all with the scenario's `goods` and price
  bounds. A dead island (`kind: 'dead'`) gets **no market**.
- **Dead zones (GEO-07, spec geo-deadzones).** A dead island is a declared island with
  `kind: 'dead'`: empty space with no market, no accounts, no enterprises (owner Q28). It is a
  full graph citizen (owner Q29): routes may end at it, `islandDistance` computes to, from and
  through it unchanged, it never blocks and adds no penalty beyond its edges' `ticks`. Crossing
  dead space is modelled by the edges incident to a dead node — the cost/delay IS the route's
  `ticks`; there is no separate dead-edge flag or surcharge. An account whose `island` is dead is
  rejected at world creation with
  `stage2: сценарий "<scenario>" счёт "<account>" не может находиться на мёртвом острове "<island>"`;
  there is no separate enterprise check, because an enterprise inherits its account's island. An
  all-dead `islands` section needs no special rule: every account placement fails and a scenario
  without placeable accounts cannot satisfy the treasury requirement.
- **Economic inertness.** A dead island has no canonical footprint: no market (hence no price
  triples), no accounts, no enterprises, and geography is transient. Proof: `stage2-deadzone.json`
  is an exact economic copy of `stage2-islands.json` (same goods, accounts, enterprises, policies,
  balances, array order) with the dead island `rift` added and the routes rerouted (haven–rift 10,
  rift–outpost 10, haven–outpost 100); its canonical hash equals the islands one for the same
  seed (seed 42 → `69d95c8f`, seed 43 → `859d40c1`), and the shortest haven–outpost path is 20
  ticks through `rift`, not the 100-tick direct edge.
- **Routing rule (GEO-04).** An enterprise trades only on the market of its own island. The
  island is the island of the enterprise's **account** (`account.island`, default
  `DEFAULT_ISLAND`); in an islands scenario every account must name a declared, alive island,
  otherwise `createStage2World` throws. `applyAction` `placeOrder` and `decideBotActions` read
  `world.markets.get(enterprise.island)`; `applyAction` maps a missing market to `bad_action`
  (through its `try/catch`), `decideBotActions` treats a missing market as price `0`.
- **Market system.** The `market` system (`stepMarkets`) steps every market in ascending island
  id order (`compareId`), passing it only the enterprises of that island in world order. Order
  books, prices and matching are therefore independent per island; `market_pay` stays the only
  reason, and no new posting reason or action exists.
- **Canonical shapes are conditional on geography.** `world.geography` is transient and is
  **not** part of `stage2CanonicalState` — no new key, no `islands`/`routes` in the hash. Only the
  shapes of the `prices` and order tuples change:

| World | `prices` entry | order entry (`buyOrders`/`sellOrders`) |
| --- | --- | --- |
| no `islands` section | `[good, price]` | `[enterpriseId, good, side, quantity]` |
| islands scenario | `[island, good, price]` | `[island, enterpriseId, good, side, quantity]` |

  Entries are concatenated in ascending island id order; goods and orders inside a market keep
  their existing sort (`compareId(good)` and `compareOrder`).
- **Distances are immutable data.** `islandDistance(geography, from, to)` runs Dijkstra over the
  undirected routes and returns the shortest distance in ticks, `0` for `from === to`, and `null`
  for an unknown island or an unreachable one. Dead islands are ordinary nodes of that graph
  (waypoints and endpoints). An unknown id wins over `from === to`: an
  undeclared island does not exist for the geography, so it returns `null`. Nothing in the tick
  loop consumes distances — they exist for tests, reports and later slices.
- **Scope boundary.** This slice is a skeleton: no cargo movement or arrival times, no
  pay-on-delivery, no price knowledge or price lag between islands, no blockades, no risk or
  hazard on crossings (needs combat), no law vacuum or dead↔alive dynamics (GEO-09 needs
  SPC-03/POL-03, GEO-10 needs POL-04), no freight, no per-island goods or price bounds or
  treasuries, no cross-island orders. GEO-08's full economic claim — avoided routes sustaining
  price divergence — only becomes mechanically meaningful with cargo movement (GEO-18); this
  slice delivers the cost graph and structural bars (dead nodes are empty, waypoints route
  through them, hashes identical) and nothing more. The wedge between island prices is a
  reported metric (GEO-05), not an enforced invariant; the metric itself is implemented as
  `islandPriceWedge` in `src/core/metrics.ts` (see `## Island money and price wedge (GEO-22)`).
- The scenarios `data/scenarios/stage2-islands.json` (two islands `haven` (core) and `outpost`
  (frontier), one route of 48 ticks, four enterprises per island) and
  `data/scenarios/stage2-deadzone.json` (the same economy plus the dead island `rift` between
  them) exercise the slice.

## Deposits and extraction (GEO-11)

Source: `src/core/deposits.ts`, `src/core/enterprise.ts`, `src/core/stage2.ts`.

- Deposits are optional scenario data: `Stage2Scenario.deposits?: readonly DepositConfig[]`, where
  `DepositConfig = { island, good, initialYield, floorYield, decayStepUnits }`, all integers:
  `initialYield > 0`, `0 <= floorYield <= initialYield`, `decayStepUnits >= 1`.
- `Deposit extends DepositConfig { cumulative }` — units extracted so far. `createDeposit(config)`
  validates the fields and starts `cumulative` at 0. `world.deposits` is sorted by (island, good)
  and is `[]` when the section is absent. The module is pure: integers only, no RNG, no ledger, no
  clock.
- Yield formula (integer arithmetic):

```
depositYield = max(floorYield, initialYield - floor(cumulative / decayStepUnits))
```

  `consumeYield(deposit, wanted)` grants `min(wanted, depositYield(deposit))`, adds the granted
  amount to `cumulative` and returns it. The resource is **infinite** — only the per-tick
  allowance decays, and it never falls below `floorYield` (owner Q38).
- **Cap semantics** in the produce path: per production module and output good G with declared
  quantity Q, if the enterprise's island has a deposit for G then
  `actual = min(Q, depositYield(deposit))`, else `actual = Q`. The declared output stays in the
  scenario; the deposit only shrinks the batch. Per-module order is: plan outputs -> `hasInputs`
  -> `hasRoom(actual)` -> produce (inputs subtracted in full, actual outputs added). If **all**
  actual outputs are 0, the module produces nothing and consumes no inputs. Planning is pure: the
  allowance is committed with `consumeYield` only when the module actually produces, so an idle
  module burns no cumulative.
- **Shared per-island allowance.** There is one `Deposit` object per (island, good), shared by all
  modules and enterprises of that island and consumed in deterministic order: enterprises by
  ascending id, modules inside an enterprise by ascending id (`stepEnterprises` passes every
  enterprise the deposits of its own island, and deposits of other islands never cap a module). A
  later module sees the deposit after earlier consumption.
- **Validation** in `createStage2World` runs after contracts and before ownership, label
  `deposits[i]`, message prefix `stage2: scenario "<id>" deposits[i] ...`: unknown island, unknown
  good, non-integer or non-positive `initialYield`, non-integer or negative `floorYield`,
  non-integer or `decayStepUnits < 1`, `floorYield > initialYield`, duplicate (island, good). A
  scenario without an `islands` section declares no islands, so any deposit is rejected there.
- **Conditional canonical key.** `deposits` — array of `[island, good, cumulative]` tuples sorted
  by (island, good) — sits after `contracts` and before `ownership` and is present only when the
  scenario declares at least one deposit. Scenarios without deposits keep byte-identical
  canonical state, so no existing hash moves.
- **"No local demand" is scenario data, not an engine rule.** A market with no buy orders decays
  the price toward `floor` by the ordinary price formula; nothing in the engine knows about
  "frontier" beyond the island `kind` field. The frontier scenario states the squeeze through
  policies (the extractor sells, nobody buys on `fringe`) and a supply contract paid from `core`.
- The scenario `data/scenarios/stage2-frontier.json` (islands `core` and `fringe`, one route of 15
  ticks, one good `ore`, deposit on `fringe` with `initialYield` 10 / `floorYield` 2 /
  `decayStepUnits` 100, contract `fringe:extractor` -> `core:stock` for 2 ore per tick at 1000)
  exercises the slice. After 1000 ticks (seed 42): cumulative 2516, yield at the floor 2, final
  prices `core` 2000 vs `fringe` 500, extractor balance 2,000,000 cents.

## Frontier boom/bust (GEO-15)

The boom/bust cycle is **emergent, not a separate mechanism**: no engine code exists for it and
none was added. It is the composition of mechanics already on main — the price formula
(`## Markets`, MKT-02), deposits (`## Deposits and extraction (GEO-11)`), storage limits
(`hasRoom` idles the module) and bot policies (`buyUpTo` / `sellAbove` + `reserve`).

- **Rush.** Several enterprises share one deposit allowance: one `Deposit` per (island, good) is
  consumed by the enterprises of that island in ascending enterprise-id order, so the first
  modules take the allowance and the later ones see what is left. A rich `initialYield` pays for
  the rush of several producers into the same site.
- **Oversupply.** Demand is bounded by the buyer policy: a `buyUpTo` limit saturates (the buyer
  stops posting buy orders once its stock reaches the limit) or the money runs out
  (`maxByMoney = 0` posts no order). Supply keeps coming while production has room.
- **Collapse.** With `demand < supply` the ordinary price formula moves the price down
  ~`adjustRateBp` per tick, always inside `[floor, cap]` (clamped in `stepMarket`). "Collapse"
  therefore means a fall **to the floor**, spread over many ticks — never an overshoot below
  `floor` and never an unbounded crash.
- **Stranded capital** (the pre-transit observable). Unsold stock standing in full warehouses,
  production idling on `hasRoom`, deposit `cumulative` stalled because an idle module commits no
  allowance, and plateaued extractor balances because no further trade happens. Working capital
  frozen *in transit* is not observable today — there is no cargo/transit state on main; that leg
  is deferred to GEO-18.
- **FIN-10 is outcome-level only.** "Assets exist, buyers and money do not" is what the bust
  produces with the current engine; no liquidity filter, credit or default mechanism exists or
  was added.
- The scenario `data/scenarios/stage2-boom.json` — one island `fringe` (kind `frontier`), no
  routes, one good `ore` (base 1000, `adjustRateBp` 200, floor 500, cap 2000), three extractors
  `fringe:extractor-1/2/3` (10 ore/tick each, storage 300, policy `sellAbove 0` / `reserve 0`),
  one buyer `fringe:buyer` (storage 3000, policy `buyUpTo 2000`), deposit `fringe`/`ore` with
  `initialYield` 30 / `floorYield` 3 / `decayStepUnits` 50 — exercises the slice;
  `tests/boom-liveness.test.ts` fixes the bars. After 1000 ticks (seed 42): peak price 2000 (cap),
  final price 500 (floor), 900 ore stranded (3 × 300), deposit cumulative stalled at 2900 with
  yield at the floor 3, extractor balances 1,142,803 / 1,136,803 / 1,128,803 cents (identical at
  t = 500 and t = 1000), buyer stock 2000. Pinned hashes: seed 42 → `6a6dab5c`,
  seed 43 → `209307ea`.

## Island money and price wedge (GEO-22)

Two derived observations of the island economy, both in `src/core/metrics.ts` and consumed by
tests and reports only — nothing under `src/` imports them. They answer G-C9 «tracked» for
island money; the display is deferred to the stage 3 UI.

- **`islandMoneyStocks(balances)`** — money stock per island. Ledger account ids are
  `${island}:${accountId}` (`## Islands and routes`), so an account is attributed to the
  substring before the first `:`; an id without `:` — the `mint` account and every account of an
  island-less scenario — belongs to the default island `''` (`DEFAULT_ISLAND`). The partition is
  total: every account lands on exactly one island and the sum of the returned values equals the
  sum of all input balances (`0` on a closed ledger, because `totalMoney(ledger) === 0`).
- **`islandPriceWedge(markets)`** — inter-island price wedge per good: `max − min` of the defined
  prices over all island markets. A good priced on fewer than two islands is **omitted** from the
  result — one price is not a spread. The parameter type is structural
  (`ReadonlyMap<string, { readonly prices: ReadonlyMap<string, number> }>`), so `world.markets`
  fits as is and `metrics.ts` does not import `market.ts`.
- **Pure observations, never state.** Both functions read their argument and return a fresh
  `Map`: no mutation, no RNG, no clock, no I/O. They are not part of `stage2CanonicalState`, no
  price, balance or counter depends on them, and all pinned hashes — the six golden ones and
  every liveness hash — stay unchanged.
- **The emergent deficit-drain loop.** Money crosses islands only through `contract_pay` (a
  supply contract does not check islands). A trade-deficit island pays a contract until its
  importer's account is drained; a dry buyer posts no order (`buyUpTo` is cut by
  `maxByMoney = 0`, policy.ts), so with unmet supply on that market the ordinary MKT-02 formula
  pushes the local price down to `floor`, while the surplus island — where the money landed and
  local demand is funded — pushes its own price up to `cap`. The wedge (`cap − floor` at the
  end) is the competitiveness signal of the pair; it is reported, not enforced (GEO-05).
- **Dead islands.** A dead island (kind `dead`, ADR 29) holds no accounts and no market, hence
  it has neither money nor prices: `islandMoneyStocks` has no entry for it and
  `islandPriceWedge` cannot see it.
- The scenario `data/scenarios/stage2-money.json` — islands `core` (kind `core`) and `fringe`
  (kind `frontier`), one route of 15 ticks, one good `ore` (base 1000, `adjustRateBp` 200,
  floor 500, cap 2000); enterprises `core:importer` (500,000 cents, storage 5000, no policy),
  `core:localseller` (10 ore/tick, `sellAbove 0`), `fringe:exporter` (10 ore/tick, `sellAbove 0`)
  and `fringe:localbuyer` (30,000,000 cents, `buyUpTo 20000`); one contract `fringe:exporter` ->
  `core:importer`, 10 ore per tick at 1000, `periodTicks` 1, `totalPayments` 60 — exercises the
  loop, and `tests/money-liveness.test.ts` fixes the bars G1–G7. After 1000 ticks (seed 42): the
  importer pays 50 times (500,000 = 50 × 10,000) and hits 0, three consecutive misses terminate
  the contract on tick 53 (before `totalPayments` 60); the `core` price reaches the floor 500 on
  tick 37 and the `fringe` price reaches the cap 2000 on tick 36; the wedge grows from 20 on
  tick 1 to 1500 = cap − floor; final money: `core` 0, `fringe` 30,500,000, `''` (mint)
  −30,500,000, the partition summing to 0 on every tick; balances: importer 0, exporter
  19,480,000, localbuyer 11,020,000; `fringe:localbuyer` stock 9490. Pinned hashes: seed 42 →
  `1ae69e00`, seed 43 → `76f58e7a`.

## Contracts

Source: `src/core/contracts.ts`.

- `Contract = { from, to, good, quantityPerPeriod, pricePerUnit, period, paymentCount,
  maxConsecutiveMisses, nextPaymentTick, paymentsMade, consecutiveMisses, terminated }`.
- `DEFAULT_MAX_CONSECUTIVE_MISSES = 3` (overridable per contract via `maxConsecutiveMisses`).
- `PERPETUAL = -1` means an unlimited number of payments.
- The first payment is due at `createdAtTick + period`; `nextPaymentTick` advances by `period`
  on every period, whether the period succeeded or not.
- One period is one atomic trade: the goods move `from -> to` and the money is posted
  `to -> from` with reason `contract_pay`. If the supplier has no goods, the receiver has no
  storage space or no money, nothing changes and `consecutiveMisses += 1`
  (it is reset to `0` on success). On `consecutiveMisses >= maxConsecutiveMisses` the contract
  becomes `terminated`.
- A contract with `paymentCount !== PERPETUAL` also terminates when `paymentsMade >= paymentCount`.
- Terminated contracts **remain** in the contracts array: they are never deleted, only skipped by
  `stepContracts`. Contracts are added only by the `createContract` action.
- No fines, no manual cancellation. `stepContracts` iterates in `(from, to, good)` order.

## Freight (GEO-18)

Sources: `src/core/freight.ts`, `src/core/enterprise.ts` (`ShipModule`), `src/core/market.ts`
(`weightPerUnit` / `volumePerUnit`), `src/core/stage2.ts` (freight section, canonical keys).

- A ship is an ordinary enterprise whose modules include a `ShipModule`
  (`{kind: 'ship', id, capacityWeight, capacityVolume}`, both integers `>= 1`). There is no new
  top-level entity: `Enterprise.island` stays the HOME island (GEO-04 untouched) and the actual
  position lives in the transient `world.shipPositions` (`shipId -> islandId`), initialized to the
  home island and changed only by a delivery.
- Goods carry optional integer `weightPerUnit` / `volumePerUnit` (default `1`); a ship loads at most
  `floor(capacityWeight / weightPerUnit)` and `floor(capacityVolume / volumePerUnit)` units of a
  good.
- A freight contract is the cargo-in-transit record (CONCEPT §14): at departure the quantity leaves
  the supplier's stock and exists ONLY inside the contract; at arrival it enters the receiver's
  stock. A ship never holds cargo in its own stock (carrier model).
- `FreightContract = {id, ship, from, to, good, quantity, pricePerUnit, feePerUnit, departTick,
  arrivalTick, state}` with `state` in `scheduled | in_transit | delivered | failed`. Seeded ids are
  explicit and must not start with `auto-`; AI ids are `auto-${tick}-${shipId}`.
- Pay on arrival (owner Q36/G-C1): at the arrival tick the receiver pays `quantity × pricePerUnit`
  to the supplier and `quantity × feePerUnit` to the ship, both with the existing reason
  `contract_pay`. No prepayment, no escrow, no money at departure, no new posting reason.
- Tick order of the `ships` system: (a) departures, (b) arrivals, (c) AI creation. Departures
  iterate `world.freight` in array order: a `scheduled` contract with `departTick <= tick` departs at
  the first such tick; if the supplier lacks the stock the contract becomes `failed` permanently
  (no goods move, no postings). Arrivals iterate in array order: an `in_transit` contract with
  `arrivalTick <= tick` delivers only when the receiver has room for the whole quantity AND its
  balance covers `quantity × (pricePerUnit + feePerUnit)`; otherwise it waits one tick and retries
  (no timeout in this slice — documented limitation). A zero fee posts nothing.
- Ship AI = the standing framework order «make profit»: every idle ship (no `scheduled` or
  `in_transit` contract) deterministically picks the most profitable haul of the current tick.
  Candidates are scanned in a fixed order — goods in declared config order, suppliers on the ship's
  current island by `compareId`, receivers on other islands by `compareId`; a haul is profitable
  when `receiverPrice >= supplierPrice + feePerUnit` with `feePerUnit = feePerUnitPerTick ×
  islandDistance`; the quantity is `min(supplier stock, receiver room, weight bound, volume bound,
  floor(receiverBalance / (supplierPrice + feePerUnit)))`; the strictly greatest fee wins (first in
  scan order on ties). The goods leave the supplier immediately and the contract is born
  `in_transit` with `departTick = tick`, `arrivalTick = tick + distance`.
- No randomness: the system consumes no RNG, so the same seed gives the same `stateHash`.
- Ships pay upkeep like any enterprise (sinks unchanged), never submit market orders (no policy) and
  never produce (no production module).
- Canonical state: two conditional keys after `ownership` — `freight` (contract tuples `[id, ship,
  from, to, good, quantity, pricePerUnit, feePerUnit, departTick, arrivalTick, state]` in array
  order) and `shipPositions` (`[shipId, island]` sorted by ship id). Both are present iff the
  scenario has a `freight` section, even when the contract array is empty; scenarios without the
  section hash byte-identically to before.

## Planet (spec planet-anchor)

Sources: `src/core/planet.ts`, `src/core/action.ts`, `src/core/policy.ts`,
`src/core/stage2.ts`, `data/scenarios/stage2-planet.json`.

- Optional scenario section `planet: {premiumBp?, goods?: [{id, bidStart?, risePerUnit?}]}`.
  `premiumBp` is an integer `>= 0` (default `2000`); `goods` entries must reference a declared
  good, with no duplicates, and `bidStart` / `risePerUnit` integers `>= 0` (defaults:
  `good.basePrice` and `0`). The planet trades EVERY declared good. Missing section means
  `world.planet === null`, no planet actions, no policy hook and no `planet` canonical key:
  existing scenarios stay byte-identical.
- The planet is a special counterparty OUTSIDE the enterprise registry with NO account of its
  own: no ledger account, no island/location checks, never in ownership or market logic. It can
  trade with any enterprise on any island.
- Formulas use integer arithmetic only, with no randomness:
  `bid(g) = bidStart(g) + received(g) × risePerUnit(g)`;
  `ask(g) = bid(g) + ceil(bid(g) × premiumBp / 10000)`, where
  `ceil(a / b) = floor((a + b − 1) / b)`. `received` (cumulative units the planet has BOUGHT from
  enterprises) is the ONLY mutable planet state; the planet's own sales never change it. There
  is no ceiling and no stop on `bid` (owner canon C3).
- `planet_sell` (enterprise sells to the planet = EMISSION). Guards before any posting:
  `planet.no_planet`, `planet.unknown_enterprise`, `planet.unknown_good`, `planet.bad_quantity`,
  `planet.no_stock` (enterprise stock < quantity), `planet.zero_amount`
  (quantity × bid < 1). Effect:
  `post(mint → enterprise.account, quantity × bid(g), 'emission')` (the mint may go negative);
  if the posting fails → `planet.post_failed` with no state change; on success
  `received[g] += quantity` and enterprise stock `-= quantity`. Money is created.
- `planet_buy` (enterprise buys from the planet = BURN). Guards before any posting:
  `planet.no_planet`, `planet.unknown_enterprise`, `planet.unknown_good`, `planet.bad_quantity`,
  `planet.zero_amount` (quantity × ask < 1), `planet.no_money` (balance < quantity × ask),
  `planet.no_room` (storage room < quantity). Effect:
  `post(enterprise.account → mint, quantity × ask(g), 'market_pay')` (posting TO mint with a
  non-emission reason is legal); if the posting fails → `planet.post_failed` with no state
  change; on success enterprise stock `+= quantity` and `received` is UNCHANGED. The mint balance
  rises (less negative), so net emitted money decreases: money leaves circulation. `market_pay`
  is an intentional stretch (closest existing reason); a dedicated `planet_pay` reason is
  deferred because it needs protected ledger/reason files (owner-merge item).
- Policy hook inside the existing per-good branches of `decideBotActions` (no new triggers):
  the sell branch (existing condition `stock > sellAbove`) emits `planet_sell` for
  `stock − reserve` when `bid(g) > local market price`, INSTEAD of the market sell order; the
  buy branch (existing condition `stock < buyUpTo`) emits `planet_buy` for
  `min(storage room, floor(balance / ask(g)))` when `ask(g) < local market price` (and
  `ask(g) >= 1`), INSTEAD of the market buy order. Planet-buy quantity is bounded by room and
  balance only, NOT by `buyUpTo − stock` (a cheap planet is drained to capacity). The local
  market price is exactly the accessor/value the existing branch reads for the good on the bot's
  island in the same tick. Without a planet, `decideBotActions` output is byte-identical to
  before. `stepBots` forwards both planet actions through the same `applyAction` path.
- Canonical state: conditional key `planet` appended LAST, after `shipPositions`; value is the
  array of `[goodId, received]` tuples for goods with `received > 0`, sorted by goodId. The key
  is present iff `world.planet !== null` (even when its array is empty `[]`). `premiumBp`,
  `bidStart` and `risePerUnit` are configuration, not canonical state. Old scenarios have no key.
- Scenario `data/scenarios/stage2-planet.json` (seed 42, 50 ticks): the ore price falls below
  the planet bid, so planet emission postings start on tick 3 and `received(ore)` reaches 530 by
  tick 50; bots buy food from the planet at ask 120 below the local price 500, exercising the
  `market_pay` burn leg to mint. Zero rejected postings; frozen hash `81f9b6c8`
  (`tests/planet.test.ts`).

## Technologies (spec tech-ladder)

Sources: `src/core/tech.ts`, `src/core/action.ts`, `src/core/policy.ts`,
`src/core/stage2.ts`, `data/scenarios/stage2-techs.json`, `tests/tech.test.ts`.

- Optional scenario section `techs: [{id, basePrice, priceFloor, openAtReceived}]`, sibling of
  `planet` (world-level, single ladder). `basePrice` integer `>= 1`, `priceFloor` integer with
  `1 <= priceFloor <= basePrice`, `openAtReceived` integer `>= 1`; thresholds MUST strictly
  increase down the array; ids are unique. A `techs` section without a `planet` section is a
  validation error — the planet is the sole source of technologies. Missing section means
  `world.techs === undefined`, no `tech_buy` actions, no `techs` canonical key: existing
  scenarios stay byte-identical.
- Lifecycle (TEC-01/02, owner Q3 answer): the tier status is a PURE DERIVED function and is
  never stored. The planet development metric is `totalReceived(world)` = sum over all goods of
  the planet's `received` units (PLN-04; `0` without a planet). Tier `k` (1-based array order) is
  OPENED iff `totalReceived >= openAtReceived[k]`; tier `k` is BUYABLE in space iff tier `k` is
  opened AND tier `k+1` exists and is opened — a technology becomes obsolete at the planet
  first. The last tier can be opened but is never buyable: there is no successor.
- Price curve (TEC-03, owner Q12/Q25 ruling), integers only, per technology:
  `price(0) = basePrice`; after each successful purchase
  `price(n+1) = max(priceFloor, trunc(price(n) × 7000 / 10000))` (30 % cheaper, iterative trunc,
  the same trunc discipline as market price deltas). Buyer `n+1` pays `price(n)`; `n` is the
  per-technology purchase counter — monotone, never reset, decoupled from any licence lifecycle.
- Action `tech_buy` (`TechBuyAction {type: 'tech_buy', enterprise, tech}`) goes through
  `applyAction` like every other action. Guards before any posting: `tech.no_techs` (the world
  has no techs section), `tech.unknown_enterprise`, `tech.unknown_tech`, `tech.not_buyable` (the
  D3 gate), `tech.already_owned` (the enterprise already holds the technology),
  `tech.insufficient_funds` (balance < cost); a posting failure is `tech.post_failed` with no
  state change. Effect: `post(enterprise.account → mint, cost, 'market_pay')` — the same burn
  class as `planet_buy` (ADR 36): the mint balance rises, so money leaves circulation. On
  success the purchase counter grows by one and the enterprise joins the technology's owner set.
- Ownership registry (D6): each technology has a set of owning enterprise ids; an enterprise may
  hold many technologies, a technology many owners; duplicates are rejected. A technology can
  ONLY be bought from the planet and can NEVER be sold (owner ruling 2026-12-17 00:22).
- Policy hook `techBuy?: {fractionBp}` on `BotPolicy` (integer `1..10000`, checked by
  `validatePolicy`). When present and `world.techs` exists, `decideBotActions` emits at most ONE
  `tech_buy` per bot per tick: the FIRST technology in scenario array order that is buyable
  (D3), not already owned, and whose cost fits `trunc(balance × fractionBp / 10000)`. The budget
  is a guard only — the balance and the remaining-money bookkeeping for orders are untouched.
  Absent field or absent `world.techs` → no technology actions and byte-identical old behaviour.
- Canonical state (D8): conditional key `techs` appended LAST, after `planet`; present iff the
  scenario has a `techs` section (even with no purchases). Value is rows
  `[techId, n, ownersSorted]` sorted by technology id, owners sorted by id. Tier status is not
  stored (it is derived from the planet) and the technology configuration (`basePrice`,
  `priceFloor`, `openAtReceived`) is not hashed.
- The purchase posting reason is `market_pay` — the same deliberate stretch as `planet_buy`;
  a dedicated `tech_pay` reason is an owner-merge follow-up because `POSTING_REASONS` is a
  closed list in the protected ledger and reason data.
- Calibration (`data/scenarios/stage2-techs.json`, seed 42, 1000 ticks): the miner's 5000 ore
  crashes the local ore price below the planet bid and sells everything to the planet on tick 3
  (`received(ore) = 5000`, `totalReceived` crosses both 1000 and 3000); the two buyers with
  `techBuy: {fractionBp: 5000}` and 300000 each buy `smelting` on tick 4 — 50000 then 35000
  (burn sum 85000, exactly two `market_pay` postings to mint); `refining` (last tier) is never
  buyable. Final canonical `techs` = `[['refining', 0, []], ['smelting', 2, ['buyer1',
  'buyer2']]]`. Zero rejected postings; frozen hash `6731213f` (`tests/tech.test.ts`).
- Deferred (documented, not built): island restriction (no island check this slice — the planet
  is world-level); the effect of technologies on production/capabilities (TEC-04/TEC-10 pending
  owner input on what bonuses modify); licences (TEC-06/08/09 — sellable and revocable per the
  owner ruling, separate spec); TEC-07 price drift with active licences is superseded by the Q25
  ruling (licences affect capacity, not price); infinite technologies (the engine is agnostic —
  a scenario may list any number of tiers; owner confirm #5 pending); dedicated `tech_pay` reason.

## Licences (spec licences)

Sources: `src/core/licence.ts`, `src/core/tech.ts`, `src/core/action.ts`, `src/core/policy.ts`,
`src/core/stage2.ts`, `data/scenarios/stage2-licences.json`, `tests/licence.test.ts`.

- Optional per-tech scenario field `slotPrice` (integer `>= 1`) in a `techs` entry. Absent →
  capacity and licences are DISABLED for that technology (`licence.capacity_disabled`), so every
  existing scenario (including `stage2-techs`) stays byte-identical; present → enabled. A bad
  value is a validation error (`stage2: сценарий "…": у технологии "…" slotPrice должен быть ≥ 1`).
- Per-tech runtime state (extends the tech-ladder register, canonical in D7): `slots`
  (`enterpriseId -> integer > 0`, bought capacity), `licences` (active licence records) and
  `nextLicenceId` (monotone id counter per technology, first id `= 1`; absent/`0` until the first
  licence is issued). A licence record is `{id, issuer, holder, parent}`, where `parent` is
  `'own'` (the issuer owns the technology) or the id of the active licence the issuer held as the
  issuance basis (TEC-06/08/09: a licence is a tradable asset, resale is allowed, each link is
  bounded by its own capacity — owner Q4 ruling: a slot is bound to one ACTIVE issued licence).
- Rights and capacity (D3/D5). `usedSlots(E, T)` = number of active licences of `T` with
  `issuer === E`. **Capacity invariant: for every technology `T` and enterprise `E`,
  `usedSlots(E, T) <= slots(E, T)`** — enforced at issuance, never violated by construction.
  Issuance right for `T` = the enterprise owns `T` (tech-ladder owner registry) OR holds at
  least one active licence of `T`. Tech ownership itself is NEVER transferable (owner ruling
  2026-12-17 00:22): the planet is the only seller of technologies and no action moves ownership.
- Actions (all through `applyAction`; guards run before any posting, a failure changes nothing):
  - `tech_capacity_buy {enterprise, tech, slots}` (`slots >= 1`). Guards: `licence.no_techs`,
    `licence.unknown_enterprise`, `licence.unknown_tech`, `licence.capacity_disabled`,
    `licence.invalid_slots`, `licence.insufficient_funds` (cost `= slots × slotPrice`); posting
    failure is `licence.post_failed`. Effect: `post(enterprise.account → mint, cost,
    'market_pay')` — capacity purchases BURN (owner Q22: «вливания сгорают»), the same sink class
    as `tech_buy` and `planet_buy`; then `slots[E] += slots`.
  - `tech_licence_sell {seller, buyer, tech, price}`. Guards: `licence.no_techs`,
    `licence.unknown_enterprise`, `licence.unknown_tech`, `licence.seller_no_right`,
    `licence.no_free_grant` (`price < 1` — TEC-06: there is NO free grant),
    `licence.self_deal` (`buyer === seller`), `licence.capacity_disabled`,
    `licence.capacity_full` (`usedSlots(seller, T) >= slots(seller, T)`),
    `licence.insufficient_funds` (buyer balance `< price`); posting failure is
    `licence.post_failed`. Effect: `post(buyer.account → seller.account, price, 'market_pay')` —
    an ORDINARY enterprise-to-enterprise transfer, not a burn and not emission — plus a new
    record `{id: nextLicenceId, issuer: seller, holder: buyer, parent: basis}`, where `basis` is
    `'own'` if the seller owns the technology, otherwise the smallest-id active licence of `T`
    held by the seller.
  - `tech_licence_revoke {enterprise, tech, licenceId}`. Guards: `licence.no_techs`,
    `licence.unknown_enterprise`, `licence.unknown_tech`, `licence.unknown_licence`,
    `licence.not_issuer` (only the issuer may revoke, and revocation is free). Effect: the
    licence and ALL its descendants die (transitive closure over `parent` among the active
    licences of `T`); no money moves, `slots` and `nextLicenceId` are unchanged — revocation only
    frees the issuer's used slots.
- Bot policy hook `licence?: {capacityBuys: [{tech, slots}], licenceSells: [{tech, price,
  buyer}]}` on `BotPolicy` (validated in `validatePolicy`: unknown tech, `slots` integer `>= 1`,
  `price` integer `>= 1`, non-empty `buyer` different from the seller). When present and
  `world.techs` exists, `decideBotActions` runs AFTER the `techBuy` hook and emits at most ONE
  `tech_capacity_buy` and at most ONE `tech_licence_sell` per bot per tick: the first entry in
  array order whose guards pass (guards are checked by the same pure functions the actions use,
  so a bot never emits an action that would be rejected). A `capacityBuys` entry `{tech, slots: N}`
  is the DESIRED TOTAL capacity: the hook buys `N − slots(E, T)` (one action) while the
  enterprise has less than `N` slots of that technology. Absent section or absent `world.techs`
  → no licence actions and byte-identical behaviour for all existing scenarios. There is no bot
  rule for revocation (revocation is covered by direct action tests).
- Canonical state (D7): a technology row stays the tech-ladder triple `[techId, n, owners]` and
  gains a fourth element — an object with CONDITIONAL keys in fixed order: `slots` (pairs
  `[enterpriseId, count]` sorted by id, present iff at least one enterprise has slots > 0),
  `licences` (rows `[id, issuer, holder, parent]` sorted by id, present iff at least one active
  licence) and `nextLicenceId` (present iff > 0). No conditional key → the row is the plain
  triple, which keeps the `stage2-techs` pin byte-identical. The conditional `techs` key itself
  still sits last, after `planet`.
- Money (D9): capacity purchases follow the burn class (the mint balance rises, `totalMoney()
  === 0` holds); licence payments are ordinary transfers between enterprise accounts. `mint`
  never moves for a licence sale.
- Calibration (`data/scenarios/stage2-licences.json`, seed 42, 1000 ticks): capacity buys on
  tick 1 (buyer1 −5000, buyer2 −5000, both burned to mint), the miner sells its 5000 ore to the
  planet on tick 3 (`received(ore) = 5000`, both tiers open), buyer1 buys `smelting` on tick 4
  (−50000 burn), the two licence deals happen on tick 5 — buyer2 pays buyer1 20000 (licence id 1,
  parent `'own'`), then buyer3 pays buyer2 12000 (licence id 2, parent 1). Final canonical `techs` =
  `[['refining', 0, []], ['smelting', 1, ['buyer1'], {slots: [['buyer1', 1], ['buyer2', 1]],
  licences: [[1, 'buyer1', 'buyer2', 'own'], [2, 'buyer2', 'buyer3', 1]], nextLicenceId: 3}]]`;
  burns `{50000, 5000, 5000}` (sum 60000), licence transfers `{20000, 12000}` (sum 32000);
  `received(ore) = 5000`; zero rejected postings; frozen hash `6749a0b9` (`tests/licence.test.ts`).
- The posting reason of both capacity purchases and licence deals is `market_pay` — the same
  deliberate stretch as `planet_buy`/`tech_buy`, because `POSTING_REASONS` is a closed list in the
  protected ledger and `data/rules/posting-reasons.json`; dedicated `capacity_pay`/`licence_pay`
  reasons are owner-merge follow-ups.
- Superseded: TEC-07 price drift with active licences (owner Q25 — licences affect CAPACITY, not
  the technology price curve, so `techPrice` never reads the licence register).
- Deferred (documented, not built): leasing with periodic payment as a contract kind (TEC-09
  first half — needs a contract-kind extension, separate spec); the effect of technologies on
  production/capabilities (TEC-10 — what bonuses modify is unnamed in canon, owner input
  pending); internal applications of capacity (slots are bound to issued licences only); island
  or market restriction on licence deals (same deferral as tech-ladder); planet-side licences
  (the planet is a special counterparty and never issues or holds licences).

## Ownership register

Source: `src/core/ownership.ts`.

- The share register is kept **beside** the money book: `Ownership = { holdings }`, where
  `holdings` is `holderId -> companyId -> bp` (both ids are enterprise ids). It never moves money
  by itself; the ledger stays the only place where balances change.
- A share is **integer basis points**: `FULL_CAPITAL_BP = 10000` is the full capital of one company
  (`1 bp = 0.01%`). `heldShares`, `totalHeld` and `freeFloat = FULL_CAPITAL_BP - totalHeld` read the
  register; `issueShares` issues out of the free float and `transferShares` moves bp between
  holders. Both reject non-integer or non-positive `bp`, self-holding (`holder === companyId`),
  self-transfer and over-issue past `FULL_CAPITAL_BP`, and both roll back completely on failure.
  Empty entries are deleted together with an empty inner map: the register never stores `0`.
- `executeShareDeal(ledger, ownership, deal)` is the ONE atomic deal function: it validates every
  register-side condition first, then posts `post(ledger, buyerAccount, sellerAccount, priceCents,
  'trade_buy')`, then applies the already validated transfer. Money moves only if the share
  transfer is valid, shares move only if the posting succeeded; a failed side leaves BOTH sides
  untouched.
- `validateOwnership` returns the list of broken register invariants (empty list = healthy):
  non-integer or non-positive `bp`, `totalHeld > FULL_CAPITAL_BP` for a company, `holder === company`.
- Canonical state: `ownershipCanonical` is `[holder, company, bp]` sorted by `(holder, company)`
  with plain string comparison, and `stage2CanonicalState` appends it as the last key `ownership`
  **only when the register is non-empty** (`hasHoldings`). Scenarios without shares therefore hash
  byte-identically to before.
- Reporting only: `ownershipStats` counts `companies`, `heldEntries`, `totalHeldBp` and
  `controlling` — companies where a single holder owns strictly more than `5000 bp`. The control
  threshold is a metric, not a game rule: control has no effect on anything yet.
- Share deals reuse the posting reason `trade_buy`; dedicated `share_buy`/`share_sell` reasons are
  deferred (they would touch the protected mirror `data/rules/posting-reasons.json`). No new system
  in the default registry, no new action, no market or contracts change.

## Share market

Source: `src/core/shares.ts`.

- Opt-in: a stage2 scenario MAY declare a top-level `shareMarket` section (see "Scenario contracts").
  When present, `createStage2World` appends exactly one system (`id: 'shares'`) AFTER the six
  default systems (after `sinks`); when absent, `world.systems` stays the default registry and
  nothing changes.
- Bot investors — the enterprise ids listed in `investors` — trade the shares of the listed
  `companies` at one integer price per company per tick. There is no order book, no price
  discovery, no spread, no fee and no partial fill.
- Valuation: `shareValuationCents(profit, config)` is
  `clamp(trunc(baseValuationCents + profitMultipleBp * profit / 10000), floor, cap)` — integer
  arithmetic, `Math.trunc` (toward zero), inclusive bounds, the same conventions as the market price
  update.
- Reflexivity rule: the valuation input `operatingProfit(ledger, accountId, fromTick, toTick)` sums
  income minus expense over **every** posting reason EXCEPT `trade_buy`, for the half-open window
  `[max(0, tick - windowTicks), tick)`. In core stage 2 `trade_buy` is posted exclusively by
  `executeShareDeal`, so share trading can never move its own price input.
- Trade rule, on ticks where `tick % intervalTicks === 0` (investors in `compareId` order, inside an
  investor the companies in `compareId` order): `profit > 0` → the investor buys `lotBp` from
  `largestOtherHolder` (the largest holder of that company other than the investor; ties by smaller
  holder id); `profit < 0` → the investor sells `lotBp` to that same counterparty (skipped when the
  investor holds less than a lot); `profit === 0` → nothing. A non-positive valuation or a missing
  counterparty skips the company.
- Every deal goes through `executeShareDeal` with `priceCents = valuation`; a `false` return is a
  silent no-op (never throws, never retries, never partial-fills).
- No new posting reason (deals post `trade_buy`), no new canonical-state key (the share market is
  stateless: the valuation is recomputed from the ledger aggregates every tick and the world changes
  only through the book and the register), no new action, no randomness, no change to market,
  contracts, policy, sinks or report semantics.

## Energy

Sources: `src/core/energy.ts`, `src/core/enterprise.ts`.

- Sources are fixed-power and integer: `ReactorSource` and `SolarSource`
  (`kind: 'reactor' | 'solar'`, `id`, `power`).
- A reactor burns 1 fuel per tick: `FUEL_GOOD = 'fuel'`, `FUEL_PER_TICK = 1`. Without fuel in the
  stock it provides 0 power. Solar produces without fuel.
- `drawPower(stock, sources)` iterates sources in ascending id, consumes the fuel and returns
  `{ power, fuelUsed }`.
- Power does not accumulate across ticks: each tick recomputes `drawPower` from scratch.
- `grantPower(requests, power)` grants full demand in ascending request id and stops at the first
  request that does not fit; leftover power is discarded.
- Within an enterprise (`stepEnterprise`) power is granted to production modules in ascending module
  id; a granted module produces one batch if it has inputs and storage room. There is no
  redistribution and no second pass: an idle module stays idle. Every enterprise has its own
  sources — there is no shared power pool between enterprises; enterprises are stepped in ascending
  enterprise id by `stepStage2`.
- `enterprise.ts` and `energy.ts` know nothing about money.

## Actions

Source: `src/core/action.ts`.

- `applyAction(world, action): ActionResult` where `ActionResult = { ok: boolean, reason: ActionReason }`.
  Every player and bot action goes through it; it never throws (a `try/catch` maps any malformed
  input to `bad_action`).
- The reason set is a closed union of **23 codes**: `ok` plus 13 legacy rejection codes
  (`unknown_action`, `bad_action`, `unknown_enterprise`, `unknown_account`, `unknown_good`,
  `bad_quantity`, `bad_side`, `bad_contract`, `same_party`, `self_trade`, `no_money`, `no_goods`,
  `no_space`) and 9 planet rejection codes (`planet.no_planet`, `planet.unknown_enterprise`,
  `planet.unknown_good`, `planet.bad_quantity`, `planet.no_stock`, `planet.zero_amount`,
  `planet.no_money`, `planet.no_room`, `planet.post_failed`).
- Actions are plain serialisable data (JSON). Current actions: `placeOrder`
  (`enterpriseId`, `good`, `side`, `quantity`), `createContract`
  (`from`, `to`, `good`, `quantityPerPeriod`, `pricePerUnit`, `periodTicks`, `totalPayments?`),
  `planet_sell` (`enterpriseId`, `goodId`, `quantity`) and `planet_buy`
  (`enterpriseId`, `goodId`, `quantity`). Planet guards and effects live in `src/core/planet.ts`
  and are invoked from `applyAction`; `planet_sell` posts emission from mint, `planet_buy` posts
  `market_pay` to mint (see `## Planet`).
- All conditions are checked before any mutation; a rejected action leaves the world unchanged.
- `placeOrder` checks the enterprise, the side, a positive integer quantity, the good, the account,
  self-trading (an existing opposite-side order of the same enterprise and good), and for a buy the
  balance against `quantity * price` plus the storage limit; for a sell it checks the stock.
- `createContract` checks both enterprises, `from !== to` (`same_party`), the parameters and
  `totalPayments` (`PERPETUAL` or a positive integer).
- Contracts can only be **added** by actions, never removed: `applyAction` pushes to
  `world.contracts`, and no action deletes from it.
- There is no randomness and no clock in this file: the result depends only on world state and the
  action itself.

## Posting reasons

Closed list `POSTING_REASONS` in `src/core/ledger.ts` (mirrored by `data/rules/posting-reasons.json`):

| Reason | Meaning |
| --- | --- |
| `emission` | money issued from `mint` (only `mint -> account`) |
| `trade_buy` | ship buys goods from a market (prototype) |
| `trade_sell` | ship sells goods to a market (prototype) |
| `trade_fee` | trade commission (prototype) |
| `tax` | market sale tax (stage 2 sinks); ship tax (prototype) |
| `upkeep` | enterprise upkeep per tick (stage 2 sinks); fleet upkeep (prototype) |
| `market_pay` | market trade payment (stage 2 market); planet burn-leg payment to mint |
| `contract_pay` | contract period payment |
| `energy_pay` | payment for consumed power (stage 2 sinks) |

An unknown reason is rejected by `post()` and counted in `ledger.rejectedPostings`.

## Sinks

**§Sinks.** A stage2 scenario MAY define `sinks: { taxRateBp, upkeepPerTick, energyPricePerUnit }`;
missing values are 0 (sink off). At the end of each tick, after the market step, every enterprise in
ascending id order pays, to the treasury account: tax = round(gross sales this tick × taxRateBp /
10000), reason `tax`; a flat upkeepPerTick, reason `upkeep`; and energyPricePerUnit × power consumed
this tick, reason `energy_pay`. Zero amounts are not posted. A scenario with any rate above zero must
declare exactly one treasury account. Sinks never overdraw: a posting that would make a non-mint
account negative is rejected and counted in rejectedPostings.

## Scenario contracts

**§Scenario contracts.** A stage2 scenario MAY define a top-level `contracts` array. Each entry
`{from, to, good, quantityPerPeriod, pricePerUnit, periodTicks, totalPayments?}` is applied at world
creation, in array order, with exactly the semantics of the `createContract` action; omitted
`totalPayments` means PERPETUAL (-1). Seeding does not check enterprise solvency.

A stage2 scenario MAY also define a top-level `ownership` array of `{holder, company, bp}` rows
(`OwnershipRow`). At world creation every `holder` and `company` must be a declared enterprise,
and each row is applied with `issueShares`, so non-integer or non-positive `bp`, self-holding and
over-issue past `FULL_CAPITAL_BP` throw. Omitted `ownership` means an empty register.

A stage2 scenario MAY also define a top-level `shareMarket` object
`{investors, windowTicks, intervalTicks, lotBp, companies}` (`ShareMarketConfig`). At world creation
`investors` must be a non-empty list of unique declared enterprise ids, `companies` a non-empty list
of companies with unique declared enterprise ids, `windowTicks` and `intervalTicks` integers `> 0`,
`lotBp` an integer in `(0, FULL_CAPITAL_BP]`, and per company `baseValuationCents >= 0`,
`profitMultipleBp >= 0`, `floor >= 1`, `cap >= floor` with `baseValuationCents` inside
`[floor, cap]`; any violation throws `stage2: сценарий "…" shareMarket…`. Omitted `shareMarket`
means no `shares` system in the world registry.

A stage2 scenario MAY also define a top-level `freight` object `{feePerUnitPerTick, contracts?}`
(`FreightConfig`). At world creation `feePerUnitPerTick` must be an integer `>= 0` and the section
requires an `islands` section with routes; per seeded contract `{id, ship, from, to, good, quantity,
pricePerUnit, feePerUnit, departTick}` the id must be unique and must not start with `auto-`,
`ship`/`from`/`to` must be declared enterprises, the ship must have a `ShipModule`,
`from.island !== to.island`, the ship's home island must equal `from.island`, the good must be
declared, `quantity >= 1`, `pricePerUnit >= 1`, `feePerUnit >= 0`, `departTick >= 0`,
`islandDistance(from.island, to.island)` must exist and a ship may carry at most one seeded
contract; any violation throws `freight: сценарий "…" …`. Omitted `freight` means no `ships` system
in the world registry and no `freight` / `shipPositions` canonical keys.

A stage2 scenario MAY also define a top-level `planet` object
`{premiumBp?, goods?: [{id, bidStart?, risePerUnit?}]}` (`PlanetConfig`). `premiumBp` defaults
to `2000`; each goods row must reference a declared good and appear at most once;
`premiumBp`, `bidStart` and `risePerUnit` must be integers `>= 0`. Any violation throws
`stage2: сценарий "…" planet…`. Omitted `planet` means `world.planet === null` and no `planet`
canonical key.

## Metrics

**§Metrics.** `src/core/metrics.ts` holds pure observation helpers over world state:

- `hhi(values)` — normalized Herfindahl–Hirschman index `Σ (xᵢ / Σx)²`; `0` for an empty array or
  when the sum is `0`.
- `atOrAboveShare(series, threshold)` — share of entries `>= threshold`; `0` for an empty series.
- `maxGrowthRatio(start, end)` — `maxᵢ endᵢ / max(startᵢ, 1)`; throws `Error` if the lengths differ,
  `0` for two empty arrays.
- `marketActiveShareFromAggregates(ledger, fromTick, toTick)` — share of ticks in the half-open
  range `[fromTick, toTick)` with at least one `market_pay` aggregate entry (any account, any
  direction, `count > 0`); `0` for an empty range.
- `islandMoneyStocks(balances)` — money stock per island: balances summed over the account-id
  prefix before the first `:`, unprefixed ids (the `mint`, island-less scenarios) attributed to
  `DEFAULT_ISLAND` `''`; a total partition of the ledger (`## Island money and price wedge
  (GEO-22)`).
- `islandPriceWedge(markets)` — price wedge per good: `max − min` across island markets; goods
  priced on fewer than two islands are omitted (`## Island money and price wedge (GEO-22)`).

Metrics are pure observations: they are never part of the canonical state, sampling them cannot
influence a hash, and no price, balance or counter depends on them. The north-star liveness
thresholds over these metrics live in `tests/liveness.test.ts`; they are NOT wired into the CI
workflows. `ore` and `metal` are contract-cleared in `stage2-live`, so they carry no price-movement
assertion. 1c adds no CLI surface: a human-readable report layer is deferred to a future spec.

## Golden hashes

**§Golden hashes.** The six scenario/seed/ticks stateHash values below are pinned in
`tests/golden.test.ts` (table-driven, seed 42; the hash is the FNV-1a value printed by the CLI
as `stateHash`):

| Scenario | Seed | Ticks | stateHash |
| --- | --- | --- | --- |
| prototype-market | 42 | 10000 | `e330a76c` |
| stage2 | 42 | 0 | `7f18f2ed` |
| stage2 | 42 | 1000 | `9ac6efb1` |
| stage2-bots | 42 | 1000 | `5c308457` |
| stage2-bots | 42 | 10000 | `ba69e527` |
| stage2-live | 42 | 1000 | `8c8787ad` |

Enforcement points: `tests/golden.test.ts` asserts all six on every test run;
`scripts/verify.mjs` additionally pins `e330a76c` (prototype-market) and `7f18f2ed`
(stage2, 0 ticks) on the CLI path; `tests/liveness.test.ts` pins the stage2-live value.
Rotation policy (D7): a deliberate hash change requires an ADR recording what changed, why, and
old → new hashes, and lands in its own isolated commit (the change, the pinned value, the ADR).

Spec `corp-ownership` (the ownership register) leaves all six hashes **unchanged**: the register
enters `stage2CanonicalState` as one extra key and only when it is non-empty, so scenarios without
`ownership` rows serialize exactly as before. The new scenario `stage2-corp` and its liveness test
`tests/corp-liveness.test.ts` pin their own hash (`9276d099`, seed 42, 1000 ticks) separately.

Spec `geo-skeleton` (islands and routes) also leaves all six hashes **unchanged**: for a scenario
without an `islands` section the single market sits on `DEFAULT_ISLAND` and the canonical tuple
shapes stay `[good, price]` / `[enterpriseId, good, side, quantity]`, byte for byte as before;
`geography` itself is transient and never hashed. The new scenario `stage2-islands` pins its own
hash in `tests/islands-liveness.test.ts` (seed 42, 1000 ticks, `69d95c8f`) separately.

Spec `share-market` (share market, slice 1) also leaves all six hashes **unchanged**: the `shares`
system is opt-in and transient (`world.systems` never enters `stage2CanonicalState`) and no
canonical key was added. The new scenario `stage2-shares` pins its own hash in its own test
(`tests/shares-liveness.test.ts`, seed 42, 1000 ticks) separately.

Spec `geo-freight` (GEO-18 freight) also leaves all six hashes **unchanged**: the `ships` system is
opt-in and transient, and the two new canonical keys (`freight`, `shipPositions`) appear only for
scenarios with a `freight` section. The new scenario `stage2-freight` pins its own hash in
`tests/freight.test.ts` (seed 42, 300 ticks, `fdf5b79d`) separately.

Spec `planet-anchor` (planet) also leaves all six hashes and every existing liveness/freight pin
**unchanged**: the conditional canonical key `planet` is appended last only when the scenario has
a `planet` section, and the policy hook is a pure conditional. The new scenario `stage2-planet`
pins its own hash in `tests/planet.test.ts` (seed 42, 50 ticks, `81f9b6c8`) separately.

## Invariants

- The sum of all balances, including `mint`, is `0` (`totalMoney(ledger) === 0`); `checkInvariant`
  checks exactly this, and `src/sim/cli.ts` stops the run and exits non-zero on the first broken tick.
- Every balance change goes through `post()`; opening a non-zero balance also goes through
  `post(..., 'emission')`.
- Only `mint` can be negative; issued money equals `-balance(mint)`.
- Money is integer cents everywhere.
- All randomness comes from the world's `rng` state; no system clock, no `Math.random`.
- The same seed and the same list of actions produce the same `stateHash`.
- Register invariants (`validateOwnership` returns `[]`): every stored `bp` is an integer `> 0`,
  a company holds at most `FULL_CAPITAL_BP = 10000` bp in total, and no enterprise holds shares in
  itself; zero entries are deleted, never stored. `executeShareDeal` changes book and register
  together or not at all.
- Share market invariants: the valuation is a pure function of the company's non-share-deal flows
  (`trade_buy` is excluded from `operatingProfit`, so trading cannot move its own price input);
  every share transfer goes through `executeShareDeal` (money and shares together or not at all);
  and share deals conserve bp — `totalHeldBp` is unchanged by trading on every tick.
- Freight invariants: cargo in transit exists only inside its contract record (it leaves the
  supplier at departure and enters the receiver at arrival, never a ship's own stock), money for
  goods and freight is posted only on arrival (`contract_pay`), and a ship's position changes only
  by a delivery.
- Planet invariants: the planet has no account and never enters the enterprise registry; its
  `received[g]` changes only by the exact quantity of a successful `planet_sell`, never by
  `planet_buy`; bid/ask are derived purely from `received` and integer config; every guard runs
  before `post`, and a failed posting changes neither stock nor `received`.
- Licence invariants: for every technology `T` and enterprise `E`, `usedSlots(E, T) <= slots(E,
  T)` (capacity is enforced at issuance and can only be relaxed by buying more capacity or by
  revoking a licence); a licence is never granted for free (`price >= 1`); a licence sale moves
  money only between enterprise accounts (never to or from `mint`), while capacity purchases
  burn to `mint`; revocation removes the licence together with its whole subtree over `parent`
  and moves no money; technology ownership itself is never transferred by any action; and a
  technology without `slotPrice` never accepts capacity or licence actions.
- `src/core` is pure: no DOM, `Date.now`, `new Date`, `Math.random`, timers, `process`, `fetch`,
  `node:fs`, and no import of `src/prototype` (`tests/purity.test.ts`).

**Not an invariant.** The legacy rule "no allocations in `step`" (legacy DECISIONS §16.4) is not
enforced in the stage 2 core: per-tick buffers are allocated in `enterprise`, `market`, `contracts`
and `stage2`. This is known performance debt with no determinism impact (transient buffers are not
part of the canonical state or the state hash). A future performance spec may introduce
pre-allocated buffers; until then §16.4 must not be treated as a live invariant.
