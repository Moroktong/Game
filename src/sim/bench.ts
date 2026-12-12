/**
 * Бенчмарк шага симуляции.
 *
 * Один прогон на прогрев (не учитывается), затем 5 замеров. Время меряется
 * только вокруг цикла тиков. Результат не попадает ни в тесты, ни в stateHash;
 * итог пишется в reports/bench.md (файл в .gitignore, как остальные отчёты).
 *
 * Запуск:
 *   npm run bench -- --seed 42 --ticks 1000 --enterprises 50
 *   npm run bench -- --seed 42 --ticks 1000 --scenario prototype-market
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';

import type { CoreScenario } from '../core/types';
import { createWorld, stateHash, step, type World } from '../core/world';
import {
  createStage2World,
  stage2StateHash,
  stepStage2,
  type Stage2Scenario,
  type Stage2World,
  type Stage2AccountConfig,
  type Stage2EnterpriseConfig,
} from '../core/stage2';
import { stepBots } from '../core/policy';
import {
  createPrototypeWorld,
  prototypeStateHash,
  stepPrototype,
  type PrototypeScenario,
} from '../prototype/market';

const REPORT_PATH = resolve('reports', 'bench.md');
const WARMUP_RUNS = 1;
const MEASURED_RUNS = 5;

interface BenchArgs {
  seed: number;
  ticks: number;
  scenario: string;
  enterprises: number;
}

const DEFAULTS: BenchArgs = { seed: 42, ticks: 1000, scenario: 'stage2', enterprises: 50 };

interface Simulation {
  world: World | Stage2World;
  step(): void;
  hash(): string;
  peakEnterprises: number;
}

interface RunResult {
  elapsedMs: number;
  postings: number;
  rejected: number;
  hash: string;
  peakEnterprises: number;
}

interface Stats {
  median: number;
  min: number;
  max: number;
}

function parseArgs(argv: string[]): BenchArgs {
  const args: BenchArgs = { ...DEFAULTS };

  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    const value = argv[index + 1];
    if (!key.startsWith('--')) {
      throw new Error(`Неизвестный аргумент: ${key}`);
    }
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`Аргумент ${key} требует значения`);
    }
    index += 1;

    switch (key) {
      case '--seed': {
        const seed = Number(value);
        if (!Number.isInteger(seed)) throw new Error(`--seed должен быть целым числом, получено "${value}"`);
        args.seed = seed;
        break;
      }
      case '--ticks': {
        const ticks = Number(value);
        if (!Number.isInteger(ticks) || ticks < 0) {
          throw new Error(`--ticks должен быть целым неотрицательным числом, получено "${value}"`);
        }
        args.ticks = ticks;
        break;
      }
      case '--scenario':
        args.scenario = value;
        break;
      case '--enterprises': {
        const enterprises = Number(value);
        if (!Number.isInteger(enterprises) || enterprises <= 0) {
          throw new Error(`--enterprises должен быть целым положительным числом, получено "${value}"`);
        }
        args.enterprises = enterprises;
        break;
      }
      default:
        throw new Error(`Неизвестный флаг: ${key}`);
    }
  }

  return args;
}

function loadScenario(name: string): unknown {
  const path = resolve('data/scenarios', `${name}.json`);
  const raw = readFileSync(path, 'utf8');
  return JSON.parse(raw) as unknown;
}

function isPrototypeScenario(value: unknown): value is PrototypeScenario {
  if (typeof value !== 'object' || value === null) return false;
  return Array.isArray((value as { markets?: unknown }).markets);
}

function isStage2Scenario(value: unknown): value is Stage2Scenario {
  if (typeof value !== 'object' || value === null) return false;
  return Array.isArray((value as { enterprises?: unknown }).enterprises);
}

function createSimulation(scenario: unknown, seed: number): Simulation {
  if (isStage2Scenario(scenario)) {
    const world = createStage2World(scenario, seed);
    return {
      world,
      step: () => {
        stepBots(world);
        stepStage2(world);
      },
      hash: () => stage2StateHash(world),
      peakEnterprises: world.enterprises.length,
    };
  }

  if (isPrototypeScenario(scenario)) {
    const world = createPrototypeWorld(scenario, seed);
    return {
      world,
      step: () => {
        stepPrototype(world);
      },
      hash: () => prototypeStateHash(world),
      peakEnterprises: 0,
    };
  }

  const world = createWorld(scenario as CoreScenario, seed);
  return {
    world,
    step: () => {
      step(world);
    },
    hash: () => stateHash(world),
    peakEnterprises: 0,
  };
}

/** Один прогон: замер только вокруг цикла тиков. */
function runOnce(scenario: unknown, args: BenchArgs): RunResult {
  const simulation = createSimulation(scenario, args.seed);
  const started = performance.now();
  for (let index = 0; index < args.ticks; index += 1) {
    simulation.step();
  }
  const elapsedMs = performance.now() - started;

  return {
    elapsedMs,
    postings: simulation.world.ledger.postings,
    rejected: simulation.world.ledger.rejectedPostings,
    hash: simulation.hash(),
    peakEnterprises: simulation.peakEnterprises,
  };
}

/** Медиана, минимум и максимум. Замеров всегда нечётное число (5). */
function statsOf(values: number[]): Stats {
  const sorted = [...values].sort((left, right) => left - right);
  return {
    median: sorted[Math.floor(sorted.length / 2)],
    min: sorted[0],
    max: sorted[sorted.length - 1],
  };
}

function ticksPerSecond(elapsedMs: number, ticks: number): number {
  if (elapsedMs <= 0) return 0;
  return ticks / (elapsedMs / 1000);
}

function msPerTick(elapsedMs: number, ticks: number): number {
  if (ticks <= 0) return 0;
  return elapsedMs / ticks;
}

interface CellTemplate {
  idPrefix: string;
  accountName: string;
  stock: Record<string, number>;
  solarPower: number;
  production: {
    id: string;
    inputs: Record<string, number>;
    outputs: Record<string, number>;
    powerPerTick: number;
  };
  limits: Record<string, number>;
}

/** Ячейка цепочки из эталона 3f: две шахты, плавильня, завод. */
const CELL_TEMPLATES: CellTemplate[] = [
  {
    idPrefix: 'mine-a',
    accountName: 'Счёт шахты-a',
    stock: { ore: 0, parts: 2, metal: 0 },
    solarPower: 2,
    production: { id: 'prod', inputs: { parts: 2 }, outputs: { ore: 10 }, powerPerTick: 2 },
    limits: { ore: 60, parts: 20 },
  },
  {
    idPrefix: 'mine-b',
    accountName: 'Счёт шахты-b',
    stock: { ore: 0, parts: 2, metal: 0 },
    solarPower: 2,
    production: { id: 'prod', inputs: { parts: 2 }, outputs: { ore: 10 }, powerPerTick: 2 },
    limits: { ore: 60, parts: 20 },
  },
  {
    idPrefix: 'smelter',
    accountName: 'Счёт плавильни',
    stock: { ore: 20, metal: 0, parts: 0 },
    solarPower: 3,
    production: { id: 'prod', inputs: { ore: 20 }, outputs: { metal: 10 }, powerPerTick: 3 },
    limits: { ore: 80, metal: 60 },
  },
  {
    idPrefix: 'factory',
    accountName: 'Счёт завода',
    stock: { metal: 10, ore: 0, parts: 0 },
    solarPower: 3,
    production: { id: 'prod', inputs: { metal: 10 }, outputs: { parts: 4 }, powerPerTick: 3 },
    limits: { metal: 60, parts: 40 },
  },
];

const SCENARIO_GOODS = [
  { id: 'ore', basePrice: 1000, adjustRateBp: 200, floor: 500, cap: 2000 },
  { id: 'metal', basePrice: 2000, adjustRateBp: 200, floor: 1000, cap: 4000 },
  { id: 'parts', basePrice: 5000, adjustRateBp: 200, floor: 2500, cap: 10000 },
];

/**
 * Генерирует сценарий этапа 2 для бенчмарка с заданным числом предприятий.
 * Повторяет ячейку из 4 предприятий (2 шахты, плавильня, завод) из эталона 3f.
 * Остаток добивается предприятиями-складами (солнечный источник мощности 0).
 * Генерация детерминированная: случайность не используется.
 */
export function buildBenchScenario(_seed: number, enterprises: number): Stage2Scenario {
  const cells = Math.floor(enterprises / 4);
  const remainder = enterprises - cells * 4;

  const accounts: Stage2AccountConfig[] = [];
  const enterpriseConfigs: Stage2EnterpriseConfig[] = [];

  for (let cellIndex = 0; cellIndex < cells; cellIndex += 1) {
    const cellNum = (cellIndex + 1).toString().padStart(4, '0');

    for (const tmpl of CELL_TEMPLATES) {
      const entId = `${tmpl.idPrefix}-${cellNum}`;
      const accId = `acc-${entId}`;

      accounts.push({
        id: accId,
        name: `${tmpl.accountName}-${cellNum}`,
        kind: 'player',
        balance: 10000000,
      });

      enterpriseConfigs.push({
        id: entId,
        accountId: accId,
        stock: { ...tmpl.stock },
        sources: [{ kind: 'solar', id: `sol-${entId}`, power: tmpl.solarPower }],
        modules: [
          {
            kind: 'production',
            id: `${tmpl.production.id}-${entId}`,
            inputs: { ...tmpl.production.inputs },
            outputs: { ...tmpl.production.outputs },
            powerPerTick: tmpl.production.powerPerTick,
          },
          { kind: 'storage', id: `store-${entId}`, limits: { ...tmpl.limits } },
        ],
      });
    }
  }

  for (let index = 0; index < remainder; index += 1) {
    const storeNum = (cells * 4 + index + 1).toString().padStart(4, '0');
    const entId = `store-${storeNum}`;
    const accId = `acc-${entId}`;

    accounts.push({
      id: accId,
      name: `Счёт склада-${storeNum}`,
      kind: 'player',
      balance: 1000000,
    });

    enterpriseConfigs.push({
      id: entId,
      accountId: accId,
      stock: { ore: 0, metal: 0, parts: 0 },
      sources: [{ kind: 'solar', id: `sol-${entId}`, power: 0 }],
      modules: [{ kind: 'storage', id: `store-${entId}`, limits: { ore: 100, metal: 100, parts: 100 } }],
    });
  }

  return {
    id: 'stage2-bench',
    name: 'Бенчмарк этапа 2',
    startEpochDay: 83966,
    hoursPerDay: 24,
    goods: SCENARIO_GOODS,
    accounts,
    enterprises: enterpriseConfigs,
  };
}

function buildReport(args: BenchArgs, last: RunResult, tps: Stats, mpt: Stats): string {
  const scenarioName = args.scenario === 'stage2' ? 'stage2-bench' : args.scenario;
  const lines = [
    '# Бенчмарк симуляции',
    '',
    `- Сценарий \`${scenarioName}\`, seed \`${args.seed}\`, тиков \`${args.ticks}\`, предприятий \`${args.enterprises}\`; прогрев: ${WARMUP_RUNS} прогон, замеров: ${MEASURED_RUNS}`,
    `- Пиковое число предприятий (peakEnterprises): ${last.peakEnterprises}`,
    `- Тиков/с: медиана ${tps.median.toFixed(0)}, минимум ${tps.min.toFixed(0)}, максимум ${tps.max.toFixed(0)}`,
    `- мс/тик: медиана ${mpt.median.toFixed(4)}, минимум ${mpt.min.toFixed(4)}, максимум ${mpt.max.toFixed(4)}`,
    `- Проводок: ${last.postings}, отклонено: ${last.rejected}`,
    `- stateHash: \`${last.hash}\``,
    '',
    '- Время меряется вокруг цикла тиков; результат не входит ни в тесты, ни в stateHash.',
  ];
  return `${lines.join('\n')}\n`;
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));

  let scenario: unknown;
  if (args.scenario === 'stage2') {
    scenario = buildBenchScenario(args.seed, args.enterprises);
  } else {
    scenario = loadScenario(args.scenario);
  }

  // Прогрев
  let warmupHash: string | undefined;
  for (let run = 0; run < WARMUP_RUNS; run += 1) {
    warmupHash = runOnce(scenario, args).hash;
  }

  const measured: RunResult[] = [];
  for (let run = 0; run < MEASURED_RUNS; run += 1) {
    measured.push(runOnce(scenario, args));
  }

  // Самопроверка детерминизма: все замеры и прогрев должны дать одинаковый stateHash
  const firstHash = measured[0].hash;
  for (const result of measured) {
    if (result.hash !== firstHash) {
      throw new Error('bench: stateHash не воспроизводим при одном seed');
    }
  }
  if (warmupHash !== undefined && warmupHash !== firstHash) {
    throw new Error('bench: stateHash не воспроизводим при одном seed');
  }

  const tps = statsOf(measured.map((result) => ticksPerSecond(result.elapsedMs, args.ticks)));
  const mpt = statsOf(measured.map((result) => msPerTick(result.elapsedMs, args.ticks)));
  const last = measured[measured.length - 1];

  const report = buildReport(args, last, tps, mpt);
  mkdirSync(resolve('reports'), { recursive: true });
  writeFileSync(REPORT_PATH, report, 'utf8');

  const label = args.scenario === 'stage2' ? 'stage2-bench' : args.scenario;
  console.log(`Сценарий: ${label}, seed ${args.seed}, тиков ${args.ticks}, предприятий ${args.enterprises}`);
  console.log(`Прогрев: ${WARMUP_RUNS} прогон (не учитывается), замеров: ${MEASURED_RUNS}`);
  console.log(
    `Тиков/с: медиана ${tps.median.toFixed(0)}, минимум ${tps.min.toFixed(0)}, максимум ${tps.max.toFixed(0)}`,
  );
  console.log(
    `мс/тик: медиана ${mpt.median.toFixed(4)}, минимум ${mpt.min.toFixed(4)}, максимум ${mpt.max.toFixed(4)}`,
  );
  console.log(`Пиковое число предприятий (peakEnterprises): ${last.peakEnterprises}`);
  console.log(`Проводок: ${last.postings}, отклонено: ${last.rejected}`);
  console.log(`stateHash: ${last.hash}`);
  console.log(`Отчёт: ${REPORT_PATH}`);
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
