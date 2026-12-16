/**
 * Живость мёртвой зоны: сценарий stage2-deadzone (seed 42 и 43, 1000 тиков).
 *
 * Сценарий — точная экономическая копия stage2-islands (те же товары, счета,
 * предприятия, политики, балансы и порядок массивов), но между haven и outpost
 * добавлен мёртвый остров rift (kind 'dead'), а маршруты перестроены:
 * haven—rift 10, rift—outpost 10, haven—outpost 100. Рынка у rift нет, и
 * каноническое состояние прогона обязано совпасть с островным байт в байт:
 * мёртвое пространство экономически инертно (spec geo-deadzones, D6).
 *
 * Наблюдение только читает мир; итоговые хеши заморожены ниже
 * (EXPECTED_HASH_SEED_42 / EXPECTED_HASH_SEED_43).
 *
 * Пороги (спека geo-deadzones, D6):
 * - L1: канонический хеш seed 42 равен хешу stage2-islands (69d95c8f), seed 43
 *   — 859d40c1;
 * - L2: на каждом живом острове не меньше 20 сделок market_pay;
 * - L3: на финальном тике цены общего товара ore на haven и outpost расходятся
 *   хотя бы на 1 сотую;
 * - L4: рынки есть ровно у живых островов (['haven', 'outpost']), у rift рынка
 *   нет;
 * - L5: кратчайший путь идёт через мёртвую зону: haven—outpost 20 (через rift),
 *   haven—rift 10, rift—outpost 10 (прямой маршрут на 100 тиков не выигрывает).
 */
import { describe, expect, it } from 'vitest';

import { islandDistance } from '../src/core/geography';
import { stage2StateHash, type Stage2World } from '../src/core/stage2';
import { runStage2Scenario } from './helpers/sim';

/** Seed и длина прогона метрики живости. */
const LIVE_SEED = 42;
const TICKS = 1000;
/** Живые острова сценария stage2-deadzone (отсортированы по id). */
const ISLANDS = ['haven', 'outpost'] as const;
/** Мёртвый остров сценария: узел маршрутов без рынка. */
const DEAD_ISLAND = 'rift';
/** Минимальное число сделок market_pay на каждом живом острове. */
const MIN_TRADES_PER_ISLAND = 20;
/** Минимальный разрыв финальных цен общего товара между островами. */
const MIN_PRICE_DIVERGENCE = 1;
/** Общий для обоих островов товар, по которому меряется расхождение цен. */
const SHARED_GOOD = 'ore';
/** Канонический хеш stage2-deadzone (seed 42, 1000 тиков) — равен хешу stage2-islands. */
const EXPECTED_HASH_SEED_42 = '69d95c8f';
/** Канонический хеш stage2-deadzone (seed 43, 1000 тиков) — равен хешу stage2-islands. */
const EXPECTED_HASH_SEED_43 = '859d40c1';

/** Сделки market_pay по островам: агрегаты книги, счёт с префиксом острова. */
function tradesByIsland(world: Stage2World): Map<string, number> {
  const trades = new Map<string, number>();
  for (const island of ISLANDS) trades.set(island, 0);
  for (const aggregate of world.ledger.aggregates.values()) {
    if (aggregate.reason !== 'market_pay' || aggregate.direction !== 'out') continue;
    for (const island of ISLANDS) {
      if (aggregate.accountId.startsWith(`${island}:`)) {
        trades.set(island, (trades.get(island) ?? 0) + aggregate.count);
      }
    }
  }
  return trades;
}

/** Финальная цена товара на рынке острова; падать, если рынка или товара нет. */
function priceOn(world: Stage2World, island: string, good: string): number {
  const market = world.markets.get(island);
  if (market === undefined) throw new Error(`нет рынка острова "${island}"`);
  const price = market.prices.get(good);
  if (price === undefined) throw new Error(`нет цены "${good}" на острове "${island}"`);
  return price;
}

/** Прогон stage2-deadzone на seed/ticks ровно как в CLI. */
function runDeadzone(seed: number): Stage2World {
  return runStage2Scenario('stage2-deadzone', seed, TICKS);
}

describe('живость мёртвой зоны (stage2-deadzone)', () => {
  it(
    'stage2-deadzone / seed 42 / 1000 тиков: рынки живых островов, торговля, расстояния через rift и хеш',
    () => {
      const world = runDeadzone(LIVE_SEED);

      // L4: мир островной; рынок есть только у живых островов, у rift — нет.
      expect(world.geography).not.toBeNull();
      expect([...world.markets.keys()].sort()).toEqual([...ISLANDS]);
      expect(world.markets.has(DEAD_ISLAND)).toBe(false);

      // L2: на каждом живом острове идёт своя торговля.
      const trades = tradesByIsland(world);
      for (const island of ISLANDS) {
        expect(trades.get(island) ?? 0).toBeGreaterThanOrEqual(MIN_TRADES_PER_ISLAND);
      }

      // L3: цены общего товара на островах разошлись.
      const havenMarket = world.markets.get('haven')!;
      const outpostMarket = world.markets.get('outpost')!;
      expect(havenMarket.goods.has(SHARED_GOOD)).toBe(true);
      expect(outpostMarket.goods.has(SHARED_GOOD)).toBe(true);
      const divergence = Math.abs(
        priceOn(world, 'haven', SHARED_GOOD) - priceOn(world, 'outpost', SHARED_GOOD),
      );
      expect(divergence).toBeGreaterThanOrEqual(MIN_PRICE_DIVERGENCE);

      // L5: мёртвая зона — полноправный узел маршрутов: кратчайший путь идёт
      // через rift (10 + 10), а не по прямому маршруту на 100 тиков.
      const geography = world.geography!;
      expect(islandDistance(geography, 'haven', 'outpost')).toBe(20);
      expect(islandDistance(geography, 'haven', DEAD_ISLAND)).toBe(10);
      expect(islandDistance(geography, DEAD_ISLAND, 'outpost')).toBe(10);

      // L1: канонический хеш равен хешу stage2-islands (мёртвая зона инертна).
      expect(stage2StateHash(world)).toBe(EXPECTED_HASH_SEED_42);
    },
    300_000,
  );

  it(
    'stage2-deadzone / seed 43 / 1000 тиков: замороженный хеш',
    () => {
      const world = runDeadzone(LIVE_SEED + 1);
      expect(stage2StateHash(world)).toBe(EXPECTED_HASH_SEED_43);
    },
    300_000,
  );

  it(
    'тот же seed даёт тот же хеш, другой seed — другой',
    () => {
      const first = runDeadzone(LIVE_SEED);
      const second = runDeadzone(LIVE_SEED);
      const other = runDeadzone(LIVE_SEED + 1);

      expect(stage2StateHash(first)).toBe(stage2StateHash(second));
      expect(stage2StateHash(first)).not.toBe(stage2StateHash(other));
    },
    300_000,
  );
});
