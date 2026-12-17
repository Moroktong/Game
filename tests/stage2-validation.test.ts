/**
 * Validation of scenario data in createStage2World: a scenario that declares
 * no goods or no enterprises is rejected before any state is built, and a
 * minimal valid scenario still builds.
 */
import { describe, expect, it } from 'vitest';

import { totalMoney } from '../src/core/ledger';
import { DEFAULT_ISLAND } from '../src/core/islands';
import type { IslandConfig, RouteConfig } from '../src/core/geography';
import type { GoodConfig } from '../src/core/market';
import {
  createStage2World,
  type Stage2AccountConfig,
  type Stage2DepositConfig,
  type Stage2EnterpriseConfig,
  type Stage2Scenario,
} from '../src/core/stage2';

/** The single good of the minimal scenario. */
function goods(): GoodConfig[] {
  return [{ id: 'ore', basePrice: 100, adjustRateBp: 1000, floor: 50, cap: 1000 }];
}

/** The single account of the minimal scenario; mint is opened automatically. */
function accounts(): Stage2AccountConfig[] {
  return [{ id: 'miner-acct', name: 'Miner account', kind: 'player', balance: 0 }];
}

/** The single enterprise of the minimal scenario: mines ore with a solar source. */
function enterprises(): Stage2EnterpriseConfig[] {
  return [
    {
      id: 'miner',
      accountId: 'miner-acct',
      stock: {},
      modules: [{ kind: 'production', id: 'mine', inputs: {}, outputs: { ore: 5 }, powerPerTick: 1 }],
      sources: [{ kind: 'solar', id: 'sun', power: 1 }],
    },
  ];
}

function scenario(
  scenarioGoods: readonly GoodConfig[],
  scenarioEnterprises: readonly Stage2EnterpriseConfig[],
  extra: Partial<Stage2Scenario> = {},
): Stage2Scenario {
  return {
    id: 'stage2-validation-test',
    name: 'Stage2 validation test',
    startEpochDay: 0,
    goods: scenarioGoods,
    accounts: accounts(),
    enterprises: scenarioEnterprises,
    ...extra,
  };
}

/** Два объявленных острова для проверок секций islands/routes. */
function islands(): IslandConfig[] {
  return [{ id: 'haven' }, { id: 'outpost' }];
}

/** Счета островного сценария: по одному на объявленный остров. */
function islandAccounts(): Stage2AccountConfig[] {
  return [
    { id: 'haven-acct', name: 'Haven account', kind: 'player', balance: 0, island: 'haven' },
    { id: 'outpost-acct', name: 'Outpost account', kind: 'player', balance: 0, island: 'outpost' },
  ];
}

/** Предприятия островного сценария: по одному на каждый счёт. */
function islandEnterprises(): Stage2EnterpriseConfig[] {
  const base = enterprises()[0];
  return [
    { ...base, id: 'haven-miner', accountId: 'haven-acct' },
    { ...base, id: 'outpost-miner', accountId: 'outpost-acct' },
  ];
}

describe('stage2: validation of scenario data', () => {
  it('rejects a scenario that declares no goods', () => {
    const broken = scenario([], enterprises());
    expect(() => createStage2World(broken, 42)).toThrow(/goods/i);
  });

  it('rejects a scenario that declares no enterprises', () => {
    const broken = scenario(goods(), []);
    expect(() => createStage2World(broken, 42)).toThrow(/enterprises/i);
  });

  it('builds a minimal scenario with one good and one enterprise', () => {
    const world = createStage2World(scenario(goods(), enterprises()), 42);
    expect(world.enterprises.length).toBe(1);
    expect(world.enterprises[0].id).toBe('miner');
    expect(world.markets.get(DEFAULT_ISLAND)!.goods.size).toBe(1);
    expect(world.geography).toBeNull();
    expect(totalMoney(world.ledger)).toBe(0);
  });
});

/** Отклонённые секции islands/routes: сообщение обязано начинаться с geography/islands. */
function expectGeographyError(
  scenarioIslands: unknown,
  scenarioRoutes: unknown,
  pattern: RegExp,
): void {
  const broken = scenario(goods(), islandEnterprises(), {
    accounts: islandAccounts(),
    islands: scenarioIslands as readonly IslandConfig[] | undefined,
    routes: scenarioRoutes as readonly RouteConfig[] | undefined,
  });
  expect(() => createStage2World(broken, 42)).toThrow(pattern);
}

describe('stage2: validation of geography sections (spec geo-skeleton, D1)', () => {
  it('rejects an empty islands section', () => {
    expectGeographyError([], undefined, /секция islands пуста/);
  });

  it('rejects routes declared without islands', () => {
    expectGeographyError(undefined, [{ from: 'haven', to: 'outpost', ticks: 48 }], /routes задана без секции islands/);
  });

  it('rejects an island id that fails the island grammar', () => {
    expectGeographyError([{ id: 'Haven' }, { id: 'outpost' }], undefined, /islands: недопустимый id острова/);
  });

  it('rejects a scenario that declares the same island twice', () => {
    expectGeographyError([{ id: 'haven' }, { id: 'haven' }], undefined, /объявлен дважды/);
  });

  it('rejects a route to an undeclared island', () => {
    expectGeographyError(islands(), [{ from: 'haven', to: 'nowhere', ticks: 48 }], /необъявленный остров "nowhere"/);
  });

  it('rejects a route from an island to itself', () => {
    expectGeographyError(islands(), [{ from: 'haven', to: 'haven', ticks: 48 }], /ведёт сам в себя/);
  });

  it('rejects non-positive and non-integer route ticks', () => {
    expectGeographyError(islands(), [{ from: 'haven', to: 'outpost', ticks: 0 }], /ticks должно быть целым/);
    expectGeographyError(islands(), [{ from: 'haven', to: 'outpost', ticks: 1.5 }], /ticks должно быть целым/);
  });

  it('rejects the same route pair declared twice in reverse order', () => {
    expectGeographyError(
      islands(),
      [
        { from: 'haven', to: 'outpost', ticks: 48 },
        { from: 'outpost', to: 'haven', ticks: 24 },
      ],
      /объявлен дважды/,
    );
  });

  it('rejects an account without an island in an islands scenario', () => {
    const broken = scenario(goods(), islandEnterprises(), { islands: islands(), accounts: accounts() });
    expect(() => createStage2World(broken, 42)).toThrow(/не указывает остров из секции islands/);
  });

  it('rejects an account on an island not declared in the islands section', () => {
    const accounts_: Stage2AccountConfig[] = [
      { id: 'haven-acct', name: 'Haven account', kind: 'player', balance: 0, island: 'haven' },
      { id: 'nowhere-acct', name: 'Nowhere account', kind: 'player', balance: 0, island: 'nowhere' },
    ];
    const broken = scenario(goods(), islandEnterprises(), { islands: islands(), accounts: accounts_ });
    expect(() => createStage2World(broken, 42)).toThrow(/не указывает остров из секции islands/);
  });

  it('builds a minimal islands scenario with one market per declared island', () => {
    const world = createStage2World(
      scenario(goods(), islandEnterprises(), { islands: islands(), accounts: islandAccounts() }),
      42,
    );
    expect([...world.markets.keys()]).toEqual(['haven', 'outpost']);
    expect(world.geography).not.toBeNull();
    expect(world.enterprises.map((enterprise) => enterprise.island)).toEqual(['haven', 'outpost']);
    expect(totalMoney(world.ledger)).toBe(0);
  });
});

describe('stage2: мёртвые зоны (spec geo-deadzones, D2/D3)', () => {
  /** Три острова: два живых и один мёртвый (узел маршрутов без рынка). */
  const deadIslands: IslandConfig[] = [
    { id: 'haven', kind: 'core' },
    { id: 'rift', kind: 'dead' },
    { id: 'outpost', kind: 'frontier' },
  ];

  it('отклоняет счёт на мёртвом острове точным сообщением D3', () => {
    const accounts_: Stage2AccountConfig[] = [
      ...islandAccounts(),
      { id: 'rift-acct', name: 'Rift account', kind: 'player', balance: 0, island: 'rift' },
    ];
    const broken = scenario(goods(), islandEnterprises(), {
      islands: deadIslands,
      accounts: accounts_,
    });
    expect(() => createStage2World(broken, 42)).toThrow(
      'stage2: сценарий "stage2-validation-test" счёт "rift-acct" не может находиться на мёртвом острове "rift"',
    );
  });

  it('не создаёт рынок мёртвого острова при создании мира', () => {
    const world = createStage2World(
      scenario(goods(), islandEnterprises(), {
        islands: deadIslands,
        accounts: islandAccounts(),
      }),
      42,
    );
    expect([...world.markets.keys()]).toEqual(['haven', 'outpost']);
    expect(world.markets.has('rift')).toBe(false);
    expect(world.geography!.islands.map((island) => island.id)).toEqual([
      'haven',
      'outpost',
      'rift',
    ]);
    expect(world.enterprises.map((enterprise) => enterprise.island)).toEqual(['haven', 'outpost']);
    expect(totalMoney(world.ledger)).toBe(0);
  });
});

describe('stage2: месторождения (spec geo-frontier, §3.2)', () => {
  /** Одно корректное месторождение острова haven. */
  function deposit(overrides: Partial<Stage2DepositConfig> = {}): Stage2DepositConfig {
    return {
      island: 'haven',
      good: 'ore',
      initialYield: 10,
      floorYield: 2,
      decayStepUnits: 100,
      ...overrides,
    };
  }

  /** Секция deposits, отклонённая с ошибкой вида stage2: scenario "…" deposits[i] … */
  function expectDepositError(scenarioDeposits: unknown, pattern: RegExp): void {
    const broken = scenario(goods(), islandEnterprises(), {
      accounts: islandAccounts(),
      islands: islands(),
      deposits: scenarioDeposits as readonly Stage2DepositConfig[] | undefined,
    });
    expect(() => createStage2World(broken, 42)).toThrow(pattern);
  }

  it('отклоняет месторождение на необъявленном острове', () => {
    expectDepositError([deposit({ island: 'nowhere' })], /deposits\[0\] unknown island "nowhere"/);
  });

  it('отклоняет месторождение без секции islands: объявленных островов нет', () => {
    const broken = scenario(goods(), enterprises(), { deposits: [deposit()] });
    expect(() => createStage2World(broken, 42)).toThrow(/deposits\[0\] unknown island "haven"/);
  });

  it('отклоняет месторождение с неизвестным товаром', () => {
    expectDepositError([deposit({ good: 'gold' })], /deposits\[0\] unknown good "gold"/);
  });

  it('отклоняет нулевую, отрицательную и дробную начальную отдачу', () => {
    expectDepositError([deposit({ initialYield: 0 })], /deposits\[0\] initialYield must be a positive integer/);
    expectDepositError([deposit({ initialYield: -1 })], /deposits\[0\] initialYield must be a positive integer/);
    expectDepositError([deposit({ initialYield: 1.5 })], /deposits\[0\] initialYield must be a positive integer/);
  });

  it('отклоняет отрицательную и дробную минимальную отдачу', () => {
    expectDepositError([deposit({ floorYield: -1 })], /deposits\[0\] floorYield must be a non-negative integer/);
    expectDepositError([deposit({ floorYield: 0.5 })], /deposits\[0\] floorYield must be a non-negative integer/);
  });

  it('отклоняет нулевой, отрицательный и дробный шаг падения', () => {
    expectDepositError([deposit({ decayStepUnits: 0 })], /deposits\[0\] decayStepUnits must be a positive integer/);
    expectDepositError([deposit({ decayStepUnits: -5 })], /deposits\[0\] decayStepUnits must be a positive integer/);
    expectDepositError([deposit({ decayStepUnits: 1.5 })], /deposits\[0\] decayStepUnits must be a positive integer/);
  });

  it('отклоняет пол, больший начальной отдачи', () => {
    expectDepositError(
      [deposit({ initialYield: 5, floorYield: 6 })],
      /deposits\[0\] floorYield \(6\) exceeds initialYield \(5\)/,
    );
  });

  it('отклоняет повтор пары (остров, товар) и указывает номер строки', () => {
    expectDepositError(
      [deposit(), deposit({ island: 'outpost' }), deposit({ initialYield: 7 })],
      /deposits\[2\] duplicate deposit for island "haven" good "ore"/,
    );
  });

  it('без секции deposits мир хранит пустой список месторождений', () => {
    const world = createStage2World(scenario(goods(), enterprises()), 42);
    expect(world.deposits).toEqual([]);
  });

  it('хранит месторождения по (остров, товар) с нулевой накопленной добычей', () => {
    const world = createStage2World(
      scenario(goods(), islandEnterprises(), {
        accounts: islandAccounts(),
        islands: islands(),
        deposits: [deposit({ island: 'outpost' }), deposit({ island: 'haven' })],
      }),
      42,
    );
    expect(world.deposits.map((item) => [item.island, item.good, item.cumulative])).toEqual([
      ['haven', 'ore', 0],
      ['outpost', 'ore', 0],
    ]);
    expect(world.deposits[0].initialYield).toBe(10);
    expect(world.deposits[0].floorYield).toBe(2);
    expect(world.deposits[0].decayStepUnits).toBe(100);
  });
});
