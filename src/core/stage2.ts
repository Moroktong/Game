/**
 * Сборка мира этапа 2: реестры (рынок, предприятия, контракты, источники
 * энергии) поверх ядра этапа 1 и один тик в фиксированном порядке.
 *
 * Порядок тика намеренный (docs/mechanics/stage2-core.md, решение 3):
 *   1. stepEnterprise — предприятия производят по своим источникам энергии;
 *   2. stepContracts  — контракты по своей цене из договора получают товар
 *      раньше открытой торговли;
 *   3. stepMarket     — рынок исполняет заявки по цене на начало тика и
 *      пересчитывает цену в конце по заявкам этого тика (действует со
 *      следующего тика).
 *   4. stepSinks — экономические стоки (налог, upkeep, energy_pay) в конце тика.
 *
 * Случайности и часов здесь нет: шаг зависит только от состояния мира и
 * действий, поэтому одинаковый seed и одинаковый список действий дают
 * одинаковый stateHash. Деньги движутся только проводками книги.
 */
import { fnv1a } from './hash';
import {
  accountIds,
  balance,
  MINT_ACCOUNT_ID,
  openAccount,
  type AccountKind,
} from './ledger';
import { createWorld, step } from './world';
import type { CoreScenario } from './types';
import {
  compareId,
  drawPower,
  grantPower,
  type EnergySource,
  type PowerRequest,
  type Stock,
} from './energy';
import {
  createEnterprise,
  stepEnterprise,
  type Enterprise,
  type EnterpriseConfig,
} from './enterprise';
import { createMarket, stepMarket, type GoodConfig, type Order } from './market';
import { createContract, PERPETUAL, stepContracts, type Contract } from './contracts';
import { validatePolicy, type BotPolicy, type BotWorld } from './policy';
import { parseSinkRates, stepSinks, type SinkRates, type SinkRatesInput } from './sinks';

/** Начальный счёт сценария: открывается эмиссией из mint. */
export interface Stage2AccountConfig {
  readonly id: string;
  readonly name: string;
  readonly kind: AccountKind;
  /** Начальный баланс в сотых долях кредита (эмиссия). */
  readonly balance: number;
}

/** Контракт из сценария: поля как у действия createContract, период задан как periodTicks. */
export interface Stage2ContractConfig {
  readonly from: string;
  readonly to: string;
  readonly good: string;
  readonly quantityPerPeriod: number;
  readonly pricePerUnit: number;
  readonly periodTicks: number;
  /** Число платежей; не задано — PERPETUAL (-1), бессрочный. */
  readonly totalPayments?: number;
}

/** Предприятие сценария: описание enterprise.ts плюс источники энергии и политика бота. */
export interface Stage2EnterpriseConfig extends EnterpriseConfig {
  /** Источники энергии на тик; не задано — предприятие без энергии. */
  readonly sources?: readonly EnergySource[];
  /** Политика бота; не задано — предприятие не торгует автоматически. */
  readonly policy?: BotPolicy;
}

/** Данные сценария этапа 2: ядро плюс товары, счета, предприятия и договоры. */
export interface Stage2Scenario extends CoreScenario {
  readonly goods: readonly GoodConfig[];
  readonly accounts: readonly Stage2AccountConfig[];
  readonly enterprises: readonly Stage2EnterpriseConfig[];
  /** Договоры, засеваемые при создании мира; не задано — контрактов нет. */
  readonly contracts?: readonly Stage2ContractConfig[];
  /** Ставки экономических стоков; не задано — стоки выключены. */
  readonly sinks?: SinkRatesInput;
}

/**
 * Мир этапа 2. Совместим с ActionWorld из action.ts: любое изменение
 * состояния снаружи шага идёт только через applyAction.
 * Расширяет BotWorld для доступа к политикам ботов.
 */
export interface Stage2World extends BotWorld {
  /** Источники энергии по id предприятия. */
  readonly sources: ReadonlyMap<string, readonly EnergySource[]>;
  /** Ставки стоков: налог с продаж, содержание за тик, плата за энергию. */
  readonly sinks: SinkRates;
  /**
   * Мощность, потреблённая предприятиями за текущий тик (id предприятия → мощность).
   * Временное поле: в каноническое состояние (stage2CanonicalState) не входит.
   */
  powerConsumedThisTick: Record<string, number>;
}

/** Проверяет, что целое число положительное (для количества, цены, периода). */
function isPositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

/**
 * Создаёт мир этапа 2 из сценария.
 * Открывает счёт mint, затем счета сценария (эмиссией), создаёт рынок и
 * предприятия. Контракты из массива contracts сценария засеваются в том же
 * порядке тем же путём, что и действие createContract; заявки вносят только
 * действия. Собирает и валидирует политики ботов из предприятий с policy.
 */
export function createStage2World(scenario: Stage2Scenario, seed: number): Stage2World {
  if (scenario.goods.length === 0) {
    throw new Error(`stage2: scenario "${scenario.id}" declares no goods`);
  }
  if (scenario.enterprises.length === 0) {
    throw new Error(`stage2: scenario "${scenario.id}" declares no enterprises`);
  }

  const sinks = parseSinkRates(scenario.id, scenario.sinks);
  const sinksEnabled =
    sinks.taxRateBp > 0 || sinks.upkeepPerTick > 0 || sinks.energyPricePerUnit > 0;
  if (sinksEnabled) {
    const treasuries = scenario.accounts.filter((account) => account.kind === 'treasury').length;
    if (treasuries !== 1) {
      throw new Error(
        `stage2: scenario "${scenario.id}" must declare exactly one treasury account when sinks are enabled, found ${treasuries}`,
      );
    }
  }

  const world = createWorld(scenario, seed);

  openAccount(world.ledger, { id: MINT_ACCOUNT_ID, name: 'Эмиссия', kind: 'mint' });

  const seenAccounts = new Set<string>();
  for (const account of scenario.accounts) {
    if (account.id === MINT_ACCOUNT_ID) {
      throw new Error(`stage2: счёт "${MINT_ACCOUNT_ID}" открывается автоматически`);
    }
    if (seenAccounts.has(account.id)) {
      throw new Error(`stage2: счёт "${account.id}" объявлен в сценарии дважды`);
    }
    seenAccounts.add(account.id);
    openAccount(
      world.ledger,
      { id: account.id, name: account.name, kind: account.kind },
      account.balance,
    );
  }

  const market = createMarket({ goods: scenario.goods });
  const sources = new Map<string, readonly EnergySource[]>();
  const enterprises: Enterprise[] = [];
  const seenEnterprises = new Set<string>();
  const policies = new Map<string, BotPolicy>();

  // Собираем id товаров для валидации политик
  const goodIds = new Set<string>();
  for (const good of scenario.goods) {
    goodIds.add(good.id);
  }

  for (const config of scenario.enterprises) {
    if (seenEnterprises.has(config.id)) {
      throw new Error(`stage2: предприятие "${config.id}" объявлено в сценарии дважды`);
    }
    seenEnterprises.add(config.id);
    if (!world.ledger.accounts.has(config.accountId)) {
      throw new Error(
        `stage2: у предприятия "${config.id}" нет счёта "${config.accountId}"`,
      );
    }
    enterprises.push(
      createEnterprise({
        id: config.id,
        accountId: config.accountId,
        stock: config.stock,
        modules: config.modules,
      }),
    );
    sources.set(config.id, (config.sources ?? []).slice());

    // Валидируем и сохраняем политику, если есть
    if (config.policy) {
      validatePolicy(config.id, config.policy, goodIds);
      policies.set(config.id, config.policy);
    }
  }

  const contracts: Contract[] = [];
  const contractConfigs = scenario.contracts ?? [];
  for (let index = 0; index < contractConfigs.length; index += 1) {
    const config = contractConfigs[index];
    const label = `contracts[${index}]`;
    if (!seenEnterprises.has(config.from)) {
      throw new Error(
        `stage2: scenario "${scenario.id}" ${label} from unknown enterprise "${config.from}"`,
      );
    }
    if (!seenEnterprises.has(config.to)) {
      throw new Error(
        `stage2: scenario "${scenario.id}" ${label} to unknown enterprise "${config.to}"`,
      );
    }
    if (config.from === config.to) {
      throw new Error(
        `stage2: scenario "${scenario.id}" ${label} supplier and recipient are the same enterprise "${config.from}"`,
      );
    }
    if (typeof config.good !== 'string' || config.good === '') {
      throw new Error(`stage2: scenario "${scenario.id}" ${label} good must be a non-empty string`);
    }
    if (!goodIds.has(config.good)) {
      throw new Error(
        `stage2: scenario "${scenario.id}" ${label} unknown good "${config.good}"`,
      );
    }
    if (!isPositiveInt(config.quantityPerPeriod)) {
      throw new Error(
        `stage2: scenario "${scenario.id}" ${label} quantityPerPeriod must be a positive integer`,
      );
    }
    if (!isPositiveInt(config.pricePerUnit)) {
      throw new Error(
        `stage2: scenario "${scenario.id}" ${label} pricePerUnit must be a positive integer`,
      );
    }
    if (!isPositiveInt(config.periodTicks)) {
      throw new Error(
        `stage2: scenario "${scenario.id}" ${label} periodTicks must be a positive integer`,
      );
    }
    const totalPayments = config.totalPayments ?? PERPETUAL;
    if (totalPayments !== PERPETUAL && !isPositiveInt(totalPayments)) {
      throw new Error(
        `stage2: scenario "${scenario.id}" ${label} totalPayments must be -1 or a positive integer`,
      );
    }
    contracts.push(
      createContract({
        from: config.from,
        to: config.to,
        good: config.good,
        quantityPerPeriod: config.quantityPerPeriod,
        pricePerUnit: config.pricePerUnit,
        period: config.periodTicks,
        paymentCount: totalPayments,
        createdAtTick: world.tick,
      }),
    );
  }

  return {
    ...world,
    market,
    enterprises,
    contracts,
    sources,
    policies,
    sinks,
    powerConsumedThisTick: {},
  };
}

/**
 * Один тик этапа 2. Мутирует мир и возвращает его же.
 * Порядок: stepEnterprise (по возрастанию id предприятия), stepContracts,
 * stepMarket, stepSinks.
 */
export function stepStage2(world: Stage2World): Stage2World {
  step(world);

  const orderedEnterprises = [...world.enterprises].sort((a, b) => compareId(a.id, b.id));
  for (const enterprise of orderedEnterprises) {
    const stockBefore = { ...enterprise.stock };
    const sources = world.sources.get(enterprise.id) ?? [];
    stepEnterprise(enterprise, sources);
    world.powerConsumedThisTick[enterprise.id] = consumedPower(enterprise, stockBefore, sources);
  }

  const enterprisesById = new Map(world.enterprises.map((e) => [e.id, e]));
  stepContracts(world.contracts, enterprisesById, world.ledger, world.tick);
  stepMarket(world.market, world.enterprises, world.ledger, world.tick);
  stepSinks(world);

  return world;
}

/** Прогон заданного числа тиков. Возвращает тот же мир. */
export function runStage2(world: Stage2World, ticks: number): Stage2World {
  const count = Math.max(0, Math.floor(ticks));
  for (let index = 0; index < count; index += 1) {
    stepStage2(world);
  }
  return world;
}

/**
 * Мощность, которую фактически получили модули производства за тик.
 * Раздача energy.ts повторяется на копии склада ДО шага предприятия,
 * поэтому топливо не тратится второй раз и склад мира не меняется.
 * Модуль считается потребившим мощность, даже если затем простаивал
 * без входов или без места на складе.
 */
function consumedPower(
  enterprise: Enterprise,
  stockBefore: Readonly<Stock>,
  sources: readonly EnergySource[],
): number {
  const draw = drawPower({ ...stockBefore }, sources);
  const requests: PowerRequest[] = [];
  for (const module of enterprise.modules) {
    if (module.kind !== 'production') continue;
    requests.push({ id: module.id, power: module.powerPerTick });
  }
  const granted = new Set(grantPower(requests, draw.power));
  let consumed = 0;
  for (const request of requests) {
    if (granted.has(request.id)) consumed += request.power;
  }
  return consumed;
}

function compareOrder(left: Order, right: Order): number {
  const byEnterprise = compareId(left.enterpriseId, right.enterpriseId);
  if (byEnterprise !== 0) return byEnterprise;
  const byGood = compareId(left.good, right.good);
  if (byGood !== 0) return byGood;
  const bySide = compareId(left.side, right.side);
  if (bySide !== 0) return bySide;
  return left.quantity - right.quantity;
}

/**
 * Канонический вид динамического состояния этапа 2: тик, seed, rng, балансы,
 * проводки, цены, склады предприятий, заявки и контракты. Сценарий и источники
 * энергии — неизменяемый вход, в хеш не входят.
 */
export function stage2CanonicalState(world: Stage2World): string {
  const ledger = world.ledger;
  const enterprises = [...world.enterprises].sort((a, b) => compareId(a.id, b.id));
  const buyOrders = [...world.market.buyOrders].sort(compareOrder);
  const sellOrders = [...world.market.sellOrders].sort(compareOrder);
  const contracts = [...world.contracts].sort((a, b) => {
    const byFrom = compareId(a.from, b.from);
    if (byFrom !== 0) return byFrom;
    const byTo = compareId(a.to, b.to);
    if (byTo !== 0) return byTo;
    return compareId(a.good, b.good);
  });

  const orderTuple = (order: Order): [string, string, string, number] => [
    order.enterpriseId,
    order.good,
    order.side,
    order.quantity,
  ];

  return JSON.stringify({
    tick: world.tick,
    seed: world.seed,
    rng: world.rng.state,
    balances: accountIds(ledger).map((id) => [id, balance(ledger, id)]),
    postings: ledger.postings,
    rejected: ledger.rejectedPostings,
    prices: [...world.market.prices.entries()]
      .sort(([a], [b]) => compareId(a, b))
      .map(([good, price]) => [good, price]),
    enterprises: enterprises.map((e) => [
      e.id,
      Object.keys(e.stock)
        .sort(compareId)
        .map((good) => [good, e.stock[good]]),
    ]),
    buyOrders: buyOrders.map(orderTuple),
    sellOrders: sellOrders.map(orderTuple),
    contracts: contracts.map((c) => [
      c.from,
      c.to,
      c.good,
      c.quantityPerPeriod,
      c.pricePerUnit,
      c.period,
      c.paymentCount,
      c.nextPaymentTick,
      c.paymentsMade,
      c.consecutiveMisses,
      c.terminated,
    ]),
  });
}

/** Хеш состояния этапа 2: FNV-1a от канонического вида. */
export function stage2StateHash(world: Stage2World): string {
  return fnv1a(stage2CanonicalState(world));
}
