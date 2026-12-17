/**
 * Ядро механик (src/core/systems.ts, src/core/islands.ts): реестр систем,
 * контракт decide/apply, потоки mechanicRng, флаги сценария и острова счетов.
 *
 * Тесты нетаутологичные: каждый проверяет поведение, которое ломается при
 * отключённой механике (порядок систем, чистота decide, применение намерений
 * через applyAction, независимость mechanicRng от world.rng, префиксы счетов
 * при загрузке сценария).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { EnterpriseModule } from '../src/core/enterprise';
import { fnv1a } from '../src/core/hash';
import {
  DEFAULT_ISLAND,
  islandAccountId,
  validateAccountIds,
  validateIslandId,
} from '../src/core/islands';
import { accountIds, balance, totalMoney } from '../src/core/ledger';
import type { GoodConfig } from '../src/core/market';
import { nextFloat, type Rng } from '../src/core/rng';
import {
  createStage2World,
  stage2CanonicalState,
  stage2StateHash,
  stepStage2,
  type Stage2Scenario,
  type Stage2World,
} from '../src/core/stage2';
import {
  isDecidingSystem,
  KNOWN_FLAGS,
  mechanicRng,
  runSystems,
  validateFlags,
  type DecidingSystem,
  type MechanicsSystem,
  type SystemIntent,
} from '../src/core/systems';

function goods(): GoodConfig[] {
  return [{ id: 'ore', basePrice: 100, adjustRateBp: 1000, floor: 50, cap: 1000 }];
}

function storage(id: string, limits: Record<string, number>): EnterpriseModule {
  return { kind: 'storage', id, limits };
}

/** Минимальный сценарий: товар ore, два счёта и два предприятия без политик. */
function baseScenario(): Stage2Scenario {
  return {
    id: 'kernel-test',
    name: 'Тест ядра механик',
    startEpochDay: 0,
    goods: goods(),
    accounts: [
      { id: 'acct-a', name: 'Счёт A', kind: 'player', balance: 10000 },
      { id: 'acct-b', name: 'Счёт B', kind: 'player', balance: 10000 },
    ],
    enterprises: [
      { id: 'a', accountId: 'acct-a', stock: {}, modules: [storage('store-a', { ore: 100 })] },
      { id: 'b', accountId: 'acct-b', stock: {}, modules: [storage('store-b', { ore: 100 })] },
    ],
  };
}

/**
 * Глубокая копия мира без реестра систем (в нём функции, их не клонировать):
 * снимок для проверки чистоты decide.
 */
function snapshotWorld(world: Stage2World): unknown {
  const source = world as unknown as Record<string, unknown>;
  const copy: Record<string, unknown> = {};
  for (const key of Object.keys(world)) {
    if (key === 'systems') continue;
    copy[key] = source[key];
  }
  return structuredClone(copy);
}

/** Несколько чисел подряд из потока. */
function draw(rng: Rng, count: number): number[] {
  const values: number[] = [];
  for (let index = 0; index < count; index += 1) {
    values.push(nextFloat(rng));
  }
  return values;
}

describe('kernel: реестр систем', () => {
  it('реестр по умолчанию: состав и порядок id', () => {
    const world = createStage2World(baseScenario(), 42);

    expect((world.systems ?? []).map((system) => system.id)).toEqual([
      'bots',
      'world',
      'enterprises',
      'contracts',
      'market',
      'sinks',
    ]);
    expect(world.systems).toHaveLength(6);
  });
});

describe('kernel: runSystems', () => {
  it('выполняет системы строго в порядке массива (legacy и deciding)', () => {
    const world = createStage2World(baseScenario(), 42);
    const order: string[] = [];
    const systems: MechanicsSystem[] = [
      {
        id: 'first',
        step: () => {
          order.push('first:step');
        },
      },
      {
        id: 'second',
        decide: () => {
          order.push('second:decide');
          return [];
        },
        apply: () => {
          order.push('second:apply');
        },
      },
      {
        id: 'third',
        step: () => {
          order.push('third:step');
        },
      },
    ];

    runSystems(world, systems);

    expect(order).toEqual(['first:step', 'second:decide', 'second:apply', 'third:step']);
  });

  it('isDecidingSystem различает системы по методу decide', () => {
    const legacy: MechanicsSystem = {
      id: 'legacy',
      step: () => {
        /* ничего */
      },
    };
    const deciding: MechanicsSystem = { id: 'deciding', decide: () => [] };

    expect(isDecidingSystem(legacy)).toBe(false);
    expect(isDecidingSystem(deciding)).toBe(true);
  });

  it('decide чистый: мир до и после решения совпадает', () => {
    const world = createStage2World(baseScenario(), 42);
    const system: DecidingSystem = {
      id: 'planner',
      decide: (current) => {
        // Читаем мир, но ничего не меняем.
        expect(current.tick).toBe(0);
        expect(current.enterprises).toHaveLength(2);
        return [{ type: 'placeOrder', enterpriseId: 'a', good: 'ore', side: 'buy', quantity: 3 }];
      },
    };

    const before = snapshotWorld(world);
    const intents = system.decide(world);
    const after = snapshotWorld(world);

    expect(intents).toHaveLength(1);
    expect(after).toEqual(before);
  });

  it('по умолчанию намерения применяются по одному через applyAction в порядке массива', () => {
    const world = createStage2World(baseScenario(), 42);
    const system: DecidingSystem = {
      id: 'orders',
      decide: (): SystemIntent[] => [
        { type: 'placeOrder', enterpriseId: 'a', good: 'ore', side: 'buy', quantity: 3 },
        { type: 'placeOrder', enterpriseId: 'b', good: 'ore', side: 'buy', quantity: 4 },
      ],
    };

    runSystems(world, [system]);

    // Намерения исполнены по порядку массива: сначала a (3), затем b (4).
    expect(world.markets.get(DEFAULT_ISLAND)!.buyOrders.map((order) => order.enterpriseId)).toEqual(['a', 'b']);
    expect(world.markets.get(DEFAULT_ISLAND)!.buyOrders.map((order) => order.quantity)).toEqual([3, 4]);
    expect(world.markets.get(DEFAULT_ISLAND)!.sellOrders).toHaveLength(0);
    expect(totalMoney(world.ledger)).toBe(0);
  });

  it('свой apply получает намерения, и applyAction при этом не вызывается', () => {
    const world = createStage2World(baseScenario(), 42);
    let received: SystemIntent[] = [];
    const system: DecidingSystem = {
      id: 'custom',
      decide: () => [{ type: 'placeOrder', enterpriseId: 'a', good: 'ore', side: 'buy', quantity: 3 }],
      apply: (target, intents) => {
        received = intents;
        target.powerConsumedThisTick['custom'] = intents.length;
      },
    };

    runSystems(world, [system]);

    expect(received).toHaveLength(1);
    expect(received[0].type).toBe('placeOrder');
    expect(world.powerConsumedThisTick['custom']).toBe(1);
    // Свой apply заменил стандартное применение: заявок на рынке нет.
    expect(world.markets.get(DEFAULT_ISLAND)!.buyOrders).toHaveLength(0);
  });

  it('stepStage2 выполняет реестр: боты торгуют внутри того же тика, что и рынок', () => {
    const scenario: Stage2Scenario = {
      ...baseScenario(),
      enterprises: [
        {
          id: 'a',
          accountId: 'acct-a',
          stock: { ore: 10 },
          modules: [storage('store-a', { ore: 100 })],
          policy: { goods: [{ good: 'ore', sellAbove: 5, reserve: 5 }] },
        },
        {
          id: 'b',
          accountId: 'acct-b',
          stock: {},
          modules: [storage('store-b', { ore: 100 })],
          policy: { goods: [{ good: 'ore', buyUpTo: 5 }] },
        },
      ],
    };
    const world = createStage2World(scenario, 42);

    stepStage2(world);

    expect(world.tick).toBe(1);
    // Боты — система реестра №1: их заявки исполнены рынком в этом же тике.
    expect(world.ledger.byReason.market_pay).toBe(1);
    expect(balance(world.ledger, 'acct-a')).toBe(10000 + 5 * 100);
    expect(balance(world.ledger, 'acct-b')).toBe(10000 - 5 * 100);
    expect(totalMoney(world.ledger)).toBe(0);
  });
});

describe('kernel: mechanicRng', () => {
  it('равные аргументы дают одинаковые последовательности', () => {
    const first = draw(mechanicRng(42, 7, 'mine'), 8);
    const second = draw(mechanicRng(42, 7, 'mine'), 8);

    expect(first).toHaveLength(8);
    expect(second).toEqual(first);
    // Числа действительно разные: поток не вырожден в константу.
    expect(new Set(first).size).toBe(8);
  });

  it('другой тик или другой id механики дают другое первое число', () => {
    const base = draw(mechanicRng(42, 7, 'mine'), 1)[0];

    expect(draw(mechanicRng(42, 8, 'mine'), 1)[0]).not.toBe(base);
    expect(draw(mechanicRng(42, 7, 'farm'), 1)[0]).not.toBe(base);
  });

  it('вывод закреплён: createRng(fnv1a(`seed|tick|id`))', () => {
    expect(mechanicRng(42, 7, 'mine').state).toBe(parseInt(fnv1a('42|7|mine'), 16) >>> 0);
  });

  it('не трогает world.rng', () => {
    const world = createStage2World(baseScenario(), 42);
    const before = world.rng.state;

    draw(mechanicRng(world.seed, world.tick, 'mine'), 5);
    draw(mechanicRng(world.seed, world.tick + 1, 'mine'), 5);

    expect(world.rng.state).toBe(before);
    // Поток выводится из аргументов, а не из состояния мира: тот же вызов
    // после шага мира даёт то же число.
    const same = draw(mechanicRng(world.seed, world.tick, 'mine'), 1)[0];
    stepStage2(world);
    expect(draw(mechanicRng(42, 0, 'mine'), 1)[0]).toBe(same);
  });

  it('пустой id и id с "|" — ошибка', () => {
    expect(() => mechanicRng(42, 0, '')).toThrow();
    expect(() => mechanicRng(42, 0, 'a|b')).toThrow();
  });
});

describe('kernel: флаги сценария', () => {
  it('отсутствие флагов даёт пустой набор, KNOWN_FLAGS пуст', () => {
    const world = createStage2World(baseScenario(), 42);

    expect(world.flags).toEqual({});
    expect(KNOWN_FLAGS).toEqual([]);
    expect(validateFlags(undefined)).toEqual({});
    expect(validateFlags(null)).toEqual({});
  });

  it('неизвестный флаг: createStage2World и validateFlags бросают', () => {
    expect(() =>
      createStage2World({ ...baseScenario(), flags: { 'new-mechanic': true } }, 42),
    ).toThrow(/неизвестный флаг/);
    expect(() => validateFlags({ 'new-mechanic': true })).toThrow(/неизвестный флаг/);
  });

  it('flags не объект — ошибка', () => {
    expect(() => validateFlags(['a'])).toThrow();
    expect(() => validateFlags('a')).toThrow();
    expect(() => validateFlags(7)).toThrow();
    expect(() => validateFlags(true)).toThrow();
  });

  it('значение зарегистрированного флага обязано быть булевым', () => {
    // KNOWN_FLAGS в этой спеке пуст; имя регистрируется на время проверки
    // и снимается обратно.
    const known = KNOWN_FLAGS as string[];
    known.push('probe');
    try {
      expect(validateFlags({ probe: true })).toEqual({ probe: true });
      expect(validateFlags({ probe: false })).toEqual({ probe: false });
      expect(() => validateFlags({ probe: 'yes' })).toThrow(/должен быть true или false/);
      expect(() => validateFlags({ probe: 1 })).toThrow(/должен быть true или false/);
    } finally {
      known.pop();
    }
    expect(KNOWN_FLAGS).toEqual([]);
  });

  it('флаги и реестр систем не входят в каноническое состояние', () => {
    const plain = createStage2World(baseScenario(), 42);
    const explicit = createStage2World({ ...baseScenario(), flags: {} }, 42);

    expect(stage2StateHash(explicit)).toBe(stage2StateHash(plain));
    const state = stage2CanonicalState(plain);
    expect(state).not.toContain('flags');
    expect(state).not.toContain('systems');

    // Подмена реестра на пустой не меняет хеш: шаг просто не выполняется.
    const custom = createStage2World(baseScenario(), 42);
    custom.systems = [];
    stepStage2(custom);
    expect(custom.tick).toBe(0);
    expect(stage2StateHash(custom)).toBe(stage2StateHash(plain));
  });
});

describe('kernel: острова счетов', () => {
  it('остров по умолчанию (undefined и пустая строка) оставляет id как есть', () => {
    expect(DEFAULT_ISLAND).toBe('');
    expect(islandAccountId(undefined, 'acct-a')).toBe('acct-a');
    expect(islandAccountId('', 'acct-a')).toBe('acct-a');
  });

  it('именованный остров даёт префикс "остров:счёт"', () => {
    expect(islandAccountId('isla', 'acct-a')).toBe('isla:acct-a');
    expect(islandAccountId('isla-dos', 'acct-a')).toBe('isla-dos:acct-a');
  });

  it('validateIslandId: допустимые и недопустимые id', () => {
    expect(() => validateIslandId('island-1')).not.toThrow();
    expect(() => validateIslandId('a')).not.toThrow();
    expect(() => validateIslandId('isla-dos')).not.toThrow();

    expect(() => validateIslandId('A')).toThrow();
    expect(() => validateIslandId('-a')).toThrow();
    expect(() => validateIslandId('a_b')).toThrow();
    expect(() => validateIslandId('a b')).toThrow();
    expect(() => validateIslandId('')).toThrow();
  });

  it('validateAccountIds: непустой список, без "|", без повторов', () => {
    expect(() => validateAccountIds(['acct-a', 'isla:acct-b', 'mint'])).not.toThrow();

    expect(() => validateAccountIds([])).toThrow();
    expect(() => validateAccountIds(['acct-a', ''])).toThrow();
    expect(() => validateAccountIds(['acct-a', 'a|b'])).toThrow();
    expect(() => validateAccountIds(['acct-a', 'acct-a'])).toThrow();
  });

  it('загрузчик: счета островов открываются с префиксом, предприятия привязаны к ним', () => {
    const scenario: Stage2Scenario = {
      id: 'kernel-islands',
      name: 'Тест островов',
      startEpochDay: 0,
      goods: goods(),
      accounts: [
        { id: 'acct-a', name: 'Счёт A', kind: 'player', balance: 1000, island: 'isla' },
        { id: 'acct-b', name: 'Счёт B', kind: 'player', balance: 2000, island: 'isla-dos' },
        { id: 'acct-c', name: 'Счёт C', kind: 'player', balance: 3000 },
      ],
      enterprises: [
        { id: 'a', accountId: 'acct-a', stock: {}, modules: [storage('store-a', { ore: 100 })] },
        { id: 'b', accountId: 'acct-b', stock: {}, modules: [storage('store-b', { ore: 100 })] },
        { id: 'c', accountId: 'acct-c', stock: {}, modules: [storage('store-c', { ore: 100 })] },
      ],
    };

    const world = createStage2World(scenario, 42);

    // Открыты именно итоговые id; mint остаётся 'mint'.
    expect(accountIds(world.ledger)).toEqual(
      ['acct-c', 'isla-dos:acct-b', 'isla:acct-a', 'mint'].sort(),
    );
    expect(accountIds(world.ledger)).toContain('mint');
    expect(accountIds(world.ledger)).not.toContain('acct-a');

    // Предприятие привязано к переведённому счёту, и счёт этот есть в книге.
    expect(world.enterprises[0].accountId).toBe('isla:acct-a');
    expect(world.enterprises[1].accountId).toBe('isla-dos:acct-b');
    expect(world.enterprises[2].accountId).toBe('acct-c');
    expect(world.ledger.accounts.has(world.enterprises[0].accountId)).toBe(true);
    expect(balance(world.ledger, world.enterprises[0].accountId)).toBe(1000);
    expect(balance(world.ledger, 'isla-dos:acct-b')).toBe(2000);
    expect(balance(world.ledger, 'acct-c')).toBe(3000);

    // Эмиссия шла с mint: сумма всех балансов по-прежнему ноль.
    expect(totalMoney(world.ledger)).toBe(0);
  });

  it('загрузчик: неизвестный счёт предприятия — ошибка', () => {
    const scenario: Stage2Scenario = {
      ...baseScenario(),
      enterprises: [
        { id: 'a', accountId: 'acct-zzz', stock: {}, modules: [storage('store-a', { ore: 100 })] },
      ],
    };

    expect(() => createStage2World(scenario, 42)).toThrow(/нет счёта "acct-zzz"/);
  });

  it('загрузчик: недопустимый id острова — ошибка', () => {
    const scenario: Stage2Scenario = {
      ...baseScenario(),
      accounts: [{ id: 'acct-a', name: 'Счёт A', kind: 'player', balance: 0, island: 'Isla' }],
      enterprises: [
        { id: 'a', accountId: 'acct-a', stock: {}, modules: [storage('store-a', { ore: 100 })] },
      ],
    };

    expect(() => createStage2World(scenario, 42)).toThrow(/id острова/);
  });

  it('регрессия: счета data/scenarios/stage2.json без островов не меняются', () => {
    const scenario = JSON.parse(
      readFileSync(resolve('data/scenarios/stage2.json'), 'utf8'),
    ) as Stage2Scenario;
    const rawIds = scenario.accounts.map((account) => account.id);

    const world = createStage2World(scenario, 42);
    const openedIds = accountIds(world.ledger);

    expect(openedIds).toHaveLength(scenario.accounts.length + 1);
    expect(openedIds).toContain('mint');
    expect(openedIds).toEqual([...rawIds, 'mint'].sort());
    // Ни один id не получил префикс острова.
    expect(openedIds.some((id) => id.includes(':'))).toBe(false);
    for (const enterprise of world.enterprises) {
      expect(openedIds).toContain(enterprise.accountId);
    }
    expect(world.flags).toEqual({});
  });
});
