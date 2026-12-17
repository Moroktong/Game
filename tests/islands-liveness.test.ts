/**
 * Живость островного мира: сценарий stage2-islands (seed 42, 1000 тиков).
 *
 * Мир шагается ровно как в CLI (stepStage2 через tests/helpers/sim.ts). В
 * сценарии два острова — haven (ядро) и outpost (фронтир), между ними один
 * маршрут на 48 тиков; у каждого острова свой рынок, свои цены и свои
 * предприятия, поэтому торговля идёт на обоих островах независимо.
 *
 * Наблюдение только читает мир, поэтому итоговый хеш воспроизводится от
 * запуска к запуску и заморожен ниже (EXPECTED_FINAL_HASH).
 *
 * Пороги (спека geo-skeleton, D8):
 * - L1: канонический хеш прогона равен замороженному;
 * - L2: на каждом острове не меньше 20 сделок market_pay (наблюдалось
 *   1995 на haven и 1496 на outpost);
 * - L3: на финальном тике цены общего товара ore на островах расходятся
 *   хотя бы на 1 сотую (наблюдалось 500 против 2000, разрыв 1500);
 * - L4: одинаковый seed даёт одинаковый хеш, другой seed — другой;
 * - L5: на каждом тике инварианты книги, рынков и складов держатся пустыми.
 */
import { describe, expect, it } from 'vitest';

import { storageLimit } from '../src/core/enterprise';
import { POSTING_REASONS, recentPostings, totalMoney } from '../src/core/ledger';
import { stage2StateHash, type Stage2World } from '../src/core/stage2';
import { runStage2Scenario } from './helpers/sim';

/** Seed и длина прогона метрики живости. */
const LIVE_SEED = 42;
const TICKS = 1000;
/** Острова сценария stage2-islands (отсортированы по id). */
const ISLANDS = ['haven', 'outpost'] as const;
/** Минимальное число сделок market_pay на каждом острове. */
const MIN_TRADES_PER_ISLAND = 20;
/** Минимальный разрыв финальных цен общего товара между островами. */
const MIN_PRICE_DIVERGENCE = 1;
/** Общий для обоих островов товар, по которому меряется расхождение цен. */
const SHARED_GOOD = 'ore';
/** Канонический хеш stage2-islands (seed 42, 1000 тиков) — заморожен после первого зелёного прогона. */
const EXPECTED_FINAL_HASH = '69d95c8f';

/**
 * Проверки инвариантов островного мира после тика: книга, RNG, журнал,
 * рынки островов и склады предприятий. Копия collectStage2Violations из
 * tests/invariants.test.ts (импортировать его нельзя — тест-файл на верхнем
 * уровне шагает prototype-мир) плюс проверка GEO-04: заявка на рынке острова
 * принадлежит предприятию этого острова.
 */
function collectIslandViolations(world: Stage2World, tick: number, out: string[]): void {
  if (totalMoney(world.ledger) !== 0) {
    out.push(`тик ${tick}: totalMoney != 0`);
  }
  for (const [id, value] of world.ledger.balances) {
    if (!Number.isFinite(value)) {
      out.push(`тик ${tick}: баланс ${id} не конечен`);
    }
  }
  for (const [island, market] of world.markets) {
    for (const [good, price] of market.prices) {
      if (!Number.isFinite(price)) {
        out.push(`тик ${tick}: цена ${island}.${good} не конечна`);
      }
    }
    const islandEnterpriseIds = new Set(
      world.enterprises
        .filter((enterprise) => enterprise.island === island)
        .map((enterprise) => enterprise.id),
    );
    for (const order of [...market.buyOrders, ...market.sellOrders]) {
      if (!Number.isFinite(order.quantity)) {
        out.push(`тик ${tick}: количество заявки не конечно`);
      }
      if (!islandEnterpriseIds.has(order.enterpriseId)) {
        out.push(`тик ${tick}: заявка ${order.enterpriseId} на рынке чужого острова ${island}`);
      }
    }
  }
  for (const enterprise of world.enterprises) {
    for (const [good, amount] of Object.entries(enterprise.stock)) {
      if (!Number.isFinite(amount)) {
        out.push(`тик ${tick}: остаток ${enterprise.id}.${good} не конечен`);
      }
      if (amount < 0) {
        out.push(`тик ${tick}: остаток ${enterprise.id}.${good} < 0`);
      }
      const limit = storageLimit(enterprise, good);
      if (Number.isFinite(limit) && amount > limit) {
        out.push(`тик ${tick}: остаток ${enterprise.id}.${good} выше лимита склада`);
      }
    }
  }
  if (!Number.isFinite(world.rng.state)) {
    out.push(`тик ${tick}: rng.state не конечно`);
  }
  const reasons: readonly string[] = POSTING_REASONS;
  for (const posting of recentPostings(world.ledger)) {
    if (!reasons.includes(posting.reason)) {
      out.push(`тик ${tick}: причина проводки ${posting.reason} вне POSTING_REASONS`);
    }
  }
}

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

/** Прогон stage2-islands с проверками инвариантов на каждом тике. */
function runIslands(seed: number): { world: Stage2World; violations: string[] } {
  const violations: string[] = [];
  const world = runStage2Scenario('stage2-islands', seed, TICKS, (current, tick) => {
    collectIslandViolations(current, tick, violations);
  });
  return { world, violations };
}

describe('живость островного мира (stage2-islands)', () => {
  it(
    'stage2-islands / seed 42 / 1000 тиков: торговля на островах, расхождение цен и замороженный хеш',
    () => {
      const { world, violations } = runIslands(LIVE_SEED);

      // L5: инварианты держатся после каждого тика.
      expect(violations).toEqual([]);

      // Мир островной: по рынку на объявленный остров, география на месте.
      expect(world.geography).not.toBeNull();
      expect([...world.markets.keys()].sort()).toEqual([...ISLANDS]);

      // L2: на каждом острове идёт своя торговля.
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

      // L1: канонический хеш прогона.
      expect(stage2StateHash(world)).toBe(EXPECTED_FINAL_HASH);
    },
    300_000,
  );

  it(
    'тот же seed даёт тот же хеш, другой seed — другой',
    () => {
      const first = runIslands(LIVE_SEED);
      const second = runIslands(LIVE_SEED);
      const other = runIslands(LIVE_SEED + 1);

      // L4: детерминизм по seed.
      expect(stage2StateHash(first.world)).toBe(stage2StateHash(second.world));
      expect(stage2StateHash(first.world)).not.toBe(stage2StateHash(other.world));
      expect(first.violations).toEqual([]);
      expect(other.violations).toEqual([]);
    },
    300_000,
  );
});
