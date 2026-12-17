/**
 * T4/T5 (spec ui-e2, §7): проверка воспроизводимости и ускорение до тика.
 * T4: replayHash(scenario, seed, ticks) === stage2StateHash мира runStage2 на
 * том же числе тиков; playerActed флипается после одного успешного act.
 * T5: fastForwardTo(N) идёт чистым батчем fastForwardBatch — проверяется
 * чистый шаговый батч, а не тайминг rAF; тик ровно N.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { h } from 'preact';
import { cleanup, render } from '@testing-library/preact';

import {
  createStage2World,
  runStage2,
  stage2StateHash,
  type Stage2Scenario,
} from '../../src/core/stage2';
import { loadScenarios } from '../../src/ui/loader';
import { DeterminismPanel, replayHash, REPLAY_CHUNK_TICKS } from '../../src/ui/determinism';
import {
  createStage2Engine,
  fastForwardBatch,
  MAX_TICKS_PER_FRAME,
} from '../../src/ui/stage2Engine';

function scenarioByFile(file: string): Stage2Scenario {
  const entry = loadScenarios().find((item) => item.file === file);
  if (entry === undefined) throw new Error(`${file} не найден в data/scenarios`);
  return entry.data as Stage2Scenario;
}

afterEach(() => {
  cleanup();
});

describe('replayHash (spec ui-e2, T4)', () => {
  it('совпадает с stage2StateHash мира runStage2 на тех же тиках', () => {
    const scenario = scenarioByFile('stage2-licences.json');
    const reference = createStage2World(scenario, 42);
    runStage2(reference, 40);

    expect(replayHash(scenario, 42, 40)).toBe(stage2StateHash(reference));
    expect(replayHash(scenario, 42, 0)).toBe(stage2StateHash(createStage2World(scenario, 42)));
  });

  it('другой seed даёт другой хеш (проверка не вырождена)', () => {
    const scenario = scenarioByFile('stage2-frontier.json');
    const reference = createStage2World(scenario, 42);
    runStage2(reference, 20);

    expect(replayHash(scenario, 43, 20)).not.toBe(stage2StateHash(reference));
  });

  it('отдаёт прогресс чанками не больше REPLAY_CHUNK_TICKS', () => {
    const scenario = scenarioByFile('stage2-planet.json');
    const ticks = REPLAY_CHUNK_TICKS + 25;
    const progress: number[] = [];

    const hash = replayHash(scenario, 7, ticks, (done) => progress.push(done));

    expect(progress).toEqual([REPLAY_CHUNK_TICKS, ticks]);
    const reference = createStage2World(scenario, 7);
    runStage2(reference, ticks);
    expect(hash).toBe(stage2StateHash(reference));
  });
});

describe('playerActed в снимке (spec ui-e2, T4)', () => {
  it('флипается после одного успешного действия и не флипается после отказа', () => {
    const scenario = scenarioByFile('stage2-licences.json');
    const engine = createStage2Engine({ scenario, seed: 42 });
    try {
      engine.setSpeed(0);
      expect(engine.getSnapshot().playerActed).toBe(false);

      const refused = engine.act({
        type: 'tech_buy',
        enterprise: 'buyer1',
        tech: 'no-such-tech',
      });
      expect(refused.ok).toBe(false);
      expect(refused.reason).toBe('tech.unknown_tech');
      expect(engine.getSnapshot().playerActed).toBe(false);

      const accepted = engine.act({
        type: 'placeOrder',
        enterpriseId: 'miner',
        good: 'ore',
        side: 'sell',
        quantity: 1,
      });
      expect(accepted.ok).toBe(true);
      expect(engine.getSnapshot().playerActed).toBe(true);
    } finally {
      engine.stop();
    }
  });
});

describe('fastForwardTo и fastForwardBatch (spec ui-e2, T5)', () => {
  it('ускорение на паузе ставит цель и обнуляет скорость, цель видна в снимке', () => {
    const scenario = scenarioByFile('stage2-planet.json');
    const engine = createStage2Engine({ scenario, seed: 42 });
    try {
      engine.setSpeed(0);
      engine.fastForwardTo(50);
      const snapshot = engine.getSnapshot();
      expect(snapshot.fastForwardTarget).toBe(50);
      expect(snapshot.speed).toBe(0);
    } finally {
      engine.stop();
    }
  });

  it('отклоняет некорректные цели: не больше текущего тика и дальше лимита', () => {
    const scenario = scenarioByFile('stage2-planet.json');
    const engine = createStage2Engine({ scenario, seed: 42 });
    try {
      engine.setSpeed(0);
      engine.fastForwardTo(0);
      expect(engine.getSnapshot().fastForwardTarget).toBeNull();
      engine.fastForwardTo(-5);
      expect(engine.getSnapshot().fastForwardTarget).toBeNull();
      engine.fastForwardTo(200000);
      expect(engine.getSnapshot().fastForwardTarget).toBeNull();
      engine.fastForwardTo(3.5);
      expect(engine.getSnapshot().fastForwardTarget).toBeNull();
    } finally {
      engine.stop();
    }
  });

  it('чистый батч доходит до тика N ровно и совпадает с runStage2(world, N)', () => {
    const scenario = scenarioByFile('stage2-frontier.json');
    const world = createStage2World(scenario, 42);
    const target = 1200;

    let guard = 0;
    while (world.tick < target && guard < 100) {
      const advanced = fastForwardBatch(world, target);
      expect(advanced).toBeGreaterThanOrEqual(0);
      expect(advanced).toBeLessThanOrEqual(MAX_TICKS_PER_FRAME);
      if (advanced === 0) break;
      guard += 1;
    }

    expect(world.tick).toBe(target);
    const reference = createStage2World(scenario, 42);
    runStage2(reference, target);
    expect(stage2StateHash(world)).toBe(stage2StateHash(reference));
    expect(fastForwardBatch(world, target)).toBe(0);
  });

  it('батч уважает лимит за кадр и не перескакивает цель', () => {
    const scenario = scenarioByFile('stage2-planet.json');
    const world = createStage2World(scenario, 42);

    expect(fastForwardBatch(world, 250, 100)).toBe(100);
    expect(world.tick).toBe(100);
    expect(fastForwardBatch(world, 150, 100)).toBe(50);
    expect(world.tick).toBe(150);
    expect(fastForwardBatch(world, 150, 100)).toBe(0);
    expect(fastForwardBatch(world, 10, 100)).toBe(0);
    expect(world.tick).toBe(150);
  });
});

describe('панель детерминизма (spec ui-e2, D5)', () => {
  it('после действий игрока кнопка выключена и показывает честную подсказку', () => {
    const scenario = scenarioByFile('stage2-planet.json');
    const engine = createStage2Engine({ scenario, seed: 42 });
    try {
      engine.setSpeed(0);
      const acted = {
        ...engine.getSnapshot(),
        playerActed: true,
      };
      const view = render(
        h(DeterminismPanel, { scenario, state: acted }),
      );
      const button = view.getByTestId('determinism-check') as HTMLButtonElement;
      expect(button.disabled).toBe(true);
      expect(view.getByTestId('determinism-hint').textContent).toBe(
        'После ваших действий проверка недоступна — перезапустите сценарий',
      );
    } finally {
      engine.stop();
    }
  });

  it('выше тика 2000 проверка выключена с подсказкой', () => {
    const scenario = scenarioByFile('stage2-planet.json');
    const engine = createStage2Engine({ scenario, seed: 42 });
    try {
      engine.setSpeed(0);
      const state = { ...engine.getSnapshot(), tick: 2001 };
      const view = render(h(DeterminismPanel, { scenario, state }));
      const button = view.getByTestId('determinism-check') as HTMLButtonElement;
      expect(button.disabled).toBe(true);
      expect(view.getByTestId('determinism-hint').textContent).toBe('Доступно до тика 2000');
    } finally {
      engine.stop();
    }
  });
});
