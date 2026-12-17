/**
 * Ядро механик: упорядоченный реестр систем шага, контракт decide/apply,
 * детерминированные потоки случайности по механикам и закрытый набор флагов
 * сценария.
 *
 * Само ядро механик не знает: список систем приходит извне (реестр по
 * умолчанию собирает stage2.ts), а runSystems выполняет их строго по порядку
 * массива. Прежние механики остаются LegacySystem и мутируют мир напрямую,
 * поэтому поведение шага не меняется.
 *
 * Случайности и часов здесь нет: mechanicRng — чистая функция от
 * (seed, tick, id механики) и никогда не читает и не двигает world.rng.
 */
import { applyAction, type Action } from './action';
import { fnv1a } from './hash';
import { createRng, type Rng } from './rng';
import type { Stage2World } from './stage2';

/** Намерение системы: действие, применяемое через applyAction. */
export type SystemIntent = Action;

/** Система-механика: сама меняет мир (все прежние механики ядра). */
export interface LegacySystem {
  /** Стабильный id в нижнем регистре; входит в потоки mechanicRng. */
  readonly id: string;
  step(world: Stage2World): void;
}

/**
 * Система, разделённая на два шага: чистое решение и применение.
 * decide не меняет мир и не трогает world.rng; применяет намерения либо
 * собственный apply, либо (по умолчанию) последовательный applyAction.
 */
export interface DecidingSystem {
  readonly id: string;
  decide(world: Readonly<Stage2World>): SystemIntent[];
  apply?(world: Stage2World, intents: SystemIntent[]): void;
}

export type MechanicsSystem = LegacySystem | DecidingSystem;

/** Различает системы по наличию метода decide. */
export function isDecidingSystem(system: MechanicsSystem): system is DecidingSystem {
  return 'decide' in system;
}

/**
 * Один шаг всех систем: строго в порядке массива.
 * LegacySystem — step(world). DecidingSystem — сначала decide (без мутаций),
 * затем apply; если своего apply нет, намерения применяются по одному в
 * порядке массива через applyAction (результат не проверяется: отклонённое
 * действие считает книга, как и у любого другого действия).
 */
export function runSystems(world: Stage2World, systems: readonly MechanicsSystem[]): void {
  for (const system of systems) {
    if (isDecidingSystem(system)) {
      const intents = system.decide(world);
      if (system.apply) {
        system.apply(world, intents);
        continue;
      }
      for (const intent of intents) {
        applyAction(world, intent);
      }
      continue;
    }
    system.step(world);
  }
}

/**
 * Детерминированный поток случайности механики.
 * Чистая функция от (seed, tick, mechanicId): равные аргументы дают
 * одинаковые последовательности; world.rng не читается и не двигается.
 * Закреплённый вывод (менять нельзя — потоки должны оставаться стабильными):
 * createRng(parseInt(fnv1a(`${seed}|${tick}|${mechanicId}`), 16) >>> 0).
 */
export function mechanicRng(seed: number, tick: number, mechanicId: string): Rng {
  if (typeof mechanicId !== 'string' || mechanicId === '') {
    throw new Error('systems: id механики для mechanicRng должен быть непустой строкой');
  }
  if (mechanicId.includes('|')) {
    throw new Error(`systems: id механики "${mechanicId}" не должен содержать "|"`);
  }
  return createRng(parseInt(fnv1a(`${seed}|${tick}|${mechanicId}`), 16) >>> 0);
}

/** Закрытый набор флагов: имя флага регистрирует спека его механики. Здесь пусто. */
export const KNOWN_FLAGS: readonly string[] = [];

/**
 * Валидирует флаги сценария: отсутствие — пустой набор, иначе только
 * известные имена (KNOWN_FLAGS) с булевым значением. Возвращает свежую копию.
 */
export function validateFlags(raw: unknown): Record<string, boolean> {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('systems: flags должен быть объектом вида { имя: true|false }');
  }

  const source = raw as Record<string, unknown>;
  const flags: Record<string, boolean> = {};
  for (const key of Object.keys(source)) {
    if (!KNOWN_FLAGS.includes(key)) {
      throw new Error(`systems: неизвестный флаг "${key}"`);
    }
    const value = source[key];
    if (typeof value !== 'boolean') {
      throw new Error(`systems: флаг "${key}" должен быть true или false`);
    }
    flags[key] = value;
  }
  return flags;
}
