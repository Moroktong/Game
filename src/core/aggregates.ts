/**
 * Агрегаты проводок: свёртка «тик × счёт × причина × направление».
 *
 * Модуль базового слоя: не импортирует ничего из src/. Книга проводок
 * хранит агрегаты рядом с балансами, поэтому отчёт за любой период не
 * зависит от кольцевого журнала (JOURNAL_LIMIT).
 *
 * Деньги — целые в сотых долях кредита. Случайности нет.
 */

/** Направление проводки для счёта: деньги пришли или ушли. */
export type AggregateDirection = 'in' | 'out';

/** Свёрнутая запись: сколько и сколькими проводками прошло по счёту за тик. */
export interface PostingAggregate {
  readonly tick: number;
  readonly accountId: string;
  readonly reason: string;
  readonly direction: AggregateDirection;
  /** Сумма, целая, > 0. */
  readonly amount: number;
  /** Число свёрнутых проводок, целое, > 0. */
  readonly count: number;
}

/**
 * Ключ агрегата: `тик|счёт|причина|направление`.
 * Однозначен: символ `|` в частях ключа запрещён.
 */
export function aggregateKey(
  tick: number,
  accountId: string,
  reason: string,
  direction: AggregateDirection,
): string {
  if (!Number.isInteger(tick) || tick < 0) {
    throw new Error(`aggregates: tick должен быть целым неотрицательным, получено ${tick}`);
  }
  if (typeof accountId !== 'string' || accountId === '') {
    throw new Error('aggregates: accountId должен быть непустой строкой');
  }
  if (accountId.includes('|')) {
    throw new Error('aggregates: accountId не должен содержать "|"');
  }
  if (typeof reason !== 'string' || reason === '') {
    throw new Error('aggregates: reason должен быть непустой строкой');
  }
  if (reason.includes('|')) {
    throw new Error('aggregates: reason не должен содержать "|"');
  }
  if (direction !== 'in' && direction !== 'out') {
    throw new Error(`aggregates: direction должен быть 'in' или 'out', получено ${String(direction)}`);
  }
  return `${tick}|${accountId}|${reason}|${direction}`;
}

/**
 * Добавляет сумму к агрегату (upsert). count увеличивается на 1.
 * Возвращает false и не мутирует aggregates, если результат выходит за Number.isSafeInteger.
 */
export function recordAggregate(
  aggregates: Map<string, PostingAggregate>,
  tick: number,
  accountId: string,
  reason: string,
  direction: AggregateDirection,
  amount: number,
): boolean {
  if (!Number.isInteger(amount) || amount <= 0) {
    throw new Error(`aggregates: amount должен быть целым положительным, получено ${amount}`);
  }

  const key = aggregateKey(tick, accountId, reason, direction);
  const existing = aggregates.get(key);

  let newAmount: number;
  let newCount: number;

  if (existing) {
    newAmount = existing.amount + amount;
    newCount = existing.count + 1;
  } else {
    newAmount = amount;
    newCount = 1;
  }

  if (!Number.isSafeInteger(newAmount) || !Number.isSafeInteger(newCount)) {
    return false;
  }

  aggregates.set(key, {
    tick,
    accountId,
    reason,
    direction,
    amount: newAmount,
    count: newCount,
  });
  return true;
}

/**
 * Итоги по счёту за полуоткрытый период [fromTick, toTick).
 * Возвращает доходы и расходы по причинам (только положительные суммы).
 * Период с fromTick >= toTick даёт нули.
 */
export function aggregateTotals<R extends string>(
  aggregates: ReadonlyMap<string, PostingAggregate>,
  accountId: string,
  fromTick: number,
  toTick: number,
  reasons: readonly R[],
): {
  readonly incomeByReason: Record<R, number>;
  readonly expenseByReason: Record<R, number>;
} {
  if (typeof accountId !== 'string' || accountId === '') {
    throw new Error('aggregates: accountId должен быть непустой строкой');
  }
  if (!Number.isInteger(fromTick) || fromTick < 0) {
    throw new Error(`aggregates: fromTick должен быть целым неотрицательным, получено ${fromTick}`);
  }
  if (!Number.isInteger(toTick) || toTick < 0) {
    throw new Error(`aggregates: toTick должен быть целым неотрицательным, получено ${toTick}`);
  }
  if (!Array.isArray(reasons)) {
    throw new Error('aggregates: reasons должен быть массивом');
  }

  const incomeByReason = {} as Record<R, number>;
  const expenseByReason = {} as Record<R, number>;
  for (const reason of reasons) {
    incomeByReason[reason] = 0;
    expenseByReason[reason] = 0;
  }

  for (const aggregate of aggregates.values()) {
    if (aggregate.accountId !== accountId) continue;
    if (aggregate.tick < fromTick || aggregate.tick >= toTick) continue;

    if (aggregate.direction === 'in') {
      incomeByReason[aggregate.reason as R] = (incomeByReason[aggregate.reason as R] ?? 0) + aggregate.amount;
    } else {
      expenseByReason[aggregate.reason as R] = (expenseByReason[aggregate.reason as R] ?? 0) + aggregate.amount;
    }
  }

  return { incomeByReason, expenseByReason };
}

/** Сравнение строк по кодовым единицам: не зависит от локали и ICU. */
function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Все агрегаты в каноническом порядке:
 * tick asc, accountId asc, reason по индексу в reasonOrder (неизвестные в конце по строке),
 * 'in' перед 'out'. Возвращает копии объектов.
 */
export function postingAggregates(
  aggregates: ReadonlyMap<string, PostingAggregate>,
  reasonOrder: readonly string[],
): PostingAggregate[] {
  if (!Array.isArray(reasonOrder)) {
    throw new Error('aggregates: reasonOrder должен быть массивом');
  }

  const rank = new Map<string, number>();
  for (let index = 0; index < reasonOrder.length; index += 1) {
    rank.set(reasonOrder[index], index);
  }
  const unknownRank = reasonOrder.length;

  const ordered = [...aggregates.values()].map((aggregate) => ({ ...aggregate }));
  ordered.sort((a, b) => {
    if (a.tick !== b.tick) return a.tick - b.tick;
    const byAccount = compareText(a.accountId, b.accountId);
    if (byAccount !== 0) return byAccount;
    const rankA = rank.get(a.reason) ?? unknownRank;
    const rankB = rank.get(b.reason) ?? unknownRank;
    if (rankA !== rankB) return rankA - rankB;
    if (rankA === unknownRank) {
      const byReason = compareText(a.reason, b.reason);
      if (byReason !== 0) return byReason;
    }
    if (a.direction === b.direction) return 0;
    return a.direction === 'in' ? -1 : 1;
  });
  return ordered;
}
