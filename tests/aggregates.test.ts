/**
 * Тесты агрегатов проводок (src/core/aggregates.ts).
 * Нетаутологичные: каждый тест должен падать, если агрегация отключена.
 */
import { describe, expect, it } from 'vitest';

import {
  aggregateKey,
  aggregateTotals,
  postingAggregates,
  recordAggregate,
  type AggregateDirection,
  type PostingAggregate,
} from '../src/core/aggregates';
import { createLedger, openAccount, post, balance, type Ledger } from '../src/core/ledger';
import { POSTING_REASONS } from '../src/core/ledger';

function setupLedger(): Ledger {
  const ledger = createLedger();
  openAccount(ledger, { id: 'mint', name: 'Минт', kind: 'mint' });
  openAccount(ledger, { id: 'treasury', name: 'Казна', kind: 'treasury' });
  openAccount(ledger, { id: 'market', name: 'Рынок', kind: 'market' }, 100000);
  openAccount(ledger, { id: 'player', name: 'Игрок', kind: 'player' });
  openAccount(ledger, { id: 'enterprise1', name: 'Предприятие 1', kind: 'player' });
  return ledger;
}

describe('aggregateKey', () => {
  it('формирует ключ tick|account|reason|direction', () => {
    expect(aggregateKey(5, 'acc1', 'trade_buy', 'in')).toBe('5|acc1|trade_buy|in');
    expect(aggregateKey(0, 'mint', 'emission', 'out')).toBe('0|mint|emission|out');
  });

  it('бросает на некорректном tick', () => {
    expect(() => aggregateKey(-1, 'a', 'r', 'in')).toThrow(/^aggregates: tick/);
    expect(() => aggregateKey(1.5, 'a', 'r', 'in')).toThrow(/^aggregates: tick/);
  });

  it('бросает на пустом accountId', () => {
    expect(() => aggregateKey(1, '', 'r', 'in')).toThrow(/^aggregates: accountId/);
  });

  it('бросает на пустом reason', () => {
    expect(() => aggregateKey(1, 'a', '', 'in')).toThrow(/^aggregates: reason/);
  });

  it('бросает на неверном direction', () => {
    expect(() => aggregateKey(1, 'a', 'r', 'up' as AggregateDirection)).toThrow(/^aggregates: direction/);
  });

  it('бросает, если accountId содержит "|"', () => {
    expect(() => aggregateKey(1, 'a|b', 'r', 'in')).toThrow(/^aggregates: accountId/);
  });

  it('бросает, если reason содержит "|"', () => {
    expect(() => aggregateKey(1, 'a', 'r|x', 'in')).toThrow(/^aggregates: reason/);
  });
});

describe('recordAggregate', () => {
  it('создаёт новый агрегат и возвращает true', () => {
    const aggregates = new Map<string, PostingAggregate>();
    const ok = recordAggregate(aggregates, 1, 'acc1', 'trade_buy', 'in', 100);
    expect(ok).toBe(true);
    expect(aggregates.size).toBe(1);
    const agg = aggregates.get('1|acc1|trade_buy|in')!;
    expect(agg.tick).toBe(1);
    expect(agg.accountId).toBe('acc1');
    expect(agg.reason).toBe('trade_buy');
    expect(agg.direction).toBe('in');
    expect(agg.amount).toBe(100);
    expect(agg.count).toBe(1);
  });

  it('суммирует amount и инкрементирует count при повторном вызове', () => {
    const aggregates = new Map<string, PostingAggregate>();
    recordAggregate(aggregates, 1, 'acc1', 'trade_buy', 'in', 100);
    const ok = recordAggregate(aggregates, 1, 'acc1', 'trade_buy', 'in', 50);
    expect(ok).toBe(true);
    const agg = aggregates.get('1|acc1|trade_buy|in')!;
    expect(agg.amount).toBe(150);
    expect(agg.count).toBe(2);
  });

  it('разные direction дают разные агрегаты', () => {
    const aggregates = new Map<string, PostingAggregate>();
    recordAggregate(aggregates, 1, 'acc1', 'trade_buy', 'in', 100);
    recordAggregate(aggregates, 1, 'acc1', 'trade_buy', 'out', 200);
    expect(aggregates.size).toBe(2);
    expect(aggregates.get('1|acc1|trade_buy|in')!.amount).toBe(100);
    expect(aggregates.get('1|acc1|trade_buy|out')!.amount).toBe(200);
  });

  it('возвращает false и не мутирует при переполнении amount', () => {
    const aggregates = new Map<string, PostingAggregate>();
    // Number.MAX_SAFE_INTEGER = 9007199254740991
    const max = Number.MAX_SAFE_INTEGER;
    recordAggregate(aggregates, 1, 'acc1', 'trade_buy', 'in', max);
    const ok = recordAggregate(aggregates, 1, 'acc1', 'trade_buy', 'in', 1);
    expect(ok).toBe(false);
    // Агрегат не должен измениться
    expect(aggregates.get('1|acc1|trade_buy|in')!.amount).toBe(max);
    expect(aggregates.get('1|acc1|trade_buy|in')!.count).toBe(1);
  });

  it('возвращает false и не мутирует при переполнении count', () => {
    const aggregates = new Map<string, PostingAggregate>();
    const max = Number.MAX_SAFE_INTEGER;
    // Создаём агрегат с count = MAX_SAFE_INTEGER
    // Нужно вызвать recordAggregate max раз — нереально в тесте.
    // Вместо этого напрямую создадим агрегат с count = max.
    aggregates.set('1|acc1|trade_buy|in', {
      tick: 1,
      accountId: 'acc1',
      reason: 'trade_buy',
      direction: 'in',
      amount: 100,
      count: max,
    });
    const ok = recordAggregate(aggregates, 1, 'acc1', 'trade_buy', 'in', 1);
    expect(ok).toBe(false);
    expect(aggregates.get('1|acc1|trade_buy|in')!.count).toBe(max);
  });

  it('бросает на некорректных аргументах', () => {
    const aggregates = new Map<string, PostingAggregate>();
    expect(() => recordAggregate(aggregates, -1, 'a', 'r', 'in', 1)).toThrow(/^aggregates: tick/);
    expect(() => recordAggregate(aggregates, 1, '', 'r', 'in', 1)).toThrow(/^aggregates: accountId/);
    expect(() => recordAggregate(aggregates, 1, 'a', '', 'in', 1)).toThrow(/^aggregates: reason/);
    expect(() => recordAggregate(aggregates, 1, 'a', 'r', 'up' as AggregateDirection, 1)).toThrow(/^aggregates: direction/);
    expect(() => recordAggregate(aggregates, 1, 'a', 'r', 'in', 0)).toThrow(/^aggregates: amount/);
    expect(() => recordAggregate(aggregates, 1, 'a', 'r', 'in', -1)).toThrow(/^aggregates: amount/);
    expect(() => recordAggregate(aggregates, 1, 'a', 'r', 'in', 1.5)).toThrow(/^aggregates: amount/);
  });
});

describe('aggregateTotals', () => {
  it('возвращает доходы и расходы по причинам за период [from, to)', () => {
    const aggregates = new Map<string, PostingAggregate>();
    // tick 5: in 100, out 50
    recordAggregate(aggregates, 5, 'acc1', 'trade_buy', 'in', 100);
    recordAggregate(aggregates, 5, 'acc1', 'trade_sell', 'out', 50);
    // tick 10: in 200
    recordAggregate(aggregates, 10, 'acc1', 'market_pay', 'in', 200);
    // tick 15: out 30 (вне периода [5, 15))
    recordAggregate(aggregates, 15, 'acc1', 'tax', 'out', 30);

    const { incomeByReason, expenseByReason } = aggregateTotals(
      aggregates,
      'acc1',
      5,
      15,
      POSTING_REASONS,
    );

    expect(incomeByReason.trade_buy).toBe(100);
    expect(incomeByReason.market_pay).toBe(200);
    expect(incomeByReason.emission).toBe(0);
    expect(expenseByReason.trade_sell).toBe(50);
    expect(expenseByReason.tax).toBe(0); // tick 15 не входит
    expect(expenseByReason.upkeep).toBe(0);
  });

  it('не учитывает чужие счета', () => {
    const aggregates = new Map<string, PostingAggregate>();
    recordAggregate(aggregates, 5, 'acc1', 'trade_buy', 'in', 100);
    recordAggregate(aggregates, 5, 'acc2', 'trade_buy', 'in', 200);

    const { incomeByReason } = aggregateTotals(aggregates, 'acc1', 0, 10, POSTING_REASONS);
    expect(incomeByReason.trade_buy).toBe(100);
  });

  it('инициализирует все причины из reasons нулями', () => {
    const aggregates = new Map<string, PostingAggregate>();
    const { incomeByReason, expenseByReason } = aggregateTotals(
      aggregates,
      'acc1',
      0,
      10,
      POSTING_REASONS,
    );
    for (const reason of POSTING_REASONS) {
      expect(incomeByReason[reason]).toBe(0);
      expect(expenseByReason[reason]).toBe(0);
    }
  });

  it('бросает на некорректных аргументах', () => {
    const aggregates = new Map<string, PostingAggregate>();
    expect(() => aggregateTotals(aggregates, '', 0, 10, POSTING_REASONS)).toThrow(/^aggregates: accountId/);
    expect(() => aggregateTotals(aggregates, 'a', -1, 10, POSTING_REASONS)).toThrow(/^aggregates: fromTick/);
    expect(() => aggregateTotals(aggregates, 'a', 0, 10, 'not-array' as unknown as readonly string[])).toThrow(/^aggregates: reasons/);
  });

  it('fromTick >= toTick возвращает нули по всем причинам', () => {
    const aggregates = new Map<string, PostingAggregate>();
    recordAggregate(aggregates, 5, 'acc1', 'trade_buy', 'in', 100);
    recordAggregate(aggregates, 5, 'acc1', 'trade_sell', 'out', 50);

    const { incomeByReason, expenseByReason } = aggregateTotals(
      aggregates,
      'acc1',
      10,
      5,
      POSTING_REASONS,
    );

    for (const reason of POSTING_REASONS) {
      expect(incomeByReason[reason]).toBe(0);
      expect(expenseByReason[reason]).toBe(0);
    }
  });
});

describe('postingAggregates', () => {
  it('сортирует: tick asc, accountId asc, reason по reasonOrder, неизвестные в конце по строке, in перед out', () => {
    const aggregates = new Map<string, PostingAggregate>();
    // Создаём в хаотичном порядке
    recordAggregate(aggregates, 10, 'b', 'trade_buy', 'in', 1);
    recordAggregate(aggregates, 5, 'a', 'trade_sell', 'out', 1);
    recordAggregate(aggregates, 5, 'a', 'trade_buy', 'in', 1);
    recordAggregate(aggregates, 5, 'a', 'zzz_unknown', 'in', 1);
    recordAggregate(aggregates, 5, 'a', 'trade_buy', 'out', 1);
    recordAggregate(aggregates, 5, 'b', 'trade_buy', 'in', 1);

    const reasonOrder = ['trade_buy', 'trade_sell'] as const;
    const result = postingAggregates(aggregates, reasonOrder);

    expect(result.map((a) => `${a.tick}|${a.accountId}|${a.reason}|${a.direction}`)).toEqual([
      '5|a|trade_buy|in',
      '5|a|trade_buy|out',
      '5|a|trade_sell|out',
      '5|a|zzz_unknown|in',
      '5|b|trade_buy|in',
      '10|b|trade_buy|in',
    ]);
  });

  it('возвращает копии, а не оригиналы', () => {
    const aggregates = new Map<string, PostingAggregate>();
    recordAggregate(aggregates, 1, 'a', 'r', 'in', 10);
    const result = postingAggregates(aggregates, ['r']);
    // PostingAggregate имеет readonly поля; используем приведение для проверки мутации копии.
    (result[0] as { amount: number }).amount = 999;
    expect(aggregates.get('1|a|r|in')!.amount).toBe(10);
  });

  it('бросает на некорректном reasonOrder', () => {
    const aggregates = new Map<string, PostingAggregate>();
    expect(() => postingAggregates(aggregates, 'not-array' as unknown as readonly string[])).toThrow(/^aggregates: reasonOrder/);
  });
});

describe('интеграция с ledger.post', () => {
  it('post создаёт агрегаты для from (out) и to (in)', () => {
    const ledger = setupLedger();
    ledger.tick = 5;
    // setupLedger() открывает счета с openingBalance, что создаёт emission-агрегаты.
    // Очищаем их, чтобы тест проверял именно агрегаты от этой проводки.
    ledger.aggregates.clear();

    const ok = post(ledger, 'market', 'enterprise1', 200, 'trade_buy');
    expect(ok).toBe(true);

    const aggregates = ledger.aggregates;
    expect(aggregates.size).toBe(2);
    expect(aggregates.get('5|market|trade_buy|out')!.amount).toBe(200);
    expect(aggregates.get('5|market|trade_buy|out')!.direction).toBe('out');
    expect(aggregates.get('5|enterprise1|trade_buy|in')!.amount).toBe(200);
    expect(aggregates.get('5|enterprise1|trade_buy|in')!.direction).toBe('in');
  });

  it('post не создаёт агрегаты при отклонённой проводке', () => {
    const ledger = setupLedger();
    ledger.tick = 5;
    // setupLedger() открывает счета с openingBalance, что создаёт emission-агрегаты.
    // Очищаем их, чтобы тест проверял именно агрегаты от этой проводки.
    ledger.aggregates.clear();

    const ok = post(ledger, 'market', 'enterprise1', 200, 'unknown_reason');
    expect(ok).toBe(false);
    expect(ledger.aggregates.size).toBe(0);
  });

  it('post не меняет балансы/счётчики/журнал, если агрегат переполнен', () => {
    const ledger = setupLedger();
    ledger.tick = 5;
    // Заполняем агрегат до MAX_SAFE_INTEGER
    const key = '5|market|trade_buy|out';
    ledger.aggregates.set(key, {
      tick: 5,
      accountId: 'market',
      reason: 'trade_buy',
      direction: 'out',
      amount: Number.MAX_SAFE_INTEGER,
      count: 1,
    });

    const beforeBalance = balance(ledger, 'market');
    const beforePostings = ledger.postings;
    const beforeRejected = ledger.rejectedPostings;
    const beforeJournal = ledger.journal.length;

    const ok = post(ledger, 'market', 'enterprise1', 100, 'trade_buy');
    expect(ok).toBe(false);

    expect(balance(ledger, 'market')).toBe(beforeBalance);
    expect(ledger.postings).toBe(beforePostings);
    expect(ledger.rejectedPostings).toBe(beforeRejected + 1);
    expect(ledger.journal.length).toBe(beforeJournal);
  });

  it('post атомарен: при переполнении второго агрегата не остаётся первого', () => {
    const ledger = setupLedger();
    ledger.tick = 5;
    // Очищаем агрегаты от emission при открытии счетов
    ledger.aggregates.clear();

    // Заполняем 'in' агрегат получателя (enterprise1) до MAX_SAFE_INTEGER
    const inKey = '5|enterprise1|trade_buy|in';
    ledger.aggregates.set(inKey, {
      tick: 5,
      accountId: 'enterprise1',
      reason: 'trade_buy',
      direction: 'in',
      amount: Number.MAX_SAFE_INTEGER,
      count: 1,
    });
    // 'out' агрегат отправителя (market) пуст

    const beforeSize = ledger.aggregates.size;
    const beforeBalanceMarket = balance(ledger, 'market');
    const beforeBalanceEnterprise = balance(ledger, 'enterprise1');
    const beforePostings = ledger.postings;
    const beforeRejected = ledger.rejectedPostings;
    const beforeJournal = ledger.journal.length;

    const ok = post(ledger, 'market', 'enterprise1', 100, 'trade_buy');

    // Проводка отклонена
    expect(ok).toBe(false);

    // Агрегаты не изменились: размер тот же, phantom 'out' не создан
    expect(ledger.aggregates.size).toBe(beforeSize);
    expect(ledger.aggregates.has('5|market|trade_buy|out')).toBe(false);

    // Предзаполненный 'in' агрегат неизменён
    const inAgg = ledger.aggregates.get(inKey)!;
    expect(inAgg.amount).toBe(Number.MAX_SAFE_INTEGER);
    expect(inAgg.count).toBe(1);

    // Балансы, счётчики, журнал не менялись
    expect(balance(ledger, 'market')).toBe(beforeMarketBalance());
    expect(balance(ledger, 'enterprise1')).toBe(beforeBalanceEnterprise);
    expect(ledger.postings).toBe(beforePostings);
    expect(ledger.rejectedPostings).toBe(beforeRejected + 1);
    expect(ledger.journal.length).toBe(beforeJournal);
  });
});
