/**
 * Headless-раннер: прогоняет мир без интерфейса и пишет отчёт в reports/.
 * Здесь можно трогать файловую систему и часы системы — это не ядро.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';

import { formatGameDate, gameDate } from '../core/calendar';
import type { Scenario } from '../core/types';
import { createWorld, run, stateHash, step, type World } from '../core/world';

interface CliArgs {
  seed: number;
  ticks: number;
  scenario: string;
}

interface Sample {
  tick: number;
  date: string;
  credits: number;
  avgPriceIndex: number;
  trades: number;
  hash: string;
}

const DEFAULTS: CliArgs = { seed: 1, ticks: 1000, scenario: 'base' };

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

function loadScenario(name: string): Scenario {
  const path = resolve('data/scenarios', `${name}.json`);
  const raw = readFileSync(path, 'utf8');
  return JSON.parse(raw) as Scenario;
}

function avgPriceIndex(world: World): number {
  const sum = world.markets.reduce((acc, market) => acc + market.price / market.basePrice, 0);
  return sum / world.markets.length;
}

function money(value: number): string {
  return value.toLocaleString('ru-RU', { maximumFractionDigits: 0 });
}

function num(value: number, digits = 2): string {
  return value.toLocaleString('ru-RU', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

function buildReport(world: World, args: CliArgs, samples: Sample[], elapsedMs: number): string {
  const scenario = world.scenario;
  const date = formatGameDate(gameDate(world.startEpochDay, world.tick, world.hoursPerDay));
  const days = Math.floor(world.tick / world.hoursPerDay);
  const lines: string[] = [];

  lines.push(`# Отчёт симуляции: ${scenario.name}`);
  lines.push('');
  lines.push(`- Сценарий: \`${scenario.id}\``);
  lines.push(`- Seed: \`${args.seed}\``);
  lines.push(`- Тиков (игровых часов): \`${args.ticks}\` (${days} игровых суток)`);
  lines.push(`- Время расчёта: ${elapsedMs.toFixed(0)} мс`);
  lines.push(`- Состояние: ${date}, тик ${world.tick}`);
  lines.push(`- stateHash: \`${stateHash(world)}\``);
  lines.push('');

  lines.push('## Итоги');
  lines.push('');
  lines.push('| Показатель | Значение |');
  lines.push('| --- | ---: |');
  lines.push(`| Кредиты игрока | ${money(world.credits)} |`);
  lines.push(`| Доход (накопленный) | ${money(world.ledger.revenue)} |`);
  lines.push(`| Содержание кораблей | ${money(world.ledger.upkeep)} |`);
  lines.push(`| Сделок кораблей | ${world.ledger.trades} |`);
  lines.push(`| Индекс цен (среднее price/base) | ${num(avgPriceIndex(world))} |`);
  lines.push('');

  lines.push('## Рынки');
  lines.push('');
  lines.push('| Рынок | Ресурс | Цена | База | Запас | Ёмкость | Продано | Дефицит |');
  lines.push('| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const market of world.markets) {
    lines.push(
      `| ${market.name} | ${market.resource} | ${num(market.price)} | ${num(market.basePrice)} | ` +
        `${money(market.stock)} | ${money(market.capacity)} | ${money(market.totalSold)} | ${money(market.totalUnmet)} |`,
    );
  }
  lines.push('');

  lines.push('## Корабли');
  lines.push('');
  lines.push('| Корабль | Ресурс | Режим | Груз | Кредиты | Прибыль | Сделок |');
  lines.push('| --- | --- | --- | ---: | ---: | ---: | ---: |');
  for (const ship of world.ships) {
    const mode = ship.mode === 'travel' ? `в пути (${ship.eta} ч)` : 'в порту';
    lines.push(
      `| ${ship.name} | ${ship.resource} | ${mode} | ${money(ship.cargo)}/${money(ship.capacity)} | ` +
        `${money(ship.credits)} | ${money(ship.profit)} | ${ship.trades} |`,
    );
  }
  lines.push('');

  lines.push('## Динамика');
  lines.push('');
  lines.push('| Тик | Дата | Кредиты | Индекс цен | Сделок | stateHash |');
  lines.push('| ---: | --- | ---: | ---: | ---: | --- |');
  for (const sample of samples) {
    lines.push(
      `| ${sample.tick} | ${sample.date} | ${money(sample.credits)} | ${num(sample.avgPriceIndex)} | ` +
        `${sample.trades} | \`${sample.hash}\` |`,
    );
  }
  lines.push('');

  return `${lines.join('\n')}`;
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const scenario = loadScenario(args.scenario);
  const world = createWorld(scenario, args.seed);

  const samplingStep = Math.max(1, Math.ceil(args.ticks / 10));
  const samples: Sample[] = [];

  const snapshot = (): void => {
    samples.push({
      tick: world.tick,
      date: formatGameDate(gameDate(world.startEpochDay, world.tick, world.hoursPerDay)),
      credits: world.credits,
      avgPriceIndex: avgPriceIndex(world),
      trades: world.ledger.trades,
      hash: stateHash(world),
    });
  };

  const startedAt = Date.now();
  snapshot();
  for (let index = 1; index <= args.ticks; index += 1) {
    step(world);
    if (index % samplingStep === 0 || index === args.ticks) {
      snapshot();
    }
  }
  const elapsedMs = Date.now() - startedAt;

  const report = buildReport(world, args, samples, elapsedMs);
  const reportPath = resolve('reports', `sim-${scenario.id}-seed${args.seed}-${args.ticks}.md`);
  mkdirSync(resolve('reports'), { recursive: true });
  writeFileSync(reportPath, report, 'utf8');

  const finalDate = formatGameDate(gameDate(world.startEpochDay, world.tick, world.hoursPerDay));
  console.log(`Сценарий: ${scenario.id}, seed ${args.seed}, тиков ${args.ticks}`);
  console.log(`Дата: ${finalDate}, кредиты: ${money(world.credits)}`);
  console.log(`stateHash: ${stateHash(world)}`);
  console.log(`Расчёт: ${elapsedMs.toFixed(0)} мс`);
  console.log(`Отчёт: ${reportPath}`);

  // run() и stateHash проверяются тестами, здесь дополнительно фиксируем эквивалентность.
  const control = run(createWorld(scenario, args.seed), args.ticks);
  console.log(`Контроль (run): stateHash ${stateHash(control)}`);
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
