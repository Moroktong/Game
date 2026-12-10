import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { createWorld, run, stateHash, step } from '../src/core/world';
import type { Scenario } from '../src/core/types';

const scenario = JSON.parse(
  readFileSync(resolve('data/scenarios/base.json'), 'utf8'),
) as Scenario;

describe('детерминизм ядра', () => {
  it('одинаковый seed даёт одинаковый stateHash', () => {
    const first = run(createWorld(scenario, 42), 1000);
    const second = run(createWorld(scenario, 42), 1000);
    const other = run(createWorld(scenario, 43), 1000);

    expect(stateHash(first)).toBe(stateHash(second));
    expect(first.tick).toBe(1000);
    expect(stateHash(other)).not.toBe(stateHash(first));
  });

  it('run(w, 100) эквивалентен ста вызовам step', () => {
    const viaRun = run(createWorld(scenario, 7), 100);
    const viaSteps = createWorld(scenario, 7);
    for (let index = 0; index < 100; index += 1) {
      step(viaSteps);
    }

    expect(viaSteps.tick).toBe(viaRun.tick);
    expect(stateHash(viaSteps)).toBe(stateHash(viaRun));
  });
});
