/**
 * Загрузчик сценариев (spec ui-e1, D1).
 * Все JSON из data/scenarios/ встроены в сборку через import.meta.glob:
 * синхронно, без fetch, порядок детерминированный — по имени файла.
 * Вид сценария определяется по форме данных, как в src/sim/cli.ts:
 * stage2 (есть массив enterprises) проверяется ПЕРВЫМ, затем prototype
 * (есть массив markets), иначе unknown.
 */
import type { PrototypeScenario } from '../prototype/market';
import type { Stage2Scenario } from '../core/stage2';

export type ScenarioKind = 'stage2' | 'prototype' | 'unknown';

export interface ScenarioEntry {
  /** Имя файла сценария, например 'stage2-planet.json'. */
  readonly file: string;
  readonly id: string;
  readonly name: string;
  readonly kind: ScenarioKind;
  /** Сырые данные сценария (никогда не изменяются интерфейсом). */
  readonly data: unknown;
}

const modules = import.meta.glob<unknown>('/data/scenarios/*.json', { eager: true });

function unwrap(value: unknown): unknown {
  if (typeof value === 'object' && value !== null && 'default' in value) {
    return (value as { default?: unknown }).default ?? value;
  }
  return value;
}

function basename(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash < 0 ? path : path.slice(slash + 1);
}

function stringField(data: unknown, key: 'id' | 'name', fallback: string): string {
  if (typeof data === 'object' && data !== null) {
    const value = (data as Record<string, unknown>)[key];
    if (typeof value === 'string' && value !== '') return value;
  }
  return fallback;
}

export function isStage2Scenario(value: unknown): value is Stage2Scenario {
  if (typeof value !== 'object' || value === null) return false;
  return Array.isArray((value as { enterprises?: unknown }).enterprises);
}

export function isPrototypeScenario(value: unknown): value is PrototypeScenario {
  if (typeof value !== 'object' || value === null) return false;
  return Array.isArray((value as { markets?: unknown }).markets);
}

/** Список сценариев: чистая функция, отсортирован по имени файла. */
export function loadScenarios(): ScenarioEntry[] {
  const entries: ScenarioEntry[] = [];
  for (const path of Object.keys(modules)) {
    const file = basename(path);
    const data = unwrap(modules[path]);
    const kind: ScenarioKind = isStage2Scenario(data)
      ? 'stage2'
      : isPrototypeScenario(data)
        ? 'prototype'
        : 'unknown';
    const fallback = file.endsWith('.json') ? file.slice(0, -'.json'.length) : file;
    entries.push({
      file,
      id: stringField(data, 'id', fallback),
      name: stringField(data, 'name', fallback),
      kind,
      data,
    });
  }
  entries.sort((left, right) => (left.file < right.file ? -1 : left.file > right.file ? 1 : 0));
  return entries;
}
