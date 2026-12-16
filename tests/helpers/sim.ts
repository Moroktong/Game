/**
 * Общие раннеры сценариев для тестов (спека 1d, §5.1).
 *
 * Мир шагается ровно так же, как в CLI (src/sim/cli.ts): stage2-миры —
 * stepBots(world) + stepStage2(world) на каждый тик, prototype-миры —
 * stepPrototype(world). При ticks = 0 не делается ни одного шага.
 * Сценарий читается из data/scenarios по имени файла (как в
 * tests/invariants.test.ts); путь с .json или / тоже принимается.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { stepBots } from '../../src/core/policy';
import {
  createStage2World,
  stepStage2,
  type Stage2Scenario,
  type Stage2World,
} from '../../src/core/stage2';
import { createPrototypeWorld, stepPrototype } from '../../src/prototype/market';
import type { PrototypeScenario, PrototypeWorld } from '../../src/prototype/market';

/** Загружает JSON сценария: имя сценария или путь к файлу. */
function loadScenario<T>(scenarioFile: string): T {
  const path =
    scenarioFile.endsWith('.json') || scenarioFile.includes('/')
      ? resolve(scenarioFile)
      : resolve('data/scenarios', `${scenarioFile}.json`);
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

/** Прогон prototype-сценария на seed/ticks; возвращает итоговый мир. */
export function runPrototypeScenario(
  scenarioFile: string,
  seed: number,
  ticks: number,
): PrototypeWorld {
  const scenario = loadScenario<PrototypeScenario>(scenarioFile);
  const world = createPrototypeWorld(scenario, seed);
  for (let tick = 0; tick < ticks; tick += 1) {
    stepPrototype(world);
  }
  return world;
}

/**
 * Прогон stage2-сценария на seed/ticks ровно как в CLI.
 * onTick вызывается ПОСЛЕ каждого тика с миром и номером тика.
 */
export function runStage2Scenario(
  scenarioFile: string,
  seed: number,
  ticks: number,
  onTick?: (world: Stage2World, tick: number) => void,
): Stage2World {
  const scenario = loadScenario<Stage2Scenario>(scenarioFile);
  const world = createStage2World(scenario, seed);
  for (let tick = 0; tick < ticks; tick += 1) {
    stepBots(world);
    stepStage2(world);
    if (onTick !== undefined) onTick(world, world.tick);
  }
  return world;
}
