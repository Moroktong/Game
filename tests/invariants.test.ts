import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { POSTING_REASONS, recentPostings, totalMoney } from '../src/core/ledger';
import {
  createPrototypeWorld,
  prototypeCanonicalState,
  prototypeStateHash,
  stepPrototype,
  type PrototypeScenario,
  type PrototypeWorld,
} from '../src/prototype/market';

const scenario = JSON.parse(
  readFileSync(resolve('data/scenarios/prototype-market.json'), 'utf8'),
) as PrototypeScenario;

const TICKS = 1000;

/**
 * Глобальные инварианты на мир: конечность числового состояния и
 * отсутствие отрицательных остатков. Нарушения собираются в список
 * с указанием тика и сущности, чтобы ожидание падало с диагнозом.
 */
function collectNumericViolations(world: PrototypeWorld, violations: string[]): void {
  const where = `тик ${world.tick}`;
  for (const [id, value] of world.ledger.balances) {
    if (!Number.isFinite(value)) {
      violations.push(`${where}: баланс счёта "${id}" не конечное число: ${value}`);
    }
  }
  for (const market of world.markets) {
    const values: Array<[string, number]> = [
      ['stock', market.stock],
      ['price', market.price],
      ['producedLastTick', market.producedLastTick],
      ['deliveredLastTick', market.deliveredLastTick],
      ['soldLastTick', market.soldLastTick],
      ['unmetLastTick', market.unmetLastTick],
      ['totalSold', market.totalSold],
      ['totalUnmet', market.totalUnmet],
      ['capacity', market.capacity],
    ];
    for (const [field, value] of values) {
      if (!Number.isFinite(value)) {
        violations.push(`${where}: рынок "${market.id}", ${field} не конечное число: ${value}`);
      }
    }
  }
  for (const ship of world.ships) {
    const values: Array<[string, number]> = [
      ['cargo', ship.cargo],
      ['cargoCost', ship.cargoCost],
      ['profit', ship.profit],
      ['eta', ship.eta],
      ['trades', ship.trades],
    ];
    for (const [field, value] of values) {
      if (!Number.isFinite(value)) {
        violations.push(`${where}: корабль "${ship.id}", ${field} не конечное число: ${value}`);
      }
    }
  }
  if (!Number.isFinite(world.rng.state)) {
    violations.push(`${where}: rng.state не конечное число: ${world.rng.state}`);
  }
}

function collectStockViolations(world: PrototypeWorld, violations: string[]): void {
  const where = `тик ${world.tick}`;
  for (const market of world.markets) {
    if (market.stock < 0) {
      violations.push(`${where}: рынок "${market.id}", stock отрицательный: ${market.stock}`);
    }
    if (market.capacity < market.stock) {
      violations.push(
        `${where}: рынок "${market.id}", stock ${market.stock} больше capacity ${market.capacity}`,
      );
    }
  }
  for (const ship of world.ships) {
    if (ship.cargo < 0) {
      violations.push(`${where}: корабль "${ship.id}", cargo отрицательный: ${ship.cargo}`);
    }
  }
}

describe('инварианты: prototype-market', () => {
  it('баланс книги всегда 0', () => {
    const a = createPrototypeWorld(scenario, 42);
    const b = createPrototypeWorld(scenario, 42);
    const other = createPrototypeWorld(scenario, 43);

    for (let index = 0; index < TICKS; index += 1) {
      stepPrototype(a);
      stepPrototype(b);
      stepPrototype(other);
      expect(totalMoney(a.ledger)).toBe(0);
      expect(totalMoney(b.ledger)).toBe(0);
    }
  });

  it('нет NaN и Infinity в числовом состоянии', () => {
    const a = createPrototypeWorld(scenario, 42);
    const b = createPrototypeWorld(scenario, 42);
    const other = createPrototypeWorld(scenario, 43);

    for (let index = 0; index < TICKS; index += 1) {
      stepPrototype(a);
      stepPrototype(b);
      stepPrototype(other);
      const violations: string[] = [];
      collectNumericViolations(a, violations);
      collectNumericViolations(b, violations);
      expect(violations).toEqual([]);
    }
  });

  it('детерминизм: одинаковый seed даёт одинаковый stateHash', () => {
    const a = createPrototypeWorld(scenario, 42);
    const b = createPrototypeWorld(scenario, 42);
    const other = createPrototypeWorld(scenario, 43);

    for (let index = 0; index < TICKS; index += 1) {
      stepPrototype(a);
      stepPrototype(b);
      stepPrototype(other);
      expect(prototypeStateHash(a)).toBe(prototypeStateHash(b));
    }

    expect(prototypeCanonicalState(a)).toBe(prototypeCanonicalState(b));
    expect(prototypeStateHash(other)).not.toBe(prototypeStateHash(a));
  });

  it('нет отрицательных остатков', () => {
    const a = createPrototypeWorld(scenario, 42);
    const b = createPrototypeWorld(scenario, 42);
    const other = createPrototypeWorld(scenario, 43);

    for (let index = 0; index < TICKS; index += 1) {
      stepPrototype(a);
      stepPrototype(b);
      stepPrototype(other);
      const violations: string[] = [];
      collectStockViolations(a, violations);
      collectStockViolations(b, violations);
      expect(violations).toEqual([]);
    }
  });

  it('причины проводок из справочника', () => {
    const a = createPrototypeWorld(scenario, 42);
    const b = createPrototypeWorld(scenario, 42);
    const other = createPrototypeWorld(scenario, 43);

    for (let index = 0; index < TICKS; index += 1) {
      stepPrototype(a);
      stepPrototype(b);
      stepPrototype(other);
      for (const world of [a, b]) {
        for (const posting of recentPostings(world.ledger)) {
          expect(POSTING_REASONS).toContain(posting.reason);
        }
      }
    }
  });
});
