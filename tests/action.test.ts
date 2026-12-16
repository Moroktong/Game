import { describe, expect, it } from 'vitest';

import {
  applyAction,
  type Action,
  type ActionWorld,
  type CreateContractAction,
  type PlaceOrderAction,
} from '../src/core/action';
import { PERPETUAL, stepContracts } from '../src/core/contracts';
import { createEnterprise, stockOf, type Enterprise } from '../src/core/enterprise';
import {
  accountIds,
  balance,
  createLedger,
  MINT_ACCOUNT_ID,
  openAccount,
  totalMoney,
  type Ledger,
} from '../src/core/ledger';
import { DEFAULT_ISLAND } from '../src/core/islands';
import { createMarket, stepMarket, type GoodConfig, type Market } from '../src/core/market';
import { createWorld } from '../src/core/world';

/** Рынок с тремя товарами цепочки ore → metal → parts. */
function createTestMarket(): Market {
  const goods: readonly GoodConfig[] = [
    { id: 'ore', basePrice: 1200, adjustRateBp: 500, floor: 600, cap: 2400 },
    { id: 'metal', basePrice: 2500, adjustRateBp: 500, floor: 1200, cap: 5000 },
    { id: 'parts', basePrice: 5000, adjustRateBp: 500, floor: 2500, cap: 10000 },
  ];
  return createMarket({ goods });
}

/** Книга с минтом и счетами предприятий. */
function createTestLedger(accounts: readonly { id: string; balance: number }[]): Ledger {
  const ledger = createLedger();
  openAccount(ledger, { id: MINT_ACCOUNT_ID, name: 'Эмиссия', kind: 'mint' });
  for (const account of accounts) {
    openAccount(ledger, { id: account.id, name: `Счёт ${account.id}`, kind: 'player' }, account.balance);
  }
  return ledger;
}

/** Предприятие со складом и лимитами склада. */
function makeEnterprise(
  id: string,
  accountId: string,
  stock: Record<string, number> = {},
  storageLimits: Record<string, number> = {},
): Enterprise {
  const modules: Enterprise['modules'] = Object.entries(storageLimits).map(([good, limit]) => ({
    kind: 'storage' as const,
    id: `storage-${good}`,
    limits: { [good]: limit },
  }));
  return createEnterprise({ id, accountId, stock, modules });
}

/** Стандартная конфигурация мира для тестов действия. */
function createTestWorld(seed = 42): ActionWorld {
  const ledger = createTestLedger([
    { id: 'buyer-acct', balance: 10000 },
    { id: 'seller-acct', balance: 0 },
    { id: 'poor-acct', balance: 500 },
    { id: 'full-acct', balance: 10000 },
  ]);
  const enterprises: readonly Enterprise[] = [
    makeEnterprise('buyer', 'buyer-acct', {}, { ore: 100 }),
    makeEnterprise('seller', 'seller-acct', { ore: 10 }, {}),
    makeEnterprise('poor', 'poor-acct', {}, { ore: 100 }),
    makeEnterprise('full', 'full-acct', { ore: 95 }, { ore: 100 }),
  ];
  const world = createWorld({ id: 'test', name: 'Тест', startEpochDay: 0 }, seed);
  world.ledger = ledger;
  return {
    ...world,
    markets: new Map([[DEFAULT_ISLAND, createTestMarket()]]),
    enterprises,
    contracts: [],
  };
}

/** Канонический снимок видимого состояния мира. */
function snapshot(world: ActionWorld): string {
  return JSON.stringify({
    tick: world.tick,
    balances: accountIds(world.ledger).map((id) => [id, balance(world.ledger, id)]),
    postings: world.ledger.postings,
    prices: [...world.markets.get(DEFAULT_ISLAND)!.prices.entries()].sort(),
    buy: world.markets.get(DEFAULT_ISLAND)!.buyOrders.map((o) => [o.enterpriseId, o.good, o.side, o.quantity]),
    sell: world.markets.get(DEFAULT_ISLAND)!.sellOrders.map((o) => [o.enterpriseId, o.good, o.side, o.quantity]),
    contracts: world.contracts.map((c) => ({
      from: c.from,
      to: c.to,
      good: c.good,
      quantityPerPeriod: c.quantityPerPeriod,
      pricePerUnit: c.pricePerUnit,
      period: c.period,
      paymentCount: c.paymentCount,
      nextPaymentTick: c.nextPaymentTick,
      paymentsMade: c.paymentsMade,
      consecutiveMisses: c.consecutiveMisses,
      terminated: c.terminated,
    })),
    enterprises: world.enterprises.map((e) => [e.id, Object.entries(e.stock).sort()]),
  });
}

function buy(enterpriseId: string, good: string, quantity: number): PlaceOrderAction {
  return { type: 'placeOrder', enterpriseId, good, side: 'buy', quantity };
}

function sell(enterpriseId: string, good: string, quantity: number): PlaceOrderAction {
  return { type: 'placeOrder', enterpriseId, good, side: 'sell', quantity };
}

function contract(
  from: string,
  to: string,
  good: string,
  overrides: Partial<CreateContractAction> = {},
): CreateContractAction {
  return {
    type: 'createContract',
    from,
    to,
    good,
    quantityPerPeriod: 5,
    pricePerUnit: 1200,
    periodTicks: 10,
    ...overrides,
  };
}

describe('applyAction: placeOrder', () => {
  it('заявка на покупку принимается', () => {
    const world = createTestWorld();
    const result = applyAction(world, buy('buyer', 'ore', 5));
    expect(result).toEqual({ ok: true, reason: 'ok' });
    expect(world.markets.get(DEFAULT_ISLAND)!.buyOrders).toHaveLength(1);
    expect(world.markets.get(DEFAULT_ISLAND)!.buyOrders[0]).toMatchObject({
      enterpriseId: 'buyer',
      good: 'ore',
      side: 'buy',
      quantity: 5,
    });
    // Принятая заявка не двигает деньги: это произойдёт на шаге рынка.
    expect(balance(world.ledger, 'buyer-acct')).toBe(10000);
    expect(stockOf(world.enterprises[0], 'ore')).toBe(0);
    expect(totalMoney(world.ledger)).toBe(0);
  });

  it('заявка на продажу принимается', () => {
    const world = createTestWorld();
    const result = applyAction(world, sell('seller', 'ore', 5));
    expect(result).toEqual({ ok: true, reason: 'ok' });
    expect(world.markets.get(DEFAULT_ISLAND)!.sellOrders).toHaveLength(1);
    expect(stockOf(world.enterprises[1], 'ore')).toBe(10);
  });

  it('принятые заявки исполняются на шаге рынка', () => {
    const world = createTestWorld();
    applyAction(world, buy('buyer', 'ore', 5));
    applyAction(world, sell('seller', 'ore', 5));
    stepMarket(
      world.markets.get(DEFAULT_ISLAND)!,
      world.enterprises,
      world.ledger,
      world.tick + 1,
    );
    expect(stockOf(world.enterprises[0], 'ore')).toBe(5);
    expect(stockOf(world.enterprises[1], 'ore')).toBe(5);
    expect(balance(world.ledger, 'buyer-acct')).toBe(10000 - 5 * 1200);
    expect(balance(world.ledger, 'seller-acct')).toBe(5 * 1200);
    expect(totalMoney(world.ledger)).toBe(0);
  });

  it('недостаточно денег — заявка отклоняется и мир не меняется', () => {
    const world = createTestWorld();
    const before = snapshot(world);
    const result = applyAction(world, buy('poor', 'ore', 5)); // 5 * 1200 = 6000 > 500
    expect(result).toEqual({ ok: false, reason: 'no_money' });
    expect(world.markets.get(DEFAULT_ISLAND)!.buyOrders).toHaveLength(0);
    expect(snapshot(world)).toBe(before);
  });

  it('недостаточно товара — заявка отклоняется', () => {
    const world = createTestWorld();
    const before = snapshot(world);
    const result = applyAction(world, sell('seller', 'ore', 100));
    expect(result).toEqual({ ok: false, reason: 'no_goods' });
    expect(world.markets.get(DEFAULT_ISLAND)!.sellOrders).toHaveLength(0);
    expect(snapshot(world)).toBe(before);
  });

  it('недостаточно места на складе — заявка отклоняется', () => {
    const world = createTestWorld();
    const before = snapshot(world);
    const result = applyAction(world, buy('full', 'ore', 6)); // 95 + 6 > 100, денег хватает
    expect(result).toEqual({ ok: false, reason: 'no_space' });
    expect(world.markets.get(DEFAULT_ISLAND)!.buyOrders).toHaveLength(0);
    expect(snapshot(world)).toBe(before);
  });

  it('покупка у себя отклоняется', () => {
    const world = createTestWorld();
    // Сначала валидная продажа, затем покупка того же товара — самоторговля.
    const first = applyAction(world, sell('seller', 'ore', 3));
    expect(first).toEqual({ ok: true, reason: 'ok' });
    const before = snapshot(world);
    const result = applyAction(world, buy('seller', 'ore', 2));
    expect(result).toEqual({ ok: false, reason: 'self_trade' });
    // Встречная заявка не добавилась.
    expect(world.markets.get(DEFAULT_ISLAND)!.buyOrders).toHaveLength(0);
    expect(snapshot(world)).toBe(before);
  });
});

describe('applyAction: проверка данных заявки', () => {
  it('неизвестное предприятие отклоняется', () => {
    const world = createTestWorld();
    expect(applyAction(world, buy('nobody', 'ore', 1))).toEqual({
      ok: false,
      reason: 'unknown_enterprise',
    });
  });

  it('неизвестный товар отклоняется', () => {
    const world = createTestWorld();
    expect(applyAction(world, buy('buyer', 'gold', 1))).toEqual({
      ok: false,
      reason: 'unknown_good',
    });
  });

  it('неположительное или дробное количество отклоняется', () => {
    const world = createTestWorld();
    for (const quantity of [0, -1, 1.5, Number.NaN]) {
      expect(applyAction(world, buy('buyer', 'ore', quantity))).toEqual({
        ok: false,
        reason: 'bad_quantity',
      });
    }
    expect(world.markets.get(DEFAULT_ISLAND)!.buyOrders).toHaveLength(0);
  });

  it('неизвестная сторона заявки отклоняется', () => {
    const world = createTestWorld();
    const action = { type: 'placeOrder', enterpriseId: 'buyer', good: 'ore', side: 'both', quantity: 1 };
    expect(applyAction(world, action as unknown as Action)).toEqual({
      ok: false,
      reason: 'bad_side',
    });
  });

  it('неизвестный тип действия отклоняется, мир не меняется', () => {
    const world = createTestWorld();
    const before = snapshot(world);
    const action = { type: 'teleport', enterpriseId: 'buyer' } as unknown as Action;
    expect(applyAction(world, action)).toEqual({ ok: false, reason: 'unknown_action' });
    expect(snapshot(world)).toBe(before);
  });

  it('малформленное действие не бросает исключение', () => {
    const world = createTestWorld();
    const before = snapshot(world);
    expect(applyAction(world, null as unknown as Action)).toEqual({
      ok: false,
      reason: 'bad_action',
    });
    expect(snapshot(world)).toBe(before);
  });
});

describe('applyAction: createContract', () => {
  it('бессрочный контракт создаётся и попадает в реестр', () => {
    const world = createTestWorld();
    world.tick = 7;
    const result = applyAction(world, contract('seller', 'buyer', 'ore'));
    expect(result).toEqual({ ok: true, reason: 'ok' });
    expect(world.contracts).toHaveLength(1);
    const created = world.contracts[0];
    expect(created.from).toBe('seller');
    expect(created.to).toBe('buyer');
    expect(created.good).toBe('ore');
    expect(created.quantityPerPeriod).toBe(5);
    expect(created.pricePerUnit).toBe(1200);
    expect(created.period).toBe(10);
    expect(created.paymentCount).toBe(PERPETUAL);
    expect(created.nextPaymentTick).toBe(17);
    expect(created.terminated).toBe(false);
    // Создание контракта денег не двигает.
    expect(totalMoney(world.ledger)).toBe(0);
  });

  it('срочный контракт считается по числу платежей', () => {
    const world = createTestWorld();
    const result = applyAction(world, contract('seller', 'buyer', 'ore', { totalPayments: 3 }));
    expect(result).toEqual({ ok: true, reason: 'ok' });
    expect(world.contracts[0].paymentCount).toBe(3);
  });

  it('созданный контракт исполняется на своём тике', () => {
    const world = createTestWorld();
    world.tick = 0;
    applyAction(world, contract('seller', 'buyer', 'ore'));
    const enterprises = new Map(world.enterprises.map((e) => [e.id, e]));
    stepContracts(world.contracts, enterprises, world.ledger, 10);
    expect(world.contracts[0].paymentsMade).toBe(1);
    expect(stockOf(world.enterprises[0], 'ore')).toBe(5);
    expect(balance(world.ledger, 'buyer-acct')).toBe(10000 - 5 * 1200);
    expect(totalMoney(world.ledger)).toBe(0);
  });

  it('контракт с собой отклоняется', () => {
    const world = createTestWorld();
    expect(applyAction(world, contract('seller', 'seller', 'ore'))).toEqual({
      ok: false,
      reason: 'same_party',
    });
    expect(world.contracts).toHaveLength(0);
  });

  it('неизвестные стороны отклоняются', () => {
    const world = createTestWorld();
    expect(applyAction(world, contract('nobody', 'buyer', 'ore'))).toEqual({
      ok: false,
      reason: 'unknown_enterprise',
    });
    expect(applyAction(world, contract('seller', 'nobody', 'ore'))).toEqual({
      ok: false,
      reason: 'unknown_enterprise',
    });
    expect(world.contracts).toHaveLength(0);
  });

  it('невалидные параметры отклоняются', () => {
    const world = createTestWorld();
    const invalid: CreateContractAction[] = [
      contract('seller', 'buyer', 'ore', { quantityPerPeriod: 0 }),
      contract('seller', 'buyer', 'ore', { quantityPerPeriod: 2.5 }),
      contract('seller', 'buyer', 'ore', { pricePerUnit: -1 }),
      contract('seller', 'buyer', 'ore', { periodTicks: 0 }),
      contract('seller', 'buyer', 'ore', { totalPayments: 0 }),
      contract('seller', 'buyer', 'ore', { totalPayments: 1.5 }),
      contract('seller', 'buyer', '', {}),
    ];
    for (const action of invalid) {
      expect(applyAction(world, action)).toEqual({ ok: false, reason: 'bad_contract' });
    }
    expect(world.contracts).toHaveLength(0);
  });
});

describe('applyAction: отклонённые действия не меняют мир', () => {
  it('любое отклонённое действие оставляет снимок мира прежним', () => {
    const world = createTestWorld();
    const before = snapshot(world);
    const rejected: Action[] = [
      buy('nobody', 'ore', 1),
      buy('buyer', 'gold', 1),
      buy('buyer', 'ore', 0),
      buy('poor', 'ore', 5),
      sell('seller', 'ore', 100),
      buy('full', 'ore', 10),
      contract('seller', 'seller', 'ore'),
      contract('nobody', 'buyer', 'ore'),
      contract('seller', 'buyer', 'ore', { periodTicks: 0 }),
      { type: 'unknown' } as unknown as Action,
    ];
    for (const action of rejected) {
      const result = applyAction(world, action);
      expect(result.ok).toBe(false);
      expect(result.reason).not.toBe('ok');
    }
    expect(snapshot(world)).toBe(before);
    expect(totalMoney(world.ledger)).toBe(0);
  });
});

describe('applyAction: детерминизм', () => {
  const script: Action[] = [
    buy('buyer', 'ore', 5),
    sell('seller', 'ore', 5),
    buy('poor', 'ore', 5),
    contract('seller', 'buyer', 'ore', { totalPayments: 2 }),
    sell('seller', 'metal', 1),
  ];

  it('одинаковый seed и одинаковый список действий дают одинаковое состояние', () => {
    const first = createTestWorld(42);
    const second = createTestWorld(42);
    for (const action of script) {
      expect(applyAction(first, action)).toEqual(applyAction(second, action));
    }
    expect(snapshot(first)).toBe(snapshot(second));
  });

  it('действие не трогает книгу: канонический хеш ядра не меняется', () => {
    const world = createTestWorld(42);
    const hashBefore = JSON.stringify({
      tick: world.tick,
      seed: world.seed,
      balances: accountIds(world.ledger).map((id) => [id, balance(world.ledger, id)]),
      postings: world.ledger.postings,
    });
    for (const action of script) applyAction(world, action);
    expect(JSON.stringify({
      tick: world.tick,
      seed: world.seed,
      balances: accountIds(world.ledger).map((id) => [id, balance(world.ledger, id)]),
      postings: world.ledger.postings,
    })).toBe(hashBefore);
  });

  it('повтор того же списка на копии мира даёт тот же результат', () => {
    const first = createTestWorld(7);
    const second = createTestWorld(7);
    for (const action of script) {
      expect(applyAction(first, action)).toEqual(applyAction(second, action));
    }
    expect(snapshot(first)).toBe(snapshot(second));
  });
});
