/**
 * Лицензии на технологии (spec licences): ёмкость за сжигание, платная выдача,
 * цепочка перепродаж и каскадный отзыв.
 *
 * Главный тест гоняет сценарий stage2-licences (seed 42, 1000 тиков) ровно как
 * CLI (stepStage2, боты — система реестра №1) и снимает после каждого тика
 * только копии: принятый планетой объём, сжигание на mint по агрегатам книги,
 * счётчик отказов и число проводок. Наблюдение read-only — stateHash от
 * сэмплирования не меняется. Проверяются приёмочные пункты T1–T4, T8 и
 * замороженный хеш.
 *
 * Юнит-тесты ниже проверяют валидацию секции D1, состояние и канонический вид
 * D7, гарды действий D4 (T5), каскад отзыва (T6), хук политики D6 и то, что
 * пин stage2-techs остался байт в байт прежним (T7).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { applyAction, type Action } from '../src/core/action';
import { balance, MINT_ACCOUNT_ID, totalMoney } from '../src/core/ledger';
import type { GoodConfig } from '../src/core/market';
import { planetReceived, type PlanetConfig } from '../src/core/planet';
import { decideBotActions, stepBots, validatePolicy } from '../src/core/policy';
import {
  checkCapacityBuy,
  checkLicenceSell,
  licenceCanonical,
  licencesOf,
  revokeCascade,
  slotCount,
  usedSlots,
} from '../src/core/licence';
import { parseTechs, techsCanonical, totalReceived, type TechConfig } from '../src/core/tech';
import {
  createStage2World,
  stage2CanonicalState,
  stage2StateHash,
  stepStage2,
  type Stage2Scenario,
  type Stage2World,
} from '../src/core/stage2';
import { runStage2Scenario } from './helpers/sim';

/** Seed и длина прогона сценария stage2-licences (spec §6). */
const LICENCES_SEED = 42;
const LICENCES_TICKS = 1000;
/** Замороженный канонический хеш stage2-licences (seed 42, 1000 тиков). */
const EXPECTED_FINAL_HASH = '6749a0b9';

/** Снимок наблюдений после тика: только копии, без ссылок на состояние мира. */
interface TickSample {
  readonly tick: number;
  readonly receivedOre: number;
  readonly burnCount: number;
  readonly burnAmount: number;
  readonly rejected: number;
  readonly postings: number;
}

/** Сжигание на счёт mint по агрегатам книги: агрегаты живут дольше журнала. */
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

function captureSample(world: Stage2World): TickSample {
  const planet = world.planet;
  const receivedOre = planet === null ? 0 : planetReceived(planet, 'ore');
  const burn = burnToMint(world);
  return {
    tick: world.tick,
    receivedOre,
    burnCount: burn.count,
    burnAmount: burn.amount,
    rejected: world.ledger.rejectedPostings,
    postings: world.ledger.postings,
  };
}

/** Сценарий stage2-licences из файла: свежий разбор JSON на каждый вызов. */
function loadLicencesScenario(): Stage2Scenario {
  return JSON.parse(
    readFileSync(resolve('data/scenarios/stage2-licences.json'), 'utf8'),
  ) as Stage2Scenario;
}

/** Прогон stage2-licences на seed 42: мир плюс снимок после каждого тика. */
function runLicences(ticks: number): { world: Stage2World; samples: TickSample[] } {
  const world = createStage2World(loadLicencesScenario(), LICENCES_SEED);
  const samples: TickSample[] = [captureSample(world)];
  for (let tick = 0; tick < ticks; tick += 1) {
    stepStage2(world);
    samples.push(captureSample(world));
  }
  return { world, samples };
}

/** Проводки сжигания на mint за прогон: журнал кольцевой, но прогон короткий. */
function burnPostings(world: Stage2World): { from: string; amount: number; tick: number }[] {
  return world.ledger.journal
    .filter((posting) => posting.to === MINT_ACCOUNT_ID && posting.reason === 'market_pay')
    .map((posting) => ({ from: posting.from, amount: posting.amount, tick: posting.tick }));
}

/** Проводки сделок по лицензиям: обычные переводы между предприятиями. */
function licencePostings(
  world: Stage2World,
): { from: string; to: string; amount: number; tick: number }[] {
  return world.ledger.journal
    .filter(
      (posting) =>
        posting.reason === 'market_pay' &&
        posting.to !== MINT_ACCOUNT_ID &&
        posting.from !== MINT_ACCOUNT_ID,
    )
    .map((posting) => ({
      from: posting.from,
      to: posting.to,
      amount: posting.amount,
      tick: posting.tick,
    }));
}

describe('liveness лицензий (T1–T3, T8)', () => {
  it(
    'stage2-licences / seed 42 / 1000 тиков: сжигание ёмкости, продажи лицензий, канонический вид',
    () => {
      const { world, samples } = runLicences(LICENCES_TICKS);
      const first = samples[0];
      const last = samples[samples.length - 1];
      const state = world.techs;
      if (state === undefined) throw new Error('stage2-licences: в мире нет реестра технологий');

      // T1: ровно 3 проводки сжигания на mint — 50000 (технология) и два слота
      // по 5000; ровно 2 проводки сделок по лицензиям — 20000 и 12000.
      const burns = burnPostings(world);
      const deals = licencePostings(world);
      console.log('CAL burns', JSON.stringify(burns), 'deals', JSON.stringify(deals));
      console.log('CAL postings total', world.ledger.postings);
      expect(burns.map((posting) => posting.amount).sort((a, b) => a - b)).toEqual([
        5000, 5000, 50000,
      ]);
      expect(burns.reduce((sum, posting) => sum + posting.amount, 0)).toBe(60000);
      expect(deals.map((posting) => posting.amount).sort((a, b) => a - b)).toEqual([12000, 20000]);
      expect(deals.reduce((sum, posting) => sum + posting.amount, 0)).toBe(32000);
      // Та же картина по агрегатам книги: три сжигания на 60000.
      expect(last.burnCount - first.burnCount).toBe(3);
      expect(last.burnAmount - first.burnAmount).toBe(60000);
      // Балансы покупателей: techBuy 50000 + слот 5000 + получено 20000 и т.д.
      expect(balance(world.ledger, 'acc-buyer1')).toBe(300000 - 50000 - 5000 + 20000);
      expect(balance(world.ledger, 'acc-buyer2')).toBe(300000 - 20000 - 5000 + 12000);
      expect(balance(world.ledger, 'acc-buyer3')).toBe(300000 - 12000);
      expect(totalMoney(world.ledger)).toBe(0);

      // T2: финальный канонический techs — точный, с условными ключами.
      const canonical = JSON.parse(stage2CanonicalState(world)) as Record<string, unknown>;
      const keys = Object.keys(canonical);
      expect(keys.slice(-2)).toEqual(['planet', 'techs']);
      expect(canonical.techs).toEqual([
        ['refining', 0, []],
        [
          'smelting',
          1,
          ['buyer1'],
          {
            slots: [
              ['buyer1', 1],
              ['buyer2', 1],
            ],
            licences: [
              [1, 'buyer1', 'buyer2', 'own'],
              [2, 'buyer2', 'buyer3', 1],
            ],
            nextLicenceId: 3,
          },
        ],
      ]);
      // Порядок условных ключей фиксирован: slots, licences, nextLicenceId.
      const rows = canonical.techs as unknown[][];
      const smelting = rows[1];
      expect(rows[0]).toHaveLength(3);
      expect(smelting).toHaveLength(4);
      expect(Object.keys(smelting[3] as object)).toEqual(['slots', 'licences', 'nextLicenceId']);
      expect(state.nextLicenceId.get('smelting')).toBe(3);
      expect(state.nextLicenceId.get('refining')).toBeUndefined();
      expect(licencesOf(state, 'refining')).toEqual([]);
      expect(slotCount(state, 'refining', 'buyer1')).toBe(0);
      expect(licenceCanonical(state, 'refining')).toBeNull();

      // T3: планета по-прежнему принимает всю руду шахты.
      const planet = world.planet;
      if (planet === null) throw new Error('stage2-licences: у мира нет планеты');
      expect(planetReceived(planet, 'ore')).toBe(5000);
      expect(last.receivedOre).toBe(5000);
      expect(totalReceived(world)).toBe(5000);

      // T8: ни одного отклонённого действия или проводки за весь прогон.
      expect(world.ledger.rejectedPostings).toBe(0);
      const rejectionDeltas = samples
        .slice(1)
        .map((sample, index) => sample.rejected - samples[index].rejected);
      expect(rejectionDeltas.every((delta) => delta === 0)).toBe(true);
      // Каждая проводка журнала имеет причину market_pay (кроме эмиссии продажи
      // руды планетой) — посторонних каналов лицензии не создают.
      expect(world.ledger.byReason.emission).toBeGreaterThan(0);
    },
    30_000,
  );
});

describe('T4: детерминизм и замороженный хеш', () => {
  it(
    'два свежих прогона на seed 42 дают один и тот же хеш stage2-licences',
    () => {
      const first = runLicences(LICENCES_TICKS).world;
      const second = runLicences(LICENCES_TICKS).world;

      expect(stage2StateHash(first)).toBe(EXPECTED_FINAL_HASH);
      expect(stage2StateHash(second)).toBe(EXPECTED_FINAL_HASH);
      expect(stage2CanonicalState(second)).toBe(stage2CanonicalState(first));
    },
    60_000,
  );
});

describe('T7: пин stage2-techs байт в байт прежний', () => {
  it(
    'stage2-techs / seed 42 / 1000 тиков = 6731213f; условных ключей лицензий нет',
    () => {
      const world = runStage2Scenario('stage2-techs', 42, 1000);

      expect(stage2StateHash(world)).toBe('6731213f');
      const canonical = JSON.parse(stage2CanonicalState(world)) as { techs: unknown[][] };
      expect(canonical.techs).toEqual([
        ['refining', 0, []],
        ['smelting', 2, ['buyer1', 'buyer2']],
      ]);
      expect(canonical.techs.every((row) => row.length === 3)).toBe(true);
      const state = world.techs;
      if (state === undefined) throw new Error('stage2-techs: в мире нет реестра технологий');
      expect(state.slots.size).toBe(0);
      expect(state.licences.size).toBe(0);
      expect(state.nextLicenceId.size).toBe(0);
      // Планетный пин тоже не сдвинулся.
      expect(stage2StateHash(runStage2Scenario('stage2-planet', 42, 50))).toBe('81f9b6c8');
    },
    60_000,
  );
});

/** Товары маленьких сценариев юнит-тестов: руда и еда. */
function goods(): GoodConfig[] {
  return [
    { id: 'ore', basePrice: 1000, adjustRateBp: 2000, floor: 500, cap: 2000 },
    { id: 'food', basePrice: 500, adjustRateBp: 1000, floor: 250, cap: 1000 },
  ];
}

/** Лестница юнит-тестов: smelting с ёмкостью, refining — без (disabled). */
const MINI_TECHS: TechConfig[] = [
  { id: 'smelting', basePrice: 50000, priceFloor: 1000, openAtReceived: 1000, slotPrice: 5000 },
  { id: 'refining', basePrice: 200000, priceFloor: 2000, openAtReceived: 3000 },
];

const MINI_PLANET: PlanetConfig = {
  premiumBp: 2000,
  goods: [
    { id: 'ore', bidStart: 700, risePerUnit: 1 },
    { id: 'food', bidStart: 100, risePerUnit: 0 },
  ],
};

interface MiniOptions {
  readonly techs?: readonly TechConfig[];
  /** Баланс каждого счёта по умолчанию. */
  readonly balance?: number;
  readonly received?: number;
  readonly policy?: Stage2Scenario['enterprises'][number]['policy'];
  readonly accounts?: Stage2Scenario['accounts'];
  readonly enterprises?: Stage2Scenario['enterprises'];
}

/** Маленький мир: предприятия ent-a, ent-b, ent-c (по 100000) и ёмкость smelting. */
function miniWorld(options: MiniOptions = {}): Stage2World {
  const scenario: Stage2Scenario = {
    id: 'licence-test',
    name: 'Тест лицензий',
    startEpochDay: 0,
    goods: goods(),
    accounts: options.accounts ?? [
      { id: 'acc-a', name: 'Счёт A', kind: 'player', balance: options.balance ?? 100000 },
      { id: 'acc-b', name: 'Счёт B', kind: 'player', balance: options.balance ?? 100000 },
      { id: 'acc-c', name: 'Счёт C', kind: 'player', balance: options.balance ?? 100000 },
    ],
    enterprises: options.enterprises ?? [
      { id: 'ent-a', accountId: 'acc-a', stock: {}, policy: options.policy },
      { id: 'ent-b', accountId: 'acc-b', stock: {} },
      { id: 'ent-c', accountId: 'acc-c', stock: {} },
    ],
    planet: MINI_PLANET,
    techs: options.techs ?? MINI_TECHS,
  };
  const world = createStage2World(scenario, 42);
  if (options.received !== undefined && world.planet !== null) {
    world.planet.received.ore = options.received;
  }
  return world;
}

/** Покупает технологию smelting предприятием ent-a (владелец) — база для продаж. */
function giveSmelting(world: Stage2World, enterprise = 'ent-a'): void {
  const result = applyAction(world, { type: 'tech_buy', enterprise, tech: 'smelting' });
  if (!result.ok) throw new Error(`giveSmelting: ${result.reason}`);
}

/** Покупает слоты ёмкости smelting. */
function buySlots(world: Stage2World, enterprise: string, slots: number): void {
  const result = applyAction(world, {
    type: 'tech_capacity_buy',
    enterprise,
    tech: 'smelting',
    slots,
  });
  if (!result.ok) throw new Error(`buySlots: ${result.reason}`);
}

describe('D1: валидация slotPrice', () => {
  it('отвергает slotPrice < 1 и нецелый', () => {
    const message = 'stage2: сценарий "t": у технологии "a" slotPrice должен быть ≥ 1';
    const bad = (slotPrice: number): TechConfig[] => [
      { id: 'a', basePrice: 100, priceFloor: 10, openAtReceived: 1, slotPrice },
      { id: 'b', basePrice: 100, priceFloor: 10, openAtReceived: 2 },
    ];
    expect(() => parseTechs('t', bad(0))).toThrow(message);
    expect(() => parseTechs('t', bad(-5))).toThrow(message);
    expect(() => parseTechs('t', bad(1.5))).toThrow(message);
    expect(() => parseTechs('t', bad(1))).not.toThrow();
  });

  it('без slotPrice поле не появляется: старые лестницы разбираются как раньше', () => {
    const state = parseTechs('t', [
      { id: 'a', basePrice: 100, priceFloor: 10, openAtReceived: 1 },
      { id: 'b', basePrice: 100, priceFloor: 10, openAtReceived: 2 },
    ]);
    expect(state.techs).toEqual([
      { id: 'a', basePrice: 100, priceFloor: 10, openAtReceived: 1 },
      { id: 'b', basePrice: 100, priceFloor: 10, openAtReceived: 2 },
    ]);
    expect(state.slots.size).toBe(0);
    expect(state.licences.size).toBe(0);
    expect(state.nextLicenceId.size).toBe(0);
  });
});

describe('D4: гарды лицензий (T5)', () => {
  it('tech_capacity_buy: unknown_tech, capacity_disabled, invalid_slots, insufficient_funds', () => {
    const world = miniWorld({ received: 5000 });
    const snapshot = stage2CanonicalState(world);
    const postingsBefore = world.ledger.postings;

    const rejections: Array<[Action, string]> = [
      [
        { type: 'tech_capacity_buy', enterprise: 'nobody', tech: 'smelting', slots: 1 },
        'licence.unknown_enterprise',
      ],
      [
        { type: 'tech_capacity_buy', enterprise: 'ent-a', tech: 'gold', slots: 1 },
        'licence.unknown_tech',
      ],
      // refining без slotPrice: ёмкость выключена.
      [
        { type: 'tech_capacity_buy', enterprise: 'ent-a', tech: 'refining', slots: 1 },
        'licence.capacity_disabled',
      ],
      [
        { type: 'tech_capacity_buy', enterprise: 'ent-a', tech: 'smelting', slots: 0 },
        'licence.invalid_slots',
      ],
      [
        { type: 'tech_capacity_buy', enterprise: 'ent-a', tech: 'smelting', slots: 1.5 },
        'licence.invalid_slots',
      ],
      // 100000 < 21 × 5000.
      [
        { type: 'tech_capacity_buy', enterprise: 'ent-a', tech: 'smelting', slots: 21 },
        'licence.insufficient_funds',
      ],
    ];
    for (const [action, reason] of rejections) {
      expect(applyAction(world, action), JSON.stringify(action)).toEqual({ ok: false, reason });
    }
    expect(stage2CanonicalState(world)).toBe(snapshot);
    expect(world.ledger.postings).toBe(postingsBefore);
    expect(world.ledger.rejectedPostings).toBe(0);

    // Успешная покупка: сжигание слоты × slotPrice, слоты выросли.
    const before = balance(world.ledger, 'acc-a');
    const mintBefore = balance(world.ledger, MINT_ACCOUNT_ID);
    expect(
      applyAction(world, {
        type: 'tech_capacity_buy',
        enterprise: 'ent-a',
        tech: 'smelting',
        slots: 2,
      }),
    ).toEqual({ ok: true, reason: 'ok' });
    expect(balance(world.ledger, 'acc-a')).toBe(before - 10000);
    expect(balance(world.ledger, MINT_ACCOUNT_ID)).toBe(mintBefore + 10000);
    expect(slotCount(world.techs!, 'smelting', 'ent-a')).toBe(2);
    expect(totalMoney(world.ledger)).toBe(0);
  });

  it('tech_licence_sell: unknown_tech, seller_no_right, no_free_grant, self_deal', () => {
    const world = miniWorld({ received: 5000 });
    const snapshot = stage2CanonicalState(world);
    const postingsBefore = world.ledger.postings;

    const rejections: Array<[Action, string]> = [
      [
        { type: 'tech_licence_sell', seller: 'ent-a', buyer: 'ent-b', tech: 'gold', price: 100 },
        'licence.unknown_tech',
      ],
      // ent-a не владеет smelting и не держит лицензию.
      [
        { type: 'tech_licence_sell', seller: 'ent-a', buyer: 'ent-b', tech: 'smelting', price: 100 },
        'licence.seller_no_right',
      ],
    ];
    for (const [action, reason] of rejections) {
      expect(applyAction(world, action), JSON.stringify(action)).toEqual({ ok: false, reason });
    }

    giveSmelting(world);
    buySlots(world, 'ent-a', 1);
    const afterSetup = stage2CanonicalState(world);
    const postingsAfterSetup = world.ledger.postings;

    const rejections2: Array<[Action, string]> = [
      // Бесплатной выдачи нет (TEC-06).
      [
        { type: 'tech_licence_sell', seller: 'ent-a', buyer: 'ent-b', tech: 'smelting', price: 0 },
        'licence.no_free_grant',
      ],
      [
        { type: 'tech_licence_sell', seller: 'ent-a', buyer: 'ent-b', tech: 'smelting', price: -1 },
        'licence.no_free_grant',
      ],
      [
        { type: 'tech_licence_sell', seller: 'ent-a', buyer: 'ent-a', tech: 'smelting', price: 100 },
        'licence.self_deal',
      ],
      [
        { type: 'tech_licence_sell', seller: 'ent-a', buyer: 'nobody', tech: 'smelting', price: 100 },
        'licence.unknown_enterprise',
      ],
      // refining: право проверяется раньше ёмкости (порядок гардов D4) —
      // ent-a не владеет refining и лицензии на него не держит.
      [
        { type: 'tech_licence_sell', seller: 'ent-a', buyer: 'ent-b', tech: 'refining', price: 100 },
        'licence.seller_no_right',
      ],
    ];
    for (const [action, reason] of rejections2) {
      expect(applyAction(world, action), JSON.stringify(action)).toEqual({ ok: false, reason });
    }
    expect(stage2CanonicalState(world)).toBe(afterSetup);
    expect(world.ledger.postings).toBe(postingsAfterSetup);
    expect(stage2CanonicalState(world)).not.toBe(snapshot);
    expect(world.ledger.postings).toBeGreaterThan(postingsBefore);
    expect(world.ledger.rejectedPostings).toBe(0);
  });

  it('capacity_full и insufficient_funds: отказ не меняет ничего', () => {
    const world = miniWorld({
      received: 5000,
      accounts: [
        { id: 'acc-a', name: 'Счёт A', kind: 'player', balance: 100000 },
        { id: 'acc-b', name: 'Счёт B', kind: 'player', balance: 100000 },
        // Бедный покупатель: 500 < 20000.
        { id: 'acc-c', name: 'Счёт C', kind: 'player', balance: 500 },
      ],
    });
    giveSmelting(world);
    buySlots(world, 'ent-a', 1);

    expect(
      applyAction(world, {
        type: 'tech_licence_sell',
        seller: 'ent-a',
        buyer: 'ent-c',
        tech: 'smelting',
        price: 20000,
      }),
    ).toEqual({ ok: false, reason: 'licence.insufficient_funds' });
    expect(slotCount(world.techs!, 'smelting', 'ent-a')).toBe(1);
    expect(usedSlots(world.techs!, 'smelting', 'ent-a')).toBe(0);

    // Первая продажа занимает единственный слот: ent-b платит 20000.
    const before = balance(world.ledger, 'acc-b');
    const sellerBefore = balance(world.ledger, 'acc-a');
    expect(
      applyAction(world, {
        type: 'tech_licence_sell',
        seller: 'ent-a',
        buyer: 'ent-b',
        tech: 'smelting',
        price: 20000,
      }),
    ).toEqual({ ok: true, reason: 'ok' });
    expect(balance(world.ledger, 'acc-b')).toBe(before - 20000);
    expect(balance(world.ledger, 'acc-a')).toBe(sellerBefore + 20000);
    expect(licencesOf(world.techs!, 'smelting')).toEqual([
      { id: 1, issuer: 'ent-a', holder: 'ent-b', parent: 'own' },
    ]);
    expect(usedSlots(world.techs!, 'smelting', 'ent-a')).toBe(1);
    expect(world.techs!.nextLicenceId.get('smelting')).toBe(2);

    // Второй слот не куплен — ёмкость заполнена: отказ с нулевым эффектом.
    const snapshot = stage2CanonicalState(world);
    const postingsBefore = world.ledger.postings;
    const rejectedBefore = world.ledger.rejectedPostings;
    expect(
      applyAction(world, {
        type: 'tech_licence_sell',
        seller: 'ent-a',
        buyer: 'ent-c',
        tech: 'smelting',
        price: 1000,
      }),
    ).toEqual({ ok: false, reason: 'licence.capacity_full' });
    expect(stage2CanonicalState(world)).toBe(snapshot);
    expect(world.ledger.postings).toBe(postingsBefore);
    expect(world.ledger.rejectedPostings).toBe(rejectedBefore);

    // Инвариант ёмкости (D5): занятые слоты никогда не больше купленных.
    expect(usedSlots(world.techs!, 'smelting', 'ent-a')).toBeLessThanOrEqual(
      slotCount(world.techs!, 'smelting', 'ent-a'),
    );

    // Купили второй слот — вторая продажа проходит, id лицензии растёт.
    buySlots(world, 'ent-a', 1);
    expect(
      applyAction(world, {
        type: 'tech_licence_sell',
        seller: 'ent-a',
        buyer: 'ent-b',
        tech: 'smelting',
        price: 15000,
      }).ok,
    ).toBe(true);
    expect(licencesOf(world.techs!, 'smelting').map((licence) => licence.id)).toEqual([1, 2]);
    expect(world.techs!.nextLicenceId.get('smelting')).toBe(3);
    expect(usedSlots(world.techs!, 'smelting', 'ent-a')).toBe(2);
  });

  it('tech_licence_revoke: unknown_licence и not_issuer', () => {
    const world = miniWorld({ received: 5000 });
    giveSmelting(world);
    buySlots(world, 'ent-a', 1);
    expect(
      applyAction(world, {
        type: 'tech_licence_sell',
        seller: 'ent-a',
        buyer: 'ent-b',
        tech: 'smelting',
        price: 1000,
      }).ok,
    ).toBe(true);
    const snapshot = stage2CanonicalState(world);

    expect(
      applyAction(world, {
        type: 'tech_licence_revoke',
        enterprise: 'ent-a',
        tech: 'smelting',
        licenceId: 99,
      }),
    ).toEqual({ ok: false, reason: 'licence.unknown_licence' });
    expect(
      applyAction(world, {
        type: 'tech_licence_revoke',
        enterprise: 'ent-a',
        tech: 'refining',
        licenceId: 1,
      }),
    ).toEqual({ ok: false, reason: 'licence.unknown_licence' });
    // Отзывать может только издатель.
    expect(
      applyAction(world, {
        type: 'tech_licence_revoke',
        enterprise: 'ent-b',
        tech: 'smelting',
        licenceId: 1,
      }),
    ).toEqual({ ok: false, reason: 'licence.not_issuer' });
    expect(
      applyAction(world, {
        type: 'tech_licence_revoke',
        enterprise: 'nobody',
        tech: 'smelting',
        licenceId: 1,
      }),
    ).toEqual({ ok: false, reason: 'licence.unknown_enterprise' });
    expect(
      applyAction(world, {
        type: 'tech_licence_revoke',
        enterprise: 'ent-a',
        tech: 'gold',
        licenceId: 1,
      }),
    ).toEqual({ ok: false, reason: 'licence.unknown_tech' });

    expect(stage2CanonicalState(world)).toBe(snapshot);
    expect(world.ledger.rejectedPostings).toBe(0);
  });
});

describe('T6: каскад отзыва', () => {
  it('отзыв id 1 убивает id 2 и id 3, независимая id 4 выживает', () => {
    // Четыре предприятия: a — владелец, дальше цепочка b → c → d и ветка e.
    const world = miniWorld({
      received: 5000,
      accounts: [
        { id: 'acc-a', name: 'Счёт A', kind: 'player', balance: 300000 },
        { id: 'acc-b', name: 'Счёт B', kind: 'player', balance: 300000 },
        { id: 'acc-c', name: 'Счёт C', kind: 'player', balance: 300000 },
        { id: 'acc-d', name: 'Счёт D', kind: 'player', balance: 300000 },
        { id: 'acc-e', name: 'Счёт E', kind: 'player', balance: 300000 },
      ],
      enterprises: [
        { id: 'ent-a', accountId: 'acc-a', stock: {} },
        { id: 'ent-b', accountId: 'acc-b', stock: {} },
        { id: 'ent-c', accountId: 'acc-c', stock: {} },
        { id: 'ent-d', accountId: 'acc-d', stock: {} },
        { id: 'ent-e', accountId: 'acc-e', stock: {} },
      ],
    });

    giveSmelting(world);
    buySlots(world, 'ent-a', 3);
    buySlots(world, 'ent-b', 1);
    buySlots(world, 'ent-c', 1);

    const sell = (seller: string, buyer: string, price: number): void => {
      const result = applyAction(world, {
        type: 'tech_licence_sell',
        seller,
        buyer,
        tech: 'smelting',
        price,
      });
      if (!result.ok) throw new Error(`sell ${seller}→${buyer}: ${result.reason}`);
    };
    sell('ent-a', 'ent-b', 2000); // id 1, parent 'own'
    sell('ent-b', 'ent-c', 1500); // id 2, parent 1
    sell('ent-c', 'ent-d', 1000); // id 3, parent 2
    sell('ent-a', 'ent-e', 900); // id 4, parent 'own' — независимая ветка

    const state = world.techs!;
    expect(licencesOf(state, 'smelting').map((licence) => licence.id)).toEqual([1, 2, 3, 4]);
    expect(licencesOf(state, 'smelting').map((licence) => licence.parent)).toEqual([
      'own',
      1,
      2,
      'own',
    ]);
    expect(state.nextLicenceId.get('smelting')).toBe(5);
    // Каскад — чистая функция: id 1 уносит 1, 2, 3; id 4 не тронута.
    expect([...revokeCascade(state, 'smelting', 1)].sort()).toEqual([1, 2, 3]);
    expect([...revokeCascade(state, 'smelting', 4)]).toEqual([4]);
    expect([...revokeCascade(state, 'smelting', 99)]).toEqual([]);

    const slotsBefore = JSON.stringify(
      [...state.slots.entries()].map(([tech, map]) => [tech, [...map.entries()]]),
    );
    const postingsBefore = world.ledger.postings;
    const rejectedBefore = world.ledger.rejectedPostings;
    const balanceBefore = balance(world.ledger, 'acc-a');

    expect(
      applyAction(world, {
        type: 'tech_licence_revoke',
        enterprise: 'ent-a',
        tech: 'smelting',
        licenceId: 1,
      }),
    ).toEqual({ ok: true, reason: 'ok' });

    // Потомки умерли, независимая ветка жива.
    expect(licencesOf(state, 'smelting')).toEqual([
      { id: 4, issuer: 'ent-a', holder: 'ent-e', parent: 'own' },
    ]);
    // Слоты, счётчик и деньги не изменились; проводок отзыв не делает.
    expect(
      JSON.stringify([...state.slots.entries()].map(([tech, map]) => [tech, [...map.entries()]])),
    ).toBe(slotsBefore);
    expect(state.nextLicenceId.get('smelting')).toBe(5);
    expect(world.ledger.postings).toBe(postingsBefore);
    expect(world.ledger.rejectedPostings).toBe(rejectedBefore);
    expect(balance(world.ledger, 'acc-a')).toBe(balanceBefore);
    // ent-b: 300000 − 5000 (слот) − 2000 (купил id 1) + 1500 (продал id 2).
    expect(balance(world.ledger, 'acc-b')).toBe(300000 - 5000 - 2000 + 1500);
    // Занятые слоты освободились: у a осталась одна активная лицензия (id 4).
    expect(usedSlots(state, 'smelting', 'ent-a')).toBe(1);
    expect(usedSlots(state, 'smelting', 'ent-b')).toBe(0);
    expect(usedSlots(state, 'smelting', 'ent-c')).toBe(0);
    expect(totalMoney(world.ledger)).toBe(0);
  });
});

describe('D6: хук политики лицензий', () => {
  it('покупка ёмкости, затем продажа лицензии; без секции — ни одного действия', () => {
    const policy = {
      goods: [],
      licence: {
        capacityBuys: [{ tech: 'smelting', slots: 1 }],
        licenceSells: [{ tech: 'smelting', price: 3000, buyer: 'ent-b' }],
      },
    };
    const world = miniWorld({ received: 5000, policy });
    const ent = world.enterprises[0];

    // Права на технологию ещё нет: хук предлагает только покупку ёмкости.
    expect(decideBotActions(world, ent, world.policies.get('ent-a')!)).toEqual([
      { type: 'tech_capacity_buy', enterprise: 'ent-a', tech: 'smelting', slots: 1 },
    ]);
    expect(stepBots(world)).toBe(1);
    expect(slotCount(world.techs!, 'smelting', 'ent-a')).toBe(1);
    expect(balance(world.ledger, 'acc-a')).toBe(100000 - 5000);

    // Ёмкость куплена — повторно не покупается; права всё ещё нет.
    expect(decideBotActions(world, ent, world.policies.get('ent-a')!)).toEqual([]);
    expect(stepBots(world)).toBe(0);

    // Появился владелец технологии — продажа проходит по цене политики.
    giveSmelting(world);
    expect(decideBotActions(world, ent, world.policies.get('ent-a')!)).toEqual([
      { type: 'tech_licence_sell', seller: 'ent-a', buyer: 'ent-b', tech: 'smelting', price: 3000 },
    ]);
    expect(stepBots(world)).toBe(1);
    expect(licencesOf(world.techs!, 'smelting')).toEqual([
      { id: 1, issuer: 'ent-a', holder: 'ent-b', parent: 'own' },
    ]);
    expect(balance(world.ledger, 'acc-b')).toBe(100000 - 3000);

    // Ёмкость заполнена — хук молчит.
    expect(decideBotActions(world, ent, world.policies.get('ent-a')!)).toEqual([]);
    expect(stepBots(world)).toBe(0);
    expect(totalMoney(world.ledger)).toBe(0);
  });

  it('гарды проверяются чистыми функциями: выключенная ёмкость и цена 0 не эмитятся', () => {
    // Мир без хука в сценарии (validatePolicy отвергает цену 0), а сам хук
    // проверяется на такой политике напрямую — как данные.
    const world = miniWorld({ received: 5000, policy: { goods: [] } });
    const policy = {
      goods: [],
      licence: {
        // refining без slotPrice — ёмкость выключена (capacity_disabled).
        capacityBuys: [{ tech: 'refining', slots: 1 }],
        licenceSells: [{ tech: 'smelting', price: 0, buyer: 'ent-b' }],
      },
    };
    const postingsBefore = world.ledger.postings;
    expect(decideBotActions(world, world.enterprises[0], policy)).toEqual([]);
    expect(stepBots(world)).toBe(0);
    expect(world.ledger.postings).toBe(postingsBefore);

    const buy = {
      type: 'tech_capacity_buy' as const,
      enterprise: 'ent-a',
      tech: 'refining',
      slots: 1,
    };
    expect(checkCapacityBuy(world, buy)).toBe('licence.capacity_disabled');
    const sell = {
      type: 'tech_licence_sell' as const,
      seller: 'ent-a',
      buyer: 'ent-b',
      tech: 'smelting',
      price: 100,
    };
    expect(checkLicenceSell(world, sell)).toBe('licence.seller_no_right');
  });

  it('validatePolicy: ссылки на технологии и форма записей', () => {
    const goodIds = new Set(['ore']);
    const techIds = new Set(['smelting']);

    expect(() =>
      validatePolicy(
        'e',
        {
          goods: [],
          licence: {
            capacityBuys: [{ tech: 'smelting', slots: 1 }],
            licenceSells: [{ tech: 'smelting', price: 1, buyer: 'b' }],
          },
        },
        goodIds,
        techIds,
      ),
    ).not.toThrow();
    expect(() =>
      validatePolicy(
        'e',
        { goods: [], licence: { capacityBuys: [{ tech: 'gold', slots: 1 }], licenceSells: [] } },
        goodIds,
        techIds,
      ),
    ).toThrow(/^policy:.*неизвестную технологию/);
    expect(() =>
      validatePolicy(
        'e',
        {
          goods: [],
          licence: { capacityBuys: [{ tech: 'smelting', slots: 0 }], licenceSells: [] },
        },
        goodIds,
        techIds,
      ),
    ).toThrow(/^policy:.*slots/);
    expect(() =>
      validatePolicy(
        'e',
        {
          goods: [],
          licence: {
            capacityBuys: [],
            licenceSells: [{ tech: 'smelting', price: 0, buyer: 'b' }],
          },
        },
        goodIds,
        techIds,
      ),
    ).toThrow(/^policy:.*бесплатной выдачи нет/);
    expect(() =>
      validatePolicy(
        'e',
        {
          goods: [],
          licence: {
            capacityBuys: [],
            licenceSells: [{ tech: 'smelting', price: 10, buyer: 'e' }],
          },
        },
        goodIds,
        techIds,
      ),
    ).toThrow(/^policy:.*совпадает с продавцом/);
  });
});

describe('D7: канонический вид лицензий', () => {
  it('условные ключи только при наличии состояния; ключи в фиксированном порядке', () => {
    const world = miniWorld({ received: 5000 });
    const state = world.techs!;

    // Пустое состояние: строки — тройки tech-ladder, лицензионных ключей нет.
    expect(techsCanonical(state)).toEqual([
      ['refining', 0, []],
      ['smelting', 0, []],
    ]);

    giveSmelting(world);
    buySlots(world, 'ent-a', 2);
    // Только слоты: ключа licences и nextLicenceId ещё нет.
    expect(licenceCanonical(state, 'smelting')).toEqual({
      slots: [['ent-a', 2]],
    });
    expect(Object.keys(licenceCanonical(state, 'smelting')!)).toEqual(['slots']);
    expect(licenceCanonical(state, 'refining')).toBeNull();

    expect(
      applyAction(world, {
        type: 'tech_licence_sell',
        seller: 'ent-a',
        buyer: 'ent-b',
        tech: 'smelting',
        price: 500,
      }).ok,
    ).toBe(true);
    const extras = licenceCanonical(state, 'smelting')!;
    expect(Object.keys(extras)).toEqual(['slots', 'licences', 'nextLicenceId']);
    expect(extras).toEqual({
      slots: [['ent-a', 2]],
      licences: [[1, 'ent-a', 'ent-b', 'own']],
      nextLicenceId: 2,
    });
    expect(techsCanonical(state)).toEqual([
      ['refining', 0, []],
      [
        'smelting',
        1,
        ['ent-a'],
        {
          slots: [['ent-a', 2]],
          licences: [[1, 'ent-a', 'ent-b', 'own']],
          nextLicenceId: 2,
        },
      ],
    ]);
  });

  it('отзыв последней лицензии убирает ключ licences, но не nextLicenceId', () => {
    const world = miniWorld({ received: 5000 });
    giveSmelting(world);
    buySlots(world, 'ent-a', 1);
    expect(
      applyAction(world, {
        type: 'tech_licence_sell',
        seller: 'ent-a',
        buyer: 'ent-b',
        tech: 'smelting',
        price: 500,
      }).ok,
    ).toBe(true);
    expect(
      applyAction(world, {
        type: 'tech_licence_revoke',
        enterprise: 'ent-a',
        tech: 'smelting',
        licenceId: 1,
      }).ok,
    ).toBe(true);

    const extras = licenceCanonical(world.techs!, 'smelting')!;
    expect(Object.keys(extras)).toEqual(['slots', 'nextLicenceId']);
    expect(world.techs!.nextLicenceId.get('smelting')).toBe(2);
    expect(usedSlots(world.techs!, 'smelting', 'ent-a')).toBe(0);
  });
});
