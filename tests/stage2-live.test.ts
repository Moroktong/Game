/**
 * Сценарий stage2-live: живой мир из 50 предприятий с засеянными контрактами
 * и включёнными стоками (спека 1b).
 *
 * Здесь проверяется структура сценария, засев контрактов загрузчиком
 * createStage2World (в том же порядке и с той же семантикой, что действие
 * createContract), отказы валидатора на битых данных и метрика живости §1:
 * 1000 тиков с seed 42, инварианты на каждом тике и пороги по причинам проводок.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { PERPETUAL } from '../src/core/contracts';
import { stockOf } from '../src/core/enterprise';
import { balance, checkInvariant, MINT_ACCOUNT_ID, totalMoney } from '../src/core/ledger';
import type { GoodConfig } from '../src/core/market';
import { stepBots } from '../src/core/policy';
import type { SinkRatesInput } from '../src/core/sinks';
import {
  createStage2World,
  stage2StateHash,
  stepStage2,
  type Stage2AccountConfig,
  type Stage2EnterpriseConfig,
  type Stage2Scenario,
  type Stage2World,
} from '../src/core/stage2';

/** Seed и длина прогона метрики живости §1. */
const LIVE_SEED = 42;
const LIVE_TICKS = 1000;

/**
 * Сценарий stage2-live из файла. Каждый вызов — свежий разбор JSON, поэтому
 * изменитель тестов не может испортить данные другого теста.
 */
function loadLiveScenario(): Stage2Scenario {
  // Рабочий каталог vitest — корень репозитория, как в tests/policy.test.ts.
  return JSON.parse(
    readFileSync(resolve('data/scenarios/stage2-live.json'), 'utf8'),
  ) as Stage2Scenario;
}

/** Контракт с изменяемыми полями: копия для проверок валидатора загрузчика. */
interface MutableContractConfig {
  from: string;
  to: string;
  good: string;
  quantityPerPeriod: number;
  pricePerUnit: number;
  periodTicks: number;
  totalPayments?: number;
}

/** Сценарий с изменяемыми полями: глубокая копия живого сценария. */
interface MutableScenario {
  id: string;
  name: string;
  startEpochDay: number;
  hoursPerDay?: number;
  goods: GoodConfig[];
  accounts: Stage2AccountConfig[];
  enterprises: Stage2EnterpriseConfig[];
  sinks?: SinkRatesInput;
  contracts?: MutableContractConfig[];
}

/** Глубокая копия живого сценария: правки теста не текут в другие тесты. */
function cloneLiveScenario(): MutableScenario {
  return JSON.parse(JSON.stringify(loadLiveScenario())) as MutableScenario;
}

/** Контракт копии по индексу: без ! и без риска уронить тест пустым значением. */
function contractAt(scenario: MutableScenario, index: number): MutableContractConfig {
  const contract = scenario.contracts?.[index];
  if (!contract) {
    throw new Error(`в сценарии нет contracts[${index}]`);
  }
  return contract;
}

/** Итог проверки инвариантов одного тика: нарушение и минимум не-mint баланса. */
interface TickCheck {
  readonly violation: string | null;
  readonly minNonMint: number;
}

/**
 * Инварианты тика: сумма балансов 0 и ни один не-mint счёт не ушёл в минус.
 * expect() внутри цикла не вызывается: возвращаются маркеры для одного expect.
 */
function checkTick(world: Stage2World): TickCheck {
  const ledger = world.ledger;
  const sum = totalMoney(ledger);
  let violation: string | null = null;
  if (!checkInvariant(ledger) || sum !== 0) {
    violation = `сумма балансов ${sum} на тике ${world.tick}`;
  }

  let minNonMint = Number.POSITIVE_INFINITY;
  for (const [id, value] of ledger.balances) {
    if (id === MINT_ACCOUNT_ID) continue;
    if (value < minNonMint) minNonMint = value;
    if (value < 0 && violation === null) {
      violation = `счёт ${id} ушёл в минус (${value}) на тике ${world.tick}`;
    }
  }

  return { violation, minNonMint };
}

/**
 * Минимальный мир для проверки семантики засеянного контракта: добытчик руды
 * на солнечной энергии и покупатель со складом и деньгами на счёте.
 */
function seededContractScenario(): Stage2Scenario {
  return {
    id: 'stage2-live-seeded-contract',
    name: 'Проверка засеянного контракта',
    startEpochDay: 0,
    goods: [{ id: 'ore', basePrice: 100, adjustRateBp: 1000, floor: 50, cap: 1000 }],
    accounts: [
      { id: 'producer-acct', name: 'Счёт добытчика', kind: 'player', balance: 0 },
      { id: 'buyer-acct', name: 'Счёт покупателя', kind: 'player', balance: 10000 },
    ],
    enterprises: [
      {
        id: 'producer',
        accountId: 'producer-acct',
        stock: {},
        modules: [
          {
            kind: 'production',
            id: 'mine',
            inputs: {},
            outputs: { ore: 2 },
            powerPerTick: 1,
          },
        ],
        sources: [{ kind: 'solar', id: 'sun', power: 1 }],
      },
      {
        id: 'buyer',
        accountId: 'buyer-acct',
        stock: {},
        modules: [{ kind: 'storage', id: 'store', limits: { ore: 100 } }],
      },
    ],
    contracts: [
      {
        from: 'producer',
        to: 'buyer',
        good: 'ore',
        quantityPerPeriod: 2,
        pricePerUnit: 100,
        periodTicks: 2,
      },
    ],
  };
}

describe('stage2-live: структура сценария', () => {
  it('50 предприятий: 22 шахты, 15 плавилен, 12 заводов и один внешний потребитель', () => {
    const scenario = loadLiveScenario();

    expect(scenario.enterprises).toHaveLength(50);
    expect(scenario.enterprises.filter((e) => e.id.startsWith('mine-'))).toHaveLength(22);
    expect(scenario.enterprises.filter((e) => e.id.startsWith('smelter-'))).toHaveLength(15);
    expect(scenario.enterprises.filter((e) => e.id.startsWith('factory-'))).toHaveLength(12);

    const other = scenario.enterprises.filter(
      (e) =>
        !e.id.startsWith('mine-') &&
        !e.id.startsWith('smelter-') &&
        !e.id.startsWith('factory-'),
    );
    expect(other).toHaveLength(1);
    expect(other[0].id).toBe('consumer');
  });

  it('счёт потребителя — player с балансом > 0, казна одна, стоки включены', () => {
    const scenario = loadLiveScenario();
    // 51 счёт сценария: казна, 49 счетов предприятий цепочки и счёт потребителя.
    expect(scenario.accounts).toHaveLength(51);

    const consumer = scenario.enterprises.find((e) => e.id === 'consumer');
    if (!consumer) throw new Error('в сценарии нет предприятия consumer');
    const consumerAccount = scenario.accounts.find((a) => a.id === consumer.accountId);
    if (!consumerAccount) throw new Error('в сценарии нет счёта потребителя');

    expect(consumerAccount.kind).toBe('player');
    expect(consumerAccount.balance).toBeGreaterThan(0);

    expect(scenario.accounts.filter((a) => a.kind === 'treasury')).toHaveLength(1);

    expect(scenario.sinks).toBeDefined();
    expect(scenario.sinks?.taxRateBp ?? 0).toBeGreaterThan(0);
    expect(scenario.sinks?.upkeepPerTick ?? 0).toBeGreaterThan(0);
    expect(scenario.sinks?.energyPricePerUnit ?? 0).toBeGreaterThan(0);
  });

  it('contracts — непустой массив из 50 договоров между известными предприятиями', () => {
    const scenario = loadLiveScenario();
    const contracts = scenario.contracts;
    expect(Array.isArray(contracts)).toBe(true);
    if (!contracts) throw new Error('в сценарии нет поля contracts');

    expect(contracts).toHaveLength(50);

    const enterpriseIds = new Set(scenario.enterprises.map((e) => e.id));
    const goodIds = new Set(scenario.goods.map((g) => g.id));
    for (const contract of contracts) {
      expect(enterpriseIds.has(contract.from)).toBe(true);
      expect(enterpriseIds.has(contract.to)).toBe(true);
      expect(contract.from).not.toBe(contract.to);
      expect(goodIds.has(contract.good)).toBe(true);
    }
  });
});

describe('stage2-live: создание мира и засев контрактов', () => {
  it('эмиссия сходится, счета не в минусе, контракты засеяны в порядке массива', () => {
    const scenario = loadLiveScenario();
    const world = createStage2World(scenario, LIVE_SEED);

    expect(totalMoney(world.ledger)).toBe(0);
    expect(checkInvariant(world.ledger)).toBe(true);
    expect(world.ledger.accounts.size).toBe(scenario.accounts.length + 1);

    let openingSum = 0;
    for (const account of scenario.accounts) {
      openingSum += account.balance;
      expect(balance(world.ledger, account.id), `счёт ${account.id}`).toBeGreaterThanOrEqual(0);
    }

    // Весь начальный баланс выпущен эмиссией из mint: минус равен их сумме.
    const mintBalance = balance(world.ledger, MINT_ACCOUNT_ID);
    expect(mintBalance).toBeLessThan(0);
    expect(mintBalance).toBe(-openingSum);

    const consumer = scenario.enterprises.find((e) => e.id === 'consumer');
    if (!consumer) throw new Error('в сценарии нет предприятия consumer');
    const consumerConfig = scenario.accounts.find((a) => a.id === consumer.accountId);
    if (!consumerConfig) throw new Error('в сценарии нет счёта потребителя');
    const consumerAccount = world.ledger.accounts.get(consumerConfig.id);
    expect(consumerAccount?.kind).toBe('player');
    expect(balance(world.ledger, consumerConfig.id)).toBe(consumerConfig.balance);
    expect(balance(world.ledger, consumerConfig.id)).toBeGreaterThan(0);

    const configs = scenario.contracts ?? [];
    expect(world.contracts).toHaveLength(configs.length);
    configs.forEach((config, index) => {
      const contract = world.contracts[index];
      expect(contract.from).toBe(config.from);
      expect(contract.to).toBe(config.to);
      expect(contract.good).toBe(config.good);
      expect(contract.quantityPerPeriod).toBe(config.quantityPerPeriod);
      expect(contract.pricePerUnit).toBe(config.pricePerUnit);
      expect(contract.period).toBe(config.periodTicks);
      expect(contract.paymentCount).toBe(config.totalPayments ?? PERPETUAL);
      expect(contract.nextPaymentTick).toBe(config.periodTicks);
      expect(contract.paymentsMade).toBe(0);
      expect(contract.consecutiveMisses).toBe(0);
      expect(contract.terminated).toBe(false);
    });
  });
});

describe('stage2-live: валидация contracts[] в загрузчике', () => {
  it('неизвестный товар отвергается', () => {
    const broken = cloneLiveScenario();
    contractAt(broken, 0).good = 'unobtainium';
    expect(() => createStage2World(broken, LIVE_SEED)).toThrow(/contracts\[0\] unknown good/);
  });

  it('неизвестные from и to отвергаются', () => {
    const unknownFrom = cloneLiveScenario();
    contractAt(unknownFrom, 0).from = 'ghost-mine';
    expect(() => createStage2World(unknownFrom, LIVE_SEED)).toThrow(/from unknown enterprise/);

    const unknownTo = cloneLiveScenario();
    contractAt(unknownTo, 0).to = 'ghost-factory';
    expect(() => createStage2World(unknownTo, LIVE_SEED)).toThrow(/to unknown enterprise/);
  });

  it('поставщик и получатель не могут совпадать', () => {
    const broken = cloneLiveScenario();
    const contract = contractAt(broken, 0);
    contract.to = contract.from;
    expect(() => createStage2World(broken, LIVE_SEED)).toThrow(
      /supplier and recipient are the same enterprise/,
    );
  });

  it('неположительные quantityPerPeriod, pricePerUnit и periodTicks отвергаются', () => {
    const cases: readonly {
      field: 'quantityPerPeriod' | 'pricePerUnit' | 'periodTicks';
      value: number;
    }[] = [
      { field: 'quantityPerPeriod', value: 0 },
      { field: 'quantityPerPeriod', value: -1 },
      { field: 'pricePerUnit', value: 0 },
      { field: 'pricePerUnit', value: -100 },
      { field: 'periodTicks', value: 0 },
      { field: 'periodTicks', value: -3 },
    ];

    for (const item of cases) {
      const broken = cloneLiveScenario();
      contractAt(broken, 0)[item.field] = item.value;
      expect(
        () => createStage2World(broken, LIVE_SEED),
        `${item.field}=${item.value}`,
      ).toThrow(new RegExp(`${item.field} must be a positive integer`));
    }
  });

  it('totalPayments: 0 отвергается', () => {
    const broken = cloneLiveScenario();
    contractAt(broken, 0).totalPayments = 0;
    expect(() => createStage2World(broken, LIVE_SEED)).toThrow(
      /totalPayments must be -1 or a positive integer/,
    );
  });

  it('без поля contracts мир создаётся без контрактов (обратная совместимость)', () => {
    const withoutContracts = cloneLiveScenario();
    delete withoutContracts.contracts;

    const world = createStage2World(withoutContracts, LIVE_SEED);
    expect(world.contracts).toHaveLength(0);
    expect(totalMoney(world.ledger)).toBe(0);
  });

  it('срочный контракт сценария засевается со своим paymentCount', () => {
    const tuned = cloneLiveScenario();
    tuned.contracts = [{ ...contractAt(tuned, 0), totalPayments: 1 }];

    const world = createStage2World(tuned, LIVE_SEED);
    expect(world.contracts).toHaveLength(1);
    expect(world.contracts[0].paymentCount).toBe(1);
  });
});

describe('stage2-live: семантика засеянного контракта', () => {
  it('контракт платит через период после создания и остаётся бессрочным', () => {
    const world = createStage2World(seededContractScenario(), LIVE_SEED);
    const producer = world.enterprises.find((enterprise) => enterprise.id === 'producer');
    const buyer = world.enterprises.find((enterprise) => enterprise.id === 'buyer');
    if (!producer || !buyer) {
      throw new Error('в мире нет предприятий producer и buyer');
    }

    const contract = world.contracts[0];
    expect(contract.paymentCount).toBe(PERPETUAL);
    expect(contract.nextPaymentTick).toBe(2);

    const buyerStart = balance(world.ledger, 'buyer-acct');
    const sellerStart = balance(world.ledger, 'producer-acct');
    expect(buyerStart).toBe(10000);
    expect(sellerStart).toBe(0);

    // Тик 1: период ещё не наступил — контракт не платит, добытчик копит руду.
    stepStage2(world);
    expect(world.tick).toBe(1);
    expect(world.ledger.byReason.contract_pay).toBe(0);
    expect(balance(world.ledger, 'buyer-acct')).toBe(buyerStart);
    expect(balance(world.ledger, 'producer-acct')).toBe(sellerStart);
    expect(stockOf(producer, 'ore')).toBe(2);

    // Тик 2: период наступил — 2 руды по 100, товар и деньги перешли разом.
    stepStage2(world);
    expect(world.tick).toBe(2);
    expect(world.ledger.byReason.contract_pay).toBe(1);
    expect(balance(world.ledger, 'buyer-acct')).toBe(buyerStart - 2 * 100);
    expect(balance(world.ledger, 'producer-acct')).toBe(sellerStart + 2 * 100);
    expect(stockOf(producer, 'ore')).toBe(2);
    expect(stockOf(buyer, 'ore')).toBe(2);
    expect(contract.paymentsMade).toBe(1);
    expect(contract.paymentCount).toBe(PERPETUAL);
    expect(contract.terminated).toBe(false);
    expect(totalMoney(world.ledger)).toBe(0);
    expect(checkInvariant(world.ledger)).toBe(true);
  });
});

describe('stage2-live: живость мира (метрика §1 спеки 1b)', () => {
  it(
    'мир stage2-live на 1000 тиков с seed 42 держит инварианты и пороги живости',
    () => {
      const worldA = createStage2World(loadLiveScenario(), LIVE_SEED);
      const worldB = createStage2World(loadLiveScenario(), LIVE_SEED);
      const worlds = [worldA, worldB];

      let brokenTick: number | null = null;
      let brokenReason: string | null = null;
      let minNonMintAtAnyTick = Number.POSITIVE_INFINITY;

      for (let tick = 1; tick <= LIVE_TICKS; tick += 1) {
        for (const world of worlds) {
          stepBots(world);
          stepStage2(world);

          const check = checkTick(world);
          if (check.minNonMint < minNonMintAtAnyTick) minNonMintAtAnyTick = check.minNonMint;
          if (check.violation !== null) {
            brokenTick = tick;
            brokenReason = check.violation;
            break;
          }
        }
        if (brokenTick !== null) break;
      }

      // Один expect на весь прогон: проверены все 1000 тиков обоих миров.
      expect(brokenReason).toBeNull();
      expect(brokenTick).toBeNull();
      expect(minNonMintAtAnyTick).toBeGreaterThanOrEqual(0);

      expect(worldA.tick).toBe(LIVE_TICKS);
      expect(worldB.tick).toBe(LIVE_TICKS);

      // Метрика §1: рынок, контракты и стоки действительно работают.
      const byReason = worldA.ledger.byReason;
      expect(byReason.market_pay).toBeGreaterThanOrEqual(200);
      expect(byReason.contract_pay).toBeGreaterThanOrEqual(50);
      expect(byReason.tax).toBeGreaterThanOrEqual(1);
      expect(byReason.upkeep).toBeGreaterThanOrEqual(1);
      expect(byReason.energy_pay).toBeGreaterThanOrEqual(1);
      expect(worldA.ledger.rejectedPostings).toBe(0);

      // Хотя бы один контракт расторгнут, и расторгнут именно пропусками платежей.
      const terminated = worldA.contracts.filter((contract) => contract.terminated);
      expect(terminated.length).toBeGreaterThanOrEqual(1);
      const terminatedByMisses = terminated.filter(
        (contract) => contract.consecutiveMisses >= contract.maxConsecutiveMisses,
      );
      expect(terminatedByMisses.length).toBeGreaterThanOrEqual(1);

      // Детерминизм: один seed дважды → одинаковый stage2StateHash.
      expect(stage2StateHash(worldA)).toBe(stage2StateHash(worldB));
      // Антивакуумность: за 1000 тиков состояние ушло от свежего мира.
      expect(stage2StateHash(worldA)).not.toBe(
        stage2StateHash(createStage2World(loadLiveScenario(), LIVE_SEED)),
      );
    },
    300_000,
  );
});
