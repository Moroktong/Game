/**
 * Headless-раннер: прогоняет мир без интерфейса и пишет отчёт в reports/latest.md.
 * Здесь можно трогать файловую систему и часы системы — это не ядро.
 * Деньги отчёт читает из книги проводок, а не из отдельных счётчиков.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';

import { formatGameDate, gameDate } from '../core/calendar';
import {
  balance,
  checkInvariant,
  MINT_ACCOUNT_ID,
  POSTING_REASONS,
  totalMoney,
  type Ledger,
} from '../core/ledger';
import type { CoreScenario } from '../core/types';
import { createWorld, stateHash, step, type World } from '../core/world';
import {
  createStage2World,
  stage2StateHash,
  stepStage2,
  type Stage2Scenario,
} from '../core/stage2';
import { stepBots } from '../core/policy';
import {
  createPrototypeWorld,
  PLAYER_ACCOUNT_ID,
  prototypeStateHash,
  TREASURY_ACCOUNT_ID,
  stepPrototype,
  type PrototypeScenario,
} from '../prototype/market';

interface CliArgs {
  seed: number;
  ticks: number;
  scenario: string;
}

const DEFAULTS: CliArgs = { seed: 1, ticks: 1000, scenario: 'base' };

const REPORT_PATH = resolve('reports', 'latest.md');

interface Simulation {
  world: World;
  step(): void;
  hash(): string;
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = { ...DEFAULTS };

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

const SCENARIO_DIR = resolve('data/scenarios');
const SCENARIO_SUFFIX = '.json';

/** Имена доступных сценариев: файлы *.json из каталога, по возрастанию. */
function availableScenarios(dir: string): string[] {
  return readdirSync(dir)
    .filter((entry) => entry.endsWith(SCENARIO_SUFFIX))
    .map((entry) => entry.slice(0, -SCENARIO_SUFFIX.length))
    .sort();
}

function loadScenario(name: string): unknown {
  const path = resolve(SCENARIO_DIR, `${name}${SCENARIO_SUFFIX}`);
  if (!existsSync(path)) {
    const names = availableScenarios(SCENARIO_DIR);
    throw new Error(`Scenario not found: ${name}\nAvailable scenarios: ${names.join(', ')}`);
  }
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

/** Баланс счёта в сотых; счёта может не быть (например, в сценарии без счетов). */
function accountBalance(ledger: Ledger, id: string): number {
  return ledger.accounts.has(id) ? balance(ledger, id) : 0;
}

function marketsBalance(ledger: Ledger): number {
  let sum = 0;
  for (const account of ledger.accounts.values()) {
    if (account.kind === 'market') sum += balance(ledger, account.id);
  }
  return sum;
}

/** Сотые доли кредита -> "1 234.56". */
function credits(cents: number): string {
  return (cents / 100).toLocaleString('ru-RU', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function buildReport(args: CliArgs, simulation: Simulation, firstBrokenTick: number | null): string {
  const world = simulation.world;
  const ledger = world.ledger;
  const date = formatGameDate(gameDate(world.startEpochDay, world.tick, world.hoursPerDay));
  const emitted = 0 - accountBalance(ledger, MINT_ACCOUNT_ID);
  const total = totalMoney(ledger);

  const lines: string[] = [];
  lines.push(`# Отчёт симуляции: ${world.scenario.name}`);
  lines.push('');
  lines.push(
    `- Сценарий \`${world.scenario.id}\`, seed \`${args.seed}\`, тиков \`${args.ticks}\`; ` +
      `состояние: ${date}, тик ${world.tick}`,
  );
  lines.push(`- Выпущено денег: ${credits(emitted)} кр (${emitted} сотых)`);
  lines.push(`- Сумма всех балансов: ${credits(total)} кр (${total} сотых)`);
  lines.push(
    `- Балансы: player ${credits(accountBalance(ledger, PLAYER_ACCOUNT_ID))} кр, ` +
      `treasury ${credits(accountBalance(ledger, TREASURY_ACCOUNT_ID))} кр, ` +
      `все market ${credits(marketsBalance(ledger))} кр`,
  );
  lines.push(`- Проводок: ${ledger.postings}, отклонено: ${ledger.rejectedPostings}`);
  lines.push('');
  lines.push('| Причина | Проводок |');
  lines.push('| --- | ---: |');
  for (const reason of POSTING_REASONS) {
    lines.push(`| ${reason} | ${ledger.byReason[reason]} |`);
  }
  lines.push('');
  lines.push(`- Нарушение инварианта: ${firstBrokenTick === null ? 'нет' : `тик ${firstBrokenTick}`}`);
  return `${lines.join('\n')}\n`;
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const scenario = loadScenario(args.scenario);
  const simulation = createSimulation(scenario, args.seed);
  const world = simulation.world;

  let firstBrokenTick: number | null = null;
  for (let index = 0; index < args.ticks; index += 1) {
    simulation.step();
    if (!checkInvariant(world.ledger)) {
      firstBrokenTick = world.tick;
      break;
    }
  }

  const report = buildReport(args, simulation, firstBrokenTick);
  mkdirSync(resolve('reports'), { recursive: true });
  writeFileSync(REPORT_PATH, report, 'utf8');

  const ledger = world.ledger;
  const date = formatGameDate(gameDate(world.startEpochDay, world.tick, world.hoursPerDay));
  const emitted = 0 - accountBalance(ledger, MINT_ACCOUNT_ID);
  console.log(`Сценарий: ${world.scenario.id}, seed ${args.seed}, тиков ${args.ticks}`);
  console.log(`Состояние: ${date}, тик ${world.tick}`);
  console.log(`Выпущено: ${credits(emitted)} кр, сумма балансов: ${credits(totalMoney(ledger))} кр`);
  console.log(`Проводок: ${ledger.postings}, отклонено: ${ledger.rejectedPostings}`);
  console.log(`stateHash: ${simulation.hash()}`);
  console.log(`Инвариант: ${firstBrokenTick === null ? 'ok' : `нарушен на тике ${firstBrokenTick}`}`);
  console.log(`Отчёт: ${REPORT_PATH}`);

  if (firstBrokenTick !== null) {
    process.exitCode = 1;
  }
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
