import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  createPrototypeWorld,
  prototypeStateHash,
  stepPrototype,
} from '../src/prototype/market';
import type { PrototypeScenario } from '../src/prototype/market';

const scenario = JSON.parse(
  readFileSync(resolve('data/scenarios/prototype-market.json'), 'utf8'),
) as PrototypeScenario;

describe('детерминизм ядра', () => {
  it('одинаковый seed даёт одинаковый stateHash', () => {
    const first = createPrototypeWorld(scenario, 42);
    const second = createPrototypeWorld(scenario, 42);
    const other = createPrototypeWorld(scenario, 43);

    for (let index = 0; index < 500; index += 1) {
      stepPrototype(first);
      stepPrototype(second);
      stepPrototype(other);
    }

    expect(prototypeStateHash(first)).toBe(prototypeStateHash(second));
    expect(first.tick).toBe(500);
    expect(prototypeStateHash(other)).not.toBe(prototypeStateHash(first));
  });

  it('прогон ста шагов эквивалентен циклу с тем же числом шагов', () => {
    const viaLoop = createPrototypeWorld(scenario, 7);
    const viaSteps = createPrototypeWorld(scenario, 7);
    for (let index = 0; index < 100; index += 1) {
      stepPrototype(viaLoop);
    }
    for (let index = 0; index < 100; index += 1) {
      stepPrototype(viaSteps);
    }

    expect(viaSteps.tick).toBe(viaLoop.tick);
    expect(prototypeStateHash(viaSteps)).toBe(prototypeStateHash(viaLoop));
  });
});
