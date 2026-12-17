/**
 * Сборка мира этапа 2: реестры (рынок, предприятия, контракты, источники
 * энергии) поверх ядра этапа 1 и один тик в фиксированном порядке.
 *
 * Шаг — это упорядоченный реестр систем (ядро механик, src/core/systems.ts).
 * Порядок реестра по умолчанию намеренный и постоянный (MECHANICS.md,
 * «Tick order»; legacy/docs/mechanics/stage2-core.md, решение 3):
 *   1. bots        — заявки ботов по политикам (policy.ts, stepBots);
 *   2. world       — world.step: тик +1 и синхронизация книги;
 *   3. enterprises — предприятия производят по своим источникам энергии;
 *   4. contracts   — контракты по своей цене из договора получают товар
 *      раньше открытой торговли;
 *   5. market      — рынки исполняют заявки по цене на начало тика и
 *      пересчитывают цену в конце по заявкам этого тика (действует со
 *      следующего тика);
 *   6. sinks       — экономические стоки (налог, upkeep, energy_pay) в конце тика.
 *
 * Рынков столько же, сколько живых островов (src/core/geography.ts): у
 * сценария без секции islands рынок один — на острове по умолчанию
 * (DEFAULT_ISLAND), и шаг идёт байт в байт как раньше. Остров с kind 'dead' —
 * мёртвая зона: рынка у него нет и счетов на нём не бывает (spec
 * geo-deadzones, D2/D3); он служит только узлом маршрутов. Предприятие торгует
 * только на рынке своего острова; расстояния маршрутов — неизменяемые данные и
 * в шаге не участвуют.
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
import { createMarket, stepMarket, type GoodConfig, type Market, type Order } from './market';
import { createContract, PERPETUAL, stepContracts, type Contract } from './contracts';
import { stepBots, validatePolicy, type BotPolicy, type BotWorld } from './policy';
import { parseSinkRates, stepSinks, type SinkRates, type SinkRatesInput } from './sinks';
import {
  DEFAULT_ISLAND,
  islandAccountId,
  validateAccountIds,
  validateIslandId,
} from './islands';
import {
  validateGeography,
  type Geography,
  type IslandConfig,
  type RouteConfig,
} from './geography';
import { runSystems, validateFlags, type MechanicsSystem } from './systems';
import {
  createOwnership,
  FULL_CAPITAL_BP,
  hasHoldings,
  issueShares,
  ownershipCanonical,
  type Ownership,
} from './ownership';
import { createShareMarketSystem, type ShareMarketConfig } from './shares';
import { createDeposit, type Deposit, type DepositConfig } from './deposits';
import {
  shipsSystem,
  validateFreight,
  type FreightConfig,
  type FreightContract,
} from './freight';
import { parsePlanet, planetCanonical, type Planet, type PlanetConfig } from './planet';
import { parseTechs, techsCanonical, type TechConfig, type TechsState } from './tech';

/** Начальный счёт сценария: открывается эмиссией из mint. */
export interface Stage2AccountConfig {
  readonly id: string;
  readonly name: string;
  readonly kind: AccountKind;
  /** Начальный баланс в сотых долях кредита (эмиссия). */
  readonly balance: number;
  /**
   * Остров счёта (пространство имён id, src/core/islands.ts).
   * Не задано или пустая строка — id счёта остаётся как есть.
   */
  readonly island?: string;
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

/** Доля из сценария: держатель, компания и размер доли в базисных пунктах. */
export interface OwnershipRow {
  readonly holder: string;
  readonly company: string;
  readonly bp: number;
}

/** Месторождение из сценария: поля как у DepositConfig (src/core/deposits.ts). */
export type Stage2DepositConfig = DepositConfig;

/** Данные сценария этапа 2: ядро плюс товары, счета, предприятия и договоры. */
export interface Stage2Scenario extends CoreScenario {
  readonly goods: readonly GoodConfig[];
  readonly accounts: readonly Stage2AccountConfig[];
  readonly enterprises: readonly Stage2EnterpriseConfig[];
  /** Договоры, засеваемые при создании мира; не задано — контрактов нет. */
  readonly contracts?: readonly Stage2ContractConfig[];
  /**
   * Месторождения островов (spec geo-frontier): остров, товар, начальная и
   * минимальная отдача, шаг падения. Не задано — месторождений нет и шаг
   * идёт байт в байт как раньше.
   */
  readonly deposits?: readonly Stage2DepositConfig[];
  /** Ставки экономических стоков; не задано — стоки выключены. */
  readonly sinks?: SinkRatesInput;
  /**
   * Флаги механик (закрытый набор KNOWN_FLAGS, по умолчанию все выключены).
   * Не задано — пустой набор.
   */
  readonly flags?: Record<string, boolean>;
  /** Доли предприятий-держателей; не задано — реестр пуст. */
  readonly ownership?: readonly OwnershipRow[];
  /**
   * Острова сценария (spec geo-skeleton): секция задана — мир островной,
   * у каждого острова свой рынок и свои цены. Не задано — один рынок на
   * острове по умолчанию (DEFAULT_ISLAND), поведение как раньше.
   */
  readonly islands?: readonly IslandConfig[];
  /** Маршруты между островами (данные); без секции islands — ошибка валидации. */
  readonly routes?: readonly RouteConfig[];
  /**
   * Рынок долей (spec/share-market): инвесторы, окно прибыли, интервал, лот и
   * компании. Не задано — системы «shares» в реестре мира нет и шаг не меняется.
   */
  readonly shareMarket?: ShareMarketConfig;
  /**
   * Грузоперевозки (spec geo-freight): ставка фрахта за тик пути и засеянные
   * контракты доставки. Не задано — реестра доставки нет, системы «ships» в
   * реестре мира нет и шаг идёт байт в байт как раньше.
   */
  readonly freight?: FreightConfig;
  /**
   * Планета (spec planet-anchor): премия и ставки по товарам. Не задано —
   * планеты в мире нет (world.planet === null), планетных действий и ключа
   * `planet` в каноническом состоянии нет, шаг идёт байт в байт как раньше.
   */
  readonly planet?: PlanetConfig;
  /**
   * Технологии (spec tech-ladder, D1): лестница технологий планеты в порядке
   * открытия (пороги строго растут). Не задано — реестра технологий в мире
   * нет (world.techs === undefined), действий tech_buy и ключа `techs` в
   * каноническом состоянии нет, и шаг идёт байт в байт как раньше. Секция
   * techs без секции planet — ошибка валидации (D2). Необязательное поле
   * `slotPrice` (spec licences, D1) включает ёмкость и лицензии технологии;
   * без него технология лицензировать нельзя (capacity_disabled).
   */
  readonly techs?: readonly TechConfig[];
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
   * Реестр долей. В каноническое состояние входит только при наличии записей.
   */
  readonly ownership: Ownership;
  /**
   * География мира (острова и маршруты); null — сценарий без секции islands.
   * Временное поле: в каноническое состояние (stage2CanonicalState) не входит,
   * но включает островную форму канонических кортежей цен и заявок.
   */
  readonly geography: Geography | null;
  /**
   * Месторождения мира, отсортированные по (остров, товар); без секции
   * deposits — пустой массив. В каноническое состояние входит условным ключом
   * `deposits` только при наличии хотя бы одного месторождения.
   */
  readonly deposits: readonly Deposit[];
  /**
   * Мощность, потреблённая предприятиями за текущий тик (id предприятия → мощность).
   * Временное поле: в каноническое состояние (stage2CanonicalState) не входит.
   */
  powerConsumedThisTick: Record<string, number>;
  /**
   * Флаги сценария (закрытый набор KNOWN_FLAGS).
   * Временное поле: в каноническое состояние (stage2CanonicalState) не входит.
   */
  flags?: Record<string, boolean>;
  /**
   * Реестр систем шага; не задан — реестр по умолчанию.
   * Временное поле: в каноническое состояние (stage2CanonicalState) не входит.
   */
  systems?: readonly MechanicsSystem[];
  /**
   * Контракты доставки (spec geo-freight) в порядке объявления; не задано —
   * секции freight в сценарии нет. В каноническое состояние входит условным
   * ключом `freight` только при наличии секции (даже если массив пуст).
   */
  readonly freight?: FreightContract[];
  /**
   * Позиции кораблей: id предприятия-корабля → id острова, где он сейчас.
   * Заполняется при создании мира домашними островами кораблей и меняется
   * только прибытием доставки. Не задано — секции freight в сценарии нет.
   */
  readonly shipPositions?: Map<string, string>;
  /**
   * Секция freight сценария как есть: ставка фрахта нужна системе «ships».
   * Временное поле: в каноническое состояние (stage2CanonicalState) не входит.
   */
  readonly freightConfig?: FreightConfig;
  /**
   * Планета (spec planet-anchor): особый контрагент вне реестра предприятий,
   * без счёта и без острова; null — секции planet в сценарии нет. В
   * каноническое состояние входит условным ключом `planet` после
   * `shipPositions` и только при наличии планеты.
   */
  readonly planet: Planet | null;
  /**
   * Реестр технологий (spec tech-ladder): лестница планеты, счётчики покупок
   * и владельцы. Не задано — секции techs в сценарии нет. Временное поле:
   * само в каноническое состояние не входит — туда входит производный вид
   * (techsCanonical) условным ключом `techs` после `planet`; конфигурация
   * технологий в хеш не входит.
   */
  readonly techs?: TechsState;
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
  const flags = validateFlags(scenario.flags ?? {});

  // География (spec geo-skeleton): секция islands делает мир островным.
  // Нет ни islands, ни routes — географии нет, рынок один на DEFAULT_ISLAND.
  const geography =
    scenario.islands !== undefined || scenario.routes !== undefined
      ? validateGeography(scenario.islands, scenario.routes)
      : null;
  const declaredIslands = new Set<string>(
    (geography?.islands ?? []).map((island) => island.id),
  );
  // Мёртвые зоны (spec geo-deadzones, D1): остров с kind 'dead' — пустое место
  // без рынка и без счетов; читается только здесь, при создании мира.
  const deadIslands = new Set<string>(
    (geography?.islands ?? [])
      .filter((island) => island.kind === 'dead')
      .map((island) => island.id),
  );

  openAccount(world.ledger, { id: MINT_ACCOUNT_ID, name: 'Эмиссия', kind: 'mint' });

  // Пространство имён счетов: id острова (если задан) становится префиксом
  // итогового id; ссылки на счёт в сценарии адресуют исходный (сырой) id.
  const seenAccounts = new Set<string>();
  const effectiveAccountIds: string[] = [];
  const accountIdByRaw = new Map<string, string>();
  const islandByRawAccount = new Map<string, string>();
  for (const account of scenario.accounts) {
    if (account.id === MINT_ACCOUNT_ID) {
      throw new Error(`stage2: счёт "${MINT_ACCOUNT_ID}" открывается автоматически`);
    }
    if (seenAccounts.has(account.id)) {
      throw new Error(`stage2: счёт "${account.id}" объявлен в сценарии дважды`);
    }
    seenAccounts.add(account.id);

    const island = account.island ?? DEFAULT_ISLAND;
    if (island !== DEFAULT_ISLAND) {
      validateIslandId(island);
    }
    // В островном мире каждый счёт обязан стоять на объявленном острове:
    // иначе его предприятию негде торговать.
    if (geography !== null && !declaredIslands.has(island)) {
      throw new Error(
        `stage2: сценарий "${scenario.id}" счёт "${account.id}" не указывает остров из секции islands ("${island}")`,
      );
    }
    // На мёртвом острове счёт стоять не может: у него нет рынка (D3).
    if (geography !== null && deadIslands.has(island)) {
      throw new Error(
        `stage2: сценарий "${scenario.id}" счёт "${account.id}" не может находиться на мёртвом острове "${island}"`,
      );
    }
    islandByRawAccount.set(account.id, island);
    const effectiveId = islandAccountId(island, account.id);
    accountIdByRaw.set(account.id, effectiveId);
    effectiveAccountIds.push(effectiveId);
  }
  validateAccountIds(effectiveAccountIds);

  for (const account of scenario.accounts) {
    const effectiveId = accountIdByRaw.get(account.id) as string;
    openAccount(
      world.ledger,
      { id: effectiveId, name: account.name, kind: account.kind },
      account.balance,
    );
  }

  // Один рынок на живой остров: у сценария без островов — единственный рынок на
  // DEFAULT_ISLAND; у островного — по рынку на каждый объявленный остров, кроме
  // мёртвых зон (kind 'dead': рынка нет, D2; острова geography отсортированы по
  // id). Товары и границы цен пока одни и те же для всех островов.
  const marketConfig = { goods: scenario.goods };
  const markets = new Map<string, Market>();
  if (geography === null) {
    markets.set(DEFAULT_ISLAND, createMarket(marketConfig));
  } else {
    for (const island of geography.islands) {
      if (deadIslands.has(island.id)) continue;
      markets.set(island.id, createMarket(marketConfig));
    }
  }
  const sources = new Map<string, readonly EnergySource[]>();
  const enterprises: Enterprise[] = [];
  const seenEnterprises = new Set<string>();
  const policies = new Map<string, BotPolicy>();

  // Собираем id товаров для валидации политик
  const goodIds = new Set<string>();
  for (const good of scenario.goods) {
    goodIds.add(good.id);
  }

  // id технологий для валидации хука лицензий (spec licences, D6): хук может
  // ссылаться только на технологии лестницы сценария.
  const techIds = new Set<string>();
  for (const tech of scenario.techs ?? []) {
    techIds.add(tech.id);
  }

  for (const config of scenario.enterprises) {
    if (seenEnterprises.has(config.id)) {
      throw new Error(`stage2: предприятие "${config.id}" объявлено в сценарии дважды`);
    }
    seenEnterprises.add(config.id);
    // Ссылка на счёт задаётся сырым id сценария и переводится в id книги.
    const accountId = accountIdByRaw.get(config.accountId);
    if (accountId === undefined || !world.ledger.accounts.has(accountId)) {
      throw new Error(
        `stage2: у предприятия "${config.id}" нет счёта "${config.accountId}"`,
      );
    }
    // Остров предприятия — остров его счёта: на нём же оно торгует (GEO-04).
    const island = islandByRawAccount.get(config.accountId) ?? DEFAULT_ISLAND;
    enterprises.push(
      createEnterprise({
        id: config.id,
        accountId,
        island,
        stock: config.stock,
        modules: config.modules,
      }),
    );
    sources.set(config.id, (config.sources ?? []).slice());

    // Валидируем и сохраняем политику, если есть
    if (config.policy) {
      validatePolicy(config.id, config.policy, goodIds, techIds);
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

  // Месторождения (spec geo-frontier): остров и товар объявлены, отдача — целые
  // числа, пара (остров, товар) единственная. Проверка идёт после контрактов и
  // до реестра долей; мир хранит месторождения по (остров, товар).
  const deposits: Deposit[] = [];
  const depositConfigs = scenario.deposits ?? [];
  const seenDeposits = new Set<string>();
  for (let index = 0; index < depositConfigs.length; index += 1) {
    const config = depositConfigs[index];
    const label = `deposits[${index}]`;
    if (!declaredIslands.has(config.island)) {
      throw new Error(
        `stage2: scenario "${scenario.id}" ${label} unknown island "${config.island}"`,
      );
    }
    if (!goodIds.has(config.good)) {
      throw new Error(`stage2: scenario "${scenario.id}" ${label} unknown good "${config.good}"`);
    }
    if (!isPositiveInt(config.initialYield)) {
      throw new Error(
        `stage2: scenario "${scenario.id}" ${label} initialYield must be a positive integer`,
      );
    }
    if (!Number.isInteger(config.floorYield) || config.floorYield < 0) {
      throw new Error(
        `stage2: scenario "${scenario.id}" ${label} floorYield must be a non-negative integer`,
      );
    }
    if (!isPositiveInt(config.decayStepUnits)) {
      throw new Error(
        `stage2: scenario "${scenario.id}" ${label} decayStepUnits must be a positive integer`,
      );
    }
    if (config.floorYield > config.initialYield) {
      throw new Error(
        `stage2: scenario "${scenario.id}" ${label} floorYield (${config.floorYield}) exceeds initialYield (${config.initialYield})`,
      );
    }
    const key = `${config.island}|${config.good}`;
    if (seenDeposits.has(key)) {
      throw new Error(
        `stage2: scenario "${scenario.id}" ${label} duplicate deposit for island "${config.island}" good "${config.good}"`,
      );
    }
    seenDeposits.add(key);
    deposits.push(
      createDeposit({
        island: config.island,
        good: config.good,
        initialYield: config.initialYield,
        floorYield: config.floorYield,
        decayStepUnits: config.decayStepUnits,
      }),
    );
  }
  deposits.sort((a, b) => {
    const byIsland = compareId(a.island, b.island);
    if (byIsland !== 0) return byIsland;
    return compareId(a.good, b.good);
  });

  // Реестр долей: держатель и компания — объявленные предприятия;
  // issueShares отсеивает нецелые и неположительные bp, самовладение и перебор капитала.
  const ownership = createOwnership();
  const ownershipRows = scenario.ownership ?? [];
  for (let index = 0; index < ownershipRows.length; index += 1) {
    const row = ownershipRows[index];
    const label = `ownership[${index}]`;
    if (!seenEnterprises.has(row.holder)) {
      throw new Error(
        `stage2: сценарий "${scenario.id}" ${label}: держатель "${row.holder}" не объявлен среди предприятий`,
      );
    }
    if (!seenEnterprises.has(row.company)) {
      throw new Error(
        `stage2: сценарий "${scenario.id}" ${label}: компания "${row.company}" не объявлена среди предприятий`,
      );
    }
    if (!issueShares(ownership, row.holder, row.company, row.bp)) {
      throw new Error(
        `stage2: сценарий "${scenario.id}" ${label}: не удалось разместить ${row.bp} bp компании "${row.company}" за "${row.holder}"`,
      );
    }
  }

  // Рынок долей необязателен: без секции shareMarket реестр систем остаётся
  // постоянным (шесть систем по умолчанию), с секцией в конец реестра
  // добавляется ровно одна система «shares».
  if (scenario.shareMarket !== undefined) {
    validateShareMarket(scenario.id, scenario.shareMarket, seenEnterprises);
  }
  const shareSystem = scenario.shareMarket
    ? createShareMarketSystem(scenario.shareMarket)
    : undefined;

  // Грузоперевозки необязательны (spec geo-freight): без секции freight
  // реестра доставки нет, системы «ships» в реестре мира нет и шаг идёт байт
  // в байт как раньше. С секцией — контракты доставки, позиции кораблей
  // (домашний остров каждого предприятия с модулем ship) и система «ships»
  // в конце реестра.
  const freight =
    scenario.freight === undefined
      ? undefined
      : validateFreight(scenario.id, scenario.freight, enterprises, goodIds, geography);
  const shipPositions = freight === undefined ? undefined : createShipPositions(enterprises);

  // Планета (spec planet-anchor): необязательная секция. Нет секции — планеты
  // в мире нет (planet === null), планетных действий и ключа `planet` в
  // каноническом состоянии нет, и шаг идёт байт в байт как раньше. Секция есть —
  // разбор и проверка в planet.ts, ставки по товарам — там же.
  const planet =
    scenario.planet === undefined
      ? null
      : parsePlanet(scenario.id, scenario.planet, scenario.goods);

  // Технологии (spec tech-ladder, D1/D2): необязательная секция. Секция без
  // планеты — ошибка: технологии открывает развитие планеты (PLN-04), без неё
  // totalReceived всегда 0 и лестница бессмысленна. Нет секции — реестра
  // технологий в мире нет (techs === undefined), действий tech_buy и ключа
  // `techs` в каноническом состоянии нет, и шаг идёт байт в байт как раньше.
  if (scenario.techs !== undefined && scenario.planet === undefined) {
    throw new Error(`stage2: сценарий "${scenario.id}" содержит секцию techs без секции planet`);
  }
  const techs = scenario.techs === undefined ? undefined : parseTechs(scenario.id, scenario.techs);

  let systems: readonly MechanicsSystem[] = shareSystem
    ? [...DEFAULT_SYSTEMS, shareSystem]
    : DEFAULT_SYSTEMS;
  if (freight !== undefined) {
    systems = [...systems, shipsSystem];
  }

  return {
    ...world,
    markets,
    geography,
    enterprises,
    contracts,
    ownership,
    sources,
    policies,
    sinks,
    deposits,
    powerConsumedThisTick: {},
    flags,
    freight,
    shipPositions,
    freightConfig: scenario.freight,
    planet,
    // Реестр технологий есть в мире только при секции techs сценария.
    ...(techs === undefined ? {} : { techs }),
    systems,
  };
}

/**
 * Позиции кораблей на старте: каждое предприятие с модулем ship стоит на своём
 * домашнем острове (Enterprise.island не меняется никогда — GEO-04).
 */
function createShipPositions(enterprises: readonly Enterprise[]): Map<string, string> {
  const positions = new Map<string, string>();
  for (const enterprise of enterprises) {
    if (enterprise.modules.some((module) => module.kind === 'ship')) {
      positions.set(enterprise.id, enterprise.island);
    }
  }
  return positions;
}

/**
 * Проверяет секцию shareMarket сценария. Бросает Error с сообщением
 * `stage2: сценарий "…" shareMarket…` при нарушении любого условия:
 * - investors: непустой список уникальных id предприятий;
 * - companies: непустой список компаний с уникальными id предприятий;
 * - windowTicks и intervalTicks: целые > 0;
 * - lotBp: целое > 0 и ≤ полного капитала (FULL_CAPITAL_BP);
 * - по компании: baseValuationCents ≥ 0, profitMultipleBp ≥ 0, floor ≥ 1,
 *   cap ≥ floor и baseValuationCents в границах [floor, cap].
 * Границы товара проверяются так же, как в createMarket (market.ts).
 */
function validateShareMarket(
  scenarioId: string,
  config: ShareMarketConfig,
  seenEnterprises: ReadonlySet<string>,
): void {
  const prefix = `stage2: сценарий "${scenarioId}" shareMarket`;

  if (!Array.isArray(config.investors) || config.investors.length === 0) {
    throw new Error(`${prefix}: investors должен быть непустым списком предприятий`);
  }
  const seenInvestors = new Set<string>();
  for (const investor of config.investors) {
    if (!seenEnterprises.has(investor)) {
      throw new Error(`${prefix}: инвестор "${investor}" не объявлен среди предприятий`);
    }
    if (seenInvestors.has(investor)) {
      throw new Error(`${prefix}: инвестор "${investor}" указан дважды`);
    }
    seenInvestors.add(investor);
  }

  if (!isPositiveInt(config.windowTicks)) {
    throw new Error(`${prefix}: windowTicks должно быть целым положительным`);
  }
  if (!isPositiveInt(config.intervalTicks)) {
    throw new Error(`${prefix}: intervalTicks должно быть целым положительным`);
  }
  if (!isPositiveInt(config.lotBp)) {
    throw new Error(`${prefix}: lotBp должно быть целым положительным`);
  }
  if (config.lotBp > FULL_CAPITAL_BP) {
    throw new Error(
      `${prefix}: lotBp (${config.lotBp}) больше полного капитала ${FULL_CAPITAL_BP} bp`,
    );
  }

  if (!Array.isArray(config.companies) || config.companies.length === 0) {
    throw new Error(`${prefix}: companies должен быть непустым списком компаний`);
  }
  const seenCompanies = new Set<string>();
  for (const company of config.companies) {
    const label = `компания "${company.company}"`;
    if (!seenEnterprises.has(company.company)) {
      throw new Error(`${prefix}: ${label} не объявлена среди предприятий`);
    }
    if (seenCompanies.has(company.company)) {
      throw new Error(`${prefix}: ${label} указана дважды`);
    }
    seenCompanies.add(company.company);

    if (!Number.isInteger(company.baseValuationCents) || company.baseValuationCents < 0) {
      throw new Error(
        `${prefix}: у компании "${company.company}" baseValuationCents должно быть целым неотрицательным`,
      );
    }
    if (!Number.isInteger(company.profitMultipleBp) || company.profitMultipleBp < 0) {
      throw new Error(
        `${prefix}: у компании "${company.company}" profitMultipleBp должно быть целым неотрицательным`,
      );
    }
    if (!Number.isInteger(company.floor) || company.floor < 1) {
      throw new Error(
        `${prefix}: у компании "${company.company}" floor должно быть целым ≥ 1`,
      );
    }
    if (!Number.isInteger(company.cap)) {
      throw new Error(`${prefix}: у компании "${company.company}" cap должно быть целым`);
    }
    if (company.cap < company.floor) {
      throw new Error(
        `${prefix}: у компании "${company.company}" floor (${company.floor}) > cap (${company.cap})`,
      );
    }
    if (company.baseValuationCents < company.floor || company.baseValuationCents > company.cap) {
      throw new Error(
        `${prefix}: у компании "${company.company}" baseValuationCents (${company.baseValuationCents}) вне границ [${company.floor}, ${company.cap}]`,
      );
    }
  }
}

/**
 * Реестр систем по умолчанию — постоянный API: состав и порядок не меняются.
 * 1. bots        — заявки ботов (per-enterprise decide/apply, policy.ts);
 * 2. world       — world.step: тик +1 и книга получает актуальный номер;
 * 3. enterprises — производство по источникам энергии (по возрастанию id);
 * 4. contracts   — расчёт по контрактам;
 * 5. market      — исполнение заявок и пересчёт цены;
 * 6. sinks       — стоки в конце тика.
 * Все шесть — LegacySystem: они мутируют мир напрямую, как и раньше.
 */
const DEFAULT_SYSTEMS: readonly MechanicsSystem[] = [
  {
    id: 'bots',
    step: (world) => {
      stepBots(world);
    },
  },
  {
    id: 'world',
    step: (world) => {
      step(world);
    },
  },
  {
    id: 'enterprises',
    step: (world) => {
      stepEnterprises(world);
    },
  },
  {
    id: 'contracts',
    step: (world) => {
      const enterprisesById = new Map(world.enterprises.map((e) => [e.id, e]));
      stepContracts(world.contracts, enterprisesById, world.ledger, world.tick);
    },
  },
  {
    id: 'market',
    step: (world) => {
      stepMarkets(world);
    },
  },
  {
    id: 'sinks',
    step: (world) => {
      stepSinks(world);
    },
  },
];

/**
 * Система «market»: каждый рынок исполняет заявки предприятий своего острова.
 * Рынки обходятся по возрастанию id острова (compareId), предприятия острова —
 * в порядке мира. У мира без островов рынок один (DEFAULT_ISLAND) и в него
 * попадают все предприятия, то есть шаг идёт байт в байт как раньше.
 */
function stepMarkets(world: Stage2World): void {
  const islands = [...world.markets.keys()].sort(compareId);
  for (const island of islands) {
    const market = world.markets.get(island);
    if (market === undefined) continue;
    const islandEnterprises = world.enterprises.filter(
      (enterprise) => enterprise.island === island,
    );
    stepMarket(market, islandEnterprises, world.ledger, world.tick);
  }
}

/**
 * Система «enterprises»: предприятия по возрастанию id производят по своим
 * источникам энергии; считается мощность, потреблённая за тик. Каждому
 * предприятию передаются месторождения его острова (общие для всех предприятий
 * острова: остаток отдачи тратится в порядке возрастания id предприятий, затем
 * id модулей — это и есть порядок обхода ниже).
 */
function stepEnterprises(world: Stage2World): void {
  const orderedEnterprises = [...world.enterprises].sort((a, b) => compareId(a.id, b.id));
  const depositsByIsland = new Map<string, Deposit[]>();
  for (const deposit of world.deposits) {
    const list = depositsByIsland.get(deposit.island);
    if (list === undefined) {
      depositsByIsland.set(deposit.island, [deposit]);
    } else {
      list.push(deposit);
    }
  }
  for (const enterprise of orderedEnterprises) {
    const stockBefore = { ...enterprise.stock };
    const sources = world.sources.get(enterprise.id) ?? [];
    stepEnterprise(enterprise, sources, depositsByIsland.get(enterprise.island) ?? []);
    world.powerConsumedThisTick[enterprise.id] = consumedPower(enterprise, stockBefore, sources);
  }
}

/**
 * Один тик этапа 2: системы из реестра мира (по умолчанию DEFAULT_SYSTEMS)
 * выполняются по порядку. Мутирует мир и возвращает его же.
 */
export function stepStage2(world: Stage2World): Stage2World {
  runSystems(world, world.systems ?? DEFAULT_SYSTEMS);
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
 * проводки, цены, склады предприятий, заявки и контракты. Условные ключи идут
 * после contracts и только когда не пусты: сначала реестр месторождений
 * `deposits` (spec geo-frontier), затем реестр долей `ownership`. После них —
 * условные ключи грузоперевозок (spec geo-freight): `freight` и `shipPositions`,
 * оба есть ровно тогда, когда в сценарии есть секция freight. Затем идёт
 * условный ключ планеты `planet` (spec planet-anchor): он есть ровно тогда,
 * когда в сценарии есть секция planet, и стоит после `shipPositions`. Последним
 * идёт условный ключ технологий `techs` (spec tech-ladder): он есть ровно
 * тогда, когда в сценарии есть секция techs, и стоит после `planet`. Сценарий,
 * источники энергии и география — неизменяемый вход, в хеш не входят.
 *
 * Форма цен и заявок зависит от мира: без островов — `[good, price]` и
 * `[enterpriseId, good, side, quantity]` байт в байт как раньше; в островном
 * мире — `[island, good, price]` и `[island, enterpriseId, good, side, quantity]`.
 * Порядок ключей постоянный.
 */
export function stage2CanonicalState(world: Stage2World): string {
  const ledger = world.ledger;
  const enterprises = [...world.enterprises].sort((a, b) => compareId(a.id, b.id));
  const markets = [...world.markets.entries()].sort(([a], [b]) => compareId(a, b));
  const islandsMode = world.geography !== null;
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
  const islandOrderTuple = (
    island: string,
    order: Order,
  ): [string, string, string, string, number] => [
    island,
    order.enterpriseId,
    order.good,
    order.side,
    order.quantity,
  ];

  // Рынки уже отсортированы по id острова, товары и заявки внутри рынка —
  // по своим правилам; конкатенация даёт порядок (остров, ключ внутри).
  const prices: unknown[] = [];
  const buyOrders: unknown[] = [];
  const sellOrders: unknown[] = [];
  for (const [island, market] of markets) {
    const sortedPrices = [...market.prices.entries()].sort(([a], [b]) => compareId(a, b));
    for (const [good, price] of sortedPrices) {
      prices.push(islandsMode ? [island, good, price] : [good, price]);
    }
    for (const order of [...market.buyOrders].sort(compareOrder)) {
      buyOrders.push(islandsMode ? islandOrderTuple(island, order) : orderTuple(order));
    }
    for (const order of [...market.sellOrders].sort(compareOrder)) {
      sellOrders.push(islandsMode ? islandOrderTuple(island, order) : orderTuple(order));
    }
  }

  const canonical: Record<string, unknown> = {
    tick: world.tick,
    seed: world.seed,
    rng: world.rng.state,
    balances: accountIds(ledger).map((id) => [id, balance(ledger, id)]),
    postings: ledger.postings,
    rejected: ledger.rejectedPostings,
    prices,
    enterprises: enterprises.map((e) => [
      e.id,
      Object.keys(e.stock)
        .sort(compareId)
        .map((good) => [good, e.stock[good]]),
    ]),
    buyOrders,
    sellOrders,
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
  };

  // Реестр месторождений входит в каноническое состояние только при наличии
  // записей: у сценариев без месторождений ключа нет вовсе и хеши не меняются.
  // Ключ стоит после contracts и до ownership — порядок ключей постоянный.
  if (world.deposits.length > 0) {
    const sortedDeposits = [...world.deposits].sort((a, b) => {
      const byIsland = compareId(a.island, b.island);
      if (byIsland !== 0) return byIsland;
      return compareId(a.good, b.good);
    });
    canonical.deposits = sortedDeposits.map((deposit) => [
      deposit.island,
      deposit.good,
      deposit.cumulative,
    ]);
  }

  // Реестр долей входит в каноническое состояние только при наличии записей:
  // у сценариев без долей ключа нет вовсе и хеши не меняются.
  if (hasHoldings(world.ownership)) {
    canonical.ownership = ownershipCanonical(world.ownership);
  }

  // Грузоперевозки (spec geo-freight) входят в каноническое состояние только
  // при наличии секции freight: у сценариев без неё ключей нет вовсе и хеши не
  // меняются. Ключи идут после ownership в постоянном порядке: сначала реестр
  // контрактов доставки в порядке массива, затем позиции кораблей по id.
  if (world.freight !== undefined) {
    canonical.freight = world.freight.map((contract) => [
      contract.id,
      contract.ship,
      contract.from,
      contract.to,
      contract.good,
      contract.quantity,
      contract.pricePerUnit,
      contract.feePerUnit,
      contract.departTick,
      contract.arrivalTick,
      contract.state,
    ]);
    const positions = [...(world.shipPositions ?? new Map<string, string>()).entries()].sort(
      ([a], [b]) => compareId(a, b),
    );
    canonical.shipPositions = positions.map(([ship, island]) => [ship, island]);
  }

  // Планета (spec planet-anchor) входит в каноническое состояние только при
  // наличии планеты в мире: у сценариев без секции planet ключа нет вовсе и
  // хеши не меняются. Ключ идёт после shipPositions; значение — пары
  // [goodId, received] только для товаров с received > 0, по id товара.
  // premiumBp, bidStart и risePerUnit — конфигурация, в хеш не входят.
  if (world.planet !== null) {
    canonical.planet = planetCanonical(world.planet);
  }

  // Технологии (spec tech-ladder, D8) входят в каноническое состояние только
  // при наличии секции techs: у сценариев без неё ключа нет вовсе и хеши не
  // меняются. Ключ идёт последним — после planet; значение — тройки
  // [techId, n, owners] по возрастанию id технологии, владельцы отсортированы.
  // Статус тира не хранится (выводится из планеты), а конфигурация технологии
  // (basePrice, priceFloor, openAtReceived) в хеш не входит.
  if (world.techs !== undefined) {
    canonical.techs = techsCanonical(world.techs);
  }

  return JSON.stringify(canonical);
}

/** Хеш состояния этапа 2: FNV-1a от канонического вида. */
export function stage2StateHash(world: Stage2World): string {
  return fnv1a(stage2CanonicalState(world));
}
