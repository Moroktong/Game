/**
 * Бенчмарк шага симуляции.
 *
 * Один прогон на прогрев (не учитывается), затем 5 замеров. Время меряется
 * только вокруг цикла тиков. Результат не попадает ни в тесты, ни в stateHash;
 * итог пишется в reports/bench.md (файл в .gitignore, как остальные отчёты).
 *
 * Запуск:
 *   npm run bench -- --seed 42 --ticks 10000 --scenario prototype-market
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';

import type { CoreScenario } from '../core/types';
import { createWorld, stateHash, step, type World } from '../core/world';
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
}

const DEFAULTS: BenchArgs = { seed: 42, ticks: 10_000, scenario: 'prototype-market' };

interface Simulation {
  world: World;
  step(): void;
  hash(): string;
}

interface RunResult {
  elapsedMs: number;
  postings: number;
  rejected: number;
  hash: string;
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

function createSimulation(scenario: unknown, seed: number): Simulation {
  if (isPrototypeScenario(scenario)) {
    const world = createPrototypeWorld(scenario, seed);
    return {
      world,
      step: () => {
        stepPrototype(world);
      },
      hash: () => prototypeStateHash(world),
    };
  }

  const world = createWorld(scenario as CoreScenario, seed);
  return {
    world,
    step: () => {
      step(world);
    },
    hash: () => stateHash(world),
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

function buildReport(args: BenchArgs, last: RunResult, tps: Stats, mpt: Stats): string {
  const lines = [
    '# Бенчмарк симуляции',
    '',
    `- Сценарий \`${args.scenario}\`, seed \`${args.seed}\`, тиков \`${args.ticks}\`; ` +
      `прогрев: ${WARMUP_RUNS} прогон, замеров: ${MEASURED_RUNS}`,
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
  const scenario = loadScenario(args.scenario);

  for (let run = 0; run < WARMUP_RUNS; run += 1) {
    runOnce(scenario, args);
  }

  const measured: RunResult[] = [];
  for (let run = 0; run < MEASURED_RUNS; run += 1) {
    measured.push(runOnce(scenario, args));
  }

  const tps = statsOf(measured.map((result) => ticksPerSecond(result.elapsedMs, args.ticks)));
  const mpt = statsOf(measured.map((result) => msPerTick(result.elapsedMs, args.ticks)));
  const last = measured[measured.length - 1];

  const report = buildReport(args, last, tps, mpt);
  mkdirSync(resolve('reports'), { recursive: true });
  writeFileSync(REPORT_PATH, report, 'utf8');

  console.log(`Сценарий: ${args.scenario}, seed ${args.seed}, тиков ${args.ticks}`);
  console.log(`Прогрев: ${WARMUP_RUNS} прогон (не учитывается), замеров: ${MEASURED_RUNS}`);
  console.log(
    `Тиков/с: медиана ${tps.median.toFixed(0)}, минимум ${tps.min.toFixed(0)}, максимум ${tps.max.toFixed(0)}`,
  );
  console.log(
    `мс/тик: медиана ${mpt.median.toFixed(4)}, минимум ${mpt.min.toFixed(4)}, максимум ${mpt.max.toFixed(4)}`,
  );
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
