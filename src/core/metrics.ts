/**
 * Метрики живости: чистые наблюдения над состоянием мира.
 *
 * Модуль не входит в каноническое состояние и на хеши не влияет: здесь нет
 * RNG, мутаций и ввода-вывода. Деньги на входе — целые сотые доли кредита
 * (100 = 1.00 кр), результаты — вещественные доли.
 */
import { DEFAULT_ISLAND } from './islands';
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

/**
 * Деньги по островам: сумма балансов счетов каждого острова.
 *
 * Остров счёта — префикс id до первого ':' (islands.ts); счёт без префикса
 * (эмиссия mint, миры без островов) относится к острову по умолчанию
 * (DEFAULT_ISLAND). Разбиение полное: каждый счёт входит ровно в одну строку
 * результата, поэтому сумма значений равна сумме входных балансов. Чистая
 * функция: вход не меняется, порядок ключей — порядок первого появления.
 */
export function islandMoneyStocks(balances: ReadonlyMap<string, number>): Map<string, number> {
  const stocks = new Map<string, number>();
  for (const [accountId, value] of balances) {
    const separator = accountId.indexOf(':');
    const island = separator === -1 ? DEFAULT_ISLAND : accountId.slice(0, separator);
    stocks.set(island, (stocks.get(island) ?? 0) + value);
  }
  return stocks;
}

/**
 * Ценовой клин между островами: по каждому товару max − min цены среди
 * островов, где цена задана. Товар, оценённый менее чем на двух островах,
 * в результат не входит. Тип параметра структурный намеренно: импорт
 * market.ts не нужен, world.markets подходит как есть. Чистая функция:
 * вход не меняется, порядок ключей — порядок первого появления товара.
 */
export function islandPriceWedge(
  markets: ReadonlyMap<string, { readonly prices: ReadonlyMap<string, number> }>,
): Map<string, number> {
  const bounds = new Map<string, { min: number; max: number; islands: number }>();
  for (const market of markets.values()) {
    for (const [good, price] of market.prices) {
      const bound = bounds.get(good);
      if (bound === undefined) {
        bounds.set(good, { min: price, max: price, islands: 1 });
        continue;
      }
      if (price < bound.min) bound.min = price;
      if (price > bound.max) bound.max = price;
      bound.islands += 1;
    }
  }

  const wedge = new Map<string, number>();
  for (const [good, bound] of bounds) {
    if (bound.islands < 2) continue;
    wedge.set(good, bound.max - bound.min);
  }
  return wedge;
}
