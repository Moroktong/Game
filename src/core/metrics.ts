/**
 * Метрики живости: чистые наблюдения над состоянием мира.
 *
 * Модуль не входит в каноническое состояние и на хеши не влияет: здесь нет
 * RNG, мутаций и ввода-вывода. Деньги на входе — целые сотые доли кредита
 * (100 = 1.00 кр), результаты — вещественные доли.
 */
import type { Ledger } from './ledger';

/** Нормализованный индекс Херфиндаля–Хиршмана: Σ (xᵢ / Σx)². */
export function hhi(values: readonly number[]): number {
  let total = 0;
  for (const value of values) {
    total += value;
  }
  if (total === 0) return 0;

  let sum = 0;
  for (const value of values) {
    const share = value / total;
    sum += share * share;
  }
  return sum;
}

/** Доля элементов серии, не меньших порога; пустая серия даёт 0. */
export function atOrAboveShare(series: readonly number[], threshold: number): number {
  if (series.length === 0) return 0;

  let count = 0;
  for (const value of series) {
    if (value >= threshold) count += 1;
  }
  return count / series.length;
}

/**
 * Максимальный рост: maxᵢ endᵢ / max(startᵢ, 1).
 * Длины массивов обязаны совпадать; два пустых массива дают 0.
 */
export function maxGrowthRatio(start: readonly number[], end: readonly number[]): number {
  if (start.length !== end.length) {
    throw new Error(
      `metrics: длины массивов различны (${start.length} и ${end.length})`,
    );
  }

  let max = 0;
  for (let index = 0; index < start.length; index += 1) {
    const base = start[index] > 1 ? start[index] : 1;
    const ratio = end[index] / base;
    if (ratio > max) max = ratio;
  }
  return max;
}

/**
 * Доля тиков полуоткрытого отрезка [fromTick, toTick), на которых была хотя бы
 * одна проводка рынка: агрегат с причиной 'market_pay', любой счёт, любое
 * направление, count > 0. Читает только ledger.aggregates и не меняет книгу;
 * пустой отрезок даёт 0.
 */
export function marketActiveShareFromAggregates(
  ledger: Ledger,
  fromTick: number,
  toTick: number,
): number {
  if (toTick <= fromTick) return 0;

  const activeTicks = new Set<number>();
  for (const aggregate of ledger.aggregates.values()) {
    if (aggregate.reason !== 'market_pay') continue;
    if (aggregate.count <= 0) continue;
    if (aggregate.tick < fromTick || aggregate.tick >= toTick) continue;
    activeTicks.add(aggregate.tick);
  }

  return activeTicks.size / (toTick - fromTick);
}
