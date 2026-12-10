import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { checkInvariant, emittedMoney, totalMoney } from '../src/core/ledger';
import {
  createPrototypeWorld,
  prototypeStateHash,
  runPrototype,
  stepPrototype,
} from '../src/prototype/market';
import type { PrototypeScenario } from '../src/prototype/market';

const scenario = JSON.parse(
  readFileSync(resolve('data/scenarios/prototype-market.json'), 'utf8'),
) as PrototypeScenario;

const MARKET_COUNT = scenario.markets.length;
const EXPECTED_EMISSION = 100_000_000 + 20_000_000 * MARKET_COUNT;

describe('деньги прототипа через книгу', () => {
  it('на 10 000 тиков сумма балансов всегда 0, эмиссия ровно стартовая', () => {
    for (const seed of [1, 2, 3]) {
      const world = createPrototypeWorld(scenario, seed);
      for (let index = 0; index < 10_000; index += 1) {
        stepPrototype(world);
        expect(totalMoney(world.ledger)).toBe(0);
      }

      expect(checkInvariant(world.ledger)).toBe(true);
      expect(emittedMoney(world.ledger)).toBe(EXPECTED_EMISSION);
      // Эмиссия только на старте: player и по счёту на каждый рынок.
      expect(world.ledger.byReason.emission).toBe(1 + MARKET_COUNT);
    }
  }, 180_000);

  it('одинаковый seed даёт одинаковый stateHash', () => {
    const first = runPrototype(createPrototypeWorld(scenario, 42), 2000);
    const second = runPrototype(createPrototypeWorld(scenario, 42), 2000);
    const other = runPrototype(createPrototypeWorld(scenario, 43), 2000);

    expect(prototypeStateHash(first)).toBe(prototypeStateHash(second));
    expect(prototypeStateHash(other)).not.toBe(prototypeStateHash(first));
  });
});
