/**
 * Живость рынка долей: мир stage2-shares (seed 42, 1000 тиков).
 *
 * Мир шагается ровно как в CLI (stepStage2 через tests/helpers/sim.ts), и
 * каждые intervalTicks = 10 тиков система «shares» сводит бота-инвестора
 * holding-1 с крупнейшим сторонним держателем компании по цене из
 * операционной прибыли компании. Метрика механики — число исполненных сделок
 * долей: сумма count агрегатов книги с причиной 'trade_buy' по счёту
 * acc-holding-1 (каждая сделка касается его ровно один раз).
 *
 * Пороги (спека share-market, §3.5):
 * - исполненных сделок не меньше 40;
 * - на каждом тике реестр долей без нарушений, сумма размещённых bp = 21100
 *   (та же база владения, что у stage2-corp) и totalMoney() === 0;
 * - одинаковый seed даёт одинаковый stage2StateHash, разный — разный.
 *
 * Наблюдение не мутирует мир, поэтому итоговый хеш воспроизводится от запуска
 * к запуску и заморожен ниже.
 */
import { describe, expect, it } from 'vitest';

import { totalMoney } from '../src/core/ledger';
import { ownershipStats, validateOwnership } from '../src/core/ownership';
import { stage2StateHash, type Stage2World } from '../src/core/stage2';
import { runStage2Scenario } from './helpers/sim';

/** Seed и длина прогона метрики живости. */
const LIVE_SEED = 42;
const TICKS = 1000;
/** Сумма всех размещённых bp: 9000 + 8100 + 4000 (как у stage2-corp). */
const EXPECTED_TOTAL_HELD_BP = 21_100;
/** Порог метрики: исполненных сделок долей не меньше 40. */
const MIN_EXECUTED_DEALS = 40;
/** Канонический хеш stage2-shares (seed 42, 1000 тиков) — заморожен после первого зелёного прогона. */
const EXPECTED_FINAL_HASH = 'f5c4cebb';

/** Счёт холдинга-инвестора: его касается каждая сделка рынка долей. */
const INVESTOR_ACCOUNT = 'acc-holding-1';

/** Исполненные сделки долей: сумма count агрегатов trade_buy по счёту инвестора. */
function executedDeals(world: Stage2World): number {
  let deals = 0;
  for (const aggregate of world.ledger.aggregates.values()) {
    if (aggregate.reason === 'trade_buy' && aggregate.accountId === INVESTOR_ACCOUNT) {
      deals += aggregate.count;
    }
  }
  return deals;
}

/**
 * Прогон stage2-shares: на каждом тике — инварианты реестра долей и книги.
 * Возвращает итоговый мир.
 */
function runShares(seed: number): Stage2World {
  return runStage2Scenario('stage2-shares', seed, TICKS, (world) => {
    expect(validateOwnership(world.ownership)).toEqual([]);
    expect(ownershipStats(world.ownership).totalHeldBp).toBe(EXPECTED_TOTAL_HELD_BP);
    expect(totalMoney(world.ledger)).toBe(0);
  });
}

describe('живость рынка долей (stage2-shares)', () => {
  it(
    'stage2-shares / seed 42 / 1000 тиков: сделки, инварианты и замороженный хеш',
    () => {
      const world = runShares(LIVE_SEED);

      // Метрика механики: рынок долей действительно сводит сделки.
      expect(executedDeals(world)).toBeGreaterThanOrEqual(MIN_EXECUTED_DEALS);

      // Канонический хеш прогона.
      expect(stage2StateHash(world)).toBe(EXPECTED_FINAL_HASH);
    },
    300_000,
  );

  it(
    'stage2-shares / seed 43: другой seed даёт другой хеш',
    () => {
      const world = runShares(43);

      expect(stage2StateHash(world)).not.toBe(EXPECTED_FINAL_HASH);
    },
    300_000,
  );
});
