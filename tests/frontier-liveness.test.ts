/**
 * Живость фронтира: сценарий stage2-frontier (seed 42 и 43, 1000 тиков).
 *
 * Сценарий — два острова: ядро core (шахта, покупатель, склад) и фронтир
 * fringe (добытчик с месторождением руды). На фронтире нет местного спроса:
 * добытчик продаёт руду только на своём рынке, а покупателя там нет, поэтому
 * цена руды на фронтире падает до пола, пока на ядре она растёт. Деньги на
 * фронтир приходят контрактом поставки core:stock — fringe:extractor.
 *
 * Наблюдение только читает мир; итоговые хеши заморожены ниже
 * (EXPECTED_HASH_SEED_42 / EXPECTED_HASH_SEED_43). Пороги (спека geo-frontier,
 * §7): накопленная добыча >= 1500; отдача за тик упала до пола и пол меньше
 * начальной отдачи; цена руды на фронтире строго ниже цены на ядре с разрывом
 * >= 1; баланс добытчика >= 1000 сотых.
 */
import { describe, expect, it } from 'vitest';

import { depositYield } from '../src/core/deposits';
import { balance } from '../src/core/ledger';
import { stage2StateHash, type Stage2World } from '../src/core/stage2';
import { runStage2Scenario } from './helpers/sim';

/** Seed и длина прогона метрики живости. */
const LIVE_SEED = 42;
const TICKS = 1000;
/** Общий товар обоих островов и товар месторождения. */
const SHARED_GOOD = 'ore';
/** Счёт добытчика фронтира: на него приходят платежи по контракту. */
const EXTRACTOR_ACCOUNT = 'fringe:acc-extractor';
/** Минимальная накопленная добыча месторождения за прогон. */
const MIN_CUMULATIVE = 1500;
/** Минимальный разрыв финальных цен: цена фронтира ниже цены ядра. */
const MIN_PRICE_DIVERGENCE = 1;
/** Минимальный баланс добытчика: деньги пришли на фронтир контрактом. */
const MIN_EXTRACTOR_BALANCE = 1000;
/** Канонический хеш stage2-frontier (seed 42, 1000 тиков). */
const EXPECTED_HASH_SEED_42 = 'a5ee7979';
/** Канонический хеш stage2-frontier (seed 43, 1000 тиков). */
const EXPECTED_HASH_SEED_43 = '57686967';

/** Финальная цена товара на рынке острова; падать, если рынка или товара нет. */
function priceOn(world: Stage2World, island: string, good: string): number {
  const market = world.markets.get(island);
  if (market === undefined) throw new Error(`нет рынка острова "${island}"`);
  const price = market.prices.get(good);
  if (price === undefined) throw new Error(`нет цены "${good}" на острове "${island}"`);
  return price;
}

/** Прогон stage2-frontier на seed/ticks ровно как в CLI. */
function runFrontier(seed: number): Stage2World {
  return runStage2Scenario('stage2-frontier', seed, TICKS);
}

describe('живость фронтира (stage2-frontier)', () => {
  it(
    'stage2-frontier / seed 42 / 1000 тиков: добыча, отдача до пола, цены и деньги на фронтире',
    () => {
      const world = runFrontier(LIVE_SEED);

      const deposit = world.deposits.find(
        (item) => item.island === 'fringe' && item.good === SHARED_GOOD,
      );
      expect(deposit).toBeDefined();
      if (deposit === undefined) return;

      expect(deposit.cumulative).toBeGreaterThanOrEqual(MIN_CUMULATIVE);
      expect(depositYield(deposit)).toBe(deposit.floorYield);
      expect(depositYield(deposit)).toBeLessThan(deposit.initialYield);

      const corePrice = priceOn(world, 'core', SHARED_GOOD);
      const fringePrice = priceOn(world, 'fringe', SHARED_GOOD);
      expect(fringePrice).toBeLessThan(corePrice);
      expect(corePrice - fringePrice).toBeGreaterThanOrEqual(MIN_PRICE_DIVERGENCE);

      expect(balance(world.ledger, EXTRACTOR_ACCOUNT)).toBeGreaterThanOrEqual(MIN_EXTRACTOR_BALANCE);

      expect(stage2StateHash(world)).toBe(EXPECTED_HASH_SEED_42);
    },
    300_000,
  );

  it(
    'stage2-frontier / seed 43 / 1000 тиков: замороженный хеш',
    () => {
      const world = runFrontier(LIVE_SEED + 1);
      expect(stage2StateHash(world)).toBe(EXPECTED_HASH_SEED_43);
    },
    300_000,
  );

  it(
    'тот же seed даёт тот же хеш, другой seed — другой',
    () => {
      const first = runFrontier(LIVE_SEED);
      const second = runFrontier(LIVE_SEED);
      const other = runFrontier(LIVE_SEED + 1);

      expect(stage2StateHash(first)).toBe(stage2StateHash(second));
      expect(stage2StateHash(first)).not.toBe(stage2StateHash(other));
    },
    300_000,
  );
});
