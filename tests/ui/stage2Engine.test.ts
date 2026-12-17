import { describe, expect, it } from 'vitest';

import { formatGameDate, gameDate } from '../../src/core/calendar';
import {
  createStage2World,
  runStage2,
  stage2StateHash,
  type Stage2Scenario,
} from '../../src/core/stage2';
import { loadScenarios } from '../../src/ui/loader';
import { createStage2Engine } from '../../src/ui/stage2Engine';

const entry = loadScenarios().find((item) => item.file === 'stage2-planet.json');
if (entry === undefined) throw new Error('stage2-planet.json не найден в data/scenarios');
const scenario = entry.data as Stage2Scenario;

describe('движок этапа 2 (spec ui-e1, T3)', () => {
  it('50 шагов через step() дают тот же stage2StateHash, что runStage2(world, 50)', () => {
    const engine = createStage2Engine({ scenario, seed: 42 });
    try {
      engine.setSpeed(0);
      for (let index = 0; index < 50; index += 1) {
        engine.step();
      }

      const reference = createStage2World(scenario, 42);
      runStage2(reference, 50);
      const snapshot = engine.getSnapshot();

      expect(snapshot.tick).toBe(50);
      expect(snapshot.hash).toBe(stage2StateHash(reference));
      expect(snapshot.totalMoney).toBe(0);
    } finally {
      engine.stop();
    }
  });

  it('скорость 0 не двигает тик сама по себе', async () => {
    const engine = createStage2Engine({ scenario, seed: 42 });
    try {
      engine.setSpeed(0);
      expect(engine.getSnapshot().speed).toBe(0);
      expect(engine.getSnapshot().tick).toBe(0);
      await new Promise((resolve) => setTimeout(resolve, 80));
      expect(engine.getSnapshot().tick).toBe(0);
      // Ручной шаг работает на любой скорости.
      engine.step();
      expect(engine.getSnapshot().tick).toBe(1);
    } finally {
      engine.stop();
    }
  });

  it('снимок держит tick, dateText и hash согласованными', () => {
    const engine = createStage2Engine({ scenario, seed: 7 });
    try {
      engine.setSpeed(0);
      for (let index = 0; index < 3; index += 1) {
        engine.step();
      }
      const snapshot = engine.getSnapshot();
      const expectedDate = formatGameDate(
        gameDate(scenario.startEpochDay, snapshot.tick, scenario.hoursPerDay ?? 24),
      );
      const reference = createStage2World(scenario, 7);
      runStage2(reference, 3);

      expect(snapshot.seed).toBe(7);
      expect(snapshot.tick).toBe(3);
      expect(snapshot.dateText).toBe(expectedDate);
      expect(snapshot.hash).toBe(stage2StateHash(reference));
      expect(snapshot.hash).toMatch(/^[0-9a-f]{8}$/);
      expect(snapshot.planet).not.toBeNull();
      expect(snapshot.techs).toBeUndefined();
      expect(snapshot.geography).toBeNull();
      expect(Array.isArray(snapshot.enterprises)).toBe(true);
      expect(Array.isArray(snapshot.markets)).toBe(true);
      expect(Array.isArray(snapshot.contracts)).toBe(true);
      expect(Array.isArray(snapshot.postings)).toBe(true);
    } finally {
      engine.stop();
    }
  });

  it('снимок несёт scenarioId и seed из конструктора (spec ui-e2b, T2)', () => {
    const engine = createStage2Engine({ scenario, seed: 13 });
    try {
      const snapshot = engine.getSnapshot();
      expect(snapshot.scenarioId).toBe(scenario.id);
      expect(snapshot.scenarioId).toBe('stage2-planet');
      expect(snapshot.seed).toBe(13);
      expect(snapshot.tick).toBe(0);
    } finally {
      engine.stop();
    }
  });
});
