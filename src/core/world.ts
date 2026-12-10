/**
 * Ядро мира: тик, seed, rng и книга проводок. Ничего про рынки и корабли:
 * прототип рынка живёт в src/prototype/market.ts и работает поверх ядра.
 */
import { fnv1a } from './hash';
import {
  accountIds,
  balance,
  createLedger,
  type Ledger,
} from './ledger';
import { createRng, type Rng } from './rng';
import type { CoreScenario } from './types';

/** 1 тик = 1 игровой час; сутки по умолчанию — 24 часа. */
export const HOURS_PER_DAY = 24;

export interface World {
  /** Номер тика: 1 тик = 1 игровой час. */
  tick: number;
  seed: number;
  rng: Rng;
  ledger: Ledger;
  hoursPerDay: number;
  startEpochDay: number;
  /** Неизменяемый вход симуляции; в stateHash не входит. */
  scenario: CoreScenario;
}

export function createWorld(scenario: CoreScenario, seed: number): World {
  return {
    tick: 0,
    seed: seed >>> 0,
    rng: createRng(seed),
    ledger: createLedger(),
    hoursPerDay: scenario.hoursPerDay ?? HOURS_PER_DAY,
    startEpochDay: scenario.startEpochDay,
    scenario,
  };
}

/** Один шаг симуляции: один игровой час. Мутирует мир и возвращает его же. */
export function step(world: World): World {
  world.tick += 1;
  // Проводки этого тика должны получить актуальный номер.
  world.ledger.tick = world.tick;
  return world;
}

export function run(world: World, ticks: number): World {
  const count = Math.max(0, Math.floor(ticks));
  for (let index = 0; index < count; index += 1) {
    step(world);
  }
  return world;
}

/**
 * Каноническое представление динамического состояния: тик, seed, rng,
 * балансы всех счетов (по отсортированным id) и счётчик проводок.
 * Журнал проводок в хеш не входит.
 */
export function canonicalState(world: World): string {
  const ledger = world.ledger;
  return JSON.stringify({
    tick: world.tick,
    seed: world.seed,
    rng: world.rng.state,
    balances: accountIds(ledger).map((id) => [id, balance(ledger, id)]),
    postings: ledger.postings,
  });
}

export function stateHash(world: World): string {
  return fnv1a(canonicalState(world));
}
