/**
 * Прототип рынка — временный код поверх ядра, не часть ядра.
 *
 * Здесь живут рынки, корабли, торговля и формула цены. Деньги прототипа
 * ходят только через книгу проводок: у каждого рынка свой счёт, касса
 * игрока — счёт player, налоги, комиссии и содержание — счёт treasury.
 *
 * Ядро (src/core) про этот файл не знает и не импортирует его.
 */
import { fnv1a, round } from '../core/hash';
import {
  balance,
  MINT_ACCOUNT_ID,
  openAccount,
  post,
  type Account,
} from '../core/ledger';
import { nextFloat } from '../core/rng';
import type { CoreScenario } from '../core/types';
import { createWorld, canonicalState, step, type World } from '../core/world';

export type ShipMode = 'docked' | 'travel';

export interface ResourceConfig {
  id: string;
  name: string;
  /** Цена при равенстве потоков: предложение = спрос. */
  basePrice: number;
  /** Насколько сильно отклонение потоков двигает цену. */
  elasticity: number;
}

export interface MarketConfig {
  id: string;
  name: string;
  /** id ресурса из resources. */
  resource: string;
  /** Стартовый запас на складе. */
  stock: number;
  /** Максимальная ёмкость склада. */
  capacity: number;
  /** Единиц в час производится. */
  production: number;
  /** Единиц в час потребляется. */
  consumption: number;
}

export interface ShipConfig {
  id: string;
  name: string;
  /** Какой ресурс возит корабль. */
  resource: string;
  capacity: number;
  /** Часов на переход между рынками. */
  travelHours: number;
}

export interface MarketTuning {
  /** Доля закрытия разрыва между ценой и целевой ценой за час (0..1). */
  adaptation: number;
  /** Максимальное относительное изменение цены за час. */
  maxPriceChange: number;
  /** Амплитуда случайного шума цены за час. */
  volatility: number;
  minPriceFactor: number;
  maxPriceFactor: number;
}

export interface TradeTuning {
  /** Комиссия рынка при покупке и продаже (0..1). */
  fee: number;
  /** Покупать только дешевле basePrice * (1 - buyDiscount). */
  buyDiscount: number;
  /** Продавать только дороже basePrice * (1 + sellPremium). */
  sellPremium: number;
}

export interface PrototypeScenario extends CoreScenario {
  /** Доля выручки кораблей, уходящая в налог. */
  taxRate: number;
  /** Содержание одного корабля в час. */
  shipUpkeep: number;
  market: MarketTuning;
  trade: TradeTuning;
  resources: ResourceConfig[];
  markets: MarketConfig[];
  ships: ShipConfig[];
}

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
  /** Себестоимость текущего груза в сотых долях кредита (с комиссией). */
  cargoCost: number;
  /** Индекс текущего рынка. */
  location: number;
  /** Индекс рынка назначения. */
  destination: number;
  /** Часов до прибытия. */
  eta: number;
  travelHours: number;
  mode: ShipMode;
  trades: number;
  /** Накопленная прибыль в сотых долях кредита (для отчёта, не деньги). */
  profit: number;
}

export interface PrototypeWorld extends World {
  scenario: PrototypeScenario;
  markets: Market[];
  ships: Ship[];
}

export const PLAYER_ACCOUNT_ID = 'player';
export const TREASURY_ACCOUNT_ID = 'treasury';
// TODO временный алиас, удаляется в коммите 6
export const STATE_ACCOUNT_ID = TREASURY_ACCOUNT_ID;

/** Стартовые суммы в сотых долях кредита: 1 000 000.00 и 200 000.00 кр. */
export const PLAYER_OPENING_BALANCE = 100_000_000;
export const MARKET_OPENING_BALANCE = 20_000_000;

/** Цена в кредитах -> сотые доли, целое. */
function toCents(credits: number): number {
  return Math.round(credits * 100);
}

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function marketAccount(market: Market): Account {
  return { id: market.id, name: market.name, kind: 'market' };
}

export function createPrototypeWorld(scenario: PrototypeScenario, seed: number): PrototypeWorld {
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
      location: home,
      destination: home,
      eta: 0,
      travelHours: config.travelHours,
      mode: 'docked',
      trades: 0,
      profit: 0,
    };
  });

  const core = createWorld(scenario, seed);
  const world: PrototypeWorld = { ...core, scenario, markets, ships };

  openAccount(world.ledger, { id: MINT_ACCOUNT_ID, name: 'Эмиссия', kind: 'mint' });
  openAccount(world.ledger, { id: TREASURY_ACCOUNT_ID, name: 'Казна', kind: 'treasury' });
  openAccount(
    world.ledger,
    { id: PLAYER_ACCOUNT_ID, name: 'Касса игрока', kind: 'player' },
    PLAYER_OPENING_BALANCE,
  );
  for (const market of markets) {
    openAccount(world.ledger, marketAccount(market), MARKET_OPENING_BALANCE);
  }

  return world;
}

function stepMarket(world: PrototypeWorld, market: Market): void {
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
}

function bestMarket(world: PrototypeWorld, ship: Ship, mode: 'cheapest' | 'richest'): number {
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

function feeOf(goodsCents: number, fee: number): number {
  return Math.round(goodsCents * fee);
}

/** Сколько единиц игрок может оплатить: товар плюс комиссия, в сотых. */
function affordable(unitCents: number, fee: number, budgetCents: number, cap: number): number {
  if (unitCents <= 0) {
    return 0;
  }
  let amount = Math.min(cap, Math.floor(budgetCents / (unitCents * (1 + fee))));
  while (amount > 0 && amount * unitCents + feeOf(amount * unitCents, fee) > budgetCents) {
    amount -= 1;
  }
  while (
    amount + 1 <= cap &&
    (amount + 1) * unitCents + feeOf((amount + 1) * unitCents, fee) <= budgetCents
  ) {
    amount += 1;
  }
  return amount;
}

/**
 * Шаг корабля. Возвращает выручку продажи этого часа в сотых долях кредита
 * (база налога); покупка выручки не даёт.
 */
function stepShip(world: PrototypeWorld, ship: Ship): number {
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
  const unitCents = toCents(here.price);

  if (ship.cargo > 0 && here.price >= here.basePrice * (1 + trade.sellPremium)) {
    const gross = ship.cargo * unitCents;
    // Если у рынка нет денег, проводка отклоняется и сделка не происходит.
    if (!post(world.ledger, here.id, PLAYER_ACCOUNT_ID, gross, 'trade_sell')) {
      return 0;
    }
    const fee = feeOf(gross, trade.fee);
    if (fee > 0) {
      post(world.ledger, PLAYER_ACCOUNT_ID, TREASURY_ACCOUNT_ID, fee, 'trade_fee');
    }
    here.stock = Math.min(here.capacity, here.stock + ship.cargo);
    here.deliveredLastTick += ship.cargo;
    ship.profit += gross - fee - ship.cargoCost;
    ship.cargo = 0;
    ship.cargoCost = 0;
    ship.trades += 1;
    return gross;
  }

  if (ship.cargo === 0 && here.price <= here.basePrice * (1 - trade.buyDiscount)) {
    const available = Math.min(ship.capacity, Math.floor(here.stock));
    const budget = balance(world.ledger, PLAYER_ACCOUNT_ID);
    const amount = affordable(unitCents, trade.fee, budget, available);
    if (amount > 0) {
      const goods = amount * unitCents;
      const fee = feeOf(goods, trade.fee);
      if (post(world.ledger, PLAYER_ACCOUNT_ID, here.id, goods, 'trade_buy')) {
        if (fee > 0) {
          post(world.ledger, PLAYER_ACCOUNT_ID, TREASURY_ACCOUNT_ID, fee, 'trade_fee');
        }
        here.stock -= amount;
        ship.cargo = amount;
        ship.cargoCost = goods + fee;
        ship.trades += 1;
      }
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

/** Один шаг прототипа: один игровой час. Мутирует мир и возвращает его же. */
export function stepPrototype(world: PrototypeWorld): PrototypeWorld {
  step(world);

  for (const market of world.markets) {
    stepMarket(world, market);
  }

  let grossSales = 0;
  for (const ship of world.ships) {
    grossSales += stepShip(world, ship);
  }

  const tax = Math.round(grossSales * world.scenario.taxRate);
  if (tax > 0) {
    post(world.ledger, PLAYER_ACCOUNT_ID, TREASURY_ACCOUNT_ID, tax, 'tax');
  }

  const upkeep = world.ships.length * toCents(world.scenario.shipUpkeep);
  if (upkeep > 0) {
    post(world.ledger, PLAYER_ACCOUNT_ID, TREASURY_ACCOUNT_ID, upkeep, 'upkeep');
  }

  return world;
}

export function runPrototype(world: PrototypeWorld, ticks: number): PrototypeWorld {
  const count = Math.max(0, Math.floor(ticks));
  for (let index = 0; index < count; index += 1) {
    stepPrototype(world);
  }
  return world;
}

/**
 * Каноническое представление прототипа: состояние ядра (включая балансы)
 * плюс рынки и корабли. Числа округляются до 6 знаков, как в ядре.
 */
export function prototypeCanonicalState(world: PrototypeWorld): string {
  return `${JSON.stringify({
    core: JSON.parse(canonicalState(world)),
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
      round(ship.profit),
      ship.trades,
    ]),
  })}`;
}

export function prototypeStateHash(world: PrototypeWorld): string {
  return fnv1a(prototypeCanonicalState(world));
}
