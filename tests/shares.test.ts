/**
 * Рынок долей, срез 1 (src/core/shares.ts, spec/share-market §3.4): оценка
 * компании, операционная прибыль, крупнейший сторонний держатель, правило
 * торговли системы «shares», подключение системы к миру и валидация секции
 * shareMarket.
 *
 * Тесты нетаутологичные: каждый ломается при отключённом правиле — оценка вне
 * границ, вход оценки с причиной trade_buy, чужой держатель в счётчике,
 * сделка не в свой тик, отсутствие стороннего держателя или нехватка лота.
 */
import { describe, expect, it } from 'vitest';

import { balance, post, totalMoney } from '../src/core/ledger';
import { heldShares } from '../src/core/ownership';
import {
  createShareMarketSystem,
  largestOtherHolder,
  operatingProfit,
  shareValuationCents,
  type ShareCompanyConfig,
  type ShareMarketConfig,
} from '../src/core/shares';
import {
  createStage2World,
  type OwnershipRow,
  type Stage2Scenario,
  type Stage2World,
} from '../src/core/stage2';
import { isDecidingSystem, type MechanicsSystem } from '../src/core/systems';

/** Компания теста: база 10000, множитель 5000 bp, границы [1000, 200000]. */
const COMPANY: ShareCompanyConfig = {
  company: 'co',
  baseValuationCents: 10_000,
  profitMultipleBp: 5_000,
  floor: 1_000,
  cap: 200_000,
};

/** Секция shareMarket теста: один инвестор, окно и интервал по 5 тиков, лот 100 bp. */
const SHARE_MARKET: ShareMarketConfig = {
  investors: ['inv'],
  windowTicks: 5,
  intervalTicks: 5,
  lotBp: 100,
  companies: [COMPANY],
};

/** Доли теста: inv 3000 bp, other 4000 bp, other2 1000 bp компании co. */
const BASE_OWNERSHIP: readonly OwnershipRow[] = [
  { holder: 'inv', company: 'co', bp: 3000 },
  { holder: 'other', company: 'co', bp: 4000 },
  { holder: 'other2', company: 'co', bp: 1000 },
];

/** Минимальный сценарий теста: товар ore, четыре счёта и четыре предприятия. */
function baseScenario(shareMarket?: ShareMarketConfig): Stage2Scenario {
  const scenario: Stage2Scenario = {
    id: 'shares-test',
    name: 'Тест рынка долей',
    startEpochDay: 0,
    goods: [{ id: 'ore', basePrice: 100, adjustRateBp: 1000, floor: 50, cap: 1000 }],
    accounts: [
      { id: 'acc-inv', name: 'Счёт инвестора', kind: 'player', balance: 1_000_000 },
      { id: 'acc-other', name: 'Счёт держателя', kind: 'player', balance: 1_000_000 },
      { id: 'acc-other2', name: 'Счёт второго держателя', kind: 'player', balance: 1_000_000 },
      { id: 'acc-co', name: 'Счёт компании', kind: 'player', balance: 100_000 },
    ],
    enterprises: [
      { id: 'inv', accountId: 'acc-inv', stock: {}, modules: [] },
      { id: 'other', accountId: 'acc-other', stock: {}, modules: [] },
      { id: 'other2', accountId: 'acc-other2', stock: {}, modules: [] },
      { id: 'co', accountId: 'acc-co', stock: {}, modules: [] },
    ],
    ownership: BASE_OWNERSHIP,
  };
  return shareMarket === undefined ? scenario : { ...scenario, shareMarket };
}

/** Мир теста: по умолчанию без секции shareMarket, реестр долей — BASE_OWNERSHIP. */
function makeWorld(shareMarket?: ShareMarketConfig, rows: readonly OwnershipRow[] = BASE_OWNERSHIP): Stage2World {
  const scenario = baseScenario(shareMarket);
  return createStage2World({ ...scenario, ownership: rows }, 42);
}

/** Проводка на заданном тике: книга должна знать номер тика проводки. */
function postAt(
  world: Stage2World,
  tick: number,
  from: string,
  to: string,
  amount: number,
  reason: string,
): void {
  world.ledger.tick = tick;
  expect(post(world.ledger, from, to, amount, reason)).toBe(true);
}

/** Один шаг системы на заданном тике мира (тик и книга выставляются вручную). */
function runSystem(world: Stage2World, system: MechanicsSystem, tick: number): void {
  expect(isDecidingSystem(system)).toBe(false);
  if (isDecidingSystem(system)) return;
  world.tick = tick;
  world.ledger.tick = tick;
  system.step(world);
}

/** Система «shares» из реестра мира (мира, собранного с секцией shareMarket). */
function sharesSystem(world: Stage2World): MechanicsSystem {
  const system = (world.systems ?? []).find((item) => item.id === 'shares');
  expect(system).toBeDefined();
  return system as MechanicsSystem;
}

describe('оценка компании (shareValuationCents)', () => {
  it('нулевая прибыль даёт базу оценки', () => {
    expect(shareValuationCents(0, COMPANY)).toBe(10_000);
  });

  it('положительная и отрицательная прибыль двигают оценку на множитель', () => {
    expect(shareValuationCents(10_000, COMPANY)).toBe(15_000);
    expect(shareValuationCents(-10_000, COMPANY)).toBe(5_000);
  });

  it('границы включительно: снизу floor, сверху cap', () => {
    expect(shareValuationCents(-100_000_000, COMPANY)).toBe(1_000);
    expect(shareValuationCents(100_000_000, COMPANY)).toBe(200_000);
  });

  it('усечение к нулю применяется к сумме базы и добавки (не к одной добавке)', () => {
    // 5000 * 3 / 10000 = 1.5 → trunc(10001.5) = 10001;
    // 5000 * (-3) / 10000 = -1.5 → trunc(9998.5) = 9998.
    expect(shareValuationCents(3, COMPANY)).toBe(10_001);
    expect(shareValuationCents(-3, COMPANY)).toBe(9_998);
  });
});

describe('операционная прибыль (operatingProfit)', () => {
  it('видит market_pay в обе стороны и не видит trade_buy', () => {
    const world = makeWorld();

    // Доход и расход компании внутри окна [5, 10).
    postAt(world, 6, 'acc-other', 'acc-co', 5_000, 'market_pay');
    postAt(world, 7, 'acc-co', 'acc-other', 2_000, 'market_pay');
    expect(operatingProfit(world.ledger, 'acc-co', 5, 10)).toBe(3_000);

    // Сделка долей (trade_buy) вход оценки не двигает — ни доходом, ни расходом.
    postAt(world, 8, 'acc-other', 'acc-co', 700_000, 'trade_buy');
    postAt(world, 8, 'acc-co', 'acc-other', 500_000, 'trade_buy');
    expect(operatingProfit(world.ledger, 'acc-co', 5, 10)).toBe(3_000);
  });

  it('полуоткрытое окно: проводки вне [fromTick, toTick) не считаются', () => {
    const world = makeWorld();
    postAt(world, 4, 'acc-other', 'acc-co', 100, 'market_pay');
    postAt(world, 5, 'acc-other', 'acc-co', 1_000, 'market_pay');
    postAt(world, 10, 'acc-other', 'acc-co', 50_000, 'market_pay');

    expect(operatingProfit(world.ledger, 'acc-co', 5, 10)).toBe(1_000);
  });

  it('пустое окно даёт нулевую прибыль', () => {
    const world = makeWorld();
    expect(operatingProfit(world.ledger, 'acc-co', 5, 10)).toBe(0);
  });
});

describe('крупнейший сторонний держатель (largestOtherHolder)', () => {
  it('выбирает держателя с максимальной долей и исключает заданного', () => {
    const world = makeWorld();
    // other 4000 bp больше доли инвестора 3000 bp.
    expect(largestOtherHolder(world.ownership, 'co', 'inv')).toBe('other');
    // Без исключения — всё тот же крупнейший держатель.
    expect(largestOtherHolder(world.ownership, 'co', 'ghost')).toBe('other');
  });

  it('равные доли разрешаются меньшим id, а не порядком записи', () => {
    // other2 записан раньше other, но id «other» меньше → побеждает other.
    const world = makeWorld(undefined, [
      { holder: 'other2', company: 'co', bp: 2_000 },
      { holder: 'other', company: 'co', bp: 2_000 },
    ]);
    expect(largestOtherHolder(world.ownership, 'co', 'inv')).toBe('other');
  });

  it('единственный держатель — сторонних нет', () => {
    const world = makeWorld(undefined, [{ holder: 'inv', company: 'co', bp: 3_000 }]);
    expect(largestOtherHolder(world.ownership, 'co', 'inv')).toBeUndefined();
  });
});

describe('правило торговли системы «shares»', () => {
  it('прибыль > 0: одна покупка лота у крупнейшего стороннего держателя', () => {
    const world = makeWorld(SHARE_MARKET);
    // Доход компании 5000 внутри окна [5, 10) → цена 10000 + 5000 * 5000 / 10000.
    postAt(world, 6, 'acc-other', 'acc-co', 5_000, 'market_pay');

    runSystem(world, sharesSystem(world), 10);

    expect(heldShares(world.ownership, 'inv', 'co')).toBe(3_100);
    expect(heldShares(world.ownership, 'other', 'co')).toBe(3_900);
    expect(balance(world.ledger, 'acc-inv')).toBe(1_000_000 - 12_500);
    expect(balance(world.ledger, 'acc-other')).toBe(1_000_000 - 5_000 + 12_500);
    expect(world.ledger.byReason.trade_buy).toBe(1);
    expect(world.ledger.rejectedPostings).toBe(0);
    expect(totalMoney(world.ledger)).toBe(0);
  });

  it('прибыль < 0: одна продажа лота крупнейшему стороннему держателю', () => {
    const world = makeWorld(SHARE_MARKET);
    // Расход компании 4000 внутри окна → цена 10000 - 5000 * 4000 / 10000.
    postAt(world, 6, 'acc-co', 'acc-other', 4_000, 'market_pay');

    runSystem(world, sharesSystem(world), 10);

    expect(heldShares(world.ownership, 'inv', 'co')).toBe(2_900);
    expect(heldShares(world.ownership, 'other', 'co')).toBe(4_100);
    expect(balance(world.ledger, 'acc-inv')).toBe(1_000_000 + 8_000);
    expect(balance(world.ledger, 'acc-other')).toBe(1_000_000 + 4_000 - 8_000);
    expect(world.ledger.byReason.trade_buy).toBe(1);
    expect(totalMoney(world.ledger)).toBe(0);
  });

  it('прибыль === 0: сделок нет', () => {
    const world = makeWorld(SHARE_MARKET);

    runSystem(world, sharesSystem(world), 10);

    expect(heldShares(world.ownership, 'inv', 'co')).toBe(3_000);
    expect(heldShares(world.ownership, 'other', 'co')).toBe(4_000);
    expect(world.ledger.byReason.trade_buy).toBe(0);
    expect(world.ledger.rejectedPostings).toBe(0);
  });

  it('интервал: не кратный тик — сделок нет', () => {
    const world = makeWorld(SHARE_MARKET);
    postAt(world, 6, 'acc-other', 'acc-co', 5_000, 'market_pay');

    runSystem(world, sharesSystem(world), 11);

    expect(heldShares(world.ownership, 'inv', 'co')).toBe(3_000);
    expect(world.ledger.byReason.trade_buy).toBe(0);
  });

  it('цена ≤ 0: сделка пропускается', () => {
    const world = makeWorld();
    postAt(world, 6, 'acc-other', 'acc-co', 5_000, 'market_pay');
    // Границы, которых не пропустит загрузчик сценария: оценка упирается в 0.
    const zeroPriced = createShareMarketSystem({
      ...SHARE_MARKET,
      companies: [{ ...COMPANY, baseValuationCents: 0, floor: 0, cap: 0 }],
    });

    runSystem(world, zeroPriced, 10);

    expect(heldShares(world.ownership, 'inv', 'co')).toBe(3_000);
    expect(world.ledger.byReason.trade_buy).toBe(0);
  });

  it('нет стороннего держателя: сделка пропускается', () => {
    const world = makeWorld(SHARE_MARKET, [{ holder: 'inv', company: 'co', bp: 3_000 }]);
    postAt(world, 6, 'acc-other', 'acc-co', 5_000, 'market_pay');

    runSystem(world, sharesSystem(world), 10);

    expect(heldShares(world.ownership, 'inv', 'co')).toBe(3_000);
    expect(world.ledger.byReason.trade_buy).toBe(0);
    expect(world.ledger.rejectedPostings).toBe(0);
  });

  it('у инвестора меньше лота: продажа пропускается', () => {
    const world = makeWorld(SHARE_MARKET, [
      { holder: 'inv', company: 'co', bp: 50 },
      { holder: 'other', company: 'co', bp: 4_000 },
    ]);
    postAt(world, 6, 'acc-co', 'acc-other', 4_000, 'market_pay');

    runSystem(world, sharesSystem(world), 10);

    expect(heldShares(world.ownership, 'inv', 'co')).toBe(50);
    expect(heldShares(world.ownership, 'other', 'co')).toBe(4_000);
    expect(world.ledger.byReason.trade_buy).toBe(0);
    expect(world.ledger.rejectedPostings).toBe(0);
  });
});

describe('подключение системы к миру', () => {
  it('секция shareMarket добавляет ровно одну систему «shares» в конец реестра', () => {
    const world = makeWorld(SHARE_MARKET);
    const ids = (world.systems ?? []).map((system) => system.id);

    expect(ids).toEqual(['bots', 'world', 'enterprises', 'contracts', 'market', 'sinks', 'shares']);
    expect(world.systems).toHaveLength(7);
  });

  it('без секции shareMarket реестр остаётся прежним: шесть систем', () => {
    const world = makeWorld();
    const ids = (world.systems ?? []).map((system) => system.id);

    expect(ids).toEqual(['bots', 'world', 'enterprises', 'contracts', 'market', 'sinks']);
    expect(world.systems).toHaveLength(6);
  });
});

describe('валидация секции shareMarket', () => {
  const cases: ReadonlyArray<readonly [string, ShareMarketConfig]> = [
    ['неизвестный инвестор', { ...SHARE_MARKET, investors: ['ghost'] }],
    ['пустой список инвесторов', { ...SHARE_MARKET, investors: [] }],
    ['неизвестная компания', { ...SHARE_MARKET, companies: [{ ...COMPANY, company: 'ghost' }] }],
    ['компания указана дважды', { ...SHARE_MARKET, companies: [COMPANY, COMPANY] }],
    ['пустой список компаний', { ...SHARE_MARKET, companies: [] }],
    ['lotBp больше полного капитала', { ...SHARE_MARKET, lotBp: 10_001 }],
    ['floor больше cap', { ...SHARE_MARKET, companies: [{ ...COMPANY, floor: 300_000 }] }],
    [
      'база оценки вне границ',
      { ...SHARE_MARKET, companies: [{ ...COMPANY, baseValuationCents: 500 }] },
    ],
    ['нулевое окно прибыли', { ...SHARE_MARKET, windowTicks: 0 }],
    ['нулевой интервал сделок', { ...SHARE_MARKET, intervalTicks: 0 }],
  ];

  for (const [label, config] of cases) {
    it(`бросает ошибку: ${label}`, () => {
      expect(() => createStage2World(baseScenario(config), 42)).toThrow(/shareMarket/);
    });
  }
});
