/**
 * Тесты метрик живости (src/core/metrics.ts).
 *
 * Синтетические и быстрые: мир не создаётся, входы задаются руками.
 * Нетаутологичные: каждый тест должен падать, если метрика считает не то.
 */
import { describe, expect, it } from 'vitest';

import { createLedger, openAccount, post, type Ledger } from '../src/core/ledger';
import {
  atOrAboveShare,
  hhi,
  islandMoneyStocks,
  islandPriceWedge,
  marketActiveShareFromAggregates,
  maxGrowthRatio,
} from '../src/core/metrics';

/** Книга с двумя плательщиками и эмиссией на счёт покупателя. */
function setupLedger(): Ledger {
  const ledger = createLedger();
  openAccount(ledger, { id: 'mint', name: 'Минт', kind: 'mint' });
  openAccount(ledger, { id: 'buyer', name: 'Покупатель', kind: 'player' }, 10000);
  openAccount(ledger, { id: 'seller', name: 'Продавец', kind: 'player' });
  return ledger;
}

describe('hhi', () => {
  it('считает Σ (xᵢ / Σx)² по долям', () => {
    expect(hhi([1, 1, 1, 1])).toBe(0.25);
    expect(hhi([1, 3])).toBe(0.625);
  });

  it('один элемент — единица', () => {
    expect(hhi([4])).toBe(1);
  });

  it('пустой массив и нулевая сумма дают 0', () => {
    expect(hhi([])).toBe(0);
    expect(hhi([0, 0])).toBe(0);
  });
});

describe('atOrAboveShare', () => {
  it('доля элементов не меньше порога', () => {
    expect(atOrAboveShare([1, 2, 3, 4], 3)).toBe(0.5);
    expect(atOrAboveShare([1, 2, 3, 4], 1)).toBe(1);
  });

  it('пустая серия даёт 0', () => {
    expect(atOrAboveShare([], 1)).toBe(0);
  });

  it('порог выше всех элементов даёт 0', () => {
    expect(atOrAboveShare([5, 5], 10)).toBe(0);
  });
});

describe('maxGrowthRatio', () => {
  it('берёт максимум отношений endᵢ / max(startᵢ, 1)', () => {
    expect(maxGrowthRatio([1, 1], [2, 10])).toBe(10);
  });

  it('нулевой старт прижимается к единице', () => {
    expect(maxGrowthRatio([0, 0], [5, 7])).toBe(7);
  });

  it('две пустых серии дают 0', () => {
    expect(maxGrowthRatio([], [])).toBe(0);
  });

  it('разная длина массивов бросает Error', () => {
    expect(() => maxGrowthRatio([1], [1, 2])).toThrow(Error);
  });
});

describe('marketActiveShareFromAggregates', () => {
  it('доля тиков с проводкой рынка в полуоткрытом отрезке', () => {
    const ledger = setupLedger();

    // Рынок работал на тиках 1 и 3 из пяти тиков отрезка [0, 5).
    ledger.tick = 1;
    expect(post(ledger, 'buyer', 'seller', 500, 'market_pay')).toBe(true);
    ledger.tick = 2;
    expect(post(ledger, 'buyer', 'seller', 100, 'contract_pay')).toBe(true);
    ledger.tick = 3;
    expect(post(ledger, 'buyer', 'seller', 700, 'market_pay')).toBe(true);
    ledger.tick = 5;
    expect(post(ledger, 'buyer', 'seller', 900, 'market_pay')).toBe(true);

    expect(marketActiveShareFromAggregates(ledger, 0, 5)).toBe(0.4);
    expect(marketActiveShareFromAggregates(ledger, 2, 6)).toBe(0.5);
  });

  it('пустой отрезок даёт 0', () => {
    const ledger = setupLedger();
    ledger.tick = 3;
    expect(post(ledger, 'buyer', 'seller', 500, 'market_pay')).toBe(true);

    expect(marketActiveShareFromAggregates(ledger, 5, 5)).toBe(0);
    expect(marketActiveShareFromAggregates(ledger, 3, 2)).toBe(0);
  });

  it('не меняет книгу: агрегаты и счётчики проводок те же', () => {
    const ledger = setupLedger();
    ledger.tick = 1;
    expect(post(ledger, 'buyer', 'seller', 500, 'market_pay')).toBe(true);

    const sizeBefore = ledger.aggregates.size;
    const postingsBefore = ledger.postings;
    marketActiveShareFromAggregates(ledger, 0, 5);
    marketActiveShareFromAggregates(ledger, 0, 5);

    expect(ledger.aggregates.size).toBe(sizeBefore);
    expect(ledger.postings).toBe(postingsBefore);
  });
});

describe('islandMoneyStocks', () => {
  it('раскладывает счета с префиксом по островам и суммирует', () => {
    const balances = new Map<string, number>([
      ['core:a', 100],
      ['core:b', 50],
      ['fringe:a', 70],
    ]);

    expect([...islandMoneyStocks(balances)].sort()).toEqual([
      ['core', 150],
      ['fringe', 70],
    ]);
  });

  it('счета без префикса попадают на остров по умолчанию и сливаются с явным ""', () => {
    const balances = new Map<string, number>([
      ['mint', -300],
      [':bare', 20],
      ['core:a', 100],
    ]);

    const stocks = islandMoneyStocks(balances);
    expect(stocks.get('')).toBe(-280);
    expect(stocks.get('core')).toBe(100);
  });

  it('сумма по островам равна сумме входных балансов', () => {
    const balances = new Map<string, number>([
      ['core:a', 500000],
      ['core:b', -130],
      ['fringe:a', 30000000],
      ['mint', -30500000],
      ['core:zero', 0],
    ]);

    let inputSum = 0;
    for (const value of balances.values()) inputSum += value;
    let islandSum = 0;
    for (const value of islandMoneyStocks(balances).values()) islandSum += value;

    expect(islandSum).toBe(inputSum);
  });

  it('не меняет входную карту', () => {
    const balances = new Map<string, number>([
      ['core:a', 100],
      ['fringe:a', 70],
    ]);
    const before = [...balances];

    islandMoneyStocks(balances);
    islandMoneyStocks(balances);

    expect([...balances]).toEqual(before);
  });

  it('пустой вход даёт пустой результат', () => {
    expect(islandMoneyStocks(new Map()).size).toBe(0);
  });
});

describe('islandPriceWedge', () => {
  it('клин по товару равен max − min по островам', () => {
    const markets = new Map<string, { prices: ReadonlyMap<string, number> }>([
      ['core', { prices: new Map([['ore', 500]]) }],
      ['fringe', { prices: new Map([['ore', 2000]]) }],
    ]);

    expect([...islandPriceWedge(markets)]).toEqual([['ore', 1500]]);
  });

  it('товар, оценённый менее чем на двух островах, не входит в результат', () => {
    const markets = new Map<string, { prices: ReadonlyMap<string, number> }>([
      ['core', { prices: new Map([['ore', 500], ['metal', 300]]) }],
      ['fringe', { prices: new Map([['ore', 2000]]) }],
    ]);

    const wedge = islandPriceWedge(markets);
    expect(wedge.get('ore')).toBe(1500);
    expect(wedge.has('metal')).toBe(false);
  });

  it('не меняет входные карты рынков и цен', () => {
    const corePrices = new Map([['ore', 500]]);
    const fringePrices = new Map([['ore', 2000]]);
    const markets = new Map<string, { prices: ReadonlyMap<string, number> }>([
      ['core', { prices: corePrices }],
      ['fringe', { prices: fringePrices }],
    ]);

    islandPriceWedge(markets);
    islandPriceWedge(markets);

    expect([...markets.keys()]).toEqual(['core', 'fringe']);
    expect([...corePrices]).toEqual([['ore', 500]]);
    expect([...fringePrices]).toEqual([['ore', 2000]]);
  });

  it('пустой набор рынков даёт пустой результат', () => {
    expect(islandPriceWedge(new Map()).size).toBe(0);
  });
});
