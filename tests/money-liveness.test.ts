/**
 * Живость денег островов: сценарий stage2-money (seed 42 и 43, 1000 тиков).
 *
 * Мир шагается ровно как в CLI (stepStage2 через tests/helpers/sim.ts). В
 * сценарии два острова — core (ядро) и fringe (фронтир), один маршрут на 15
 * тиков; между ними один контракт: экспортёр фронтира везёт 10 ore за тик
 * импортёру ядра за 10 000 сотых. Деньги ядра (500 000) утекают на фронтир
 * платежами contract_pay, пока счёт импортёра не обнулится; дальше контракт
 * расторгается по трём пропускам (MKT-03). Остров-дефицит остаётся без денег:
 * покупателей на ядре нет, предложение местного продавца давит цену до пола;
 * на фронтире денег вдоволь, спрос localbuyer поднимает цену до потолка —
 * клин цен растёт до cap − floor (GEO-22).
 *
 * Наблюдение только читает мир; итоговый хеш воспроизводится от запуска к
 * запуску и заморожен ниже (EXPECTED_HASH_SEED_42 / EXPECTED_HASH_SEED_43).
 *
 * Пороги (спека geo-money, §3.4):
 * - G1 осушение: деньги острова core на финале <= 100 000 (было 500 000);
 * - G2 дефляция дефицитного острова: цена ore на core === 500 (пол);
 * - G3 инфляция профицитного острова: цена ore на fringe === 2000 (потолок);
 * - G4 клин: wedge(ore, тик 1) <= 100 и wedge(ore, финал) === 1500;
 * - G5 сохранение: сумма islandMoneyStocks одинакова на каждом тике;
 * - G6 импортёр осушен до нуля: его баланс на финале === 0;
 * - G7 торговля после расторжения: запас localbuyer на финале > 1000.
 */
import { describe, expect, it } from 'vitest';

import { stockOf, type Enterprise } from '../src/core/enterprise';
import { balance } from '../src/core/ledger';
import { islandMoneyStocks, islandPriceWedge } from '../src/core/metrics';
import { stage2StateHash, type Stage2World } from '../src/core/stage2';
import { runStage2Scenario } from './helpers/sim';

/** Seed и длина прогона метрики живости. */
const LIVE_SEED = 42;
const TICKS = 1000;
/** Острова сценария: дефицитное ядро и профицитный фронтир. */
const DEFICIT_ISLAND = 'core';
const SURPLUS_ISLAND = 'fringe';
/** Единственный товар сценария и его границы цены. */
const GOOD = 'ore';
const PRICE_FLOOR = 500;
const PRICE_CAP = 2000;
/** G1: максимум денег дефицитного острова на финале (было 500 000). */
const MAX_DEFICIT_MONEY_FINAL = 100_000;
/** G4: клин на первом тике и его финальная величина cap − floor. */
const MAX_WEDGE_EARLY = 100;
const EXPECTED_WEDGE_FINAL = PRICE_CAP - PRICE_FLOOR;
/** Счёт импортёра ядра и предприятие-покупатель фронтира. */
const IMPORTER_ACCOUNT = 'core:importer';
const LOCALBUYER_ENTERPRISE = 'fringe:localbuyer';
/** G7: минимальный запас localbuyer на финале (торговля после расторжения). */
const MIN_LOCALBUYER_STOCK = 1000;
/** Канонический хеш stage2-money (seed 42, 1000 тиков). */
const EXPECTED_HASH_SEED_42 = '1ae69e00';
/** Канонический хеш stage2-money (seed 43, 1000 тиков). */
const EXPECTED_HASH_SEED_43 = '76f58e7a';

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

/** Прогон stage2-money на seed/ticks ровно как в CLI. */
function runMoney(seed: number): Stage2World {
  return runStage2Scenario('stage2-money', seed, TICKS);
}

describe('живость денег островов (stage2-money)', () => {
  it(
    'stage2-money / seed 42 / 1000 тиков: осушение ядра, клин цен до cap − floor и замороженный хеш',
    () => {
      // Сэмплы по тикам: сумма по островам и клин на первом тике.
      const totals: number[] = [];
      let wedgeAtFirstTick = -1;
      const world = runStage2Scenario('stage2-money', LIVE_SEED, TICKS, (sampled, tick) => {
        const stocks = islandMoneyStocks(sampled.ledger.balances);
        let total = 0;
        for (const value of stocks.values()) total += value;
        totals.push(total);

        if (tick === 1) {
          wedgeAtFirstTick = islandPriceWedge(sampled.markets).get(GOOD) ?? -1;
        }
      });

      const finalStocks = islandMoneyStocks(world.ledger.balances);
      const localbuyer = enterpriseOf(world, LOCALBUYER_ENTERPRISE);

      // G1: дефицитный остров осушен — денег на ядре почти не осталось.
      expect(finalStocks.get(DEFICIT_ISLAND) ?? 0).toBeLessThanOrEqual(MAX_DEFICIT_MONEY_FINAL);

      // G2: цена на дефицитном острове упала до пола.
      expect(priceOn(world, DEFICIT_ISLAND, GOOD)).toBe(PRICE_FLOOR);

      // G3: цена на профицитном острове поднялась до потолка.
      expect(priceOn(world, SURPLUS_ISLAND, GOOD)).toBe(PRICE_CAP);

      // G4: клин вырос с почти нуля до cap − floor.
      expect(wedgeAtFirstTick).toBeGreaterThanOrEqual(0);
      expect(wedgeAtFirstTick).toBeLessThanOrEqual(MAX_WEDGE_EARLY);
      expect(islandPriceWedge(world.markets).get(GOOD)).toBe(EXPECTED_WEDGE_FINAL);

      // G5: сумма по островам (полное разбиение книги) одна и та же на каждом тике.
      expect(totals).toHaveLength(TICKS);
      expect(new Set(totals).size).toBe(1);
      expect(totals[0]).toBe(0);

      // G6: импортёр осушен ровно до нуля.
      expect(balance(world.ledger, IMPORTER_ACCOUNT)).toBe(0);

      // G7: после расторжения контракта экспортёр торгует на своём острове.
      expect(stockOf(localbuyer, GOOD)).toBeGreaterThan(MIN_LOCALBUYER_STOCK);

      // Канонический хеш прогона.
      expect(stage2StateHash(world)).toBe(EXPECTED_HASH_SEED_42);
    },
    300_000,
  );

  it(
    'stage2-money / seed 43 / 1000 тиков: другой seed — другой замороженный хеш',
    () => {
      const world42 = runMoney(LIVE_SEED);
      const world43 = runMoney(LIVE_SEED + 1);

      expect(stage2StateHash(world42)).toBe(EXPECTED_HASH_SEED_42);
      expect(stage2StateHash(world43)).toBe(EXPECTED_HASH_SEED_43);
      expect(stage2StateHash(world43)).not.toBe(stage2StateHash(world42));
    },
    300_000,
  );

  it(
    'тот же seed даёт тот же хеш',
    () => {
      const first = runMoney(LIVE_SEED);
      const second = runMoney(LIVE_SEED);

      expect(stage2StateHash(first)).toBe(stage2StateHash(second));
      expect(stage2StateHash(first)).toBe(EXPECTED_HASH_SEED_42);
    },
    300_000,
  );
});
