/**
 * North-star метрики живости stage2-live (спека 1c, §3.3).
 *
 * Один мир stage2-live (seed 42, 1000 тиков) шагается ровно как в CLI
 * (stepStage2; боты — система реестра №1) и сэмплируется после каждого тика только копиями:
 * цены, балансы и счётчик отказов. Наблюдение read-only — мир не мутируется,
 * поэтому stateHash не может измениться от сэмплирования.
 *
 * Пороги: S1–S4 — структурные инварианты, L1–L9 — пороги живости.
 * Все они проверяются в одном тесте; пороги живут в тесте и не входят в CI.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { DEFAULT_ISLAND } from '../src/core/islands';
import { hhi, marketActiveShareFromAggregates, maxGrowthRatio } from '../src/core/metrics';
import {
  createStage2World,
  stage2StateHash,
  stepStage2,
  type Stage2Scenario,
} from '../src/core/stage2';

/** Seed и длина прогона метрики живости §1 спеки 1c. */
const LIVE_SEED = 42;
const TICKS = 1000;
/** Прогрев: выборки L6–L8 берутся только с тиков t > WARMUP. */
const WARMUP = 100;
/** Льготный период S3: отказы проводок на тиках 1..50 допустимы. */
const REJECT_GRACE_TICKS = 50;
/** Канонический хеш stage2-live (seed 42, 1000 тиков) — как в CLI. */
const EXPECTED_FINAL_HASH = '8c8787ad';
/** Потолок цены товара parts из сценария, в сотых долях кредита. */
const EXPECTED_PARTS_CAP = 10000;
/** Доля потолка, у которой должна держаться цена parts (0.8 × cap = 8000). */
const PARTS_CAP_FRACTION = 0.8;

/** Снимок наблюдений после тика: только копии, без ссылок на состояние мира. */
interface TickSample {
  readonly tick: number;
  readonly prices: Map<string, number>;
  readonly balances: Map<string, number>;
  readonly rejectedPostings: number;
}

/** Сценарий stage2-live из файла: свежий разбор JSON на каждый вызов. */
function loadLiveScenario(): Stage2Scenario {
  // Рабочий каталог vitest — корень репозитория, как в tests/stage2-live.test.ts.
  return JSON.parse(
    readFileSync(resolve('data/scenarios/stage2-live.json'), 'utf8'),
  ) as Stage2Scenario;
}

/** Балансы перечисленных счетов из снимка; отсутствующий счёт — ноль. */
function valuesOf(balances: ReadonlyMap<string, number>, ids: readonly string[]): number[] {
  return ids.map((id) => balances.get(id) ?? 0);
}

describe('stage2-live: north-star метрики живости (спека 1c)', () => {
  it(
    'мир stage2-live (seed 42, 1000 тиков) держит инварианты S1–S4 и пороги живости L1–L9',
    () => {
      const world = createStage2World(loadLiveScenario(), LIVE_SEED);
      const ledger = world.ledger;

      // Вид счёта читается один раз до цикла: в снимках балансов только числа.
      const kinds = new Map<string, string>();
      for (const account of ledger.accounts.values()) {
        kinds.set(account.id, account.kind);
      }
      const allIds = [...kinds.keys()].sort();
      const nonMintIds = allIds.filter((id) => kinds.get(id) !== 'mint');
      const playerIds = allIds.filter((id) => kinds.get(id) === 'player');

      // Потолок parts читается из загруженного GoodConfig, а не из литерала.
      const partsGood = world.markets.get(DEFAULT_ISLAND)!.goods.get('parts');
      if (partsGood === undefined) {
        throw new Error('stage2-live: товар parts отсутствует в рынке сценария');
      }
      expect(partsGood.cap).toBe(EXPECTED_PARTS_CAP);
      const partsPriceLine = PARTS_CAP_FRACTION * partsGood.cap;

      const samples: TickSample[] = [];
      const rejectedDeltas: { readonly tick: number; readonly delta: number }[] = [];
      let previousRejected = ledger.rejectedPostings;

      for (let tick = 1; tick <= TICKS; tick += 1) {
        // Тот же порядок, что у CLI createSimulation для сценария этапа 2.
        stepStage2(world);

        // Только копии: сэмплирование не мутирует мир.
        const prices = new Map(world.markets.get(DEFAULT_ISLAND)!.prices);
        const balances = new Map(ledger.balances);
        const rejectedPostings = ledger.rejectedPostings;

        samples.push({ tick: world.tick, prices, balances, rejectedPostings });
        rejectedDeltas.push({ tick: world.tick, delta: rejectedPostings - previousRejected });
        previousRejected = rejectedPostings;
      }

      // S1: сумма балансов ВСЕХ счетов (целые сотые) ровно 0 на каждом сэмпле.
      const sumViolations: string[] = [];
      for (const sample of samples) {
        const sum = valuesOf(sample.balances, allIds).reduce((acc, value) => acc + value, 0);
        if (sum !== 0) sumViolations.push(`тик ${sample.tick}: сумма ${sum}`);
      }
      expect(sumViolations).toEqual([]);

      // S2: ни один не-mint счёт не уходит в минус.
      const negativeViolations: string[] = [];
      for (const sample of samples) {
        for (const id of nonMintIds) {
          const value = sample.balances.get(id) ?? 0;
          if (value < 0) negativeViolations.push(`тик ${sample.tick}: ${id} = ${value}`);
        }
      }
      expect(negativeViolations).toEqual([]);

      // S3: после льготных 50 тиков ни одной отклонённой проводки.
      const rejectedViolations = rejectedDeltas
        .filter((entry) => entry.tick > REJECT_GRACE_TICKS && entry.delta !== 0)
        .map((entry) => `тик ${entry.tick}: +${entry.delta} отказов`);
      expect(rejectedViolations).toEqual([]);

      // S4: канонический хеш — та же функция stage2StateHash, что печатает CLI.
      expect(stage2StateHash(world)).toBe(EXPECTED_FINAL_HASH);

      const warmupSample = samples.find((sample) => sample.tick === WARMUP);
      const finalSample = samples.find((sample) => sample.tick === TICKS);
      if (warmupSample === undefined || finalSample === undefined) {
        throw new Error('stage2-live: нет сэмпла конца прогрева или финального тика');
      }
      const postWarmup = samples.filter((sample) => sample.tick > WARMUP);

      // L1: рынок действительно торгует.
      expect(ledger.byReason.market_pay).toBeGreaterThanOrEqual(200);

      // L2: контракты действительно платят.
      expect(ledger.byReason.contract_pay).toBeGreaterThanOrEqual(50);

      // L3: хотя бы один контракт расторгнут.
      const terminatedCount = world.contracts.filter((contract) => contract.terminated).length;
      expect(terminatedCount).toBeGreaterThanOrEqual(1);

      // L4: стоки работают — налог, содержание, плата за энергию.
      expect(ledger.byReason.tax).toBeGreaterThanOrEqual(600);
      expect(ledger.byReason.upkeep).toBeGreaterThanOrEqual(25000);
      expect(ledger.byReason.energy_pay).toBeGreaterThanOrEqual(24500);

      // L5: рынок активен на >= 0.05 тиков отрезка [WARMUP, TICKS): рынок клирингуется
      // каждые 10 тиков, доля по тикам структурно 0.1; 0.05 — половина этой доли.
      expect(marketActiveShareFromAggregates(ledger, WARMUP, TICKS)).toBeGreaterThanOrEqual(0.05);

      // L6: цена parts держится не ниже 0.8 × cap не меньше половины
      // постпрогревочных тиков (t > WARMUP). Про ore и metal утверждений о движении цены НЕТ:
      // они клирингуются контрактами — рыночных сделок по ним нет, цена
      // статична (примечание §3.3 спеки 1c).
      const partsPrices = postWarmup.map((sample) => sample.prices.get('parts') ?? 0);
      const atOrAboveCapShare =
        partsPrices.filter((price) => price >= partsPriceLine).length / partsPrices.length;
      expect(atOrAboveCapShare).toBeGreaterThanOrEqual(0.5);

      // L7: концентрация балансов не выросла больше чем на четверть и хотя бы
      // раз строго падала между соседними постпрогревочными сэмплами.
      const hhiWarmupEnd = hhi(valuesOf(warmupSample.balances, nonMintIds));
      const hhiFinal = hhi(valuesOf(finalSample.balances, nonMintIds));
      expect(hhiFinal).toBeLessThanOrEqual(1.25 * hhiWarmupEnd);

      const postWarmupHhi = postWarmup.map((sample) =>
        hhi(valuesOf(sample.balances, nonMintIds)),
      );
      let strictDecreases = 0;
      for (let index = 1; index < postWarmupHhi.length; index += 1) {
        if (postWarmupHhi[index] < postWarmupHhi[index - 1]) strictDecreases += 1;
      }
      expect(strictDecreases).toBeGreaterThanOrEqual(1);

      // L8: ни один player-счёт не вырос в 10 раз за постпрогревочное окно
      // (treasury — чистый аккумулятор стоков, market — инфраструктура; спека rev. 3).
      expect(
        maxGrowthRatio(
          valuesOf(warmupSample.balances, playerIds),
          valuesOf(finalSample.balances, playerIds),
        ),
      ).toBeLessThan(10);

      // L9: контракты не вымирают — активных на финальном тике >= 45.
      const activeCount = world.contracts.filter((contract) => !contract.terminated).length;
      expect(activeCount).toBeGreaterThanOrEqual(45);
    },
    300_000,
  );
});
