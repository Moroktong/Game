/**
 * География мира (spec geo-skeleton): валидация секций islands/routes,
 * расстояния маршрутов, форма канонического состояния и маршрутизация заявок
 * по рынку своего острова.
 *
 * Проверяется, что:
 * - validateGeography принимает корректные секции (отсортированные копии) и
 *   отклоняет каждый вид нарушения; kind 'dead' допустим, маршрут с мёртвым
 *   концом валиден;
 * - islandDistance считает кратчайший путь по ненаправленным маршрутам,
 *   симметричен, даёт 0 для одного острова и null для неизвестного или
 *   недостижимого; мёртвый остров — такой же узел графа (waypoint);
 * - у островного мира по рынку на остров и кортежи цен/заявок с id острова;
 *   у мира без островов — прежние формы и единственный рынок DEFAULT_ISLAND;
 * - geography в каноническое состояние не входит;
 * - заявка предприятия уходит только на рынок его острова (GEO-04).
 */
import { describe, expect, it } from 'vitest';

import { applyAction } from '../src/core/action';
import { createEnterprise } from '../src/core/enterprise';
import { islandDistance, validateGeography, type Geography } from '../src/core/geography';
import { DEFAULT_ISLAND } from '../src/core/islands';
import type { GoodConfig } from '../src/core/market';
import {
  createStage2World,
  stage2CanonicalState,
  type Stage2AccountConfig,
  type Stage2EnterpriseConfig,
  type Stage2Scenario,
} from '../src/core/stage2';

/** Единственный товар тестовых сценариев. */
function goods(): GoodConfig[] {
  return [{ id: 'ore', basePrice: 100, adjustRateBp: 1000, floor: 50, cap: 1000 }];
}

/** Минимальный сценарий без секции islands: один счёт и одно предприятие. */
function plainScenario(): Stage2Scenario {
  const accounts: Stage2AccountConfig[] = [
    { id: 'acct-1', name: 'Account', kind: 'player', balance: 1000 },
  ];
  const enterprises: Stage2EnterpriseConfig[] = [
    { id: 'mine-1', accountId: 'acct-1', stock: { ore: 10 } },
  ];
  return {
    id: 'geography-plain',
    name: 'Geography plain',
    startEpochDay: 0,
    goods: goods(),
    accounts,
    enterprises,
  };
}

/** Островной сценарий: два острова, по счёту и предприятию на каждом. */
function islandsScenario(): Stage2Scenario {
  const accounts: Stage2AccountConfig[] = [
    { id: 'acct-haven', name: 'Haven account', kind: 'player', balance: 1000, island: 'haven' },
    { id: 'acct-outpost', name: 'Outpost account', kind: 'player', balance: 1000, island: 'outpost' },
  ];
  const enterprises: Stage2EnterpriseConfig[] = [
    { id: 'mine-haven', accountId: 'acct-haven', stock: { ore: 10 } },
    { id: 'mine-outpost', accountId: 'acct-outpost', stock: { ore: 10 } },
  ];
  return {
    id: 'geography-islands',
    name: 'Geography islands',
    startEpochDay: 0,
    goods: goods(),
    accounts,
    enterprises,
    islands: [
      { id: 'outpost', name: 'Аванпост', kind: 'frontier' },
      { id: 'haven', name: 'Гавань', kind: 'core' },
    ],
    routes: [{ from: 'haven', to: 'outpost', ticks: 48 }],
  };
}

/** География для проверок расстояний: haven — mid — outpost и прямая haven—outpost. */
function networkGeography(): Geography {
  return validateGeography(
    [{ id: 'haven' }, { id: 'mid' }, { id: 'outpost' }, { id: 'lonely' }],
    [
      { from: 'haven', to: 'mid', ticks: 10 },
      { from: 'mid', to: 'outpost', ticks: 20 },
      { from: 'haven', to: 'outpost', ticks: 100 },
    ],
  );
}

describe('geography: validateGeography', () => {
  it('возвращает отсортированные копии островов и маршрутов', () => {
    const geography = validateGeography(
      [{ id: 'outpost', kind: 'frontier' }, { id: 'haven', name: 'Гавань', kind: 'core' }],
      [{ from: 'outpost', to: 'haven', ticks: 48 }],
    );
    expect(geography.islands.map((island) => island.id)).toEqual(['haven', 'outpost']);
    expect(geography.islands[0]).toEqual({ id: 'haven', name: 'Гавань', kind: 'core' });
    expect(geography.islands[1]).toEqual({ id: 'outpost', kind: 'frontier' });
    expect(geography.routes).toEqual([{ from: 'outpost', to: 'haven', ticks: 48 }]);
  });

  it('отклоняет отсутствие списка островов и пустой список', () => {
    expect(() => validateGeography(undefined, undefined)).toThrow(/секция islands должна быть списком/);
    expect(() => validateGeography('haven', undefined)).toThrow(/секция islands должна быть списком/);
    expect(() => validateGeography([], undefined)).toThrow(/секция islands пуста/);
  });

  it('отклоняет routes без секции islands', () => {
    expect(() => validateGeography(undefined, [{ from: 'haven', to: 'outpost', ticks: 1 }])).toThrow(
      /routes задана без секции islands/,
    );
  });

  it('отклоняет малформленный остров, плохой id и повтор id', () => {
    expect(() => validateGeography(['haven'], undefined)).toThrow(/остров должен быть объектом/);
    expect(() => validateGeography([{ id: 5 }], undefined)).toThrow(/id острова должен быть строкой/);
    expect(() => validateGeography([{ id: 'Haven' }], undefined)).toThrow(/islands: недопустимый id/);
    expect(() => validateGeography([{ id: 'haven' }, { id: 'haven' }], undefined)).toThrow(
      /остров "haven" объявлен дважды/,
    );
  });

  it('отклоняет плохие name и kind острова', () => {
    expect(() => validateGeography([{ id: 'haven', name: 5 }], undefined)).toThrow(
      /name должно быть строкой/,
    );
    expect(() => validateGeography([{ id: 'haven', kind: 'swamp' }], undefined)).toThrow(
      /неизвестный kind "swamp"/,
    );
  });

  it('принимает kind "dead" и маршрут с мёртвым концом (spec geo-deadzones, D1/D4)', () => {
    const geography = validateGeography(
      [
        { id: 'haven', kind: 'core' },
        { id: 'rift', kind: 'dead' },
        { id: 'outpost', kind: 'frontier' },
      ],
      [
        { from: 'haven', to: 'rift', ticks: 10 },
        { from: 'rift', to: 'outpost', ticks: 10 },
      ],
    );
    expect(geography.islands.map((island) => island.id)).toEqual(['haven', 'outpost', 'rift']);
    expect(geography.islands.find((island) => island.id === 'rift')).toEqual({
      id: 'rift',
      kind: 'dead',
    });
    expect(geography.routes).toEqual([
      { from: 'haven', to: 'rift', ticks: 10 },
      { from: 'rift', to: 'outpost', ticks: 10 },
    ]);
  });

  it('отклоняет малформленные маршруты', () => {
    const islands = [{ id: 'haven' }, { id: 'outpost' }];
    expect(() => validateGeography(islands, 'nope')).toThrow(/секция routes должна быть списком/);
    expect(() => validateGeography(islands, [{ from: 1, to: 'haven', ticks: 1 }])).toThrow(
      /from и to строками/,
    );
    expect(() =>
      validateGeography(islands, [{ from: 'haven', to: 'nowhere', ticks: 1 }]),
    ).toThrow(/необъявленный остров "nowhere"/);
    expect(() =>
      validateGeography(islands, [{ from: 'haven', to: 'haven', ticks: 1 }]),
    ).toThrow(/ведёт сам в себя/);
    expect(() =>
      validateGeography(islands, [{ from: 'haven', to: 'outpost', ticks: 0 }]),
    ).toThrow(/ticks должно быть целым ≥ 1/);
    expect(() =>
      validateGeography(islands, [{ from: 'haven', to: 'outpost', ticks: 1.5 }]),
    ).toThrow(/ticks должно быть целым ≥ 1/);
  });

  it('отклоняет пару маршрутов, объявленную дважды в любом порядке концов', () => {
    const islands = [{ id: 'haven' }, { id: 'outpost' }];
    expect(() =>
      validateGeography(islands, [
        { from: 'haven', to: 'outpost', ticks: 10 },
        { from: 'outpost', to: 'haven', ticks: 12 },
      ]),
    ).toThrow(/объявлен дважды/);
  });
});

describe('geography: islandDistance', () => {
  it('считает кратчайший путь по ненаправленным маршрутам и симметричен', () => {
    const geography = networkGeography();
    expect(islandDistance(geography, 'haven', 'mid')).toBe(10);
    expect(islandDistance(geography, 'mid', 'haven')).toBe(10);
    // Прямой маршрут 100 длиннее двухшагового 10 + 20.
    expect(islandDistance(geography, 'haven', 'outpost')).toBe(30);
    expect(islandDistance(geography, 'outpost', 'haven')).toBe(30);
    expect(islandDistance(geography, 'mid', 'outpost')).toBe(20);
  });

  it('даёт 0 для одного и того же острова', () => {
    const geography = networkGeography();
    expect(islandDistance(geography, 'haven', 'haven')).toBe(0);
  });

  it('даёт null для недостижимого или неизвестного острова', () => {
    const geography = networkGeography();
    expect(islandDistance(geography, 'haven', 'lonely')).toBeNull();
    expect(islandDistance(geography, 'nowhere', 'haven')).toBeNull();
    expect(islandDistance(geography, 'haven', 'nowhere')).toBeNull();
    // Неизвестный id важнее совпадения from === to.
    expect(islandDistance(geography, 'nowhere', 'nowhere')).toBeNull();
  });

  it('считает расстояние через мёртвый промежуточный остров (waypoint, D4)', () => {
    const geography = validateGeography(
      [
        { id: 'haven', kind: 'core' },
        { id: 'rift', kind: 'dead' },
        { id: 'outpost', kind: 'frontier' },
      ],
      [
        { from: 'haven', to: 'rift', ticks: 10 },
        { from: 'rift', to: 'outpost', ticks: 10 },
        { from: 'haven', to: 'outpost', ticks: 100 },
      ],
    );
    // Путь через мёртвую зону короче прямого маршрута: 10 + 10 против 100.
    expect(islandDistance(geography, 'haven', 'outpost')).toBe(20);
    expect(islandDistance(geography, 'haven', 'rift')).toBe(10);
    expect(islandDistance(geography, 'rift', 'outpost')).toBe(10);
    expect(islandDistance(geography, 'rift', 'rift')).toBe(0);
  });
});

describe('geography: островной мир', () => {
  it('строит по рынку на остров и хранит географию', () => {
    const world = createStage2World(islandsScenario(), 42);
    expect(world.geography).not.toBeNull();
    expect(world.geography!.islands.map((island) => island.id)).toEqual(['haven', 'outpost']);
    expect(world.geography!.routes).toEqual([{ from: 'haven', to: 'outpost', ticks: 48 }]);
    expect([...world.markets.keys()]).toEqual(['haven', 'outpost']);
    expect(world.enterprises.map((enterprise) => enterprise.island).sort()).toEqual([
      'haven',
      'outpost',
    ]);
  });

  it('в каноническом состоянии цены — тройки [остров, товар, цена]', () => {
    const world = createStage2World(islandsScenario(), 42);
    const state = JSON.parse(stage2CanonicalState(world)) as Record<string, unknown>;
    expect(state.prices).toEqual([
      ['haven', 'ore', 100],
      ['outpost', 'ore', 100],
    ]);
    expect(state.buyOrders).toEqual([]);
    expect(state.sellOrders).toEqual([]);
  });

  it('заявка уходит только на рынок своего острова и попадает в канон пятёркой', () => {
    const world = createStage2World(islandsScenario(), 42);
    const result = applyAction(world, {
      type: 'placeOrder',
      enterpriseId: 'mine-haven',
      good: 'ore',
      side: 'sell',
      quantity: 1,
    });
    expect(result).toEqual({ ok: true, reason: 'ok' });
    expect(world.markets.get('haven')!.sellOrders.length).toBe(1);
    expect(world.markets.get('haven')!.buyOrders.length).toBe(0);
    expect(world.markets.get('outpost')!.sellOrders.length).toBe(0);
    expect(world.markets.get('outpost')!.buyOrders.length).toBe(0);

    const state = JSON.parse(stage2CanonicalState(world)) as Record<string, unknown>;
    expect(state.sellOrders).toEqual([['haven', 'mine-haven', 'ore', 'sell', 1]]);
    expect(state.buyOrders).toEqual([]);
  });

  it('география в каноническое состояние не входит', () => {
    const world = createStage2World(islandsScenario(), 42);
    const canonical = stage2CanonicalState(world);
    const state = JSON.parse(canonical) as Record<string, unknown>;
    expect('geography' in state).toBe(false);
    expect('islands' in state).toBe(false);
    expect('routes' in state).toBe(false);
    expect(canonical.includes('geography')).toBe(false);
  });
});

describe('geography: мир без островов', () => {
  it('держит единственный рынок на DEFAULT_ISLAND и geography = null', () => {
    const world = createStage2World(plainScenario(), 42);
    expect(world.geography).toBeNull();
    expect([...world.markets.keys()]).toEqual([DEFAULT_ISLAND]);
    expect(world.enterprises[0].island).toBe(DEFAULT_ISLAND);
  });

  it('сохраняет прежние формы канонических кортежей', () => {
    const world = createStage2World(plainScenario(), 42);
    const result = applyAction(world, {
      type: 'placeOrder',
      enterpriseId: 'mine-1',
      good: 'ore',
      side: 'sell',
      quantity: 1,
    });
    expect(result).toEqual({ ok: true, reason: 'ok' });

    const state = JSON.parse(stage2CanonicalState(world)) as Record<string, unknown>;
    expect(state.prices).toEqual([['ore', 100]]);
    expect(state.sellOrders).toEqual([['mine-1', 'ore', 'sell', 1]]);
    expect(state.buyOrders).toEqual([]);
    expect('geography' in state).toBe(false);
  });
});

describe('enterprise: остров предприятия', () => {
  it('по умолчанию DEFAULT_ISLAND, заданный остров сохраняется', () => {
    const byDefault = createEnterprise({ id: 'e-1', accountId: 'acct-1' });
    expect(byDefault.island).toBe(DEFAULT_ISLAND);
    const onHaven = createEnterprise({ id: 'e-2', accountId: 'acct-1', island: 'haven' });
    expect(onHaven.island).toBe('haven');
  });
});
