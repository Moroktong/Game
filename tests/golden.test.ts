/**
 * Золотая таблица хешей (спека 1d, §5.2): шесть базовых прогонов seed 42.
 *
 * Каждый хеш — это stageHash/stateHash, который печатает CLI как stateHash.
 * Таблица закрепляет детерминизм: изменение любого из шести значений — либо
 * осознанная ротация (D7: отдельный ADR + изолированный коммит), либо регрессия.
 */
import { describe, expect, it } from 'vitest';

import { stage2StateHash } from '../src/core/stage2';
import { prototypeStateHash } from '../src/prototype/market';
import { runPrototypeScenario, runStage2Scenario } from './helpers/sim';

interface GoldenCase {
  readonly scenario: string;
  readonly kind: 'prototype' | 'stage2';
  readonly seed: number;
  readonly ticks: number;
  readonly hash: string;
}

const GOLDEN_CASES: readonly GoldenCase[] = [
  { scenario: 'prototype-market', kind: 'prototype', seed: 42, ticks: 10000, hash: 'e330a76c' },
  { scenario: 'stage2', kind: 'stage2', seed: 42, ticks: 0, hash: '7f18f2ed' },
  { scenario: 'stage2', kind: 'stage2', seed: 42, ticks: 1000, hash: '9ac6efb1' },
  { scenario: 'stage2-bots', kind: 'stage2', seed: 42, ticks: 1000, hash: '5c308457' },
  { scenario: 'stage2-bots', kind: 'stage2', seed: 42, ticks: 10000, hash: 'ba69e527' },
  { scenario: 'stage2-live', kind: 'stage2', seed: 42, ticks: 1000, hash: '8c8787ad' },
];

/** Явный таймаут на кейс: >= 3× наблюдаемого времени (максимум ~1.3 s). */
const CASE_TIMEOUT_MS = 30_000;

describe('золотая таблица stateHash (seed 42)', () => {
  for (const golden of GOLDEN_CASES) {
    it(
      `${golden.scenario} / seed ${golden.seed} / ${golden.ticks} тиков = ${golden.hash}`,
      () => {
        if (golden.kind === 'prototype') {
          const world = runPrototypeScenario(golden.scenario, golden.seed, golden.ticks);
          expect(prototypeStateHash(world)).toBe(golden.hash);
        } else {
          const world = runStage2Scenario(golden.scenario, golden.seed, golden.ticks);
          expect(stage2StateHash(world)).toBe(golden.hash);
        }
      },
      CASE_TIMEOUT_MS,
    );
  }
});
