import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  createPrototypeWorld,
  prototypeStateHash,
  prototypeCanonicalState,
  stepPrototype,
} from '../src/prototype/market';
import type { PrototypeScenario } from '../src/prototype/market';
import { totalMoney, recentPostings, POSTING_REASONS } from '../src/core/ledger';

const scenario = JSON.parse(
  readFileSync(resolve('data/scenarios/prototype-market.json'), 'utf8'),
) as PrototypeScenario;

const TICKS = 1000;

const a = createPrototypeWorld(scenario, 42);
const b = createPrototypeWorld(scenario, 42);
const other = createPrototypeWorld(scenario, 43);

function assertInvariants(world: ReturnType<typeof createPrototypeWorld>): void {
  // Баланс книги всегда 0
  expect(totalMoney(world.ledger)).toBe(0);

  // Нет NaN/Infinity в балансах книги
  for (const value of world.ledger.balances.values()) {
    expect(Number.isFinite(value)).toBe(true);
  }

  // Нет NaN/Infinity в числовом состоянии рынков
  for (const market of world.markets) {
    expect(Number.isFinite(market.stock)).toBe(true);
    expect(Number.isFinite(market.price)).toBe(true);
    expect(Number.isFinite(market.producedLastTick)).toBe(true);
    expect(Number.isFinite(market.deliveredLastTick)).toBe(true);
    expect(Number.isFinite(market.soldLastTick)).toBe(true);
    expect(Number.isFinite(market.unmetLastTick)).toBe(true);
    expect(Number.isFinite(market.totalSold)).toBe(true);
    expect(Number.isFinite(market.totalUnmet)).toBe(true);
    expect(Number.isFinite(market.capacity)).toBe(true);
  }

  // Нет NaN/Infinity в числовом состоянии кораблей
  for (const ship of world.ships) {
    expect(Number.isFinite(ship.cargo)).toBe(true);
    expect(Number.isFinite(ship.cargoCost)).toBe(true);
    expect(Number.isFinite(ship.profit)).toBe(true);
    expect(Number.isFinite(ship.eta)).toBe(true);
    expect(Number.isFinite(ship.trades)).toBe(true);
  }

  // Нет NaN/Infinity в состоянии RNG
  expect(Number.isFinite(world.rng.state)).toBe(true);

  // Нет отрицательных остатков на рынках
  for (const market of world.markets) {
    expect(market.stock).toBeGreaterThanOrEqual(0);
    expect(market.capacity).toBeGreaterThanOrEqual(market.stock);
  }

  // Нет отрицательных грузов у кораблей
  for (const ship of world.ships) {
    expect(ship.cargo).toBeGreaterThanOrEqual(0);
  }

  // Причины проводок из справочника POSTING_REASONS (журнал текущего состояния)
  const postings = recentPostings(world.ledger);
  for (const posting of postings) {
    expect(POSTING_REASONS).toContain(posting.reason);
  }
}

for (let tick = 0; tick < TICKS; tick += 1) {
  stepPrototype(a);
  stepPrototype(b);
  stepPrototype(other);

  // Утверждаем инварианты для a и b параллельно после каждого тика
  assertInvariants(a);
  assertInvariants(b);
}

describe('инварианты: prototype-market', () => {
  it('детерминизм: одинаковый seed даёт одинаковый stateHash', () => {
    expect(prototypeStateHash(a)).toBe(prototypeStateHash(b));
  });

  it('детерминизм: разный seed даёт другой stateHash', () => {
    expect(prototypeStateHash(other)).not.toBe(prototypeStateHash(a));
  });

  it('детерминизм: финальный canonicalState байт-идентичен', () => {
    expect(prototypeCanonicalState(a)).toBe(prototypeCanonicalState(b));
  });
});
