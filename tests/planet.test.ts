/**
 * Планета (spec planet-anchor): контрагент ВНЕ реестра предприятий, без счёта.
 * Покупает любой товар по растущему bid (эмиссия со счёта mint) и продаёт по
 * bid + премия (платёж на счёт mint, сжигание).
 *
 * Главный тест гоняет сценарий stage2-planet (seed 42, 50 тиков) ровно как CLI
 * (stepStage2, боты — система реестра №1) и снимает после каждого тика только
 * копии: счётчик emission, приход market_pay на счёт mint, received/bid/ask по
 * товарам и счётчик отказов (плюс база на тике 0 для дельт). Наблюдение
 * read-only — stateHash от сэмплирования не меняется. Проверяются приёмочные
 * пункты P1–P8 и замороженный хеш.
 *
 * Юнит-тесты ниже проверяют формулы D2, гарды действий D3/D4, хук политики D5,
 * условный ключ канонического состояния D6, валидацию секции D8 и то, что
 * планета не попадает в реестр предприятий и счетов (D1).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { applyAction, type Action } from '../src/core/action';
import { stockOf } from '../src/core/enterprise';
import { balance, MINT_ACCOUNT_ID, totalMoney } from '../src/core/ledger';
import type { GoodConfig } from '../src/core/market';
import {
  parsePlanet,
  planetAsk,
  planetBid,
  planetReceived,
  type PlanetConfig,
} from '../src/core/planet';
import { decideBotActions, stepBots } from '../src/core/policy';
import {
  createStage2World,
  stage2CanonicalState,
  stage2StateHash,
  stepStage2,
  type Stage2Scenario,
  type Stage2World,
} from '../src/core/stage2';
import { runStage2Scenario } from './helpers/sim';

/** Seed и длина прогона сценария stage2-planet (§9 спеки). */
const PLANET_SEED = 42;
const PLANET_TICKS = 50;
/** Замороженный канонический хеш stage2-planet (seed 42, 50 тиков). */
const EXPECTED_FINAL_HASH = '81f9b6c8';

/** Накопленный приход market_pay на счёт mint: число проводок и сумма. */
interface MintBurn {
  readonly count: number;
  readonly amount: number;
}

/** Снимок наблюдений после тика: только копии, без ссылок на состояние мира. */
interface TickSample {
  readonly tick: number;
  /** Счётчик успешных проводок emission (открытие счетов + эмиссия планеты). */
  readonly emission: number;
  /** Накопленный приход market_pay на счёт mint (сжигание). */
  readonly burn: MintBurn;
  readonly received: Map<string, number>;
  readonly bids: Map<string, number>;
  readonly asks: Map<string, number>;
  readonly rejected: number;
}

/** Сценарий stage2-planet из файла: свежий разбор JSON на каждый вызов. */
function loadPlanetScenario(): Stage2Scenario {
  // Рабочий каталог vitest — корень репозитория, как в tests/liveness.test.ts.
  return JSON.parse(
    readFileSync(resolve('data/scenarios/stage2-planet.json'), 'utf8'),
  ) as Stage2Scenario;
}

/**
 * Сумма прихода market_pay на счёт mint по агрегатам книги. Агрегаты хранят
 * суммы по (тик, счёт, причина, направление) навсегда, поэтому журнал
 * (кольцевой буфер) для наблюдения не нужен.
 */
function burnToMint(world: Stage2World): MintBurn {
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
  const bids = new Map<string, number>();
  const asks = new Map<string, number>();
  if (planet !== null) {
    for (const good of planet.perGood.keys()) {
      received.set(good, planetReceived(planet, good));
      bids.set(good, planetBid(planet, good));
      asks.set(good, planetAsk(planet, good));
    }
  }
  return {
    tick: world.tick,
    emission: world.ledger.byReason.emission,
    burn: burnToMint(world),
    received,
    bids,
    asks,
    rejected: world.ledger.rejectedPostings,
  };
}

/** Прогон stage2-planet на seed 42: мир плюс снимок после каждого тика (и база на тике 0). */
function runPlanet(ticks: number): { world: Stage2World; samples: TickSample[] } {
  const world = createStage2World(loadPlanetScenario(), PLANET_SEED);
  // Снимок тика 0 — база для дельт: сам он ничего не проверяет.
  const samples: TickSample[] = [captureSample(world)];
  for (let tick = 0; tick < ticks; tick += 1) {
    stepStage2(world);
    samples.push(captureSample(world));
  }
  return { world, samples };
}

describe('liveness планеты (P1–P8)', () => {
  it(
    'stage2-planet / seed 42 / 50 тиков: эмиссия, сжигание, премия и замороженный хеш',
    () => {
      const scenario = loadPlanetScenario();
      const goodIds = scenario.goods.map((good) => good.id);
      const { world, samples } = runPlanet(PLANET_TICKS);
      const first = samples[0];
      const last = samples[samples.length - 1];
      const planet = world.planet;
      if (planet === null) throw new Error('stage2-planet: у мира нет планеты');

      // P1: emission сверх открытия счетов — по дельте снимков, не по сырому счётчику.
      const emissionAfterStart = last.emission - first.emission;
      expect(emissionAfterStart).toBeGreaterThanOrEqual(1);
      const emissionDeltas = samples
        .slice(1)
        .map((sample, index) => sample.emission - samples[index].emission);
      expect(emissionDeltas.some((delta) => delta >= 1)).toBe(true);
      expect(emissionDeltas.every((delta) => delta >= 0)).toBe(true);

      // P2: сжигание — проводки market_pay НА счёт mint (по дельте агрегатов).
      const burnCount = last.burn.count - first.burn.count;
      const burnAmount = last.burn.amount - first.burn.amount;
      expect(burnCount).toBeGreaterThanOrEqual(1);
      expect(burnAmount).toBeGreaterThanOrEqual(1);
      const burnDeltas = samples
        .slice(1)
        .map((sample, index) => sample.burn.count - samples[index].burn.count);
      expect(burnDeltas.some((delta) => delta >= 1)).toBe(true);

      // P3: планета купила товар — received(ore) вырос к тику 50.
      expect(last.received.get('ore') ?? 0).toBeGreaterThanOrEqual(1);
      expect(planetReceived(planet, 'ore')).toBeGreaterThanOrEqual(1);
      // bid растёт ровно от купленного: bidStart 700 + received × 1.
      expect(planetBid(planet, 'ore')).toBe(700 + planetReceived(planet, 'ore'));

      // P4: ask ≥ bid × (1 + premiumBp / 10000) на каждом тике по каждому товару.
      const premiumViolations: string[] = [];
      for (const sample of samples) {
        for (const good of goodIds) {
          const bid = sample.bids.get(good) ?? 0;
          const ask = sample.asks.get(good) ?? 0;
          if (ask * 10000 < bid * (10000 + planet.premiumBp)) {
            premiumViolations.push(
              `тик ${sample.tick}, ${good}: ask ${ask} < bid ${bid} × (1 + ${planet.premiumBp}/10000)`,
            );
          }
        }
      }
      expect(premiumViolations).toEqual([]);

      // P5: bid монотонно не убывает по тикам для каждого товара.
      const bidViolations: string[] = [];
      for (const good of goodIds) {
        let previous = -1;
        for (const sample of samples) {
          const bid = sample.bids.get(good) ?? 0;
          if (bid < previous) {
            bidViolations.push(`тик ${sample.tick}, ${good}: bid ${bid} < ${previous}`);
          }
          previous = bid;
        }
      }
      expect(bidViolations).toEqual([]);

      // P8: ни одной отклонённой проводки за весь прогон (дельты по тикам).
      expect(world.ledger.rejectedPostings).toBe(0);
      const rejectionDeltas = samples
        .slice(1)
        .map((sample, index) => sample.rejected - samples[index].rejected);
      expect(rejectionDeltas.every((delta) => delta === 0)).toBe(true);

      // P7 / замороженный хеш: канонический хеш финального состояния.
      expect(stage2StateHash(world)).toBe(EXPECTED_FINAL_HASH);
    },
    30_000,
  );

  it(
    'P7: два свежих прогона на seed 42 дают один и тот же хеш',
    () => {
      const first = runPlanet(PLANET_TICKS).world;
      const second = runPlanet(PLANET_TICKS).world;

      expect(stage2StateHash(first)).toBe(EXPECTED_FINAL_HASH);
      expect(stage2StateHash(second)).toBe(EXPECTED_FINAL_HASH);
      expect(stage2CanonicalState(second)).toBe(stage2CanonicalState(first));
    },
    30_000,
  );

  it(
    'P6: прежние золотые хеши не сдвинулись',
    () => {
      // Полная золотая таблица и все пины живости проверяются своими тестами
      // (tests/golden.test.ts, tests/*-liveness.test.ts) и scripts/verify.mjs;
      // здесь — выборочная страховка, что планета не тронула прежние сценарии.
      expect(stage2StateHash(runStage2Scenario('stage2', 42, 0))).toBe('7f18f2ed');
      expect(stage2StateHash(runStage2Scenario('stage2', 42, 1000))).toBe('9ac6efb1');
      expect(stage2StateHash(runStage2Scenario('stage2-bots', 42, 1000))).toBe('5c308457');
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

interface MiniOptions {
  readonly planet?: PlanetConfig;
  /** Баланс единственного счёта acc-a (по умолчанию 100000). */
  readonly balance?: number;
  readonly stock?: Readonly<Record<string, number>>;
  readonly limits?: Readonly<Record<string, number>>;
  readonly policy?: Stage2Scenario['enterprises'][number]['policy'];
}

/** Маленький мир: один счёт acc-a и одно предприятие ent-a на острове по умолчанию. */
function miniWorld(options: MiniOptions = {}): Stage2World {
  const limits = options.limits ?? { ore: 100, food: 100 };
  const scenario: Stage2Scenario = {
    id: 'planet-test',
    name: 'Тест планеты',
    startEpochDay: 0,
    goods: goods(),
    accounts: [
      { id: 'acc-a', name: 'Счёт A', kind: 'player', balance: options.balance ?? 100000 },
    ],
    enterprises: [
      {
        id: 'ent-a',
        accountId: 'acc-a',
        stock: options.stock ?? {},
        modules: [{ kind: 'storage', id: 'store-a', limits: { ...limits } }],
        policy: options.policy,
      },
    ],
  };
  const withPlanet = options.planet === undefined ? scenario : { ...scenario, planet: options.planet };
  return createStage2World(withPlanet, 42);
}

describe('D1: планета вне реестра', () => {
  it('не предприятие и не счёт; торгует ВСЕМИ товарами сценария', () => {
    const world = miniWorld({ planet: { premiumBp: 2000 } });

    expect(world.enterprises.map((enterprise) => enterprise.id)).toEqual(['ent-a']);
    expect([...world.ledger.accounts.keys()]).not.toContain('planet');
    expect(world.planet).not.toBeNull();
    expect(world.planet?.premiumBp).toBe(2000);
    expect([...(world.planet?.perGood.keys() ?? [])].sort()).toEqual(['food', 'ore']);
  });
});

describe('D2: формулы планеты', () => {
  it('умолчания: premiumBp 2000, bidStart = basePrice, risePerUnit 0', () => {
    const planet = parsePlanet('t', {}, goods());

    expect(planet.premiumBp).toBe(2000);
    expect(planetBid(planet, 'ore')).toBe(1000);
    expect(planetBid(planet, 'food')).toBe(500);
    // ask = bid + ceil(bid × 2000 / 10000) = bid + bid / 5
    expect(planetAsk(planet, 'ore')).toBe(1200);
    expect(planetAsk(planet, 'food')).toBe(600);
  });

  it('bid = bidStart + received × risePerUnit; ask = bid + ceil(bid × premiumBp / 10000)', () => {
    const planet = parsePlanet(
      't',
      { premiumBp: 2000, goods: [{ id: 'ore', bidStart: 700, risePerUnit: 1 }] },
      goods(),
    );

    expect(planetBid(planet, 'ore')).toBe(700);
    planet.received.ore = 3;
    expect(planetBid(planet, 'ore')).toBe(703);
    // 703 × 2000 / 10000 = 140.6 → вверх 141
    expect(planetAsk(planet, 'ore')).toBe(703 + 141);
  });

  it('премия округляется вверх и держит P4 на целом диапазоне bid', () => {
    for (let bidStart = 0; bidStart <= 5000; bidStart += 37) {
      const planet = parsePlanet(
        't',
        { premiumBp: 2000, goods: [{ id: 'ore', bidStart, risePerUnit: 0 }] },
        goods(),
      );
      const bid = planetBid(planet, 'ore');
      const ask = planetAsk(planet, 'ore');
      expect(Number.isInteger(ask)).toBe(true);
      expect(ask * 10000).toBeGreaterThanOrEqual(bid * (10000 + 2000));
    }
  });

  it('премия 0 — ask равен bid; потолка и остановки нет (канон C3)', () => {
    const zero = parsePlanet('t', { premiumBp: 0, goods: [{ id: 'ore', bidStart: 100 }] }, goods());
    expect(planetAsk(zero, 'ore')).toBe(100);

    const planet = parsePlanet(
      't',
      { premiumBp: 2000, goods: [{ id: 'ore', bidStart: 700, risePerUnit: 1 }] },
      goods(),
    );
    planet.received.ore = 1_000_000;
    expect(planetBid(planet, 'ore')).toBe(700 + 1_000_000);
    expect(planetAsk(planet, 'ore')).toBe(1_000_700 + 200_140);
  });
});

describe('D8: валидация секции planet', () => {
  it('отвергает нецелую и отрицательную премию', () => {
    expect(() => parsePlanet('t', { premiumBp: 1500.5 }, goods())).toThrow(
      /^stage2:.*planet.*premiumBp/,
    );
    expect(() => parsePlanet('t', { premiumBp: -1 }, goods())).toThrow(
      /^stage2:.*planet.*premiumBp/,
    );
  });

  it('отвергает неизвестный и повторный товар', () => {
    expect(() => parsePlanet('t', { goods: [{ id: 'gold' }] }, goods())).toThrow(
      /^stage2:.*planet.*неизвестный товар/,
    );
    expect(() =>
      parsePlanet('t', { goods: [{ id: 'ore', bidStart: 1 }, { id: 'ore', risePerUnit: 0 }] }, goods()),
    ).toThrow(/^stage2:.*planet.*дважды/);
  });

  it('отвергает нецелые и отрицательные bidStart и risePerUnit', () => {
    expect(() => parsePlanet('t', { goods: [{ id: 'ore', bidStart: 1.5 }] }, goods())).toThrow(
      /^stage2:.*bidStart/,
    );
    expect(() => parsePlanet('t', { goods: [{ id: 'ore', bidStart: -1 }] }, goods())).toThrow(
      /^stage2:.*bidStart/,
    );
    expect(() => parsePlanet('t', { goods: [{ id: 'ore', risePerUnit: 0.5 }] }, goods())).toThrow(
      /^stage2:.*risePerUnit/,
    );
    expect(() => parsePlanet('t', { goods: [{ id: 'ore', risePerUnit: -2 }] }, goods())).toThrow(
      /^stage2:.*risePerUnit/,
    );
  });

  it('createStage2World пробрасывает ошибку валидации секции', () => {
    expect(() => miniWorld({ planet: { premiumBp: -1 } })).toThrow(/^stage2:.*planet/);
  });
});

describe('D3: planet_sell — планета покупает, эмиссия со счёта mint', () => {
  it('эмиссия, received растёт, склад падает, сумма балансов 0', () => {
    const world = miniWorld({
      planet: { premiumBp: 2000, goods: [{ id: 'ore', bidStart: 700, risePerUnit: 1 }] },
      stock: { ore: 10 },
    });
    const before = balance(world.ledger, 'acc-a');
    const mintBefore = balance(world.ledger, MINT_ACCOUNT_ID);
    const emissionBefore = world.ledger.byReason.emission;

    const result = applyAction(world, {
      type: 'planet_sell',
      enterpriseId: 'ent-a',
      goodId: 'ore',
      quantity: 4,
    });

    expect(result).toEqual({ ok: true, reason: 'ok' });
    expect(world.ledger.byReason.emission).toBe(emissionBefore + 1);
    expect(world.ledger.byReason.market_pay).toBe(0);
    // 4 × bid 700 = 2800: эмиссия mint → счёт предприятия.
    expect(balance(world.ledger, 'acc-a')).toBe(before + 2800);
    expect(balance(world.ledger, MINT_ACCOUNT_ID)).toBe(mintBefore - 2800);
    expect(totalMoney(world.ledger)).toBe(0);
    expect(world.planet).not.toBeNull();
    expect(planetReceived(world.planet!, 'ore')).toBe(4);
    expect(planetBid(world.planet!, 'ore')).toBe(704);
    expect(stockOf(world.enterprises[0], 'ore')).toBe(6);
    expect(world.ledger.rejectedPostings).toBe(0);
  });

  it('гарды до проводки: отказ planet.* и мир не меняется', () => {
    // Мир без секции planet: планеты нет вовсе.
    const noPlanet = miniWorld({ stock: { ore: 10 } });
    expect(noPlanet.planet).toBeNull();
    expect(
      applyAction(noPlanet, { type: 'planet_sell', enterpriseId: 'ent-a', goodId: 'ore', quantity: 1 }),
    ).toEqual({ ok: false, reason: 'planet.no_planet' });

    const world = miniWorld({
      planet: { premiumBp: 2000, goods: [{ id: 'ore', bidStart: 700 }, { id: 'food', bidStart: 0 }] },
      stock: { ore: 10, food: 5 },
    });
    const snapshot = stage2CanonicalState(world);

    const rejections: Array<[Action, string]> = [
      [{ type: 'planet_sell', enterpriseId: 'nobody', goodId: 'ore', quantity: 1 }, 'planet.unknown_enterprise'],
      [{ type: 'planet_sell', enterpriseId: 'ent-a', goodId: 'gold', quantity: 1 }, 'planet.unknown_good'],
      [{ type: 'planet_sell', enterpriseId: 'ent-a', goodId: 'ore', quantity: 0 }, 'planet.bad_quantity'],
      [{ type: 'planet_sell', enterpriseId: 'ent-a', goodId: 'ore', quantity: 11 }, 'planet.no_stock'],
      // bidStart 0 и risePerUnit 0 → bid 0 → сумма проводки 0
      [{ type: 'planet_sell', enterpriseId: 'ent-a', goodId: 'food', quantity: 1 }, 'planet.zero_amount'],
    ];
    for (const [action, reason] of rejections) {
      expect(applyAction(world, action), JSON.stringify(action)).toEqual({ ok: false, reason });
    }

    // Ни один отказ не тронул мир и не вызвал post (счётчик отказов книги пуст).
    expect(stage2CanonicalState(world)).toBe(snapshot);
    expect(world.ledger.rejectedPostings).toBe(0);
  });

  it('отказ проводки → planet.post_failed, received и склад не меняются', () => {
    const world = miniWorld({
      planet: { goods: [{ id: 'ore', bidStart: 700 }] },
      stock: { ore: 10 },
    });
    // Счёт предприятия закрыт: post вернёт false уже после гардов.
    world.ledger.accounts.delete('acc-a');
    const postingsBefore = world.ledger.postings;

    const result = applyAction(world, {
      type: 'planet_sell',
      enterpriseId: 'ent-a',
      goodId: 'ore',
      quantity: 2,
    });

    expect(result).toEqual({ ok: false, reason: 'planet.post_failed' });
    expect(world.ledger.rejectedPostings).toBe(1);
    expect(world.ledger.postings).toBe(postingsBefore);
    expect(planetReceived(world.planet!, 'ore')).toBe(0);
    expect(stockOf(world.enterprises[0], 'ore')).toBe(10);
  });
});

describe('D4: planet_buy — планета продаёт, сжигание через market_pay на mint', () => {
  it('market_pay на счёт mint, склад растёт, received не меняется', () => {
    const world = miniWorld({
      planet: { premiumBp: 2000, goods: [{ id: 'food', bidStart: 100, risePerUnit: 5 }] },
      balance: 10000,
    });
    const before = balance(world.ledger, 'acc-a');
    const mintBefore = balance(world.ledger, MINT_ACCOUNT_ID);
    const emissionBefore = world.ledger.byReason.emission;

    const result = applyAction(world, {
      type: 'planet_buy',
      enterpriseId: 'ent-a',
      goodId: 'food',
      quantity: 10,
    });

    expect(result).toEqual({ ok: true, reason: 'ok' });
    // ask = 100 + ceil(100 × 2000 / 10000) = 120; 10 × 120 = 1200.
    expect(balance(world.ledger, 'acc-a')).toBe(before - 1200);
    expect(balance(world.ledger, MINT_ACCOUNT_ID)).toBe(mintBefore + 1200);
    expect(world.ledger.byReason.market_pay).toBe(1);
    expect(world.ledger.byReason.emission).toBe(emissionBefore);
    expect(stockOf(world.enterprises[0], 'food')).toBe(10);
    expect(totalMoney(world.ledger)).toBe(0);
    expect(world.planet).not.toBeNull();
    // Собственные продажи планеты bid не двигают: received пуст, ask тот же.
    expect(planetReceived(world.planet!, 'food')).toBe(0);
    expect(planetBid(world.planet!, 'food')).toBe(100);
    expect(planetAsk(world.planet!, 'food')).toBe(120);
    expect(world.ledger.rejectedPostings).toBe(0);
  });

  it('гарды до проводки: отказ planet.* и мир не меняется', () => {
    const noPlanet = miniWorld({ balance: 10000 });
    expect(
      applyAction(noPlanet, { type: 'planet_buy', enterpriseId: 'ent-a', goodId: 'food', quantity: 1 }),
    ).toEqual({ ok: false, reason: 'planet.no_planet' });

    const world = miniWorld({
      planet: { premiumBp: 2000, goods: [{ id: 'food', bidStart: 100 }, { id: 'ore', bidStart: 0 }] },
      balance: 1000,
      limits: { food: 5 },
    });
    const snapshot = stage2CanonicalState(world);

    const rejections: Array<[Action, string]> = [
      [{ type: 'planet_buy', enterpriseId: 'nobody', goodId: 'food', quantity: 1 }, 'planet.unknown_enterprise'],
      [{ type: 'planet_buy', enterpriseId: 'ent-a', goodId: 'gold', quantity: 1 }, 'planet.unknown_good'],
      [{ type: 'planet_buy', enterpriseId: 'ent-a', goodId: 'food', quantity: 0 }, 'planet.bad_quantity'],
      // bidStart 0 → ask 0 → сумма проводки 0
      [{ type: 'planet_buy', enterpriseId: 'ent-a', goodId: 'ore', quantity: 1 }, 'planet.zero_amount'],
      // 9 × 120 = 1080 > баланса 1000
      [{ type: 'planet_buy', enterpriseId: 'ent-a', goodId: 'food', quantity: 9 }, 'planet.no_money'],
      // 6 × 120 = 720 ≤ 1000, но склад еды вмещает только 5
      [{ type: 'planet_buy', enterpriseId: 'ent-a', goodId: 'food', quantity: 6 }, 'planet.no_room'],
    ];
    for (const [action, reason] of rejections) {
      expect(applyAction(world, action), JSON.stringify(action)).toEqual({ ok: false, reason });
    }

    expect(stage2CanonicalState(world)).toBe(snapshot);
    expect(world.ledger.rejectedPostings).toBe(0);
  });

  it('отказ проводки → planet.post_failed, склад не меняется', () => {
    const world = miniWorld({
      planet: { goods: [{ id: 'food', bidStart: 100 }] },
      balance: 10000,
    });
    world.ledger.accounts.delete(MINT_ACCOUNT_ID);
    const postingsBefore = world.ledger.postings;

    const result = applyAction(world, {
      type: 'planet_buy',
      enterpriseId: 'ent-a',
      goodId: 'food',
      quantity: 1,
    });

    expect(result).toEqual({ ok: false, reason: 'planet.post_failed' });
    expect(world.ledger.rejectedPostings).toBe(1);
    expect(world.ledger.postings).toBe(postingsBefore);
    expect(stockOf(world.enterprises[0], 'food')).toBe(0);
  });
});

describe('D5: хук политики — планета вместо рыночной заявки', () => {
  it('продажа: bid планеты выше рынка → planet_sell, количество stock − reserve', () => {
    const world = miniWorld({
      planet: { goods: [{ id: 'ore', bidStart: 1500 }] },
      stock: { ore: 30 },
      policy: { goods: [{ good: 'ore', sellAbove: 10, reserve: 5 }] },
    });

    const actions = decideBotActions(world, world.enterprises[0], world.policies.get('ent-a')!);

    expect(actions).toEqual([{ type: 'planet_sell', enterpriseId: 'ent-a', goodId: 'ore', quantity: 25 }]);
  });

  it('продажа: bid планеты не выше рынка → прежняя рыночная заявка', () => {
    const world = miniWorld({
      // bid равен цене рынка 1000 — не выше, планета не выигрывает
      planet: { goods: [{ id: 'ore', bidStart: 1000 }] },
      stock: { ore: 30 },
      policy: { goods: [{ good: 'ore', sellAbove: 10, reserve: 5 }] },
    });

    const actions = decideBotActions(world, world.enterprises[0], world.policies.get('ent-a')!);

    expect(actions).toEqual([
      { type: 'placeOrder', enterpriseId: 'ent-a', good: 'ore', side: 'sell', quantity: 25 },
    ]);
  });

  it('покупка: ask планеты дешевле рынка → planet_buy по месту и деньгам, buyUpTo − stock не режет', () => {
    const world = miniWorld({
      // ask = 100 + 20 = 120 < цены рынка 500
      planet: { goods: [{ id: 'food', bidStart: 100 }] },
      balance: 1000,
      stock: { food: 90 },
      limits: { food: 100 },
      policy: { goods: [{ good: 'food', buyUpTo: 95 }] },
    });

    const actions = decideBotActions(world, world.enterprises[0], world.policies.get('ent-a')!);

    // Место 10, денег floor(1000 / 120) = 8 → 8, хотя buyUpTo − stock = 5.
    expect(actions).toEqual([{ type: 'planet_buy', enterpriseId: 'ent-a', goodId: 'food', quantity: 8 }]);
  });

  it('покупка: ask планеты не дешевле рынка → прежняя рыночная заявка', () => {
    const world = miniWorld({
      // ask = 500 + 100 = 600 > цены рынка 500
      planet: { goods: [{ id: 'food', bidStart: 500 }] },
      balance: 1000,
      stock: { food: 90 },
      limits: { food: 100 },
      policy: { goods: [{ good: 'food', buyUpTo: 95 }] },
    });

    const actions = decideBotActions(world, world.enterprises[0], world.policies.get('ent-a')!);

    // Рынок: min(buyUpTo − stock = 5, место 10, floor(1000 / 500) = 2) = 2.
    expect(actions).toEqual([
      { type: 'placeOrder', enterpriseId: 'ent-a', good: 'food', side: 'buy', quantity: 2 },
    ]);
  });

  it('без планеты решения байт в байт прежние', () => {
    const world = miniWorld({
      balance: 100000,
      stock: { food: 90, ore: 20 },
      policy: { goods: [{ good: 'ore', sellAbove: 0 }, { good: 'food', buyUpTo: 95 }] },
    });

    const actions = decideBotActions(world, world.enterprises[0], world.policies.get('ent-a')!);

    expect(actions).toEqual([
      { type: 'placeOrder', enterpriseId: 'ent-a', good: 'food', side: 'buy', quantity: 5 },
      { type: 'placeOrder', enterpriseId: 'ent-a', good: 'ore', side: 'sell', quantity: 20 },
    ]);
  });

  it('stepBots применяет действие планеты тем же путём (через applyAction)', () => {
    const world = miniWorld({
      planet: { goods: [{ id: 'ore', bidStart: 1500, risePerUnit: 10 }] },
      stock: { ore: 20 },
      policy: { goods: [{ good: 'ore', sellAbove: 0 }] },
    });

    const applied = stepBots(world);

    expect(applied).toBe(1);
    expect(stockOf(world.enterprises[0], 'ore')).toBe(0);
    expect(world.planet).not.toBeNull();
    expect(planetReceived(world.planet!, 'ore')).toBe(20);
    expect(planetBid(world.planet!, 'ore')).toBe(1700);
    // 20 × bid 1500 = 30000 эмиссии на счёт предприятия.
    expect(balance(world.ledger, 'acc-a')).toBe(100000 + 20 * 1500);
    expect(world.ledger.rejectedPostings).toBe(0);
  });
});

describe('D6: каноническое состояние — условный ключ planet', () => {
  it('у мира без секции planet ключа нет вовсе', () => {
    const world = miniWorld();
    const canonical = JSON.parse(stage2CanonicalState(world)) as Record<string, unknown>;

    expect(Object.keys(canonical)).not.toContain('planet');
    expect(world.planet).toBeNull();
  });

  it('секция planet есть — ключ последний и пуст, пока планета ничего не купила', () => {
    const world = miniWorld({ planet: { goods: [{ id: 'ore', bidStart: 700, risePerUnit: 1 }] } });
    const canonical = JSON.parse(stage2CanonicalState(world)) as Record<string, unknown>;
    const keys = Object.keys(canonical);

    expect(keys[keys.length - 1]).toBe('planet');
    expect(canonical.planet).toEqual([]);
  });

  it('в ключ входят только товары с received > 0, по возрастанию id', () => {
    const world = miniWorld({
      planet: {
        goods: [
          { id: 'ore', bidStart: 700, risePerUnit: 1 },
          { id: 'food', bidStart: 100, risePerUnit: 0 },
        ],
      },
      stock: { ore: 10, food: 10 },
    });

    expect(
      applyAction(world, { type: 'planet_sell', enterpriseId: 'ent-a', goodId: 'ore', quantity: 4 }).ok,
    ).toBe(true);
    expect(
      applyAction(world, { type: 'planet_sell', enterpriseId: 'ent-a', goodId: 'food', quantity: 3 }).ok,
    ).toBe(true);

    const canonical = JSON.parse(stage2CanonicalState(world)) as { planet: unknown };
    expect(canonical.planet).toEqual([
      ['food', 3],
      ['ore', 4],
    ]);
  });

  it('в мире с грузоперевозками planet идёт после shipPositions', () => {
    const scenario = JSON.parse(
      readFileSync(resolve('data/scenarios/stage2-freight.json'), 'utf8'),
    ) as Stage2Scenario;

    const withPlanet = createStage2World({ ...scenario, planet: { premiumBp: 2000 } }, 42);
    const keys = Object.keys(JSON.parse(stage2CanonicalState(withPlanet)) as Record<string, unknown>);
    expect(keys.slice(-3)).toEqual(['freight', 'shipPositions', 'planet']);

    const withoutPlanet = createStage2World(scenario, 42);
    const bare = Object.keys(
      JSON.parse(stage2CanonicalState(withoutPlanet)) as Record<string, unknown>,
    );
    expect(bare.slice(-2)).toEqual(['freight', 'shipPositions']);
  });
});
