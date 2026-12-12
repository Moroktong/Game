import { describe, expect, it } from 'vitest';

import {
  createMarket,
  stepMarket,
  submitOrder,
  type Market,
  type GoodConfig,
} from '../src/core/market';
import { createLedger, openAccount, balance, type Ledger } from '../src/core/ledger';
import { createEnterprise, stockOf, type Enterprise } from '../src/core/enterprise';
import { MINT_ACCOUNT_ID } from '../src/core/ledger';

/** Создаёт тестовый рынок с тремя товарами: ore, metal, parts. */
function createTestMarket(): Market {
  const goods: readonly GoodConfig[] = [
    { id: 'ore', basePrice: 1200, adjustRateBp: 500, floor: 600, cap: 2400 },
    { id: 'metal', basePrice: 2500, adjustRateBp: 500, floor: 1200, cap: 5000 },
    { id: 'parts', basePrice: 5000, adjustRateBp: 500, floor: 2500, cap: 10000 },
  ];
  return createMarket({ goods });
}

/** Создаёт книгу с минтом и счётами предприятий. */
function createTestLedger(enterpriseAccounts: readonly { id: string; balance: number }[]): Ledger {
  const ledger = createLedger();
  openAccount(ledger, { id: MINT_ACCOUNT_ID, name: 'Эмиссия', kind: 'mint' });
  for (const acc of enterpriseAccounts) {
    openAccount(ledger, { id: acc.id, name: `Счёт ${acc.id}`, kind: 'player' }, acc.balance);
  }
  return ledger;
}

/** Создаёт предприятие со складом и счётом. */
function makeEnterprise(
  id: string,
  accountId: string,
  stock: Record<string, number> = {},
  storageLimits: Record<string, number> = {},
): Enterprise {
  const modules = [] as any[];
  for (const [good, limit] of Object.entries(storageLimits)) {
    modules.push({ kind: 'storage', id: `storage-${good}`, limits: { [good]: limit } });
  }
  return createEnterprise({ id, accountId, stock, modules });
}

describe('рынок: базовая сделка', () => {
  it('покупатель и продавец обмениваются товаром и деньгами', () => {
    const market = createTestMarket();
    const ledger = createTestLedger([
      { id: 'buyer-acct', balance: 10000 },
      { id: 'seller-acct', balance: 0 },
    ]);
    const enterprises = [
      makeEnterprise('buyer', 'buyer-acct', {}, { ore: 100 }),
      makeEnterprise('seller', 'seller-acct', { ore: 10 }, {}),
    ];

    submitOrder(market, { enterpriseId: 'buyer', good: 'ore', side: 'buy', quantity: 5 });
    submitOrder(market, { enterpriseId: 'seller', good: 'ore', side: 'sell', quantity: 5 });

    stepMarket(market, enterprises, ledger, 1);

    // Покупатель получил товар
    expect(stockOf(enterprises[0], 'ore')).toBe(5);
    // Продавец потерял товар
    expect(stockOf(enterprises[1], 'ore')).toBe(5);
    // Деньги перешли от покупателя к продавцу
    expect(balance(ledger, 'buyer-acct')).toBe(10000 - 5 * 1200); // 1200 = basePrice ore
    expect(balance(ledger, 'seller-acct')).toBe(5 * 1200);
    // Сумма балансов не изменилась
    let sum = 0;
    for (const id of ['mint', 'buyer-acct', 'seller-acct']) {
      sum += balance(ledger, id);
    }
    expect(sum).toBe(0);
  });

  it('частичное исполнение: продавец продаёт нескольким покупателям', () => {
    const market = createTestMarket();
    const ledger = createTestLedger([
      { id: 'buyer1-acct', balance: 10000 },
      { id: 'buyer2-acct', balance: 10000 },
      { id: 'seller-acct', balance: 0 },
    ]);
    const enterprises = [
      makeEnterprise('buyer1', 'buyer1-acct', {}, { ore: 100 }),
      makeEnterprise('buyer2', 'buyer2-acct', {}, { ore: 100 }),
      makeEnterprise('seller', 'seller-acct', { ore: 10 }, {}),
    ];

    submitOrder(market, { enterpriseId: 'buyer1', good: 'ore', side: 'buy', quantity: 4 });
    submitOrder(market, { enterpriseId: 'buyer2', good: 'ore', side: 'buy', quantity: 4 });
    submitOrder(market, { enterpriseId: 'seller', good: 'ore', side: 'sell', quantity: 10 });

    stepMarket(market, enterprises, ledger, 1);

    // buyer1 (id меньше) получает 4, buyer2 получает 4, продавец отдаёт 8
    expect(stockOf(enterprises[0], 'ore')).toBe(4);
    expect(stockOf(enterprises[1], 'ore')).toBe(4);
    expect(stockOf(enterprises[2], 'ore')).toBe(2);
  });
});

describe('рынок: отклонение сделок', () => {
  it('недостаточно денег у покупателя — сделка отклоняется', () => {
    const market = createTestMarket();
    const ledger = createTestLedger([
      { id: 'buyer-acct', balance: 1000 }, // меньше цены 1200
      { id: 'seller-acct', balance: 0 },
    ]);
    const enterprises = [
      makeEnterprise('buyer', 'buyer-acct', {}, { ore: 100 }),
      makeEnterprise('seller', 'seller-acct', { ore: 10 }, {}),
    ];

    submitOrder(market, { enterpriseId: 'buyer', good: 'ore', side: 'buy', quantity: 5 });
    submitOrder(market, { enterpriseId: 'seller', good: 'ore', side: 'sell', quantity: 5 });

    stepMarket(market, enterprises, ledger, 1);

    // Ничего не изменилось
    expect(stockOf(enterprises[0], 'ore')).toBe(0);
    expect(stockOf(enterprises[1], 'ore')).toBe(10);
    expect(balance(ledger, 'buyer-acct')).toBe(1000);
    expect(balance(ledger, 'seller-acct')).toBe(0);
  });

  it('недостаточно товара у продавца — сделка отклоняется', () => {
    const market = createTestMarket();
    const ledger = createTestLedger([
      { id: 'buyer-acct', balance: 10000 },
      { id: 'seller-acct', balance: 0 },
    ]);
    const enterprises = [
      makeEnterprise('buyer', 'buyer-acct', {}, { ore: 100 }),
      makeEnterprise('seller', 'seller-acct', { ore: 3 }, {}), // только 3, а просят 5
    ];

    submitOrder(market, { enterpriseId: 'buyer', good: 'ore', side: 'buy', quantity: 5 });
    submitOrder(market, { enterpriseId: 'seller', good: 'ore', side: 'sell', quantity: 5 });

    stepMarket(market, enterprises, ledger, 1);

    expect(stockOf(enterprises[0], 'ore')).toBe(0);
    expect(stockOf(enterprises[1], 'ore')).toBe(3);
    expect(balance(ledger, 'buyer-acct')).toBe(10000);
    expect(balance(ledger, 'seller-acct')).toBe(0);
  });

  it('недостаточно места на складе у покупателя — сделка отклоняется', () => {
    const market = createTestMarket();
    const ledger = createTestLedger([
      { id: 'buyer-acct', balance: 10000 },
      { id: 'seller-acct', balance: 0 },
    ]);
    const enterprises = [
      makeEnterprise('buyer', 'buyer-acct', { ore: 8 }, { ore: 10 }), // лимит 10, уже 8
      makeEnterprise('seller', 'seller-acct', { ore: 10 }, {}),
    ];

    submitOrder(market, { enterpriseId: 'buyer', good: 'ore', side: 'buy', quantity: 5 }); // не влезает 5
    submitOrder(market, { enterpriseId: 'seller', good: 'ore', side: 'sell', quantity: 5 });

    stepMarket(market, enterprises, ledger, 1);

    expect(stockOf(enterprises[0], 'ore')).toBe(8);
    expect(stockOf(enterprises[1], 'ore')).toBe(10);
    expect(balance(ledger, 'buyer-acct')).toBe(10000);
    expect(balance(ledger, 'seller-acct')).toBe(0);
  });

  it('покупка у себя отклоняется', () => {
    const market = createTestMarket();
    const ledger = createTestLedger([
      { id: 'self-acct', balance: 10000 },
    ]);
    const enterprises = [
      makeEnterprise('self', 'self-acct', { ore: 10 }, { ore: 100 }),
    ];

    submitOrder(market, { enterpriseId: 'self', good: 'ore', side: 'buy', quantity: 5 });
    submitOrder(market, { enterpriseId: 'self', good: 'ore', side: 'sell', quantity: 5 });

    stepMarket(market, enterprises, ledger, 1);

    expect(stockOf(enterprises[0], 'ore')).toBe(10);
    expect(balance(ledger, 'self-acct')).toBe(10000);
  });
});

describe('рынок: порядок обслуживания по id', () => {
  it('покупатели обслуживаются по возрастанию id', () => {
    const market = createTestMarket();
    const ledger = createTestLedger([
      { id: 'b-acct', balance: 10000 },
      { id: 'a-acct', balance: 10000 },
      { id: 'seller-acct', balance: 0 },
    ]);
    const enterprises = [
      makeEnterprise('b', 'b-acct', {}, { ore: 100 }), // id 'b' > 'a'
      makeEnterprise('a', 'a-acct', {}, { ore: 100 }), // id 'a' < 'b'
      makeEnterprise('seller', 'seller-acct', { ore: 5 }, {}),
    ];

    submitOrder(market, { enterpriseId: 'b', good: 'ore', side: 'buy', quantity: 5 });
    submitOrder(market, { enterpriseId: 'a', good: 'ore', side: 'buy', quantity: 5 });
    submitOrder(market, { enterpriseId: 'seller', good: 'ore', side: 'sell', quantity: 5 });

    stepMarket(market, enterprises, ledger, 1);

    // 'a' имеет меньший id, получает товар первым
    expect(stockOf(enterprises[1], 'ore')).toBe(5); // a
    expect(stockOf(enterprises[0], 'ore')).toBe(0); // b
    expect(stockOf(enterprises[2], 'ore')).toBe(0); // seller sold all
  });

  it('продавцы обслуживаются по возрастанию id', () => {
    const market = createTestMarket();
    const ledger = createTestLedger([
      { id: 'buyer-acct', balance: 10000 },
      { id: 'b-acct', balance: 0 },
      { id: 'a-acct', balance: 0 },
    ]);
    const enterprises = [
      makeEnterprise('buyer', 'buyer-acct', {}, { ore: 100 }),
      makeEnterprise('b', 'b-acct', { ore: 5 }, {}), // id 'b' > 'a'
      makeEnterprise('a', 'a-acct', { ore: 5 }, {}), // id 'a' < 'b'
    ];

    submitOrder(market, { enterpriseId: 'buyer', good: 'ore', side: 'buy', quantity: 5 });
    submitOrder(market, { enterpriseId: 'b', good: 'ore', side: 'sell', quantity: 5 });
    submitOrder(market, { enterpriseId: 'a', good: 'ore', side: 'sell', quantity: 5 });

    stepMarket(market, enterprises, ledger, 1);

    // 'a' имеет меньший id, продаёт первым
    expect(stockOf(enterprises[2], 'ore')).toBe(0); // a sold all
    expect(stockOf(enterprises[1], 'ore')).toBe(5); // b didn't sell
    expect(stockOf(enterprises[0], 'ore')).toBe(5); // buyer got from a
  });
});

describe('рынок: пересчёт цен', () => {
  it('цена растёт при спросе > предложении', () => {
    const market = createTestMarket();
    const ledger = createTestLedger([
      { id: 'buyer-acct', balance: 100000 },
      { id: 'seller-acct', balance: 0 },
    ]);
    const enterprises = [
      makeEnterprise('buyer', 'buyer-acct', {}, { ore: 1000 }),
      makeEnterprise('seller', 'seller-acct', { ore: 100 }, {}),
    ];

    // Спрос 100, предложение 10 -> цена должна вырасти
    submitOrder(market, { enterpriseId: 'buyer', good: 'ore', side: 'buy', quantity: 100 });
    submitOrder(market, { enterpriseId: 'seller', good: 'ore', side: 'sell', quantity: 10 });

    const oldPrice = market.prices.get('ore')!;
    stepMarket(market, enterprises, ledger, 1);
    const newPrice = market.prices.get('ore')!;

    expect(newPrice).toBeGreaterThan(oldPrice);
    expect(newPrice).toBeLessThanOrEqual(2400); // cap
  });

  it('цена падает при предложении > спроса', () => {
    const market = createTestMarket();
    const ledger = createTestLedger([
      { id: 'buyer-acct', balance: 100000 },
      { id: 'seller-acct', balance: 0 },
    ]);
    const enterprises = [
      makeEnterprise('buyer', 'buyer-acct', {}, { ore: 1000 }),
      makeEnterprise('seller', 'seller-acct', { ore: 100 }, {}),
    ];

    // Спрос 10, предложение 100 -> цена должна упасть
    submitOrder(market, { enterpriseId: 'buyer', good: 'ore', side: 'buy', quantity: 10 });
    submitOrder(market, { enterpriseId: 'seller', good: 'ore', side: 'sell', quantity: 100 });

    const oldPrice = market.prices.get('ore')!;
    stepMarket(market, enterprises, ledger, 1);
    const newPrice = market.prices.get('ore')!;

    expect(newPrice).toBeLessThan(oldPrice);
    expect(newPrice).toBeGreaterThanOrEqual(600); // floor
  });

  it('цена не выходит за floor', () => {
    const market = createTestMarket();
    const ledger = createTestLedger([
      { id: 'buyer-acct', balance: 100000 },
      { id: 'seller-acct', balance: 0 },
    ]);
    const enterprises = [
      makeEnterprise('buyer', 'buyer-acct', {}, { ore: 1000 }),
      makeEnterprise('seller', 'seller-acct', { ore: 10000 }, {}),
    ];

    // Огромное предложение, ничтожный спрос
    submitOrder(market, { enterpriseId: 'buyer', good: 'ore', side: 'buy', quantity: 1 });
    submitOrder(market, { enterpriseId: 'seller', good: 'ore', side: 'sell', quantity: 10000 });

    stepMarket(market, enterprises, ledger, 1);
    const price1 = market.prices.get('ore')!;
    // adjustRateBp=500 = 5% за тик, цена движется к floor постепенно
    expect(price1).toBeLessThan(1200); // упала от basePrice
    expect(price1).toBeGreaterThan(600); // но ещё не достигла floor

    // Ещё тики с огромным предложением и ничтожным спросом — цена дойдёт до floor.
    // Заявки живут один тик и цена пересчитывается только по заявкам этого тика
    // (docs/mechanics/stage2-core.md, решение 3), поэтому подаём их каждый тик.
    for (let t = 2; t <= 50; t++) {
      submitOrder(market, { enterpriseId: 'buyer', good: 'ore', side: 'buy', quantity: 1 });
      submitOrder(market, { enterpriseId: 'seller', good: 'ore', side: 'sell', quantity: 10000 });
      stepMarket(market, enterprises, ledger, t);
    }
    const priceFinal = market.prices.get('ore')!;
    expect(priceFinal).toBe(600); // floor
  });

  it('цена не выходит за cap', () => {
    const market = createTestMarket();
    const ledger = createTestLedger([
      { id: 'buyer-acct', balance: 100000 },
      { id: 'seller-acct', balance: 0 },
    ]);
    const enterprises = [
      makeEnterprise('buyer', 'buyer-acct', {}, { ore: 10000 }),
      makeEnterprise('seller', 'seller-acct', { ore: 1 }, {}),
    ];

    // Огромный спрос, ничтожное предложение
    submitOrder(market, { enterpriseId: 'buyer', good: 'ore', side: 'buy', quantity: 10000 });
    submitOrder(market, { enterpriseId: 'seller', good: 'ore', side: 'sell', quantity: 1 });

    stepMarket(market, enterprises, ledger, 1);
    const price1 = market.prices.get('ore')!;
    // adjustRateBp=500 = 5% за тик, цена движется к cap постепенно
    expect(price1).toBeGreaterThan(1200); // выросла от basePrice
    expect(price1).toBeLessThan(2400); // но ещё не достигла cap

    // Ещё тики с огромным спросом и ничтожным предложением — цена дойдёт до cap.
    // Заявки живут один тик и цена пересчитывается только по заявкам этого тика
    // (docs/mechanics/stage2-core.md, решение 3), поэтому подаём их каждый тик.
    for (let t = 2; t <= 50; t++) {
      submitOrder(market, { enterpriseId: 'buyer', good: 'ore', side: 'buy', quantity: 10000 });
      submitOrder(market, { enterpriseId: 'seller', good: 'ore', side: 'sell', quantity: 1 });
      stepMarket(market, enterprises, ledger, t);
    }
    const priceFinal = market.prices.get('ore')!;
    expect(priceFinal).toBe(2400); // cap
  });

  it('цена не меняется при равном спросе и предложении', () => {
    const market = createTestMarket();
    const ledger = createTestLedger([
      { id: 'buyer-acct', balance: 10000 },
      { id: 'seller-acct', balance: 0 },
    ]);
    const enterprises = [
      makeEnterprise('buyer', 'buyer-acct', {}, { ore: 100 }),
      makeEnterprise('seller', 'seller-acct', { ore: 100 }, {}),
    ];

    submitOrder(market, { enterpriseId: 'buyer', good: 'ore', side: 'buy', quantity: 50 });
    submitOrder(market, { enterpriseId: 'seller', good: 'ore', side: 'sell', quantity: 50 });

    const oldPrice = market.prices.get('ore')!;
    stepMarket(market, enterprises, ledger, 1);
    const newPrice = market.prices.get('ore')!;

    expect(newPrice).toBe(oldPrice);
  });

  it('цена пересчитывается по формуле с целочисленной арифметикой', () => {
    // Проверяем конкретный расчёт:
    // oldPrice = 1200, demand = 100, supply = 10, adjustRateBp = 500
    // maxDS = 100
    // delta = 1200 * (100 - 10) * 500 / (100 * 10000) = 1200 * 90 * 500 / 1000000 = 54000000 / 1000000 = 54
    // newPrice = 1200 + 54 = 1254
    const market = createTestMarket();
    const ledger = createTestLedger([
      { id: 'buyer-acct', balance: 100000 },
      { id: 'seller-acct', balance: 0 },
    ]);
    const enterprises = [
      makeEnterprise('buyer', 'buyer-acct', {}, { ore: 1000 }),
      makeEnterprise('seller', 'seller-acct', { ore: 100 }, {}),
    ];

    submitOrder(market, { enterpriseId: 'buyer', good: 'ore', side: 'buy', quantity: 100 });
    submitOrder(market, { enterpriseId: 'seller', good: 'ore', side: 'sell', quantity: 10 });

    stepMarket(market, enterprises, ledger, 1);
    const newPrice = market.prices.get('ore')!;
    expect(newPrice).toBe(1254);
  });
});

describe('рынок: детерминизм', () => {
  it('два одинаковых прогона дают одинаковое состояние', () => {
    function runOnce() {
      const market = createTestMarket();
      const ledger = createTestLedger([
        { id: 'buyer-acct', balance: 10000 },
        { id: 'seller-acct', balance: 0 },
      ]);
      const enterprises = [
        makeEnterprise('buyer', 'buyer-acct', {}, { ore: 100 }),
        makeEnterprise('seller', 'seller-acct', { ore: 10 }, {}),
      ];

      submitOrder(market, { enterpriseId: 'buyer', good: 'ore', side: 'buy', quantity: 5 });
      submitOrder(market, { enterpriseId: 'seller', good: 'ore', side: 'sell', quantity: 5 });

      stepMarket(market, enterprises, ledger, 1);

      return {
        buyerStock: stockOf(enterprises[0], 'ore'),
        sellerStock: stockOf(enterprises[1], 'ore'),
        buyerBalance: balance(ledger, 'buyer-acct'),
        sellerBalance: balance(ledger, 'seller-acct'),
        price: market.prices.get('ore'),
      };
    }

    const first = runOnce();
    const second = runOnce();

    expect(first).toEqual(second);
  });

  it('порядок подачи заявок не влияет на результат (сортировка по id)', () => {
    function runOnce(buyerOrderFirst: boolean) {
      const market = createTestMarket();
      const ledger = createTestLedger([
        { id: 'b-acct', balance: 10000 },
        { id: 'a-acct', balance: 10000 },
        { id: 'seller-acct', balance: 0 },
      ]);
      const enterprises = [
        makeEnterprise('b', 'b-acct', {}, { ore: 100 }),
        makeEnterprise('a', 'a-acct', {}, { ore: 100 }),
        makeEnterprise('seller', 'seller-acct', { ore: 5 }, {}),
      ];

      if (buyerOrderFirst) {
        submitOrder(market, { enterpriseId: 'b', good: 'ore', side: 'buy', quantity: 5 });
        submitOrder(market, { enterpriseId: 'a', good: 'ore', side: 'buy', quantity: 5 });
      } else {
        submitOrder(market, { enterpriseId: 'a', good: 'ore', side: 'buy', quantity: 5 });
        submitOrder(market, { enterpriseId: 'b', good: 'ore', side: 'buy', quantity: 5 });
      }
      submitOrder(market, { enterpriseId: 'seller', good: 'ore', side: 'sell', quantity: 5 });

      stepMarket(market, enterprises, ledger, 1);

      return {
        aStock: stockOf(enterprises[1], 'ore'),
        bStock: stockOf(enterprises[0], 'ore'),
      };
    }

    const first = runOnce(true);
    const second = runOnce(false);

    expect(first).toEqual(second);
    // 'a' всегда получает товар первым
    expect(first.aStock).toBe(5);
    expect(first.bStock).toBe(0);
  });
});

describe('рынок: инвариант суммы балансов', () => {
  it('сумма балансов всех счетов всегда равна 0', () => {
    const market = createTestMarket();
    const ledger = createTestLedger([
      { id: 'buyer1-acct', balance: 10000 },
      { id: 'buyer2-acct', balance: 5000 },
      { id: 'seller1-acct', balance: 2000 },
      { id: 'seller2-acct', balance: 0 },
    ]);
    const enterprises = [
      makeEnterprise('buyer1', 'buyer1-acct', {}, { ore: 100, metal: 100 }),
      makeEnterprise('buyer2', 'buyer2-acct', {}, { ore: 100, metal: 100 }),
      makeEnterprise('seller1', 'seller1-acct', { ore: 50, metal: 20 }, {}),
      makeEnterprise('seller2', 'seller2-acct', { ore: 30, metal: 40 }, {}),
    ];

    // Несколько сделок за тик
    submitOrder(market, { enterpriseId: 'buyer1', good: 'ore', side: 'buy', quantity: 20 });
    submitOrder(market, { enterpriseId: 'buyer2', good: 'ore', side: 'buy', quantity: 15 });
    submitOrder(market, { enterpriseId: 'seller1', good: 'ore', side: 'sell', quantity: 25 });
    submitOrder(market, { enterpriseId: 'seller2', good: 'ore', side: 'sell', quantity: 10 });
    submitOrder(market, { enterpriseId: 'buyer1', good: 'metal', side: 'buy', quantity: 10 });
    submitOrder(market, { enterpriseId: 'seller2', good: 'metal', side: 'sell', quantity: 10 });

    stepMarket(market, enterprises, ledger, 1);

    let sum = 0;
    for (const id of ['mint', 'buyer1-acct', 'buyer2-acct', 'seller1-acct', 'seller2-acct']) {
      sum += balance(ledger, id);
    }
    expect(sum).toBe(0);
  });

  it('отклонённые сделки не меняют балансы', () => {
    const market = createTestMarket();
    const ledger = createTestLedger([
      { id: 'buyer-acct', balance: 1000 }, // мало денег
      { id: 'seller-acct', balance: 0 },
    ]);
    const enterprises = [
      makeEnterprise('buyer', 'buyer-acct', {}, { ore: 100 }),
      makeEnterprise('seller', 'seller-acct', { ore: 10 }, {}),
    ];

    submitOrder(market, { enterpriseId: 'buyer', good: 'ore', side: 'buy', quantity: 5 });
    submitOrder(market, { enterpriseId: 'seller', good: 'ore', side: 'sell', quantity: 5 });

    const beforeSum = balance(ledger, 'mint') + balance(ledger, 'buyer-acct') + balance(ledger, 'seller-acct');
    stepMarket(market, enterprises, ledger, 1);
    const afterSum = balance(ledger, 'mint') + balance(ledger, 'buyer-acct') + balance(ledger, 'seller-acct');

    expect(afterSum).toBe(beforeSum);
    expect(afterSum).toBe(0);
  });
});

describe('рынок: валидация конфигурации', () => {
  it('отвергает дубликат товара', () => {
    expect(() =>
      createMarket({
        goods: [
          { id: 'ore', basePrice: 100, adjustRateBp: 100, floor: 50, cap: 200 },
          { id: 'ore', basePrice: 200, adjustRateBp: 100, floor: 50, cap: 300 },
        ],
      }),
    ).toThrow(/объявлен дважды/);
  });

  it('отвергает basePrice вне границ', () => {
    expect(() =>
      createMarket({
        goods: [{ id: 'ore', basePrice: 100, adjustRateBp: 100, floor: 200, cap: 300 }],
      }),
    ).toThrow(/вне границ/);
  });

  it('отвергает floor > cap', () => {
    expect(() =>
      createMarket({
        goods: [{ id: 'ore', basePrice: 100, adjustRateBp: 100, floor: 300, cap: 200 }],
      }),
    ).toThrow(/floor.*> cap/);
  });

  it('отвергает отрицательные значения', () => {
    expect(() =>
      createMarket({
        goods: [{ id: 'ore', basePrice: -1, adjustRateBp: 100, floor: 50, cap: 200 }],
      }),
    ).toThrow(/целой неотрицательной/);
  });
});

describe('рынок: submitOrder валидация', () => {
  it('отвергает неизвестный товар', () => {
    const market = createTestMarket();
    expect(() =>
      submitOrder(market, { enterpriseId: 'e1', good: 'unknown', side: 'buy', quantity: 1 }),
    ).toThrow(/не торгуется/);
  });

  it('отвергает неположительное количество', () => {
    const market = createTestMarket();
    expect(() =>
      submitOrder(market, { enterpriseId: 'e1', good: 'ore', side: 'buy', quantity: 0 }),
    ).toThrow(/целой положительной/);
    expect(() =>
      submitOrder(market, { enterpriseId: 'e1', good: 'ore', side: 'buy', quantity: -1 }),
    ).toThrow(/целой положительной/);
  });

  it('отвергает неверную сторону', () => {
    const market = createTestMarket();
    expect(() =>
      submitOrder(market, { enterpriseId: 'e1', good: 'ore', side: 'hold' as any, quantity: 1 }),
    ).toThrow(/buy.*или.*sell/);
  });
});
