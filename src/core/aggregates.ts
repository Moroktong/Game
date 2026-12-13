/**
 * Агрегаты проводок: компактное хранение сумм по (тик, счёт, причина, направление).
 * Не входит в каноническое состояние (хеши не меняются).
 * Ноль импортов.
 */

export type AggregateDirection = 'in' | 'out';

export interface PostingAggregate {
  readonly tick: number;
  readonly accountId: string;
  readonly reason: string;
  readonly direction: AggregateDirection;
  readonly amount: number;
  readonly count: number;
}

/** Ключ агрегата: tick|accountId|reason|direction */
export function aggregateKey(
  tick: number,
  accountId: string,
  reason: string,
  direction: AggregateDirection,
): string {
  if (!Number.isInteger(tick) || tick < 0) {
    throw new Error('aggregates: tick должен быть целым неотрицательным');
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
    throw new Error('aggregates: direction должен быть "in" или "out"');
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
  if (!Number.isInteger(tick) || tick < 0) {
    throw new Error('aggregates: tick должен быть целым неотрицательным');
  }
  if (typeof accountId !== 'string' || accountId === '') {
    throw new Error('aggregates: accountId должен быть непустой строкой');
  }
  if (typeof reason !== 'string' || reason === '') {
    throw new Error('aggregates: reason должен быть непустой строкой');
  }
  if (direction !== 'in' && direction !== 'out') {
    throw new Error('aggregates: direction должен быть "in" или "out"');
  }
  if (!Number.isInteger(amount) || amount <= 0) {
    throw new Error('aggregates: amount должен быть целым положительным');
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
 */
export function aggregateTotals<R extends string>(
  aggregates: ReadonlyMap<string, PostingAggregate>,
  accountId: string,
  fromTick: number,
  toTick: number,
  reasons: readonly R[],
): { readonly incomeByReason: Record<R, number>; readonly expenseByReason: Record<R, number> } {
  if (typeof accountId !== 'string' || accountId === '') {
    throw new Error('aggregates: accountId должен быть непустой строкой');
  }
  if (!Number.isInteger(fromTick) || fromTick < 0) {
    throw new Error('aggregates: fromTick должен быть целым неотрицательным');
  }
  if (!Number.isInteger(toTick) || toTick < 0) {
    throw new Error('aggregates: toTick должен быть целым неотрицательным');
  }
  if (!Array.isArray(reasons)) {
    throw new Error('aggregates: reasons должен быть массивом');
  }

  const incomeByReason: Record<string, number> = {};
  const expenseByReason: Record<string, number> = {};

  // Инициализируем все известные причины нулями
  for (const reason of reasons) {
    incomeByReason[reason] = 0;
    expenseByReason[reason] = 0;
  }

  for (const aggregate of aggregates.values()) {
    if (aggregate.accountId !== accountId) continue;
    if (aggregate.tick < fromTick || aggregate.tick >= toTick) continue;

    if (aggregate.direction === 'in') {
      incomeByReason[aggregate.reason] = (incomeByReason[aggregate.reason] ?? 0) + aggregate.amount;
    } else {
      expenseByReason[aggregate.reason] = (expenseByReason[aggregate.reason] ?? 0) + aggregate.amount;
    }
  }

  return {
    incomeByReason,
    expenseByReason,
  };
}

/**
 * Все агрегаты в каноническом порядке:
 * tick asc, accountId asc, reason по индексу в reasonOrder (неизвестные в конце по строке), 'in' перед 'out'.
 * Возвращает копии объектов.
 */
export function postingAggregates(
  aggregates: ReadonlyMap<string, PostingAggregate>,
  reasonOrder: readonly string[],
): PostingAggregate[] {
  if (!Array.isArray(reasonOrder)) {
    throw new Error('aggregates: reasonOrder должен быть массивом');
  }

  const reasonIndex = new Map<string, number>();
  for (let i = 0; i < reasonOrder.length; i += 1) {
    reasonIndex.set(reasonOrder[i], i);
  }

  function compareText(a: string, b: string): number {
    if (a < b) return -1;
    if (a > b) return 1;
    return 0;
  }

  const result: PostingAggregate[] = [];
  for (const aggregate of aggregates.values()) {
    result.push({ ...aggregate });
  }

  result.sort((a, b) => {
    if (a.tick !== b.tick) return a.tick - b.tick;
    if (a.accountId !== b.accountId) return compareText(a.accountId, b.accountId);

    const aIdx = reasonIndex.has(a.reason) ? reasonIndex.get(a.reason)! : reasonOrder.length;
    const bIdx = reasonIndex.has(b.reason) ? reasonIndex.get(b.reason)! : reasonOrder.length;
    if (aIdx !== bIdx) return aIdx - bIdx;

    if (a.reason !== b.reason) return compareText(a.reason, b.reason);

    // 'in' перед 'out'
    if (a.direction !== b.direction) {
      return a.direction === 'in' ? -1 : 1;
    }

    return 0;
  });

  return result;
}
