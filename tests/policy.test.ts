import { describe, expect, it } from 'vitest';

import { type EnterpriseModule, stockOf } from '../src/core/enterprise';
import { balance } from '../src/core/ledger';
import type { GoodConfig } from '../src/core/market';
import { decideBotActions, stepBots, validatePolicy } from '../src/core/policy';
import {
  createStage2World,
  type Stage2Scenario,
  type Stage2World,
} from '../src/core/stage2';

/** Рынок из двух товаров: ore (100) и metal (200). */
function goods(): GoodConfig[] {
  return [
    { id: 'ore', basePrice: 100, adjustRateBp: 1000, floor: 50, cap: 1000 },
    { id: 'metal', basePrice: 200, adjustRateBp: 1000, floor: 100, cap: 2000 },
  ];
}

function storage(id: string, limits: Record<string, number>): EnterpriseModule {
  return { kind: 'storage', id, limits };
}

interface BotOptions {
  stock?: Record<string, number>;
  limits?: Record<string, number>;
  policy?: Stage2Scenario['enterprises'][number]['policy'];
}

function bot(id: string, accountId: string, options: BotOptions = {}): Stage2Scenario['enterprises'][number] {
  return {
    id,
    accountId,
    stock: options.stock ?? {},
    modules: [storage(`store-${id}`, options.limits ?? { ore: 100, metal: 100 })],
    policy: options.policy,
  };
}

/** Мир с тремя счетами (acct-a/b/c) и заданными предприятиями. */
function worldWith(
  enterprises: Stage2Scenario['enterprises'],
  balances: Record<string, number> = {},
): Stage2World {
  const accounts = ['acct-a', 'acct-b', 'acct-c'].map((id) => ({
    id,
    name: `Счёт ${id}`,
    kind: 'player' as const,
    balance: balances[id] ?? 10000,
  }));

  return createStage2World(
    {
      id: 'bots-test',
      name: 'Тест ботов',
      startEpochDay: 0,
      goods: goods(),
      accounts,
      enterprises,
    },
    42,
  );
}

describe('policy: validatePolicy', () => {
  const goodIds = new Set(['ore', 'metal']);

  it('принимает корректную политику покупки', () => {
    expect(() => validatePolicy('e', { goods: [{ good: 'ore', buyUpTo: 5 }] }, goodIds)).not.toThrow();
  });

  it('отвергает неизвестный товар', () => {
    expect(() => validatePolicy('e', { goods: [{ good: 'fuel', buyUpTo: 5 }] }, goodIds)).toThrow(
      /^policy:.*неизвестный товар/,
    );
  });

  it('отвергает повтор товара', () => {
    expect(() =>
      validatePolicy(
        'e',
        {
          goods: [
            { good: 'ore', buyUpTo: 5 },
            { good: 'ore', sellAbove: 10 },
          ],
        },
        goodIds,
      ),
    ).toThrow(/^policy:.*дважды/);
  });

  it('отвергает правило без роли', () => {
    expect(() => validatePolicy('e', { goods: [{ good: 'ore' }] }, goodIds)).toThrow(
      /^policy:.*нет ни buyUpTo, ни sellAbove/,
    );
  });

  it('отвергает обе роли сразу', () => {
    expect(() =>
      validatePolicy('e', { goods: [{ good: 'ore', buyUpTo: 5, sellAbove: 10 }] }, goodIds),
    ).toThrow(/^policy:.*обе роли/);
  });

  it('отвергает reserve без sellAbove', () => {
    expect(() =>
      validatePolicy('e', { goods: [{ good: 'ore', buyUpTo: 5, reserve: 1 }] }, goodIds),
    ).toThrow(/^policy:.*reserve без sellAbove/);
  });

  it('отвергает нецелый buyUpTo', () => {
    expect(() => validatePolicy('e', { goods: [{ good: 'ore', buyUpTo: 1.5 }] }, goodIds)).toThrow(
      /^policy:.*buyUpTo должно быть целым неотрицательным/,
    );
  });

  it('отвергает отрицательный sellAbove', () => {
    expect(() => validatePolicy('e', { goods: [{ good: 'ore', sellAbove: -1 }] }, goodIds)).toThrow(
      /^policy:.*sellAbove должно быть целым неотрицательным/,
    );
  });

  it('отвергает нецелый reserve', () => {
    expect(() =>
      validatePolicy('e', { goods: [{ good: 'ore', sellAbove: 5, reserve: 0.5 }] }, goodIds),
    ).toThrow(/^policy:.*reserve должно быть целым неотрицательным/);
  });

  it('отвергает reserve больше sellAbove', () => {
    expect(() =>
      validatePolicy('e', { goods: [{ good: 'ore', sellAbove: 5, reserve: 6 }] }, goodIds),
    ).toThrow(/^policy:.*reserve .* > sellAbove/);
  });
});

describe('policy: decideBotActions', () => {
  it('сортирует товары по id и детерминирован', () => {
    const world = worldWith([
      bot('a', 'acct-a', {
        policy: {
          goods: [
            { good: 'ore', buyUpTo: 2 },
            { good: 'metal', buyUpTo: 2 },
          ],
        },
      }),
    ]);
    const enterprise = world.enterprises[0];
    const policy = world.policies.get('a')!;

    const actions = decideBotActions(world, enterprise, policy);

    expect(actions.map((action) => action.good)).toEqual(['metal', 'ore']);
    expect(actions).toEqual(decideBotActions(world, enterprise, policy));
  });

  it('урезает покупку по свободному месту склада', () => {
    const world = worldWith([
      bot('a', 'acct-a', {
        stock: { ore: 8 },
        limits: { ore: 10, metal: 100 },
        policy: { goods: [{ good: 'ore', buyUpTo: 20 }] },
      }),
    ]);
    const enterprise = world.enterprises[0];
    const policy = world.policies.get('a')!;

    const actions = decideBotActions(world, enterprise, policy);

    expect(actions).toHaveLength(1);
    expect(actions[0].quantity).toBe(2);
  });

  it('урезает покупку по деньгам', () => {
    const world = worldWith(
      [
        bot('a', 'acct-a', {
          policy: { goods: [{ good: 'ore', buyUpTo: 10 }] },
        }),
      ],
      { 'acct-a': 150 },
    );
    const enterprise = world.enterprises[0];
    const policy = world.policies.get('a')!;

    const actions = decideBotActions(world, enterprise, policy);

    expect(actions).toHaveLength(1);
    expect(actions[0].quantity).toBe(1);
    expect(balance(world.ledger, 'acct-a')).toBe(150);
  });

  it('продаёт stock минус reserve, когда запас выше sellAbove', () => {
    const world = worldWith([
      bot('a', 'acct-a', {
        stock: { ore: 30 },
        policy: { goods: [{ good: 'ore', sellAbove: 10, reserve: 5 }] },
      }),
    ]);
    const enterprise = world.enterprises[0];
    const policy = world.policies.get('a')!;

    const actions = decideBotActions(world, enterprise, policy);

    expect(actions).toHaveLength(1);
    expect(actions[0].side).toBe('sell');
    expect(actions[0].quantity).toBe(25);
    expect(stockOf(enterprise, 'ore')).toBe(30);
  });

  it('не продаёт, когда запас не выше sellAbove', () => {
    const world = worldWith([
      bot('a', 'acct-a', {
        stock: { ore: 10 },
        policy: { goods: [{ good: 'ore', sellAbove: 10 }] },
      }),
    ]);
    const enterprise = world.enterprises[0];
    const policy = world.policies.get('a')!;

    expect(decideBotActions(world, enterprise, policy)).toHaveLength(0);
  });
});

describe('policy: stepBots', () => {
  it('применяет действия ботов по возрастанию id и пропускает предприятия без политики', () => {
    const world = worldWith([
      bot('b', 'acct-b', {
        policy: { goods: [{ good: 'ore', buyUpTo: 4 }] },
      }),
      bot('c', 'acct-c'),
      bot('a', 'acct-a', {
        policy: { goods: [{ good: 'ore', buyUpTo: 3 }] },
      }),
    ]);

    const applied = stepBots(world);

    expect(applied).toBe(2);
    expect(world.market.buyOrders.map((order) => order.enterpriseId)).toEqual(['a', 'b']);
    expect(world.market.buyOrders.map((order) => order.quantity)).toEqual([3, 4]);
  });

  it('возвращает 0, когда политик нет', () => {
    const world = worldWith([bot('solo', 'acct-a')]);

    expect(stepBots(world)).toBe(0);
    expect(world.market.buyOrders).toHaveLength(0);
    expect(world.market.sellOrders).toHaveLength(0);
  });
});
