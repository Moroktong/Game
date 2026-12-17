/**
 * Адаптер между миром этапа 2 и интерфейсом (spec ui-e1, D2/D3).
 * Повторяет цикл src/ui/engine.ts: requestAnimationFrame + накопитель,
 * потолок 600 тиков за кадр, потолок 250 мс прошедшего времени, скорости
 * 0|1|10|100. Мир этапа 2 живёт в ядре; интерфейс получает только снимки
 * (Stage2Snapshot) и команды; шаг — stepStage2, единственный путь мутации
 * мира остаётся applyAction (здесь не вызывается).
 * Деньги в снимке — целые сотые доли кредита.
 */
import { formatGameDate, gameDate } from '../core/calendar';
import { stockOf } from '../core/enterprise';
import type { FreightState } from '../core/freight';
import { balance, recentPostings, totalMoney, type PostingReason } from '../core/ledger';
import type { LicenceParent } from '../core/licence';
import { planetReceived } from '../core/planet';
import {
  createStage2World,
  stage2StateHash,
  stepStage2,
  type Stage2Scenario,
  type Stage2World,
} from '../core/stage2';
import { totalReceived } from '../core/tech';

export type Stage2Speed = 0 | 1 | 10 | 100;

export interface Stage2PostingView {
  tick: number;
  fromName: string;
  toName: string;
  amountCents: number;
  reason: PostingReason;
}

export interface Stage2EnterpriseView {
  id: string;
  /** Имя счёта предприятия из книги; без счёта — id счёта. */
  name: string;
  /** Остров предприятия; поле есть только у мира с географией. */
  island?: string;
  /** Баланс счёта предприятия в сотых долях кредита. */
  balanceCents: number;
  /** Запас по товарам сценария (id товара → количество). */
  stock: Record<string, number>;
  /** Есть политика бота — «бот», иначе «ручной». */
  isBot: boolean;
}

export interface Stage2MarketView {
  /** Остров рынка; поле есть только у мира с географией. */
  island?: string;
  good: string;
  priceCents: number;
  basePriceCents: number;
  floorCents: number;
  capCents: number;
  /** Заявки текущего тика: число и суммарное количество. */
  buyOrders: number;
  sellOrders: number;
  buyQuantity: number;
  sellQuantity: number;
}

export interface Stage2ContractView {
  from: string;
  to: string;
  good: string;
  quantityPerPeriod: number;
  pricePerUnitCents: number;
  periodTicks: number;
  /** Число платежей по договору; -1 — бессрочный. */
  paymentCount: number;
  paymentsMade: number;
  /** Осталось платежей; null — бессрочный. */
  remainingPayments: number | null;
  nextPaymentTick: number;
  terminated: boolean;
}

export interface Stage2PlanetGoodView {
  good: string;
  received: number;
  bidStart: number;
  risePerUnit: number;
}

export interface Stage2PlanetView {
  premiumBp: number;
  goods: Stage2PlanetGoodView[];
}

export interface Stage2SlotView {
  enterprise: string;
  slots: number;
}

export interface Stage2LicenceView {
  id: number;
  issuer: string;
  holder: string;
  parent: LicenceParent;
}

export interface Stage2TechView {
  id: string;
  basePrice: number;
  priceFloor: number;
  openAtReceived: number;
  /** Тир открыт планетой: суммарный принятый объём ≥ openAtReceived. */
  opened: boolean;
  purchases: number;
  owners: string[];
  slotPrice?: number;
  slots: Stage2SlotView[];
  licences: Stage2LicenceView[];
}

export interface Stage2TechsView {
  totalReceived: number;
  techs: Stage2TechView[];
}

export interface Stage2IslandView {
  id: string;
  name?: string;
  kind?: 'core' | 'frontier' | 'dead';
}

export interface Stage2RouteView {
  from: string;
  to: string;
  ticks: number;
}

export interface Stage2GeographyView {
  islands: Stage2IslandView[];
  routes: Stage2RouteView[];
}

export interface Stage2OwnershipRowView {
  holder: string;
  company: string;
  bp: number;
}

export interface Stage2FreightContractView {
  id: string;
  ship: string;
  from: string;
  to: string;
  good: string;
  quantity: number;
  pricePerUnitCents: number;
  feePerUnitCents: number;
  departTick: number;
  arrivalTick: number;
  state: FreightState;
}

export interface Stage2ShipPositionView {
  ship: string;
  island: string;
}

export interface Stage2Snapshot {
  seed: number;
  speed: Stage2Speed;
  tick: number;
  dateText: string;
  hash: string;
  totalMoney: number;
  goods: string[];
  accountsCount: number;
  enterprises: Stage2EnterpriseView[];
  markets: Stage2MarketView[];
  contracts: Stage2ContractView[];
  postings: Stage2PostingView[];
  planet: Stage2PlanetView | null;
  techs?: Stage2TechsView;
  geography: Stage2GeographyView | null;
  depositsCount: number;
  ownershipRows: Stage2OwnershipRowView[];
  freightContracts?: Stage2FreightContractView[];
  shipPositions?: Stage2ShipPositionView[];
}

export interface Stage2EngineOptions {
  scenario: Stage2Scenario;
  seed: number;
}

export interface Stage2Engine {
  getSnapshot(): Stage2Snapshot;
  subscribe(listener: (snapshot: Stage2Snapshot) => void): () => void;
  setSpeed(speed: Stage2Speed): void;
  /** Ровно один тик и уведомление; работает на любой скорости. */
  step(): void;
  stop(): void;
}

const MAX_TICKS_PER_FRAME = 600;
const MAX_ELAPSED_MS = 250;
const RECENT_POSTINGS = 200;

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function accountBalance(ledger: Stage2World['ledger'], id: string): number {
  return ledger.accounts.has(id) ? balance(ledger, id) : 0;
}

function buildSnapshot(scenario: Stage2Scenario, world: Stage2World, speed: Stage2Speed): Stage2Snapshot {
  const ledger = world.ledger;
  const accountName = (id: string): string => ledger.accounts.get(id)?.name ?? id;
  const goods = scenario.goods.map((good) => good.id).sort(compareText);

  const enterprises: Stage2EnterpriseView[] = [...world.enterprises]
    .sort((left, right) => compareText(left.id, right.id))
    .map((enterprise) => {
      const stock: Record<string, number> = {};
      for (const good of goods) {
        stock[good] = stockOf(enterprise, good);
      }
      const view: Stage2EnterpriseView = {
        id: enterprise.id,
        name: accountName(enterprise.accountId),
        balanceCents: accountBalance(ledger, enterprise.accountId),
        stock,
        isBot: world.policies.has(enterprise.id),
      };
      if (world.geography !== null) view.island = enterprise.island;
      return view;
    });

  const markets: Stage2MarketView[] = [];
  const islandIds = [...world.markets.keys()].sort(compareText);
  for (const islandId of islandIds) {
    const market = world.markets.get(islandId);
    if (market === undefined) continue;
    const marketGoods = [...market.goods.keys()].sort(compareText);
    for (const good of marketGoods) {
      const config = market.goods.get(good);
      if (config === undefined) continue;
      let buyOrders = 0;
      let buyQuantity = 0;
      for (const order of market.buyOrders) {
        if (order.good !== good) continue;
        buyOrders += 1;
        buyQuantity += order.quantity;
      }
      let sellOrders = 0;
      let sellQuantity = 0;
      for (const order of market.sellOrders) {
        if (order.good !== good) continue;
        sellOrders += 1;
        sellQuantity += order.quantity;
      }
      const view: Stage2MarketView = {
        good,
        priceCents: market.prices.get(good) ?? config.basePrice,
        basePriceCents: config.basePrice,
        floorCents: config.floor,
        capCents: config.cap,
        buyOrders,
        sellOrders,
        buyQuantity,
        sellQuantity,
      };
      if (world.geography !== null) view.island = islandId;
      markets.push(view);
    }
  }

  const contracts: Stage2ContractView[] = world.contracts.map((contract) => ({
    from: contract.from,
    to: contract.to,
    good: contract.good,
    quantityPerPeriod: contract.quantityPerPeriod,
    pricePerUnitCents: contract.pricePerUnit,
    periodTicks: contract.period,
    paymentCount: contract.paymentCount,
    paymentsMade: contract.paymentsMade,
    remainingPayments:
      contract.paymentCount < 0
        ? null
        : Math.max(0, contract.paymentCount - contract.paymentsMade),
    nextPaymentTick: contract.nextPaymentTick,
    terminated: contract.terminated,
  }));

  const postings: Stage2PostingView[] = recentPostings(ledger, RECENT_POSTINGS).map((posting) => ({
    tick: posting.tick,
    fromName: accountName(posting.from),
    toName: accountName(posting.to),
    amountCents: posting.amount,
    reason: posting.reason,
  }));

  let planet: Stage2PlanetView | null = null;
  if (world.planet !== null) {
    const planetGoods = new Set<string>(goods);
    for (const good of Object.keys(world.planet.received)) planetGoods.add(good);
    planet = {
      premiumBp: world.planet.premiumBp,
      goods: [...planetGoods].sort(compareText).map((good) => {
        const rates = world.planet?.perGood.get(good);
        return {
          good,
          received: world.planet === null ? 0 : planetReceived(world.planet, good),
          bidStart: rates?.bidStart ?? 0,
          risePerUnit: rates?.risePerUnit ?? 0,
        };
      }),
    };
  }

  let techs: Stage2TechsView | undefined;
  if (world.techs !== undefined) {
    const state = world.techs;
    const received = totalReceived(world);
    techs = {
      totalReceived: received,
      techs: state.techs.map((config) => {
        const owners = [...(state.owners.get(config.id) ?? new Set<string>())].sort(compareText);
        const slots: Stage2SlotView[] = [...(state.slots.get(config.id) ?? new Map<string, number>()).entries()]
          .map(([enterprise, count]) => ({ enterprise, slots: count }))
          .sort((left, right) => compareText(left.enterprise, right.enterprise));
        const licences: Stage2LicenceView[] = (state.licences.get(config.id) ?? []).map((record) => ({
          id: record.id,
          issuer: record.issuer,
          holder: record.holder,
          parent: record.parent,
        }));
        const view: Stage2TechView = {
          id: config.id,
          basePrice: config.basePrice,
          priceFloor: config.priceFloor,
          openAtReceived: config.openAtReceived,
          opened: received >= config.openAtReceived,
          purchases: state.purchases.get(config.id) ?? 0,
          owners,
          slots,
          licences,
        };
        if (config.slotPrice !== undefined) view.slotPrice = config.slotPrice;
        return view;
      }),
    };
  }

  const geography: Stage2GeographyView | null =
    world.geography === null
      ? null
      : {
          islands: world.geography.islands.map((island) => ({ ...island })),
          routes: world.geography.routes.map((route) => ({ ...route })),
        };

  const ownershipRows: Stage2OwnershipRowView[] = [];
  const holders = [...world.ownership.holdings.keys()].sort(compareText);
  for (const holder of holders) {
    const companies = world.ownership.holdings.get(holder);
    if (companies === undefined) continue;
    for (const company of [...companies.keys()].sort(compareText)) {
      const bp = companies.get(company);
      if (bp === undefined) continue;
      ownershipRows.push({ holder, company, bp });
    }
  }

  let freightContracts: Stage2FreightContractView[] | undefined;
  if (world.freight !== undefined) {
    freightContracts = world.freight.map((contract) => ({
      id: contract.id,
      ship: contract.ship,
      from: contract.from,
      to: contract.to,
      good: contract.good,
      quantity: contract.quantity,
      pricePerUnitCents: contract.pricePerUnit,
      feePerUnitCents: contract.feePerUnit,
      departTick: contract.departTick,
      arrivalTick: contract.arrivalTick,
      state: contract.state,
    }));
  }

  let shipPositions: Stage2ShipPositionView[] | undefined;
  if (world.shipPositions !== undefined) {
    shipPositions = [...world.shipPositions.entries()]
      .map(([ship, island]) => ({ ship, island }))
      .sort((left, right) => compareText(left.ship, right.ship));
  }

  return {
    seed: world.seed,
    speed,
    tick: world.tick,
    dateText: formatGameDate(gameDate(scenario.startEpochDay, world.tick, scenario.hoursPerDay ?? 24)),
    hash: stage2StateHash(world),
    totalMoney: totalMoney(ledger),
    goods,
    accountsCount: ledger.accounts.size,
    enterprises,
    markets,
    contracts,
    postings,
    planet,
    ...(techs !== undefined ? { techs } : {}),
    geography,
    depositsCount: world.deposits.length,
    ownershipRows,
    ...(freightContracts !== undefined ? { freightContracts } : {}),
    ...(shipPositions !== undefined ? { shipPositions } : {}),
  };
}

export function createStage2Engine(options: Stage2EngineOptions): Stage2Engine {
  const scenario = options.scenario;
  const world: Stage2World = createStage2World(scenario, options.seed);

  let speed: Stage2Speed = 1;
  let accumulator = 0;
  let lastTimestamp: number | null = null;
  let frame = 0;
  let disposed = false;
  const listeners = new Set<(snapshot: Stage2Snapshot) => void>();

  const snapshot = (): Stage2Snapshot => buildSnapshot(scenario, world, speed);

  const notify = (): void => {
    const current = snapshot();
    listeners.forEach((listener) => listener(current));
  };

  const tickWorld = (count: number): void => {
    const ticks = Math.min(count, MAX_TICKS_PER_FRAME);
    for (let index = 0; index < ticks; index += 1) {
      stepStage2(world);
    }
  };

  const loop = (timestamp: number): void => {
    if (disposed) return;

    if (lastTimestamp === null) {
      lastTimestamp = timestamp;
    }
    const elapsedMs = Math.min(timestamp - lastTimestamp, MAX_ELAPSED_MS);
    lastTimestamp = timestamp;

    if (speed > 0) {
      accumulator += (elapsedMs / 1000) * speed;
      const ticks = Math.floor(accumulator);
      if (ticks > 0) {
        accumulator -= ticks;
        tickWorld(ticks);
        notify();
      }
    }

    frame = requestAnimationFrame(loop);
  };

  frame = requestAnimationFrame(loop);

  return {
    getSnapshot: snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setSpeed(next) {
      speed = next;
      lastTimestamp = null;
      notify();
    },
    step() {
      stepStage2(world);
      notify();
    },
    stop() {
      disposed = true;
      cancelAnimationFrame(frame);
      listeners.clear();
    },
  };
}
