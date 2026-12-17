/**
 * Месторождения и добыча с убывающей отдачей (spec geo-frontier): формула
 * отдачи, списание остатка, ограничение выпуска на острове месторождения,
 * общий остаток отдачи и пропуск модуля с нулевыми выходами.
 */
import { describe, expect, it } from 'vitest';

import { consumeYield, createDeposit, depositYield, type Deposit } from '../src/core/deposits';
import { createEnterprise, stepEnterprise, stockOf } from '../src/core/enterprise';
import type { GoodConfig } from '../src/core/market';
import {
  createStage2World,
  stage2CanonicalState,
  type Stage2AccountConfig,
  type Stage2EnterpriseConfig,
  type Stage2Scenario,
} from '../src/core/stage2';

/** Месторождение-образец: 10 -> 2 за 100 добытых единиц. */
function oreDeposit(overrides: Partial<Deposit> = {}): Deposit {
  return { ...createDeposit({ island: 'fringe', good: 'ore', initialYield: 10, floorYield: 2, decayStepUnits: 100 }), ...overrides };
}

describe('depositYield: формула убывающей отдачи', () => {
  it('в начале отдача равна initialYield', () => {
    expect(depositYield(oreDeposit())).toBe(10);
  });

  it('в середине шага отдача падает на единицу за каждые decayStepUnits добытых', () => {
    expect(depositYield(oreDeposit({ cumulative: 100 }))).toBe(9);
    expect(depositYield(oreDeposit({ cumulative: 150 }))).toBe(9);
    expect(depositYield(oreDeposit({ cumulative: 250 }))).toBe(8);
    expect(depositYield(oreDeposit({ cumulative: 799 }))).toBe(3);
  });

  it('граница decayStepUnits: до шага отдача старая, на шаге — уже меньше', () => {
    expect(depositYield(oreDeposit({ cumulative: 99 }))).toBe(10);
    expect(depositYield(oreDeposit({ cumulative: 100 }))).toBe(9);
  });

  it('отдача упирается в floorYield и ниже не падает', () => {
    expect(depositYield(oreDeposit({ cumulative: 800 }))).toBe(2);
    expect(depositYield(oreDeposit({ cumulative: 801 }))).toBe(2);
    expect(depositYield(oreDeposit({ cumulative: 100000 }))).toBe(2);
  });

  it('нулевой пол допустим: отдача доходит до нуля', () => {
    const deposit = createDeposit({
      island: 'fringe',
      good: 'ore',
      initialYield: 3,
      floorYield: 0,
      decayStepUnits: 10,
    });
    deposit.cumulative = 25;
    expect(depositYield(deposit)).toBe(1);
    deposit.cumulative = 40;
    expect(depositYield(deposit)).toBe(0);
  });

  it('всё считается целыми числами', () => {
    const deposit = oreDeposit();
    for (let step = 0; step < 50; step += 1) {
      const granted = consumeYield(deposit, depositYield(deposit));
      expect(Number.isInteger(granted)).toBe(true);
      expect(Number.isInteger(deposit.cumulative)).toBe(true);
      expect(Number.isInteger(depositYield(deposit))).toBe(true);
    }
  });
});

describe('consumeYield: выдача и списание остатка', () => {
  it('выдаёт запрошенное, если отдача позволяет', () => {
    const deposit = oreDeposit();

    expect(consumeYield(deposit, 4)).toBe(4);
    expect(deposit.cumulative).toBe(4);
    expect(consumeYield(deposit, 3)).toBe(3);
    expect(deposit.cumulative).toBe(7);
  });

  it('выдаёт только остаток отдачи, если запрошено больше', () => {
    const deposit = oreDeposit();

    expect(consumeYield(deposit, 25)).toBe(10);
    expect(deposit.cumulative).toBe(10);
    expect(depositYield(deposit)).toBe(10);
  });

  it('на полу отдача выдаётся по floorYield и cumulative растёт ровно на выданное', () => {
    const deposit = oreDeposit({ cumulative: 800 });

    expect(consumeYield(deposit, 5)).toBe(2);
    expect(deposit.cumulative).toBe(802);
    expect(consumeYield(deposit, 5)).toBe(2);
    expect(deposit.cumulative).toBe(804);
  });

  it('нулевой запрос ничего не списывает', () => {
    const deposit = oreDeposit({ cumulative: 20 });

    expect(consumeYield(deposit, 0)).toBe(0);
    expect(deposit.cumulative).toBe(20);
  });

  it('дробный и отрицательный запрос отвергаются', () => {
    const deposit = oreDeposit();
    expect(() => consumeYield(deposit, 1.5)).toThrow(/целым >= 0/);
    expect(() => consumeYield(deposit, -1)).toThrow(/целым >= 0/);
    expect(deposit.cumulative).toBe(0);
  });
});

describe('createDeposit: проверки описания', () => {
  it('создаёт месторождение с нулевым cumulative', () => {
    const deposit = createDeposit({
      island: 'fringe',
      good: 'ore',
      initialYield: 10,
      floorYield: 2,
      decayStepUnits: 100,
    });
    expect(deposit.cumulative).toBe(0);
    expect(depositYield(deposit)).toBe(10);
  });

  it('отвергает нецелые и неположительные поля', () => {
    const base = { island: 'fringe', good: 'ore', initialYield: 10, floorYield: 2, decayStepUnits: 100 };
    expect(() => createDeposit({ ...base, initialYield: 0 })).toThrow(/initialYield/);
    expect(() => createDeposit({ ...base, initialYield: 1.5 })).toThrow(/initialYield/);
    expect(() => createDeposit({ ...base, floorYield: -1 })).toThrow(/floorYield/);
    expect(() => createDeposit({ ...base, floorYield: 0.5 })).toThrow(/floorYield/);
    expect(() => createDeposit({ ...base, decayStepUnits: 0 })).toThrow(/decayStepUnits/);
    expect(() => createDeposit({ ...base, decayStepUnits: 2.5 })).toThrow(/decayStepUnits/);
    expect(() => createDeposit({ ...base, island: '' })).toThrow(/id острова/);
    expect(() => createDeposit({ ...base, good: '' })).toThrow(/id товара/);
  });

  it('отвергает пол выше начальной отдачи', () => {
    expect(() =>
      createDeposit({ island: 'fringe', good: 'ore', initialYield: 2, floorYield: 3, decayStepUnits: 100 }),
    ).toThrow(/floorYield \(3\) больше initialYield \(2\)/);
  });
});

describe('добыча в шаге предприятия', () => {
  /** Предприятие-добытчик: объявленный выход 10 руды за тик без входов. */
  function extractor(id: string, island: string) {
    return createEnterprise({
      id,
      accountId: `acc-${id}`,
      island,
      modules: [
        { kind: 'production', id: `${id}-prod`, inputs: {}, outputs: { ore: 10 }, powerPerTick: 0 },
      ],
    });
  }

  it('выход товара с месторождением ограничен остатком отдачи, cumulative растёт на выпуск', () => {
    const deposit = oreDeposit({ cumulative: 250 }); // отдача 8
    const enterprise = extractor('fringe-a', 'fringe');

    stepEnterprise(enterprise, [], [deposit]);

    expect(stockOf(enterprise, 'ore')).toBe(8);
    expect(deposit.cumulative).toBe(258);
  });

  it('товар без месторождения не ограничивается, даже если месторождение есть на острове', () => {
    const deposit = oreDeposit({ cumulative: 250 }); // отдача 8
    const enterprise = createEnterprise({
      id: 'fringe-a',
      accountId: 'acc-fringe-a',
      island: 'fringe',
      modules: [
        {
          kind: 'production',
          id: 'fringe-a-prod',
          inputs: {},
          outputs: { ore: 10, metal: 4 },
          powerPerTick: 0,
        },
      ],
    });

    stepEnterprise(enterprise, [], [deposit]);

    expect(stockOf(enterprise, 'ore')).toBe(8);
    expect(stockOf(enterprise, 'metal')).toBe(4);
    expect(deposit.cumulative).toBe(258);
  });

  it('месторождение чужого острова выход не ограничивает и не тратится', () => {
    const deposit = oreDeposit({ cumulative: 250 }); // остров fringe, отдача 8
    const enterprise = extractor('core-a', 'core');

    stepEnterprise(enterprise, [], [deposit]);

    expect(stockOf(enterprise, 'ore')).toBe(10);
    expect(deposit.cumulative).toBe(250);
  });

  it('остаток отдачи общий: тратится по возрастанию id предприятий', () => {
    // Шаг падения 1: каждая добытая единица снижает отдачу следующего модуля.
    const deposit = createDeposit({
      island: 'fringe',
      good: 'ore',
      initialYield: 10,
      floorYield: 0,
      decayStepUnits: 1,
    });
    const first = extractor('fringe-a', 'fringe');
    const second = extractor('fringe-b', 'fringe');

    stepEnterprise(first, [], [deposit]);
    stepEnterprise(second, [], [deposit]);

    // Первому досталось 10 (вся отдача), второму — уже 0.
    expect(stockOf(first, 'ore')).toBe(10);
    expect(stockOf(second, 'ore')).toBe(0);
    expect(deposit.cumulative).toBe(10);

    // Обратный порядок id даёт обратный результат: остаток не копится.
    const other = createDeposit({
      island: 'fringe',
      good: 'ore',
      initialYield: 10,
      floorYield: 0,
      decayStepUnits: 1,
    });
    const again = extractor('fringe-a', 'fringe');
    const later = extractor('fringe-b', 'fringe');
    stepEnterprise(later, [], [other]);
    stepEnterprise(again, [], [other]);
    expect(stockOf(later, 'ore')).toBe(10);
    expect(stockOf(again, 'ore')).toBe(0);
  });

  it('остаток отдачи общий для модулей одного предприятия: по возрастанию id модулей', () => {
    const deposit = createDeposit({
      island: 'fringe',
      good: 'ore',
      initialYield: 7,
      floorYield: 0,
      decayStepUnits: 1,
    });
    const enterprise = createEnterprise({
      id: 'fringe-a',
      accountId: 'acc-fringe-a',
      island: 'fringe',
      modules: [
        { kind: 'production', id: 'mine-b', inputs: {}, outputs: { ore: 4 }, powerPerTick: 0 },
        { kind: 'production', id: 'mine-a', inputs: {}, outputs: { ore: 4 }, powerPerTick: 0 },
      ],
    });

    stepEnterprise(enterprise, [], [deposit]);

    // mine-a идёт первым (id меньше) и забирает 4, mine-b получает остаток 3.
    expect(stockOf(enterprise, 'ore')).toBe(7);
    expect(deposit.cumulative).toBe(7);
  });

  it('модуль, у которого все выходы нулевые, не работает и входы не расходует', () => {
    const deposit = createDeposit({
      island: 'fringe',
      good: 'ore',
      initialYield: 2,
      floorYield: 0,
      decayStepUnits: 1,
    });
    deposit.cumulative = 5; // отдача 0
    const enterprise = createEnterprise({
      id: 'fringe-a',
      accountId: 'acc-fringe-a',
      island: 'fringe',
      stock: { parts: 4 },
      modules: [
        {
          kind: 'production',
          id: 'smelt',
          inputs: { parts: 2 },
          outputs: { ore: 5 },
          powerPerTick: 0,
        },
      ],
    });

    stepEnterprise(enterprise, [], [deposit]);

    expect(stockOf(enterprise, 'parts')).toBe(4);
    expect(stockOf(enterprise, 'ore')).toBe(0);
    expect(deposit.cumulative).toBe(5);
  });

  it('модуль без месторождения на острове работает как раньше', () => {
    const enterprise = createEnterprise({
      id: 'fringe-a',
      accountId: 'acc-fringe-a',
      island: 'fringe',
      stock: { parts: 4 },
      modules: [
        { kind: 'production', id: 'smelt', inputs: { parts: 2 }, outputs: { ore: 5 }, powerPerTick: 0 },
      ],
    });

    stepEnterprise(enterprise, []);

    expect(stockOf(enterprise, 'parts')).toBe(2);
    expect(stockOf(enterprise, 'ore')).toBe(5);
  });

  it('уменьшенный остатком отдачи выход проверяется на место, а не объявленный', () => {
    const deposit = oreDeposit({ cumulative: 250 }); // отдача 8, объявлено 10
    const enterprise = createEnterprise({
      id: 'fringe-a',
      accountId: 'acc-fringe-a',
      island: 'fringe',
      modules: [
        { kind: 'production', id: 'mine', inputs: {}, outputs: { ore: 10 }, powerPerTick: 0 },
        { kind: 'storage', id: 'store', limits: { ore: 10 } },
      ],
    });
    enterprise.stock.ore = 2; // места ровно 8

    stepEnterprise(enterprise, [], [deposit]);

    expect(stockOf(enterprise, 'ore')).toBe(10);
    expect(deposit.cumulative).toBe(258);
  });
});

describe('месторождения в мире этапа 2', () => {
  const goods: GoodConfig[] = [{ id: 'ore', basePrice: 100, adjustRateBp: 1000, floor: 50, cap: 1000 }];

  const accounts: Stage2AccountConfig[] = [
    { id: 'acc-fringe', name: 'Fringe account', kind: 'player', balance: 0, island: 'fringe' },
    { id: 'acc-core', name: 'Core account', kind: 'player', balance: 0, island: 'core' },
  ];

  const enterprises: Stage2EnterpriseConfig[] = [
    {
      id: 'fringe-mine',
      accountId: 'acc-fringe',
      modules: [{ kind: 'production', id: 'mine', inputs: {}, outputs: { ore: 10 }, powerPerTick: 0 }],
    },
    {
      id: 'core-mine',
      accountId: 'acc-core',
      modules: [{ kind: 'production', id: 'mine', inputs: {}, outputs: { ore: 10 }, powerPerTick: 0 }],
    },
  ];

  function frontierScenario(extra: Partial<Stage2Scenario> = {}): Stage2Scenario {
    return {
      id: 'stage2-deposit-test',
      name: 'Deposit test',
      startEpochDay: 0,
      islands: [
        { id: 'fringe', kind: 'frontier' },
        { id: 'core', kind: 'core' },
      ],
      goods,
      accounts,
      enterprises,
      ...extra,
    };
  }

  it('без секции deposits мир хранит пустой список месторождений', () => {
    const world = createStage2World(frontierScenario(), 42);
    expect(world.deposits).toEqual([]);
  });

  it('месторождения мира отсортированы по (остров, товар)', () => {
    const world = createStage2World(
      frontierScenario({
        deposits: [
          { island: 'fringe', good: 'ore', initialYield: 10, floorYield: 2, decayStepUnits: 100 },
          { island: 'core', good: 'ore', initialYield: 5, floorYield: 1, decayStepUnits: 10 },
        ],
      }),
      42,
    );

    expect(world.deposits.map((deposit) => [deposit.island, deposit.good])).toEqual([
      ['core', 'ore'],
      ['fringe', 'ore'],
    ]);
    expect(world.deposits.every((deposit) => deposit.cumulative === 0)).toBe(true);
  });

  it('условный ключ deposits: без месторождений ключа нет', () => {
    const world = createStage2World(frontierScenario(), 42);
    const canonical = JSON.parse(stage2CanonicalState(world)) as Record<string, unknown>;

    expect('deposits' in canonical).toBe(false);
  });

  it('условный ключ deposits идёт после contracts и до ownership и хранит [остров, товар, cumulative]', () => {
    const world = createStage2World(
      frontierScenario({
        deposits: [
          { island: 'fringe', good: 'ore', initialYield: 10, floorYield: 2, decayStepUnits: 100 },
          { island: 'core', good: 'ore', initialYield: 5, floorYield: 1, decayStepUnits: 10 },
        ],
        contracts: [
          {
            from: 'fringe-mine',
            to: 'core-mine',
            good: 'ore',
            quantityPerPeriod: 1,
            pricePerUnit: 1,
            periodTicks: 1,
          },
        ],
        ownership: [{ holder: 'core-mine', company: 'fringe-mine', bp: 5000 }],
      }),
      42,
    );

    const canonical = JSON.parse(stage2CanonicalState(world)) as Record<string, unknown>;
    const keys = Object.keys(canonical);
    const contractsIndex = keys.indexOf('contracts');
    const depositsIndex = keys.indexOf('deposits');
    const ownershipIndex = keys.indexOf('ownership');

    expect(depositsIndex).toBeGreaterThan(contractsIndex);
    expect(ownershipIndex).toBeGreaterThan(depositsIndex);
    expect(canonical.deposits).toEqual([
      ['core', 'ore', 0],
      ['fringe', 'ore', 0],
    ]);
  });
});
