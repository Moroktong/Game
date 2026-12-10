import { createRng, nextFloat, type Rng } from './rng';
import { fnv1a, round } from './hash';
import type { Scenario } from './types';

export type ShipMode = 'docked' | 'travel';

export interface Market {
  id: string;
  name: string;
  resource: string;
  stock: number;
  capacity: number;
  production: number;
  consumption: number;
  basePrice: number;
  elasticity: number;
  price: number;
  soldLastTick: number;
  unmetLastTick: number;
  /** Произведено за прошлый час (для расчёта цены). */
  producedLastTick: number;
  /** Доставлено кораблями за прошлый час (для расчёта цены). */
  deliveredLastTick: number;
  totalSold: number;
  totalUnmet: number;
}

export interface Ship {
  id: string;
  name: string;
  resource: string;
  capacity: number;
  cargo: number;
  /** Себестоимость текущего груза (с комиссией). */
  cargoCost: number;
  credits: number;
  /** Индекс текущего рынка. */
  location: number;
  /** Индекс рынка назначения. */
  destination: number;
  /** Часов до прибытия. */
  eta: number;
  travelHours: number;
  mode: ShipMode;
  trades: number;
  profit: number;
}

export interface Ledger {
  revenue: number;
  upkeep: number;
  trades: number;
}

export interface World {
  /** Номер тика: 1 тик = 1 игровой час. */
  tick: number;
  seed: number;
  rng: Rng;
  credits: number;
  hoursPerDay: number;
  startEpochDay: number;
  markets: Market[];
  ships: Ship[];
  ledger: Ledger;
  /** Неизменяемый вход симуляции; в stateHash не входит. */
  scenario: Scenario;
}

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function createWorld(scenario: Scenario, seed: number): World {
  if (scenario.markets.length === 0) {
    throw new Error('scenario: нет рынков');
  }

  const markets: Market[] = scenario.markets.map((config) => {
    const resource = scenario.resources.find((item) => item.id === config.resource);
    if (!resource) {
      throw new Error(`scenario: рынок "${config.id}" ссылается на неизвестный ресурс "${config.resource}"`);
    }
    return {
      id: config.id,
      name: config.name,
      resource: config.resource,
      stock: config.stock,
      capacity: config.capacity,
      production: config.production,
      consumption: config.consumption,
      basePrice: resource.basePrice,
      elasticity: resource.elasticity,
      price: resource.basePrice,
      soldLastTick: 0,
      unmetLastTick: 0,
      producedLastTick: 0,
      deliveredLastTick: 0,
      totalSold: 0,
      totalUnmet: 0,
    };
  });

  const ships: Ship[] = scenario.ships.map((config) => {
    const home = markets.findIndex((market) => market.resource === config.resource);
    if (home < 0) {
      throw new Error(`scenario: у корабля "${config.id}" нет рынка для ресурса "${config.resource}"`);
    }
    return {
      id: config.id,
      name: config.name,
      resource: config.resource,
      capacity: config.capacity,
      cargo: 0,
      cargoCost: 0,
      credits: config.credits,
      location: home,
      destination: home,
      eta: 0,
      travelHours: config.travelHours,
      mode: 'docked',
      trades: 0,
      profit: 0,
    };
  });

  return {
    tick: 0,
    seed: seed >>> 0,
    rng: createRng(seed),
    credits: scenario.startCredits,
    hoursPerDay: scenario.hoursPerDay,
    startEpochDay: scenario.startEpochDay,
    markets,
    ships,
    ledger: { revenue: 0, upkeep: 0, trades: 0 },
    scenario,
  };
}

function stepMarket(world: World, market: Market): number {
  const tuning = world.scenario.market;

  const produced = market.production * (0.85 + 0.3 * nextFloat(world.rng));
  market.producedLastTick = produced;
  market.stock = Math.min(market.capacity, market.stock + produced);

  const demand = market.consumption * (0.9 + 0.2 * nextFloat(world.rng));
  const sold = Math.min(market.stock, demand);
  market.stock -= sold;
  market.soldLastTick = sold;
  market.unmetLastTick = demand - sold;
  market.totalSold += sold;
  market.totalUnmet += demand - sold;

  // Цена зависит от соотношения потоков: предложение (своё + доставленное) к спросу.
  // Мгновенный запас слишком шумен: партии приходят редко и сразу разбираются.
  const supply = market.producedLastTick + market.deliveredLastTick;
  market.deliveredLastTick = 0;
  const ratio = clamp(supply / Math.max(demand, 1e-6), 0.25, 4);
  const target = clamp(
    market.basePrice * Math.pow(1 / ratio, market.elasticity),
    market.basePrice * tuning.minPriceFactor,
    market.basePrice * tuning.maxPriceFactor,
  );

  const maxDelta = Math.max(market.price * tuning.maxPriceChange, 1e-6);
  market.price += clamp((target - market.price) * tuning.adaptation, -maxDelta, maxDelta);
  market.price *= 1 + tuning.volatility * (nextFloat(world.rng) - 0.5);
  market.price = Math.max(market.price, market.basePrice * tuning.minPriceFactor);

  return sold * market.price * world.scenario.taxRate;
}

function bestMarket(world: World, ship: Ship, mode: 'cheapest' | 'richest'): number {
  let best = -1;
  for (let index = 0; index < world.markets.length; index += 1) {
    const market = world.markets[index];
    if (market.resource !== ship.resource || index === ship.location) continue;
    if (best < 0) {
      best = index;
      continue;
    }
    const current = world.markets[best];
    if (mode === 'cheapest' ? market.price < current.price : market.price > current.price) {
      best = index;
    }
  }
  return best;
}

function stepShip(world: World, ship: Ship): number {
  if (ship.mode === 'travel') {
    ship.eta -= 1;
    if (ship.eta <= 0) {
      ship.location = ship.destination;
      ship.eta = 0;
      ship.mode = 'docked';
    }
    return 0;
  }

  const here = world.markets[ship.location];
  const { trade } = world.scenario;

  if (ship.cargo > 0 && here.price >= here.basePrice * (1 + trade.sellPremium)) {
    const revenue = ship.cargo * here.price * (1 - trade.fee);
    const profit = revenue - ship.cargoCost;
    here.stock = Math.min(here.capacity, here.stock + ship.cargo);
    here.deliveredLastTick += ship.cargo;
    // Оборотный капитал возвращается в кассу корабля, прибыль забирает игрок.
    ship.credits += ship.cargoCost;
    ship.profit += profit;
    ship.cargo = 0;
    ship.cargoCost = 0;
    ship.trades += 1;
    world.ledger.trades += 1;
    return profit;
  }

  if (ship.cargo === 0 && here.price <= here.basePrice * (1 - trade.buyDiscount)) {
    const unitCost = here.price * (1 + trade.fee);
    const affordable = unitCost > 0 ? Math.floor(ship.credits / unitCost) : 0;
    const available = Math.floor(here.stock);
    const amount = Math.min(ship.capacity, affordable, available);
    if (amount > 0) {
      const cost = amount * unitCost;
      ship.credits -= cost;
      here.stock -= amount;
      ship.cargo = amount;
      ship.cargoCost = cost;
      ship.trades += 1;
      world.ledger.trades += 1;
      return 0;
    }
  }

  const targetIndex = bestMarket(world, ship, ship.cargo > 0 ? 'richest' : 'cheapest');
  if (targetIndex >= 0) {
    const target = world.markets[targetIndex];
    const worthMoving = ship.cargo > 0 ? target.price > here.price : target.price < here.price;
    if (worthMoving) {
      ship.destination = targetIndex;
      ship.mode = 'travel';
      ship.eta = ship.travelHours;
    }
  }

  return 0;
}

/** Один шаг симуляции: один игровой час. Мутирует мир и возвращает его же. */
export function step(world: World): World {
  world.tick += 1;

  let tickRevenue = 0;
  for (const market of world.markets) {
    tickRevenue += stepMarket(world, market);
  }

  let tradingProfit = 0;
  for (const ship of world.ships) {
    tradingProfit += stepShip(world, ship);
  }

  const upkeep = world.ships.length * world.scenario.shipUpkeep;
  const income = tickRevenue + tradingProfit;
  world.ledger.revenue += income;
  world.ledger.upkeep += upkeep;
  world.credits += income - upkeep;

  return world;
}

export function run(world: World, ticks: number): World {
  const count = Math.max(0, Math.floor(ticks));
  for (let index = 0; index < count; index += 1) {
    step(world);
  }
  return world;
}

/** Каноническое представление динамического состояния. */
export function canonicalState(world: World): string {
  return JSON.stringify({
    tick: world.tick,
    seed: world.seed,
    credits: round(world.credits),
    rng: world.rng.state,
    ledger: {
      revenue: round(world.ledger.revenue),
      upkeep: round(world.ledger.upkeep),
      trades: world.ledger.trades,
    },
    markets: world.markets.map((market) => [
      round(market.stock),
      round(market.price),
      round(market.totalSold),
      round(market.totalUnmet),
      round(market.producedLastTick),
      round(market.deliveredLastTick),
    ]),
    ships: world.ships.map((ship) => [
      ship.location,
      ship.destination,
      ship.eta,
      ship.mode === 'travel' ? 1 : 0,
      round(ship.cargo),
      round(ship.cargoCost),
      round(ship.credits),
      round(ship.profit),
      ship.trades,
    ]),
  });
}

export function stateHash(world: World): string {
  return fnv1a(canonicalState(world));
}
