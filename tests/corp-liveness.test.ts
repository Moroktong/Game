/**
 * Живость реестра долей: мир stage2-corp (seed 42, 1000 тиков).
 *
 * Мир шагается ровно как в CLI (stepStage2 через tests/helpers/sim.ts), а в
 * onTick каждые 10 тиков выполняется ровно одна сделка купли-продажи доли
 * через executeShareDeal: нечётная сделка — holding-1 покупает 100 bp mine-1
 * у smelter-1, чётная — smelter-1 выкупает те же 100 bp обратно. Деньги и
 * доли при этом ходят только вместе.
 *
 * Пороги (спека corp-ownership, §5.3):
 * - 100/100 плановых сделок исполнены, 0 отклонено;
 * - на каждом тике validateOwnership пуст, сумма размещённых bp = 21100 и
 *   свободный остаток по каждой компании постоянен;
 * - финальные метрики: companies = 3, heldEntries = 5, controlling = 1;
 * - одинаковый seed даёт одинаковый stage2StateHash, разный — разный.
 *
 * Наблюдение не мутирует мир сверх плановых сделок, поэтому итоговый хеш
 * воспроизводится от запуска к запуску и заморожен ниже.
 */
import { describe, expect, it } from 'vitest';

import {
  executeShareDeal,
  freeFloat,
  ownershipStats,
  totalHeld,
  validateOwnership,
  type Ownership,
  type ShareDeal,
} from '../src/core/ownership';
import { stage2StateHash, type Stage2World } from '../src/core/stage2';
import { runStage2Scenario } from './helpers/sim';

/** Seed и длина прогона метрики живости. */
const LIVE_SEED = 42;
const TICKS = 1000;
/** Сделка исполняется на каждом тике, кратном 10; номер сделки k = tick / 10. */
const DEAL_PERIOD = 10;
/** Размер сделки в базисных пунктах. */
const DEAL_BP = 100;
/** Полная цена сделки в сотых долях кредита. */
const DEAL_PRICE_CENTS = 50_000;
/** Сумма всех размещённых bp на всём прогоне: 9000 + 8100 + 4000. */
const EXPECTED_TOTAL_HELD_BP = 21_100;
/** Сколько плановых сделок приходится на 1000 тиков. */
const EXPECTED_DEALS = 100;
/** Канонический хеш stage2-corp (seed 42, 1000 тиков) — заморожен после первого зелёного прогона. */
const EXPECTED_FINAL_HASH = '9276d099';

/** Свободный остаток по компаниям: не меняется, потому что доли только переходят. */
const EXPECTED_FREE_FLOAT: ReadonlyArray<readonly [string, number]> = [
  ['mine-1', 1000],
  ['mine-2', 1900],
  ['factory-1', 6000],
];

/** Счётчики исполненных и отклонённых сделок прогона. */
interface DealTally {
  executed: number;
  rejected: number;
}

/** Сделка k: нечётная — покупка холдингом, чётная — выкуп плавильней. */
function dealFor(k: number): ShareDeal {
  const holdingBuys = k % 2 === 1;
  return {
    buyerHolder: holdingBuys ? 'holding-1' : 'smelter-1',
    sellerHolder: holdingBuys ? 'smelter-1' : 'holding-1',
    buyerAccount: holdingBuys ? 'acc-holding-1' : 'acc-smelter-1',
    sellerAccount: holdingBuys ? 'acc-smelter-1' : 'acc-holding-1',
    companyId: 'mine-1',
    bp: DEAL_BP,
    priceCents: DEAL_PRICE_CENTS,
  };
}

/**
 * Прогон stage2-corp: каждые 10 тиков — одна плановая сделка, на каждом тике —
 * проверки инвариантов реестра. Возвращает итоговый мир и счётчики сделок.
 */
function runCorp(seed: number): { world: Stage2World; tally: DealTally } {
  const tally: DealTally = { executed: 0, rejected: 0 };

  const world = runStage2Scenario('stage2-corp', seed, TICKS, (world, tick) => {
    if (tick > 0 && tick % DEAL_PERIOD === 0) {
      const deal = dealFor(tick / DEAL_PERIOD);
      if (executeShareDeal(world.ledger, world.ownership, deal)) tally.executed += 1;
      else tally.rejected += 1;
    }

    expect(validateOwnership(world.ownership)).toEqual([]);
    expect(ownershipStats(world.ownership).totalHeldBp).toBe(EXPECTED_TOTAL_HELD_BP);
    for (const [company, expected] of EXPECTED_FREE_FLOAT) {
      expect(freeFloat(world.ownership, company)).toBe(expected);
    }
  });

  return { world, tally };
}

/** Доли компании в читаемом виде: holder → bp (для диагностики в отчёте теста). */
function holdingsOf(ownership: Ownership, company: string): Record<string, number> {
  const result: Record<string, number> = {};
  for (const [holderId, byCompany] of ownership.holdings) {
    const bp = byCompany.get(company);
    if (bp !== undefined) result[holderId] = bp;
  }
  return result;
}

describe('живость реестра долей (stage2-corp)', () => {
  it(
    'stage2-corp / seed 42 / 1000 тиков: сделки, инварианты и замороженный хеш',
    () => {
      const { world, tally } = runCorp(LIVE_SEED);

      // Все плановые сделки прошли, ни одна не отклонена.
      expect(tally.executed).toBe(EXPECTED_DEALS);
      expect(tally.rejected).toBe(0);

      // Реестр вернулся к исходной раскладке: 50 покупок и 50 выкупов по 100 bp.
      expect(totalHeld(world.ownership, 'mine-1')).toBe(9000);
      expect(holdingsOf(world.ownership, 'mine-1')).toEqual({
        'holding-1': 4000,
        'smelter-1': 5000,
      });

      // Финальные метрики реестра.
      const stats = ownershipStats(world.ownership);
      expect(stats.companies).toBe(3);
      expect(stats.heldEntries).toBe(5);
      expect(stats.totalHeldBp).toBe(EXPECTED_TOTAL_HELD_BP);
      expect(stats.controlling).toBe(1);

      // Канонический хеш прогона.
      expect(stage2StateHash(world)).toBe(EXPECTED_FINAL_HASH);
    },
    300_000,
  );

  it(
    'тот же seed даёт тот же хеш, другой seed — другой',
    () => {
      const first = runCorp(LIVE_SEED);
      const second = runCorp(LIVE_SEED);
      const other = runCorp(LIVE_SEED + 1);

      expect(stage2StateHash(first.world)).toBe(stage2StateHash(second.world));
      expect(stage2StateHash(first.world)).not.toBe(stage2StateHash(other.world));
      expect(other.tally.executed).toBe(EXPECTED_DEALS);
      expect(other.tally.rejected).toBe(0);
    },
    300_000,
  );
});
