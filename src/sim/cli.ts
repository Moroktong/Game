/**
 * Headless-раннер: прогоняет мир без интерфейса и пишет отчёт в reports/latest.md.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';

import { formatGameDate, gameDate } from '../core/calendar';
import { balance, checkInvariant, MINT_ACCOUNT_ID, POSTING_REASONS, totalMoney, type Ledger } from '../core/ledger';
import type { CoreScenario } from '../core/types';
import { createWorld, stateHash, step, type World } from '../core/world';
import { createStage2World, stage2StateHash, stepStage2, type Stage2Scenario } from '../core/stage2';
import { stepBots } from '../core/policy';
import { createPrototypeWorld, PLAYER_ACCOUNT_ID, prototypeStateHash, TREASURY_ACCOUNT_ID, stepPrototype, type PrototypeScenario } from '../prototype/market';

interface CliArgs { seed: number; ticks: number; scenario: string; }
const DEFAULTS: CliArgs = { seed: 1, ticks: 1000, scenario: 'base' };
const REPORT_PATH = resolve('reports', 'latest.md');

interface Simulation { world: World; step(): void; hash(): string; }

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = { ...DEFAULTS };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i]; const value = argv[i + 1];
    if (!key.startsWith('--')) throw new Error(`Unknown arg: ${key}`);
    if (value === undefined || value.startsWith('--')) throw new Error(`Arg ${key} needs value`);
    i += 1;
    switch (key) {
      case '--seed': { const s = Number(value); if (!Number.isInteger(s)) throw new Error(`--seed int, got ${value}`); args.seed = s; break; }
      case '--ticks': { const t = Number(value); if (!Number.isInteger(t) || t < 0) throw new Error(`--ticks >=0, got ${value}`); args.ticks = t; break; }
      case '--scenario': args.scenario = value; break;
      default: throw new Error(`Unknown flag: ${key}`);
    }
  }
  return args;
}

function loadScenario(name: string): unknown {
  const raw = readFileSync(resolve('data/scenarios', `${name}.json`), 'utf8');
  return JSON.parse(raw);
}

function isPrototypeScenario(v: unknown): v is PrototypeScenario {
  return typeof v === 'object' && v !== null && Array.isArray((v as any).markets);
}
function isStage2Scenario(v: unknown): v is Stage2Scenario {
  return typeof v === 'object' && v !== null && Array.isArray((v as any).enterprises);
}

function createSimulation(scenario: unknown, seed: number): Simulation {
  if (isPrototypeScenario(scenario)) {
    const w = createPrototypeWorld(scenario, seed);
    return { world: w, step: () => stepPrototype(w), hash: () => prototypeStateHash(w) };
  }
  if (isStage2Scenario(scenario)) {
    const w = createStage2World(scenario, seed);
    return { world: w, step: () => { stepBots(w); stepStage2(w); }, hash: () => stage2StateHash(w) };
  }
  const w = createWorld(scenario as CoreScenario, seed);
  return { world: w, step: () => step(w), hash: () => stateHash(w) };
}

function accountBalance(ledger: Ledger, id: string): number { return ledger.accounts.has(id) ? balance(ledger, id) : 0; }
function marketsBalance(ledger: Ledger): number { let s = 0; for (const a of ledger.accounts.values()) if (a.kind === 'market') s += balance(ledger, a.id); return s; }
function credits(c: number): string { return (c / 100).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

function buildReport(args: CliArgs, sim: Simulation, firstBrokenTick: number | null): string {
  const w = sim.world; const l = w.ledger;
  const date = formatGameDate(gameDate(w.startEpochDay, w.tick, w.hoursPerDay));
  const emitted = 0 - accountBalance(l, MINT_ACCOUNT_ID);
  const total = totalMoney(l);
  const lines = [`# Report: ${w.scenario.name}`, '', `- ${w.scenario.id}, seed ${args.seed}, ticks ${args.ticks}; ${date}, tick ${w.tick}`, `- Emitted: ${credits(emitted)} cr (${emitted} cents)`, `- Total: ${credits(total)} cr (${total} cents)`, `- Balances: player ${credits(accountBalance(l, PLAYER_ACCOUNT_ID))} cr, treasury ${credits(accountBalance(l, TREASURY_ACCOUNT_ID))} cr, markets ${credits(marketsBalance(l))} cr`, `- Postings: ${l.postings}, rejected: ${l.rejectedPostings}`, '', '| Reason | Count |', '| --- | ---: |', ...POSTING_REASONS.map(r => `| ${r} | ${l.byReason[r]} |`), '', `- Invariant broken: ${firstBrokenTick === null ? 'no' : `tick ${firstBrokenTick}`}`];
  return lines.join('\n') + '\n';
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const scenario = loadScenario(args.scenario);
  const sim = createSimulation(scenario, args.seed);
  const w = sim.world;
  let firstBrokenTick: number | null = null;
  for (let i = 0; i < args.ticks; i += 1) {
    sim.step();
    if (!checkInvariant(w.ledger)) { firstBrokenTick = w.tick; break; }
  }
  const report = buildReport(args, sim, firstBrokenTick);
  mkdirSync(resolve('reports'), { recursive: true });
  writeFileSync(REPORT_PATH, report, 'utf8');
  const l = w.ledger;
  const date = formatGameDate(gameDate(w.startEpochDay, w.tick, w.hoursPerDay));
  const emitted = 0 - accountBalance(l, MINT_ACCOUNT_ID);
  console.log(`Scenario: ${w.scenario.id}, seed ${args.seed}, ticks ${args.ticks}`);
  console.log(`State: ${date}, tick ${w.tick}`);
  console.log(`Emitted: ${credits(emitted)} cr, total: ${credits(totalMoney(l))} cr`);
  console.log(`Postings: ${l.postings}, rejected: ${l.rejectedPostings}`);
  console.log(`stateHash: ${sim.hash()}`);
  console.log(`Invariant: ${firstBrokenTick === null ? 'ok' : `broken at tick ${firstBrokenTick}`}`);
  console.log(`Report: ${REPORT_PATH}`);
  if (firstBrokenTick !== null) process.exitCode = 1;
}
try { main(); } catch (e) { console.error(e instanceof Error ? e.message : String(e)); process.exitCode = 1; }
