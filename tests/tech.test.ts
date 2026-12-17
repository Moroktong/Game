/**
 * Технологии планеты (spec tech-ladder): лестница тиров, покупка за сжигание
 * и кривая цены 0.7^n.
 *
 * Главный тест гоняет сценарий stage2-techs (seed 42, 1000 тиков) ровно как CLI
 * (stepStage2, боты — система реестра №1) и снимает после каждого тика только
 * копии: суммарный принятый планетой объём totalReceived, сжигание на mint по
 * агрегатам книги и счётчик отказов (плюс база на тике 0 для дельт).
 * Наблюдение read-only — stateHash от сэмплирования не меняется. Проверяются
 * приёмочные пункты T1–T7 и замороженный хеш.
 *
 * Юнит-тесты ниже проверяют валидацию секции D2, чистую функцию статуса тира
 * D3, кривую цены D4, гарды и проводку действия D5, хук политики D7 и
 * условный ключ канонического состояния D8.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { applyAction, type Action } from '../src/core/action';
import { balance, MINT_ACCOUNT_ID, totalMoney } from '../src/core/ledger';
import type { GoodConfig } from '../src/core/market';
import { planetReceived, type PlanetConfig } from '../src/core/planet';
import { decideBotActions, stepBots } from '../src/core/policy';
import {
  isTechBuyable,
  parseTechs,
  techPrice,
  techsCanonical,
  totalReceived,
  type TechConfig,
} from '../src/core/tech';
import {
  createStage2World,
  stage2CanonicalState,
  stage2StateHash,
  stepStage2,
  type Stage2Scenario,
  type Stage2World,
} from '../src/core/stage2';
import { runStage2Scenario } from './helpers/sim';

/** Seed и длина прогона сценария stage2-techs (D12). */
const TECHS_SEED = 42;
const TECHS_TICKS = 1000;
/** Замороженный канонический хеш stage2-techs (seed 42, 1000 тиков). */
const EXPECTED_FINAL_HASH = '6731213f';

/** Снимок наблюдений после тика: только копии, без ссылок на состояние мира. */
interface TickSample {
  readonly tick: number;
  /** received планеты по товарам. */
  readonly received: ReadonlyMap<string, number>;
  /** Суммарный принятый планетой объём (totalReceived, PLN-04). */
  readonly totalReceived: number;
  /** Накопленный счётчик проводок market_pay на счёт mint (сжигание). */
  readonly burn: number;
  /** Накопленная сумма market_pay на счёт mint. */
  readonly burnAmount: number;
  readonly rejected: number;
}

/** Сценарий stage2-techs из файла: свежий разбор JSON на каждый вызов. */
function loadTechsScenario(): Stage2Scenario {
  // Рабочий каталог vitest — корень репозитория, как в tests/planet.test.ts.
  return JSON.parse(
    readFileSync(resolve('data/scenarios/stage2-techs.json'), 'utf8'),
  ) as Stage2Scenario;
}

/**
 * Сжигание на счёт mint по агрегатам книги: агрегаты хранят суммы по
 * (тик, счёт, причина, направление) навсегда, поэтому журнал (кольцевой
 * буфер) для наблюдения не нужен.
 */
function burnToMint(world: Stage2World): { count: number; amount: number } {
  let count = 0;
  let amount = 0;
  for (const aggregate of world.ledger.aggregates.values()) {
    if (aggregate.accountId !== MINT_ACCOUNT_ID) continue;
    if (aggregate.reason !== 'market_pay') continue;
    if (aggregate.direction !== 'in') continue;
    count += aggregate.count;
    amount += aggregate.amount;
  }
  return { count, amount };
}

/** Снимок после тика: только копии значений. */
function captureSample(world: Stage2World): TickSample {
  const planet = world.planet;
  const received = new Map<string, number>();
  if (planet !== null) {
    for (const good of planet.perGood.keys()) {
      received.set(good, planetReceived(planet, good));
    }
  }
  const burn = burnToMint(world);
  return {
    tick: world.tick,
    received,
    totalReceived: totalReceived(world),
    burn: burn.count,
    burnAmount: burn.amount,
    rejected: world.ledger.rejectedPostings,
  };
}

/** Прогон stage2-techs на seed 42: мир плюс снимок после каждого тика (и база на тике 0). */
function runTechs(ticks: number): { world: Stage2World; samples: TickSample[] } {
  const world = createStage2World(loadTechsScenario(), TECHS_SEED);
  // Снимок тика 0 — база для дельт: сам он ничего не проверяет.
  const samples: TickSample[] = [captureSample(world)];
  for (let tick = 0; tick < ticks; tick += 1) {
    stepStage2(world);
    samples.push(captureSample(world));
  }
  return { world, samples };
}

describe('liveness технологий (T1–T7)', () => {
  it(
    'stage2-techs / seed 42 / 1000 тиков: сжигание, кривая цены и замороженный хеш',
    () => {
      const { world, samples } = runTechs(TECHS_TICKS);
      const first = samples[0];
      const last = samples[samples.length - 1];
      const state = world.techs;
      if (state === undefined) throw new Error('stage2-techs: в мире нет реестра технологий');

      // T1: финальный канонический techs — по возрастанию id технологии,
      // владельцы по возрастанию id; последний тир не куплен.
      const canonical = JSON.parse(stage2CanonicalState(world)) as Record<string, unknown>;
      const keys = Object.keys(canonical);
      expect(keys.slice(-2)).toEqual(['planet', 'techs']);
      expect(canonical.techs).toEqual([
        ['refining', 0, []],
        ['smelting', 2, ['buyer1', 'buyer2']],
      ]);
      expect(state.purchases.get('smelting')).toBe(2);
      expect(state.purchases.get('refining')).toBeUndefined();

      // T2: ровно 2 проводки покупки технологии на счёт mint — 50000, затем 35000.
      const burns = world.ledger.journal.filter(
        (posting) => posting.to === MINT_ACCOUNT_ID && posting.reason === 'market_pay',
      );
      expect(burns.map((posting) => posting.amount)).toEqual([50000, 35000]);
      expect(burns.map((posting) => posting.from)).toEqual(['acc-buyer1', 'acc-buyer2']);
      expect(burns.reduce((sum, posting) => sum + posting.amount, 0)).toBe(85000);
      // Та же картина по агрегатам книги: две проводки market_pay на mint.
      expect(last.burn - first.burn).toBe(2);
      expect(last.burnAmount - first.burnAmount).toBe(85000);
      // Балансы: покупатели заплатили ровно цену, сумма балансов книги — 0.
      expect(balance(world.ledger, 'acc-buyer1')).toBe(300000 - 50000);
      expect(balance(world.ledger, 'acc-buyer2')).toBe(300000 - 35000);
      expect(totalMoney(world.ledger)).toBe(0);

      // T3: гейт жизненного цикла — до первого тика с totalReceived ≥ 3000
      // покупок технологий нет, первая покупка строго после него.
      const firstOpen = samples.find((sample) => sample.totalReceived >= 3000);
      expect(firstOpen).toBeDefined();
      const firstOpenTick = firstOpen!.tick;
      const purchasesUpToOpen = samples.filter(
        (sample) => sample.tick <= firstOpenTick && sample.burn > first.burn,
      );
      expect(purchasesUpToOpen).toEqual([]);
      const firstPurchase = samples.find((sample) => sample.burn > first.burn);
      expect(firstPurchase).toBeDefined();
      expect(firstPurchase!.tick).toBeGreaterThan(firstOpenTick);
      // Калибровка D12: планету развивает продажа руды задолго до тика 200.
      expect(firstOpenTick).toBeLessThan(200);

      // T4: финальный received(ore) = 5000; пороги 1000 и 3000 пройдены в прогоне.
      const planet = world.planet;
      if (planet === null) throw new Error('stage2-techs: у мира нет планеты');
      expect(planetReceived(planet, 'ore')).toBe(5000);
      expect(last.received.get('ore')).toBe(5000);
      expect(last.totalReceived).toBe(5000);
      expect(samples.some((sample) => sample.totalReceived >= 1000)).toBe(true);
      expect(samples.some((sample) => sample.totalReceived >= 3000)).toBe(true);

      // T5: ни одного отклонённого действия или проводки за весь прогон.
      expect(world.ledger.rejectedPostings).toBe(0);
      const rejectionDeltas = samples
        .slice(1)
        .map((sample, index) => sample.rejected - samples[index].rejected);
      expect(rejectionDeltas.every((delta) => delta === 0)).toBe(true);

      // T7: замороженный хеш stage2-techs (seed 42, 1000 тиков).
      expect(stage2StateHash(world)).toBe(EXPECTED_FINAL_HASH);
    },
    30_000,
  );

  it(
    'T6: два свежих прогона на seed 42 дают один и тот же хеш',
    () => {
      const first = runTechs(TECHS_TICKS).world;
      const second = runTechs(TECHS_TICKS).world;

      expect(stage2StateHash(first)).toBe(EXPECTED_FINAL_HASH);
      expect(stage2StateHash(second)).toBe(EXPECTED_FINAL_HASH);
      expect(stage2CanonicalState(second)).toBe(stage2CanonicalState(first));
    },
    30_000,
  );

  it(
    'T8: прежние сценарии (live, planet, stage2) не сдвинулись',
    () => {
      // Полная золотая таблица и все пины живости проверяются своими тестами
      // (tests/golden.test.ts, tests/*-liveness.test.ts) и scripts/verify.mjs;
      // здесь — выборочная страховка, что технологии не тронули прежние сценарии.
      expect(stage2StateHash(runStage2Scenario('stage2-live', 42, 1000))).toBe('8c8787ad');
      expect(stage2StateHash(runStage2Scenario('stage2-planet', 42, 50))).toBe('81f9b6c8');
      expect(stage2StateHash(runStage2Scenario('stage2', 42, 1000))).toBe('9ac6efb1');
    },
    120_000,
  );
});

/** Товары маленьких сценариев юнит-тестов: руда и еда. */
function goods(): GoodConfig[] {
  return [
    { id: 'ore', basePrice: 1000, adjustRateBp: 2000, floor: 500, cap: 2000 },
    { id: 'food', basePrice: 500, adjustRateBp: 1000, floor: 250, cap: 1000 },
  ];
}

/** Лестница из двух тиров как в D12: smelting открывается на 1000, refining — на 3000. */
const MINI_TECHS: TechConfig[] = [
  { id: 'smelting', basePrice: 50000, priceFloor: 1000, openAtReceived: 1000 },
  { id: 'refining', basePrice: 200000, priceFloor: 2000, openAtReceived: 3000 },
];

/** Планета юнит-тестов по умолчанию: ore 700 + 1 за единицу, еда 100 без роста. */
const MINI_PLANET: PlanetConfig = {
  premiumBp: 2000,
  goods: [
    { id: 'ore', bidStart: 700, risePerUnit: 1 },
    { id: 'food', bidStart: 100, risePerUnit: 0 },
  ],
};

interface MiniOptions {
  readonly planet?: PlanetConfig;
  /** Секция techs; не задана — реестра технологий в мире нет. */
  readonly techs?: readonly TechConfig[];
  /** Баланс единственного счёта acc-a (по умолчанию 100000). */
  readonly balance?: number;
  /** Сколько руды планета уже приняла (received.ore) — статус тиров. */
  readonly received?: number;
  readonly policy?: Stage2Scenario['enterprises'][number]['policy'];
  readonly accounts?: Stage2Scenario['accounts'];
  readonly enterprises?: Stage2Scenario['enterprises'];
}

/** Маленький мир: один счёт acc-a и одно предприятие ent-a; планета и технологии — по опциям. */
function miniWorld(options: MiniOptions = {}): Stage2World {
  const scenario: Stage2Scenario = {
    id: 'techs-test',
    name: 'Тест технологий',
    startEpochDay: 0,
    goods: goods(),
    accounts: options.accounts ?? [
      { id: 'acc-a', name: 'Счёт A', kind: 'player', balance: options.balance ?? 100000 },
    ],
    enterprises: options.enterprises ?? [
      { id: 'ent-a', accountId: 'acc-a', stock: {}, policy: options.policy },
    ],
    planet: options.planet ?? MINI_PLANET,
    ...(options.techs === undefined ? {} : { techs: options.techs }),
  };
  const world = createStage2World(scenario, 42);
  if (options.received !== undefined && world.planet !== null) {
    world.planet.received.ore = options.received;
  }
  return world;
}

describe('D2: валидация секции techs', () => {
  it('отвергает повтор идентификатора технологии', () => {
    const techs: TechConfig[] = [
      { id: 'smelting', basePrice: 100, priceFloor: 10, openAtReceived: 1 },
      { id: 'smelting', basePrice: 100, priceFloor: 10, openAtReceived: 2 },
    ];
    expect(() => parseTechs('t', techs)).toThrow(
      'stage2: сценарий "t" содержит повторение идентификатора технологии "smelting"',
    );
  });

  it('отвергает не строго растущие пороги открытия', () => {
    const equal: TechConfig[] = [
      { id: 'a', basePrice: 100, priceFloor: 10, openAtReceived: 5 },
      { id: 'b', basePrice: 100, priceFloor: 10, openAtReceived: 5 },
    ];
    expect(() => parseTechs('t', equal)).toThrow(
      'stage2: сценарий "t": порог открытия технологии "b" должен быть больше предыдущего',
    );
    const falling: TechConfig[] = [
      { id: 'a', basePrice: 100, priceFloor: 10, openAtReceived: 5 },
      { id: 'b', basePrice: 100, priceFloor: 10, openAtReceived: 3 },
    ];
    expect(() => parseTechs('t', falling)).toThrow(
      'stage2: сценарий "t": порог открытия технологии "b" должен быть больше предыдущего',
    );
  });

  it('отвергает basePrice < 1 и priceFloor вне [1, basePrice]', () => {
    const bad = (basePrice: number, priceFloor: number): TechConfig[] => [
      { id: 'a', basePrice, priceFloor, openAtReceived: 1 },
      { id: 'b', basePrice: 100, priceFloor: 1, openAtReceived: 2 },
    ];
    const message =
      'stage2: сценарий "t": у технологии "a" basePrice должен быть ≥ 1, а priceFloor — от 1 до basePrice';
    expect(() => parseTechs('t', bad(0, 1))).toThrow(message);
    expect(() => parseTechs('t', bad(100, 0))).toThrow(message);
    expect(() => parseTechs('t', bad(100, 101))).toThrow(message);
  });

  it('отвергает нецелый и неположительный openAtReceived', () => {
    const zero: TechConfig[] = [{ id: 'a', basePrice: 100, priceFloor: 10, openAtReceived: 0 }];
    expect(() => parseTechs('t', zero)).toThrow(
      'stage2: сценарий "t": у технологии "a" openAtReceived должно быть целым ≥ 1',
    );
    const fraction: TechConfig[] = [
      { id: 'a', basePrice: 100, priceFloor: 10, openAtReceived: 1.5 },
    ];
    expect(() => parseTechs('t', fraction)).toThrow(
      'stage2: сценарий "t": у технологии "a" openAtReceived должно быть целым ≥ 1',
    );
  });

  it('createStage2World: секция techs без секции planet — ошибка D2', () => {
    const scenario: Stage2Scenario = {
      id: 'techs-test',
      name: 'Технологии без планеты',
      startEpochDay: 0,
      goods: goods(),
      accounts: [{ id: 'acc-a', name: 'Счёт A', kind: 'player', balance: 100000 }],
      enterprises: [{ id: 'ent-a', accountId: 'acc-a', stock: {} }],
      techs: MINI_TECHS,
    };
    expect(() => createStage2World(scenario, 42)).toThrow(
      'stage2: сценарий "techs-test" содержит секцию techs без секции planet',
    );
  });

  it('хорошая секция принимается: свежий реестр без покупок и владельцев', () => {
    const state = parseTechs('t', MINI_TECHS);

    expect(state.techs).toEqual(MINI_TECHS);
    expect(state.techs).not.toBe(MINI_TECHS);
    expect(state.purchases.size).toBe(0);
    expect(state.owners.size).toBe(0);
  });
});

describe('D3: статус тира — чистая функция от totalReceived', () => {
  it('totalReceived — сумма received по всем товарам планеты', () => {
    const world = miniWorld({ techs: MINI_TECHS });
    expect(totalReceived(world)).toBe(0);

    const planet = world.planet;
    if (planet === null) throw new Error('ожидалась планета');
    planet.received.ore = 250;
    planet.received.food = 750;
    expect(totalReceived(world)).toBe(1000);

    // Мир без планеты: развитие 0.
    expect(totalReceived({ enterprises: world.enterprises, ledger: world.ledger })).toBe(0);
  });

  it('тир покупаем, только когда открыт следующий тир (TEC-01/02)', () => {
    const world = miniWorld({ techs: MINI_TECHS });
    const planet = world.planet;
    if (planet === null) throw new Error('ожидалась планета');

    // Ниже первого порога открытых тиров нет.
    planet.received.ore = 999;
    expect(isTechBuyable(world, 'smelting')).toBe(false);

    // Первый тир открыт (1000), но следующий (3000) — нет: в космосе не покупается.
    planet.received.ore = 1000;
    expect(isTechBuyable(world, 'smelting')).toBe(false);
    planet.received.ore = 2999;
    expect(isTechBuyable(world, 'smelting')).toBe(false);

    // Оба порога пройдены: smelting покупаем, refining (последний тир) — никогда.
    planet.received.ore = 3000;
    expect(isTechBuyable(world, 'smelting')).toBe(true);
    expect(isTechBuyable(world, 'refining')).toBe(false);

    // Неизвестная технология — false.
    expect(isTechBuyable(world, 'unknown')).toBe(false);
  });

  it('мир без секции techs: покупать нечего', () => {
    const world = miniWorld();
    expect(world.techs).toBeUndefined();
    expect(isTechBuyable(world, 'smelting')).toBe(false);
  });
});

describe('D4: кривая цены 0.7^n с полом и trunc на каждом шаге', () => {
  it('price(0) = basePrice; каждый шаг — max(priceFloor, trunc(× 7000 / 10000))', () => {
    const world = miniWorld({ techs: MINI_TECHS });
    const state = world.techs;
    if (state === undefined) throw new Error('ожидался реестр технологий');

    expect(techPrice(world, 'smelting')).toBe(50000);
    state.purchases.set('smelting', 1);
    expect(techPrice(world, 'smelting')).toBe(35000);
    state.purchases.set('smelting', 2);
    expect(techPrice(world, 'smelting')).toBe(24500);
    state.purchases.set('smelting', 3);
    expect(techPrice(world, 'smelting')).toBe(17150);
    state.purchases.set('smelting', 4);
    expect(techPrice(world, 'smelting')).toBe(12005);
    state.purchases.set('smelting', 5);
    // 12005 × 0.7 = 8403.5 → trunc 8403 (пол 1000 не достигнут).
    expect(techPrice(world, 'smelting')).toBe(8403);
  });

  it('trunc применяется итеративно, а не одной формулой', () => {
    // basePrice 335: price(1) = trunc(234.5) = 234; price(2) = trunc(163.8) = 163,
    // тогда как trunc(335 × 0.49) = 164.
    const world = miniWorld({
      techs: [
        { id: 'a', basePrice: 335, priceFloor: 1, openAtReceived: 1 },
        { id: 'b', basePrice: 335, priceFloor: 1, openAtReceived: 2 },
      ],
    });
    const state = world.techs;
    if (state === undefined) throw new Error('ожидался реестр технологий');

    state.purchases.set('a', 1);
    expect(techPrice(world, 'a')).toBe(234);
    state.purchases.set('a', 2);
    expect(techPrice(world, 'a')).toBe(163);
  });

  it('цена монотонно не растёт и не опускается ниже priceFloor', () => {
    const world = miniWorld({ techs: MINI_TECHS });
    const state = world.techs;
    if (state === undefined) throw new Error('ожидался реестр технологий');

    let previous = techPrice(world, 'smelting');
    for (let purchases = 1; purchases <= 100; purchases += 1) {
      state.purchases.set('smelting', purchases);
      const price = techPrice(world, 'smelting');
      expect(price).toBeLessThanOrEqual(previous);
      expect(price).toBeGreaterThanOrEqual(1000);
      expect(Number.isInteger(price)).toBe(true);
      previous = price;
    }
    expect(techPrice(world, 'smelting')).toBe(1000);
  });

  it('неизвестная технология и мир без реестра — цена 0', () => {
    const world = miniWorld({ techs: MINI_TECHS });

    expect(techPrice(world, 'unknown')).toBe(0);
    expect(techPrice(miniWorld(), 'smelting')).toBe(0);
  });
});

describe('D5: tech_buy — покупка технологии за сжигание', () => {
  it('платит на mint с причиной market_pay: баланс падает, счётчик и владелец растут', () => {
    const world = miniWorld({ techs: MINI_TECHS, received: 5000 });
    const before = balance(world.ledger, 'acc-a');
    const mintBefore = balance(world.ledger, MINT_ACCOUNT_ID);
    const emissionBefore = world.ledger.byReason.emission;

    const result = applyAction(world, {
      type: 'tech_buy',
      enterprise: 'ent-a',
      tech: 'smelting',
    });

    expect(result).toEqual({ ok: true, reason: 'ok' });
    // Первая покупка платит basePrice 50000: счёт предприятия → mint (сжигание).
    expect(balance(world.ledger, 'acc-a')).toBe(before - 50000);
    expect(balance(world.ledger, MINT_ACCOUNT_ID)).toBe(mintBefore + 50000);
    expect(world.ledger.byReason.market_pay).toBe(1);
    expect(world.ledger.byReason.emission).toBe(emissionBefore);
    expect(totalMoney(world.ledger)).toBe(0);
    expect(world.ledger.rejectedPostings).toBe(0);
    // Счётчик покупок +1, владелец записан, received планеты не изменился.
    expect(world.techs?.purchases.get('smelting')).toBe(1);
    expect([...(world.techs?.owners.get('smelting') ?? [])]).toEqual(['ent-a']);
    expect(totalReceived(world)).toBe(5000);
  });

  it('вторая покупка той же технологии платит 35000; владельцы копятся', () => {
    const world = miniWorld({
      techs: MINI_TECHS,
      received: 5000,
      accounts: [
        { id: 'acc-a', name: 'Счёт A', kind: 'player', balance: 100000 },
        { id: 'acc-b', name: 'Счёт B', kind: 'player', balance: 100000 },
      ],
      enterprises: [
        { id: 'ent-a', accountId: 'acc-a', stock: {} },
        { id: 'ent-b', accountId: 'acc-b', stock: {} },
      ],
    });

    expect(applyAction(world, { type: 'tech_buy', enterprise: 'ent-b', tech: 'smelting' }).ok).toBe(
      true,
    );
    expect(applyAction(world, { type: 'tech_buy', enterprise: 'ent-a', tech: 'smelting' }).ok).toBe(
      true,
    );

    // Первый покупатель заплатил 50000, второй — trunc(50000 × 0.7) = 35000.
    expect(balance(world.ledger, 'acc-b')).toBe(100000 - 50000);
    expect(balance(world.ledger, 'acc-a')).toBe(100000 - 35000);
    expect(world.techs?.purchases.get('smelting')).toBe(2);
    expect(techsCanonical(world.techs!)).toEqual([
      ['refining', 0, []],
      ['smelting', 2, ['ent-a', 'ent-b']],
    ]);
    expect(totalMoney(world.ledger)).toBe(0);
  });

  it('гарды до проводки: отказ tech.* и мир не меняется', () => {
    // Мир без секции techs: реестра нет вовсе.
    const noTechs = miniWorld();
    expect(noTechs.techs).toBeUndefined();
    expect(
      applyAction(noTechs, { type: 'tech_buy', enterprise: 'ent-a', tech: 'smelting' }),
    ).toEqual({ ok: false, reason: 'tech.no_techs' });

    const world = miniWorld({ techs: MINI_TECHS, received: 5000 });
    const snapshot = stage2CanonicalState(world);
    const postingsBefore = world.ledger.postings;

    const rejections: Array<[Action, string]> = [
      [
        { type: 'tech_buy', enterprise: 'nobody', tech: 'smelting' },
        'tech.unknown_enterprise',
      ],
      [{ type: 'tech_buy', enterprise: 'ent-a', tech: 'gold' }, 'tech.unknown_tech'],
      // refining — последний тир: не покупается никогда.
      [{ type: 'tech_buy', enterprise: 'ent-a', tech: 'refining' }, 'tech.not_buyable'],
    ];
    for (const [action, reason] of rejections) {
      expect(applyAction(world, action), JSON.stringify(action)).toEqual({ ok: false, reason });
    }

    // Ни один отказ не тронул мир и не вызвал post (счётчик отказов книги пуст).
    expect(stage2CanonicalState(world)).toBe(snapshot);
    expect(world.ledger.postings).toBe(postingsBefore);
    expect(world.ledger.rejectedPostings).toBe(0);

    // Уже принадлежит: первая покупка проходит, повторная — tech.already_owned.
    expect(applyAction(world, { type: 'tech_buy', enterprise: 'ent-a', tech: 'smelting' }).ok).toBe(
      true,
    );
    expect(applyAction(world, { type: 'tech_buy', enterprise: 'ent-a', tech: 'smelting' })).toEqual({
      ok: false,
      reason: 'tech.already_owned',
    });

    // Не хватает денег: баланс меньше цены — отказа до проводки.
    const poor = miniWorld({ techs: MINI_TECHS, received: 5000, balance: 49999 });
    const poorSnapshot = stage2CanonicalState(poor);
    expect(applyAction(poor, { type: 'tech_buy', enterprise: 'ent-a', tech: 'smelting' })).toEqual({
      ok: false,
      reason: 'tech.insufficient_funds',
    });
    expect(stage2CanonicalState(poor)).toBe(poorSnapshot);
    expect(poor.ledger.byReason.market_pay).toBe(0);
    expect(totalMoney(poor.ledger)).toBe(0);
  });
});

describe('D7: хук политики techBuy', () => {
  it('без хука или без реестра технологий действий технологии нет', () => {
    // Реестр есть, поля techBuy в политике нет — прежнее поведение.
    const noHook = miniWorld({ techs: MINI_TECHS, received: 5000, policy: { goods: [] } });
    expect(
      decideBotActions(noHook, noHook.enterprises[0], noHook.policies.get('ent-a')!),
    ).toEqual([]);

    // Хук есть, реестра технологий в мире нет — тоже ничего.
    const noTechs = miniWorld({ policy: { goods: [], techBuy: { fractionBp: 5000 } } });
    expect(
      decideBotActions(noTechs, noTechs.enterprises[0], noTechs.policies.get('ent-a')!),
    ).toEqual([]);
  });

  it('берёт первую по порядку массива сценария технологию в пределах бюджета', () => {
    // Лестница из трёх тиров: при received 3000 покупаемы и a (открыт b), и b
    // (открыт c); c — последний — никогда. Первой берётся a.
    const ladder: TechConfig[] = [
      { id: 'a', basePrice: 1000, priceFloor: 100, openAtReceived: 1000 },
      { id: 'b', basePrice: 10000, priceFloor: 1000, openAtReceived: 2000 },
      { id: 'c', basePrice: 100000, priceFloor: 10000, openAtReceived: 3000 },
    ];
    const world = miniWorld({
      techs: ladder,
      received: 3000,
      policy: { goods: [], techBuy: { fractionBp: 5000 } },
    });

    expect(
      decideBotActions(world, world.enterprises[0], world.policies.get('ent-a')!),
    ).toEqual([{ type: 'tech_buy', enterprise: 'ent-a', tech: 'a' }]);
  });

  it('stepBots применяет tech_buy через applyAction: не более одной покупки за тик', () => {
    const ladder: TechConfig[] = [
      { id: 'a', basePrice: 1000, priceFloor: 100, openAtReceived: 1000 },
      { id: 'b', basePrice: 10000, priceFloor: 1000, openAtReceived: 2000 },
      { id: 'c', basePrice: 100000, priceFloor: 10000, openAtReceived: 3000 },
    ];
    const world = miniWorld({
      techs: ladder,
      received: 3000,
      policy: { goods: [], techBuy: { fractionBp: 5000 } },
    });

    // Первый тик — одна покупка (a), хотя покупаемы и a, и b.
    expect(stepBots(world)).toBe(1);
    expect(world.techs?.purchases.get('a')).toBe(1);
    expect([...(world.techs?.owners.get('a') ?? [])]).toEqual(['ent-a']);
    expect(balance(world.ledger, 'acc-a')).toBe(100000 - 1000);
    expect(world.ledger.byReason.market_pay).toBe(1);

    // Следующий тик — снова одна покупка: a уже своя, берётся b.
    expect(stepBots(world)).toBe(1);
    expect(world.techs?.purchases.get('b')).toBe(1);
    expect([...(world.techs?.owners.get('b') ?? [])]).toEqual(['ent-a']);
    expect(balance(world.ledger, 'acc-a')).toBe(100000 - 1000 - 10000);

    // Больше покупать нечего: c — последний тир, он не покупается.
    expect(stepBots(world)).toBe(0);
    expect(totalMoney(world.ledger)).toBe(0);
  });

  it('бюджет = trunc(баланс × fractionBp / 10000): цена выше бюджета — покупки нет', () => {
    const policy = { goods: [], techBuy: { fractionBp: 5000 } };

    // Баланс 60000 × 5000 / 10000 = 30000 < 50000 — smelting не по карману.
    const poor = miniWorld({ techs: MINI_TECHS, received: 5000, balance: 60000, policy });
    expect(
      decideBotActions(poor, poor.enterprises[0], poor.policies.get('ent-a')!),
    ).toEqual([]);
    expect(stepBots(poor)).toBe(0);

    // Баланс 100000 × 5000 / 10000 = 50000 — ровно цена: покупка проходит.
    const exact = miniWorld({ techs: MINI_TECHS, received: 5000, balance: 100000, policy });
    expect(
      decideBotActions(exact, exact.enterprises[0], exact.policies.get('ent-a')!),
    ).toEqual([{ type: 'tech_buy', enterprise: 'ent-a', tech: 'smelting' }]);
  });

  it('бюджет считается от баланса, а не от остатка денег после заявок', () => {
    // Планета дороже рынка (ask 0 — планета не торгует): бот покупает 2 руды
    // по рынку за 2000, остаток денег 98000 дал бы бюджет 49000 < 50000,
    // но бюджет D7 — от баланса 100000: 50000, и покупка проходит.
    const world = miniWorld({
      planet: { premiumBp: 0, goods: [{ id: 'ore', bidStart: 0 }] },
      techs: MINI_TECHS,
      received: 5000,
      balance: 100000,
      policy: {
        goods: [{ good: 'ore', buyUpTo: 2 }],
        techBuy: { fractionBp: 5000 },
      },
    });

    expect(
      decideBotActions(world, world.enterprises[0], world.policies.get('ent-a')!),
    ).toEqual([
      { type: 'placeOrder', enterpriseId: 'ent-a', good: 'ore', side: 'buy', quantity: 2 },
      { type: 'tech_buy', enterprise: 'ent-a', tech: 'smelting' },
    ]);
  });
});

describe('D8: условный ключ techs в каноническом состоянии', () => {
  it('стоит последним — после planet; значения по возрастанию id технологии', () => {
    const world = miniWorld({ techs: MINI_TECHS, received: 5000 });
    const canonical = JSON.parse(stage2CanonicalState(world)) as Record<string, unknown>;
    const keys = Object.keys(canonical);

    expect(keys[keys.length - 1]).toBe('techs');
    expect(keys[keys.length - 2]).toBe('planet');
    expect(canonical.techs).toEqual([
      ['refining', 0, []],
      ['smelting', 0, []],
    ]);

    expect(applyAction(world, { type: 'tech_buy', enterprise: 'ent-a', tech: 'smelting' }).ok).toBe(
      true,
    );
    const after = JSON.parse(stage2CanonicalState(world)) as { techs: unknown };
    expect(after.techs).toEqual([
      ['refining', 0, []],
      ['smelting', 1, ['ent-a']],
    ]);
  });

  it('конфигурация технологии в хеш не входит', () => {
    const first = miniWorld({
      techs: [
        { id: 'a', basePrice: 100, priceFloor: 10, openAtReceived: 5 },
        { id: 'b', basePrice: 200, priceFloor: 20, openAtReceived: 10 },
      ],
    });
    const second = miniWorld({
      techs: [
        { id: 'a', basePrice: 999, priceFloor: 1, openAtReceived: 1 },
        { id: 'b', basePrice: 5000, priceFloor: 999, openAtReceived: 2 },
      ],
    });

    expect(stage2CanonicalState(second)).toBe(stage2CanonicalState(first));
  });

  it('без секции techs ключа нет: старые сценарии не меняются', () => {
    const world = miniWorld();
    const canonical = JSON.parse(stage2CanonicalState(world)) as Record<string, unknown>;
    const keys = Object.keys(canonical);

    expect(keys).not.toContain('techs');
    expect(keys[keys.length - 1]).toBe('planet');
  });
});
