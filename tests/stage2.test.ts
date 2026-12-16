import { describe, expect, it } from 'vitest';

import { applyAction, type Action, type PlaceOrderAction } from '../src/core/action';
import { createContract, PERPETUAL, type Contract } from '../src/core/contracts';
import { stockOf, type EnterpriseModule } from '../src/core/enterprise';
import { balance, checkInvariant, totalMoney } from '../src/core/ledger';
import { DEFAULT_ISLAND } from '../src/core/islands';
import type { GoodConfig } from '../src/core/market';
import {
  createStage2World,
  runStage2,
  stage2CanonicalState,
  stage2StateHash,
  stepStage2,
  type Stage2Scenario,
  type Stage2World,
} from '../src/core/stage2';

/** Рынок цепочки ore → metal; цена растёт/падает на 10% за тик. */
function goods(): GoodConfig[] {
  return [
    { id: 'ore', basePrice: 100, adjustRateBp: 1000, floor: 50, cap: 1000 },
    { id: 'metal', basePrice: 200, adjustRateBp: 1000, floor: 100, cap: 2000 },
  ];
}

function storage(id: string, limits: Record<string, number>): EnterpriseModule {
  return { kind: 'storage', id, limits };
}

function production(
  id: string,
  inputs: Record<string, number>,
  outputs: Record<string, number>,
  powerPerTick: number,
): EnterpriseModule {
  return { kind: 'production', id, inputs, outputs, powerPerTick };
}

function scenario(enterprises: Stage2Scenario['enterprises']): Stage2Scenario {
  return {
    id: 'stage2-test',
    name: 'Тест этапа 2',
    startEpochDay: 0,
    goods: goods(),
    accounts: [
      { id: 'miner-acct', name: 'Счёт добытчика', kind: 'player', balance: 0 },
      { id: 'foundry-acct', name: 'Счёт завода', kind: 'player', balance: 1000 },
      { id: 'buyer-acct', name: 'Счёт покупателя', kind: 'player', balance: 5000 },
      { id: 'seller-acct', name: 'Счёт продавца', kind: 'player', balance: 0 },
    ],
    enterprises,
  };
}

function buy(enterpriseId: string, good: string, quantity: number): PlaceOrderAction {
  return { type: 'placeOrder', enterpriseId, good, side: 'buy', quantity };
}

function sell(enterpriseId: string, good: string, quantity: number): PlaceOrderAction {
  return { type: 'placeOrder', enterpriseId, good, side: 'sell', quantity };
}

function supplyContract(from: string, to: string, good: string, quantity: number, price: number): Action {
  return {
    type: 'createContract',
    from,
    to,
    good,
    quantityPerPeriod: quantity,
    pricePerUnit: price,
    periodTicks: 1,
    totalPayments: PERPETUAL,
  };
}

/** Мир с производством: добытчик → завод по контракту, завод плавит руду. */
function createProductionWorld(seed = 42): Stage2World {
  return createStage2World(
    scenario([
      {
        id: 'miner',
        accountId: 'miner-acct',
        stock: {},
        modules: [production('mine', {}, { ore: 5 }, 1)],
        sources: [{ kind: 'solar', id: 'sun', power: 1 }],
      },
      {
        id: 'foundry',
        accountId: 'foundry-acct',
        stock: {},
        modules: [production('smelt', { ore: 5 }, { metal: 2 }, 1), storage('store', { ore: 100, metal: 200 })],
        sources: [{ kind: 'solar', id: 'sun', power: 1 }],
      },
    ]),
    seed,
  );
}

describe('stage2: порядок тика', () => {
  it('производство идёт раньше контрактов: товар этого тика уже поставляется', () => {
    const world = createProductionWorld();
    expect(applyAction(world, supplyContract('miner', 'foundry', 'ore', 5, 10))).toEqual({
      ok: true,
      reason: 'ok',
    });

    stepStage2(world);

    // Добытчик произвёл 5 руды, и контракт в этом же тике забрал ровно её
    // (производство идёт раньше контрактов).
    expect(stockOf(world.enterprises[0], 'ore')).toBe(0);
    // Завод получил 5 руды контрактом, но переплавляет её только на следующем
    // тике: контракты идут после производства, а не до него.
    expect(stockOf(world.enterprises[1], 'ore')).toBe(5);
    expect(stockOf(world.enterprises[1], 'metal')).toBe(0);
    // Оплата по цене договора: 5 * 10 = 50.
    expect(balance(world.ledger, 'miner-acct')).toBe(50);
    expect(balance(world.ledger, 'foundry-acct')).toBe(1000 - 50);
    expect(totalMoney(world.ledger)).toBe(0);
  });

  it('контракт получает товар раньше открытой торговли и по цене договора', () => {
    const world = createStage2World(
      scenario([
        {
          id: 'seller',
          accountId: 'seller-acct',
          stock: { ore: 5 },
          modules: [storage('store', { ore: 100 })],
        },
        {
          id: 'buyer',
          accountId: 'buyer-acct',
          stock: {},
          modules: [storage('store', { ore: 100 })],
        },
      ]),
      42,
    );

    // Контракт по цене 10 за единицу и встречные рыночные заявки по цене 100.
    expect(applyAction(world, supplyContract('seller', 'buyer', 'ore', 5, 10))).toEqual({
      ok: true,
      reason: 'ok',
    });
    expect(applyAction(world, sell('seller', 'ore', 5))).toEqual({ ok: true, reason: 'ok' });
    expect(applyAction(world, buy('buyer', 'ore', 5))).toEqual({ ok: true, reason: 'ok' });

    stepStage2(world);

    // Контракт забрал весь товар: рыночная сделка не состоялась.
    expect(stockOf(world.enterprises[0], 'ore')).toBe(0);
    expect(stockOf(world.enterprises[1], 'ore')).toBe(5);
    // Деньги ушли только по договору: 5 * 10 = 50, а не 5 * 100.
    expect(balance(world.ledger, 'seller-acct')).toBe(50);
    expect(balance(world.ledger, 'buyer-acct')).toBe(5000 - 50);
    expect(totalMoney(world.ledger)).toBe(0);
  });

  it('цена рынка меняется в конце тика и действует со следующего', () => {
    const world = createStage2World(
      scenario([
        {
          id: 'seller',
          accountId: 'seller-acct',
          stock: { ore: 25 },
          modules: [storage('store', { ore: 1000 })],
        },
        {
          id: 'buyer',
          accountId: 'buyer-acct',
          stock: {},
          modules: [storage('store', { ore: 1000 })],
        },
      ]),
      42,
    );

    // Тик 1: спрос равен предложению, цена остаётся 100.
    expect(applyAction(world, buy('buyer', 'ore', 10))).toEqual({ ok: true, reason: 'ok' });
    expect(applyAction(world, sell('seller', 'ore', 10))).toEqual({ ok: true, reason: 'ok' });
    stepStage2(world);
    expect(world.markets.get(DEFAULT_ISLAND)!.prices.get('ore')).toBe(100);
    expect(balance(world.ledger, 'buyer-acct')).toBe(5000 - 10 * 100);

    // Тик 2: сделка по цене на начало тика (100), а новая цена 105 — после.
    expect(applyAction(world, buy('buyer', 'ore', 20))).toEqual({ ok: true, reason: 'ok' });
    expect(applyAction(world, sell('seller', 'ore', 10))).toEqual({ ok: true, reason: 'ok' });
    stepStage2(world);
    expect(balance(world.ledger, 'buyer-acct')).toBe(5000 - 10 * 100 - 10 * 100);
    expect(world.markets.get(DEFAULT_ISLAND)!.prices.get('ore')).toBe(105);

    // Тик 3: сделка уже по цене 105.
    expect(applyAction(world, buy('buyer', 'ore', 1))).toEqual({ ok: true, reason: 'ok' });
    expect(applyAction(world, sell('seller', 'ore', 1))).toEqual({ ok: true, reason: 'ok' });
    stepStage2(world);
    expect(balance(world.ledger, 'buyer-acct')).toBe(5000 - 10 * 100 - 10 * 100 - 105);
    expect(world.markets.get(DEFAULT_ISLAND)!.prices.get('ore')).toBe(105);
    expect(totalMoney(world.ledger)).toBe(0);
  });
});

describe('stage2: тик и прогон', () => {
  it('stepStage2 увеличивает тик и синхронизирует книгу', () => {
    const world = createProductionWorld();
    expect(world.tick).toBe(0);
    stepStage2(world);
    expect(world.tick).toBe(1);
    expect(world.ledger.tick).toBe(1);
  });

  it('runStage2 прогоняет ровно заданное число тиков', () => {
    const world = createProductionWorld();
    applyAction(world, supplyContract('miner', 'foundry', 'ore', 5, 10));
    runStage2(world, 0);
    expect(world.tick).toBe(0);
    runStage2(world, 10);
    expect(world.tick).toBe(10);
  });

  it('сумма балансов остаётся нулём на каждом тике цепочки', () => {
    const world = createProductionWorld();
    applyAction(world, supplyContract('miner', 'foundry', 'ore', 5, 10));
    for (let index = 0; index < 50; index += 1) {
      stepStage2(world);
      expect(totalMoney(world.ledger)).toBe(0);
      expect(checkInvariant(world.ledger)).toBe(true);
    }
    expect(world.tick).toBe(50);
    // Завод платил по 50 за тик, пока у него были деньги: он отдал все 1000,
    // после чего контракт стал пропускать платежи и был расторгнут.
    expect(balance(world.ledger, 'miner-acct')).toBe(1000);
    expect(balance(world.ledger, 'foundry-acct')).toBe(0);
  });
});

describe('stage2: действия через единый вход', () => {
  it('заявки и контракты, созданные applyAction, работают в тике stage2', () => {
    const world = createProductionWorld();
    // Покупка металла: деньги и место на складе есть — принята.
    expect(applyAction(world, buy('foundry', 'metal', 1))).toEqual({
      ok: true,
      reason: 'ok',
    });
    expect(applyAction(world, supplyContract('miner', 'foundry', 'ore', 5, 10))).toEqual({
      ok: true,
      reason: 'ok',
    });
    expect(world.contracts).toHaveLength(1);
    const contract: Contract = world.contracts[0];
    expect(contract.from).toBe('miner');
    expect(contract.to).toBe('foundry');
    expect(contract.nextPaymentTick).toBe(1);

    stepStage2(world);
    expect(contract.paymentsMade).toBe(1);
    expect(contract.terminated).toBe(false);
  });

  it('отклонённое действие не меняет мир stage2', () => {
    const world = createProductionWorld();
    const before = stage2CanonicalState(world);
    expect(applyAction(world, buy('nobody', 'ore', 1))).toEqual({
      ok: false,
      reason: 'unknown_enterprise',
    });
    expect(stage2CanonicalState(world)).toBe(before);
    stepStage2(world);
    expect(totalMoney(world.ledger)).toBe(0);
  });
});

describe('stage2: детерминизм', () => {
  const script: Action[] = [
    buy('buyer', 'ore', 5),
    sell('seller', 'ore', 5),
    buy('buyer', 'metal', 1),
  ];

  function runScript(seed: number, ticks: number): Stage2World {
    const world = createStage2World(
      scenario([
        {
          id: 'seller',
          accountId: 'seller-acct',
          stock: { ore: 100, metal: 100 },
          modules: [storage('store', { ore: 1000, metal: 1000 })],
        },
        {
          id: 'buyer',
          accountId: 'buyer-acct',
          stock: {},
          modules: [storage('store', { ore: 1000, metal: 1000 })],
        },
      ]),
      seed,
    );
    for (const action of script) applyAction(world, action);
    return runStage2(world, ticks);
  }

  it('одинаковый seed и одинаковые действия дают одинаковый stage2StateHash', () => {
    const first = runScript(42, 20);
    const second = runScript(42, 20);
    expect(stage2StateHash(first)).toBe(stage2StateHash(second));
    expect(stage2CanonicalState(first)).toBe(stage2CanonicalState(second));
  });

  it('другой seed даёт другой stage2StateHash', () => {
    expect(stage2StateHash(runScript(42, 20))).not.toBe(stage2StateHash(runScript(43, 20)));
  });

  it('stage2StateHash чувствителен к состоянию', () => {
    const oneTick = runScript(7, 1);
    const twoTicks = runScript(7, 2);
    expect(stage2StateHash(oneTick)).not.toBe(stage2StateHash(twoTicks));
    expect(stage2StateHash(oneTick)).toBe(stage2StateHash(oneTick));
  });
});

describe('stage2: проверка данных сценария', () => {
  it('предприятие без счёта в книге отвергается', () => {
    const config = scenario([
      { id: 'ghost', accountId: 'no-such-acct', modules: [] },
    ]);
    expect(() => createStage2World(config, 1)).toThrow(/нет счёта/);
  });

  it('повтор предприятия отвергается', () => {
    const config = scenario([
      { id: 'miner', accountId: 'miner-acct', modules: [] },
      { id: 'miner', accountId: 'foundry-acct', modules: [] },
    ]);
    expect(() => createStage2World(config, 1)).toThrow(/дважды/);
  });

  it('счёт mint в сценарии отвергается', () => {
    const config = scenario([{ id: 'miner', accountId: 'miner-acct', modules: [] }]);
    const withMint: Stage2Scenario = {
      ...config,
      accounts: [
        ...config.accounts,
        { id: 'mint', name: 'Эмиссия', kind: 'mint', balance: 0 },
      ],
    };
    expect(() => createStage2World(withMint, 1)).toThrow(/автоматически/);
  });
});

describe('stage2: сценарий цепочки ore → metal → parts', () => {
  it('три предприятия и контракты работают без обвала и сохраняют баланс', () => {
    const world = createStage2World(
      scenario([
        {
          id: 'miner',
          accountId: 'miner-acct',
          stock: {},
          modules: [production('mine', {}, { ore: 5 }, 1)],
          sources: [{ kind: 'solar', id: 'sun', power: 1 }],
        },
        {
          id: 'foundry',
          accountId: 'foundry-acct',
          stock: { ore: 50 },
          modules: [
            production('smelt', { ore: 5 }, { metal: 2 }, 1),
            storage('store', { ore: 100, metal: 200 }),
          ],
          sources: [{ kind: 'solar', id: 'sun', power: 1 }],
        },
        {
          id: 'shop',
          accountId: 'buyer-acct',
          stock: { metal: 20 },
          modules: [storage('store', { metal: 1000 })],
        },
      ]),
      42,
    );

    applyAction(world, supplyContract('miner', 'foundry', 'ore', 5, 10));
    applyAction(world, supplyContract('foundry', 'shop', 'metal', 2, 30));

    runStage2(world, 100);

    expect(world.tick).toBe(100);
    expect(checkInvariant(world.ledger)).toBe(true);
    expect(totalMoney(world.ledger)).toBe(0);
    // Добытчик поставляет 5 руды за 10 каждый тик.
    expect(balance(world.ledger, 'miner-acct')).toBe(100 * 50);
    // Рынок пересчитал цену по заявкам (заявок не было — цена не менялась).
    expect(world.markets.get(DEFAULT_ISLAND)!.prices.get('ore')).toBe(100);
    expect(world.contracts.every((c: Contract) => c.paymentsMade > 0)).toBe(true);
    expect(stage2StateHash(world)).toBe(stage2StateHash(world));
  });
});

describe('stage2: контракт с ограниченным числом платежей', () => {
  it('срочный контракт завершается и перестаёт двигать деньги', () => {
    const world = createProductionWorld();
    const contract = createContract({
      from: 'miner',
      to: 'foundry',
      good: 'ore',
      quantityPerPeriod: 5,
      pricePerUnit: 10,
      period: 1,
      paymentCount: 3,
      createdAtTick: 0,
    });
    world.contracts.push(contract);

    runStage2(world, 10);

    expect(contract.paymentsMade).toBe(3);
    expect(contract.terminated).toBe(true);
    expect(balance(world.ledger, 'miner-acct')).toBe(3 * 5 * 10);
    expect(totalMoney(world.ledger)).toBe(0);
  });
});
