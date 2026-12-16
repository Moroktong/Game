/**
 * География мира: объявленные острова и маршруты между ними.
 *
 * Острова — изолированные экономики (владельческий канон): у каждого свой
 * рынок и свои цены. Остров с kind: 'dead' — пустое место (мёртвая зона):
 * рынка у него нет, он служит только узлом маршрутов, а стоимость перехода
 * через него — ticks его рёбер (spec geo-deadzones, D4/D5). Маршрут —
 * неизменяемые данные: расстояние в тиках между двумя островами,
 * ненаправленное (симметричное). В этом срезе расстояния никто в шаге не
 * потребляет: грузоперевозок, времени в пути и знания о ценах здесь нет.
 *
 * Модуль чистый: только строки и целые числа, ни случайностей, ни часов.
 * Обход всегда отсортирован по id (compareId), поэтому результат не зависит
 * от порядка строк в сценарии.
 */
import { compareId } from './energy';
import { validateIslandId } from './islands';

/** Остров из сценария. */
export interface IslandConfig {
  /** id острова: строчные латинские буквы, цифры и дефис. */
  readonly id: string;
  /** Человекочитаемое имя; необязательно. */
  readonly name?: string;
  /**
   * Роль острова: ядро, фронтир или мёртвая зона ('dead' — пустое место без
   * рынка, только узел маршрутов; читается один раз при создании мира).
   */
  readonly kind?: 'core' | 'frontier' | 'dead';
}

/** Маршрут между двумя островами: расстояние в тиках, ненаправленное. */
export interface RouteConfig {
  readonly from: string;
  readonly to: string;
  /** Расстояние в тиках (целое ≥ 1). */
  readonly ticks: number;
}

/** География мира: острова и маршруты, отсортированные по id. */
export interface Geography {
  readonly islands: readonly IslandConfig[];
  readonly routes: readonly RouteConfig[];
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

function isIslandKind(value: unknown): value is 'core' | 'frontier' | 'dead' {
  return value === 'core' || value === 'frontier' || value === 'dead';
}

/**
 * Проверяет секции islands и routes сценария и возвращает отсортированные
 * копии (острова по id, маршруты по from, затем to). Бросает Error с
 * сообщением, начинающимся с "geography:" (или из validateIslandId), при
 * нарушении:
 * - islands не список, пуст или содержит повтор id;
 * - id острова не проходит грамматику validateIslandId;
 * - name задан не строкой, kind — не 'core', не 'frontier' и не 'dead';
 * - routes заданы без islands или не списком;
 * - маршрут ссылается на необъявленный остров или ведёт сам в себя;
 * - ticks не целое ≥ 1;
 * - пара маршрутов (в любом порядке концов) объявлена дважды.
 */
export function validateGeography(islands: unknown, routes: unknown): Geography {
  if (!Array.isArray(islands)) {
    if (routes !== undefined) {
      throw new Error('geography: секция routes задана без секции islands');
    }
    throw new Error('geography: секция islands должна быть списком островов');
  }
  if (islands.length === 0) {
    throw new Error('geography: секция islands пуста');
  }

  const declared = new Set<string>();
  const sortedIslands: IslandConfig[] = [];
  for (const raw of islands) {
    if (typeof raw !== 'object' || raw === null) {
      throw new Error('geography: остров должен быть объектом с полем id');
    }
    const entry = raw as { id?: unknown; name?: unknown; kind?: unknown };
    if (typeof entry.id !== 'string') {
      throw new Error(`geography: id острова должен быть строкой, получено ${String(entry.id)}`);
    }
    const id = entry.id;
    validateIslandId(id);
    if (declared.has(id)) {
      throw new Error(`geography: остров "${id}" объявлен дважды`);
    }
    declared.add(id);

    if (entry.name !== undefined && typeof entry.name !== 'string') {
      throw new Error(`geography: у острова "${id}" name должно быть строкой`);
    }
    if (entry.kind !== undefined && !isIslandKind(entry.kind)) {
      throw new Error(`geography: у острова "${id}" неизвестный kind "${String(entry.kind)}"`);
    }

    const island: { id: string; name?: string; kind?: 'core' | 'frontier' | 'dead' } = { id };
    if (entry.name !== undefined) island.name = entry.name;
    if (entry.kind !== undefined) island.kind = entry.kind;
    sortedIslands.push(island);
  }
  sortedIslands.sort((a, b) => compareId(a.id, b.id));

  const sortedRoutes: RouteConfig[] = [];
  const seenRoutes = new Set<string>();
  if (routes !== undefined) {
    if (!Array.isArray(routes)) {
      throw new Error('geography: секция routes должна быть списком маршрутов');
    }
    for (const raw of routes) {
      if (typeof raw !== 'object' || raw === null) {
        throw new Error('geography: маршрут должен быть объектом с полями from, to, ticks');
      }
      const entry = raw as { from?: unknown; to?: unknown; ticks?: unknown };
      if (typeof entry.from !== 'string' || typeof entry.to !== 'string') {
        throw new Error('geography: маршрут должен задавать from и to строками');
      }
      const from = entry.from;
      const to = entry.to;
      if (!declared.has(from)) {
        throw new Error(`geography: маршрут ссылается на необъявленный остров "${from}"`);
      }
      if (!declared.has(to)) {
        throw new Error(`geography: маршрут ссылается на необъявленный остров "${to}"`);
      }
      if (from === to) {
        throw new Error(`geography: маршрут "${from}" ведёт сам в себя`);
      }
      if (!isPositiveInt(entry.ticks)) {
        throw new Error(
          `geography: у маршрута "${from}"—"${to}" ticks должно быть целым ≥ 1, получено ${String(entry.ticks)}`,
        );
      }
      // Маршрут ненаправленный: пара (from, to) и (to, from) — один и тот же.
      const key = compareId(from, to) <= 0 ? `${from}|${to}` : `${to}|${from}`;
      if (seenRoutes.has(key)) {
        throw new Error(`geography: маршрут "${from}"—"${to}" объявлен дважды`);
      }
      seenRoutes.add(key);
      sortedRoutes.push({ from, to, ticks: entry.ticks });
    }
  }
  sortedRoutes.sort((a, b) => {
    const byFrom = compareId(a.from, b.from);
    if (byFrom !== 0) return byFrom;
    return compareId(a.to, b.to);
  });

  return { islands: sortedIslands, routes: sortedRoutes };
}

/**
 * Кратчайшее расстояние в тиках между островами (алгоритм Дейкстры по
 * ненаправленным маршрутам). 0, если from === to; null, если остров не
 * объявлен или пути между ними нет. Неизвестный id важнее совпадения
 * from === to: необъявленного острова для географии не существует.
 */
export function islandDistance(geography: Geography, from: string, to: string): number | null {
  const ids = geography.islands.map((island) => island.id).sort(compareId);
  if (!ids.includes(from) || !ids.includes(to)) return null;
  if (from === to) return 0;

  const distances = new Map<string, number>();
  for (const id of ids) {
    distances.set(id, Number.POSITIVE_INFINITY);
  }
  distances.set(from, 0);

  const visited = new Set<string>();
  while (visited.size < ids.length) {
    // Ближайший необработанный остров; ids отсортированы, поэтому выбор
    // при равных расстояниях детерминирован.
    let current: string | null = null;
    let best = Number.POSITIVE_INFINITY;
    for (const id of ids) {
      if (visited.has(id)) continue;
      const distance = distances.get(id) ?? Number.POSITIVE_INFINITY;
      if (distance < best) {
        best = distance;
        current = id;
      }
    }
    if (current === null) break;
    visited.add(current);

    for (const route of geography.routes) {
      let neighbour: string | null = null;
      if (route.from === current) neighbour = route.to;
      else if (route.to === current) neighbour = route.from;
      if (neighbour === null || visited.has(neighbour)) continue;
      const candidate = best + route.ticks;
      if (candidate < (distances.get(neighbour) ?? Number.POSITIVE_INFINITY)) {
        distances.set(neighbour, candidate);
      }
    }
  }

  const result = distances.get(to) ?? Number.POSITIVE_INFINITY;
  return Number.isFinite(result) ? result : null;
}
