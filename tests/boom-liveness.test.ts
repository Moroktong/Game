/**
 * Живость бума и краха фронтира: сценарий stage2-boom (seed 42 и 43, 1000 тиков).
 *
 * Сценарий — один остров fringe (kind frontier) без маршрутов: три добытчика
 * с общим месторождением руды и один покупатель с политикой buyUpTo 2000.
 * Цикл возникает сам, без отдельного механизма (MECHANICS "## Frontier
 * boom/bust (GEO-15)"): сначала покупатель выбирает лимит и цена растёт к
 * потолку 2000 (бум); затем спрос насыщен, предложение остаётся, и цена падает
 * до пола 500 (крах); склады добытчиков забиты до 300 (замороженный запас),
 * производство простаивает по hasRoom, накопленная добыча месторождения и
 * балансы добытчиков выходят на плато.
 *
 * Наблюдение только читает мир; итоговый хеш заморожен ниже
 * (EXPECTED_HASH_SEED_42). Пороги (спека geo-boom, §1): G1 максимум цены >= 1900;
 * G2 финальная цена === 500 (пол); G3 суммарный нераспроданный запас >= 600;
 * G4 накопленная добыча(t=1000) === накопленная добыча(t=500); G5 финальная
 * отдача === floorYield < initialYield; G6 баланс каждого добытчика >= 100000
 * и баланс(t=1000) === баланс(t=500). Плюс насыщение покупателя: его запас
 * === 2000.
 */
import { describe, expect, it } from 'vitest';

import { depositYield } from '../src/core/deposits';
import { stockOf, type Enterprise } from '../src/core/enterprise';
import { balance } from '../src/core/ledger';
import { stage2StateHash, type Stage2World } from '../src/core/stage2';
import { runStage2Scenario } from './helpers/sim';

/** Seed и длина прогона метрики живости. */
const LIVE_SEED = 42;
const TICKS = 1000;
/** Тик середины прогона: с него балансы и накопленная добыча уже на плато. */
const HALF_TICKS = 500;
/** Единственный остров сценария и единственный товар. */
const ISLAND = 'fringe';
const GOOD = 'ore';
/** Счета и предприятия трёх добытчиков (общее месторождение). */
const EXTRACTOR_ACCOUNTS = [
  'fringe:acc-extractor-1',
  'fringe:acc-extractor-2',
  'fringe:acc-extractor-3',
] as const;
const EXTRACTOR_ENTERPRISES = [
  'fringe:extractor-1',
  'fringe:extractor-2',
  'fringe:extractor-3',
] as const;
/** Предприятие-покупатель фронтира. */
const BUYER_ENTERPRISE = 'fringe:buyer';
/** G1: минимальный наблюдённый максимум цены (потолок сценария — 2000). */
const MIN_PEAK_PRICE = 1900;
/** G2: пол цены товара в сценарии. */
const PRICE_FLOOR = 500;
/** G3: минимальный суммарный нераспроданный запас трёх добытчиков. */
const MIN_STRANDED_STOCK = 600;
/** G6: минимальный баланс каждого добытчика. */
const MIN_EXTRACTOR_BALANCE = 100_000;
/** Насыщение покупателя: его запас на buyUpTo. */
const BUYER_FULL_STOCK = 2000;
/** Канонический хеш stage2-boom (seed 42, 1000 тиков). */
const EXPECTED_HASH_SEED_42 = '6a6dab5c';
/** Канонический хеш stage2-boom (seed 43, 1000 тиков). */
const EXPECTED_HASH_SEED_43 = '209307ea';

/** Цена товара на рынке острова; падать, если рынка или товара нет. */
function priceOn(world: Stage2World, island: string, good: string): number {
  const market = world.markets.get(island);
  if (market === undefined) throw new Error(`нет рынка острова "${island}"`);
  const price = market.prices.get(good);
  if (price === undefined) throw new Error(`нет цены "${good}" на острове "${island}"`);
  return price;
}

/** Предприятие мира по id; падать, если его нет. */
function enterpriseOf(world: Stage2World, id: string): Enterprise {
  const enterprise = world.enterprises.find((item) => item.id === id);
  if (enterprise === undefined) throw new Error(`нет предприятия "${id}"`);
  return enterprise;
}

/** Прогон stage2-boom на seed/ticks ровно как в CLI. */
function runBoom(seed: number): Stage2World {
  return runStage2Scenario('stage2-boom', seed, TICKS);
}

describe('живость бума и краха фронтира (stage2-boom)', () => {
  it(
    'stage2-boom / seed 42 / 1000 тиков: бум, крах до пола, забитые склады, плато балансов',
    () => {
      // Сэмплы по тикам: максимум цены и срезы на t=500 и t=1000.
      let peakPrice = 0;
      let cumulativeAtHalf = -1;
      let extractorBalancesAtHalf: number[] = [];
      const world = runStage2Scenario('stage2-boom', LIVE_SEED, TICKS, (sampled, tick) => {
        const price = priceOn(sampled, ISLAND, GOOD);
        if (price > peakPrice) peakPrice = price;
        if (tick === HALF_TICKS) {
          const deposit = sampled.deposits.find(
            (item) => item.island === ISLAND && item.good === GOOD,
          );
          cumulativeAtHalf = deposit?.cumulative ?? -1;
          extractorBalancesAtHalf = EXTRACTOR_ACCOUNTS.map((account) =>
            balance(sampled.ledger, account),
          );
        }
      });

      const deposit = world.deposits.find(
        (item) => item.island === ISLAND && item.good === GOOD,
      );
      expect(deposit).toBeDefined();
      if (deposit === undefined) return;

      const finalPrice = priceOn(world, ISLAND, GOOD);
      const extractors = EXTRACTOR_ENTERPRISES.map((id) => enterpriseOf(world, id));
      const buyer = enterpriseOf(world, BUYER_ENTERPRISE);

      // G1: бум — цена поднималась к потолку 2000.
      expect(peakPrice).toBeGreaterThanOrEqual(MIN_PEAK_PRICE);
      expect(peakPrice).toBeLessThanOrEqual(2000);

      // G2: крах — финальная цена на полу 500.
      expect(finalPrice).toBe(PRICE_FLOOR);

      // G3: замороженный запас — три полных склада по 300.
      const strandedStock = extractors.reduce((sum, item) => sum + stockOf(item, GOOD), 0);
      expect(strandedStock).toBeGreaterThanOrEqual(MIN_STRANDED_STOCK);

      // G4: производство встало — накопленная добыча не растёт после t=500.
      expect(cumulativeAtHalf).toBeGreaterThanOrEqual(0);
      expect(deposit.cumulative).toBe(cumulativeAtHalf);

      // G5: отдача месторождения на полу и пол ниже начальной отдачи.
      expect(depositYield(deposit)).toBe(deposit.floorYield);
      expect(depositYield(deposit)).toBeLessThan(deposit.initialYield);

      // G6: добытчики заработали на буме и вышли на плато.
      const extractorBalancesFinal = EXTRACTOR_ACCOUNTS.map((account) =>
        balance(world.ledger, account),
      );
      expect(extractorBalancesAtHalf).toHaveLength(EXTRACTOR_ACCOUNTS.length);
      for (let index = 0; index < EXTRACTOR_ACCOUNTS.length; index += 1) {
        expect(extractorBalancesFinal[index]).toBeGreaterThanOrEqual(MIN_EXTRACTOR_BALANCE);
        expect(extractorBalancesFinal[index]).toBe(extractorBalancesAtHalf[index]);
      }

      // Насыщение покупателя: спрос выбран до buyUpTo.
      expect(stockOf(buyer, GOOD)).toBe(BUYER_FULL_STOCK);

      expect(stage2StateHash(world)).toBe(EXPECTED_HASH_SEED_42);
    },
    300_000,
  );

  it(
    'stage2-boom / seed 43 / 1000 тиков: замороженный хеш',
    () => {
      const world = runBoom(LIVE_SEED + 1);
      expect(stage2StateHash(world)).toBe(EXPECTED_HASH_SEED_43);
    },
    300_000,
  );

  it(
    'тот же seed даёт тот же хеш, другой seed — другой',
    () => {
      const first = runBoom(LIVE_SEED);
      const second = runBoom(LIVE_SEED);
      const other = runBoom(LIVE_SEED + 1);

      expect(stage2StateHash(first)).toBe(stage2StateHash(second));
      expect(stage2StateHash(first)).not.toBe(stage2StateHash(other));
    },
    300_000,
  );
});
