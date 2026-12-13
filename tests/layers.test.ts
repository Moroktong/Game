/**
 * Правила слоёв: импорты идут только внутрь своего слоя и вниз.
 *
 * Порядок снизу вверх:
 *   база      — src/core/rng.ts, hash.ts, calendar.ts, ledger.ts, types.ts
 *   ядро      — src/core/world.ts, enterprise.ts, energy.ts, market.ts,
 *               contracts.ts, report.ts, stage2.ts, action.ts и будущие механики
 *   прототип  — src/prototype/*
 *   верх      — src/sim/*, src/ui/*
 *
 * Файл может импортировать файлы своего слоя и любого нижнего слоя. Импорт
 * файла из слоя выше запрещён. Дополнительно файлы базы не импортируют
 * core/world.ts, а sim и ui не импортируют друг друга.
 *
 * Тест читает исходники и разбирает import/export ... from и require(...).
 * Сами правила вынесены в функцию checkLayerRules и проверяются ещё и на
 * искусственном наборе импортов, чтобы тест не мог остаться пустым.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

import { describe, expect, it } from 'vitest';

const SRC = resolve('src');

const BASE_FILES = new Set([
  'core/rng.ts',
  'core/hash.ts',
  'core/calendar.ts',
  'core/ledger.ts',
  'core/types.ts',
  'core/aggregates.ts',
]);

const CORE_BASE_EXCLUDE = new Set([
  'rng.ts',
  'hash.ts',
  'calendar.ts',
  'ledger.ts',
  'types.ts',
  'world.ts',
]);

/** Читает src/core/ и возвращает множество имён файлов механик ядра (без базы и world.ts). */
function readCoreMechanicFiles(): Set<string> {
  const coreDir = join(SRC, 'core');
  const files = readdirSync(coreDir);
  const mechanics = new Set<string>();
  for (const file of files) {
    if (file.endsWith('.ts') && !CORE_BASE_EXCLUDE.has(file)) {
      mechanics.add(`core/${file}`);
    }
  }
  return mechanics;
}

const CORE_MECHANIC_FILES = readCoreMechanicFiles();

type Layer = 'base' | 'core' | 'prototype' | 'top';

const LAYER_ORDER: Record<Layer, number> = {
  base: 0,
  core: 1,
  prototype: 2,
  top: 3,
};

const IMPORT_STATEMENT = /^\s*import\s+(?:type\s+)?[^'"]*?['"]([^'"]+)['"]/gm;
const EXPORT_FROM = /^\s*export\s+(?:type\s+)?(?:\*|\{[^}]*\})\s*from\s*['"]([^'"]+)['"]/gm;
const REQUIRE_CALL = /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

function collectSourceFiles(dir: string): string[] {
  const result: string[] = [];
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry);
    if (statSync(fullPath).isDirectory()) {
      result.push(...collectSourceFiles(fullPath));
      continue;
    }
    if (entry.endsWith('.ts') || entry.endsWith('.tsx')) {
      result.push(fullPath);
    }
  }
  return result;
}

function toSrcPath(file: string): string {
  return relative(SRC, file).split(sep).join('/');
}

function layerOf(pathInSrc: string): Layer | null {
  if (BASE_FILES.has(pathInSrc)) return 'base';
  if (CORE_MECHANIC_FILES.has(pathInSrc) || pathInSrc === 'core/world.ts') return 'core';
  if (pathInSrc.startsWith('prototype/')) return 'prototype';
  if (pathInSrc.startsWith('sim/') || pathInSrc.startsWith('ui/')) return 'top';
  return null;
}

function matchAll(pattern: RegExp, source: string): string[] {
  const found: string[] = [];
  const regex = new RegExp(pattern.source, pattern.flags);
  let match = regex.exec(source);
  while (match !== null) {
    found.push(match[1]);
    match = regex.exec(source);
  }
  return found;
}

function importSpecifiers(file: string): string[] {
  const source = readFileSync(file, 'utf8');
  return [
    ...matchAll(IMPORT_STATEMENT, source),
    ...matchAll(EXPORT_FROM, source),
    ...matchAll(REQUIRE_CALL, source),
  ];
}

/** Относительный импорт внутри src; всё остальное (пакеты, data/*.json) не слой. */
function resolveImport(fromFile: string, specifier: string): string | null {
  if (!specifier.startsWith('.')) return null;
  const base = resolve(dirname(fromFile), specifier);
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    join(base, 'index.ts'),
    join(base, 'index.tsx'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

const FILES = collectSourceFiles(SRC);

const FILE_LAYERS = new Map<string, Layer>();
const UNCLASSIFIED: string[] = [];
for (const file of FILES) {
  const pathInSrc = toSrcPath(file);
  const layer = layerOf(pathInSrc);
  if (layer === null) {
    UNCLASSIFIED.push(pathInSrc);
  } else {
    FILE_LAYERS.set(pathInSrc, layer);
  }
}

interface Edge {
  from: string;
  to: string;
}

type ViolationKind = 'up' | 'sim-ui' | 'base-world';

interface Violation extends Edge {
  kind: ViolationKind;
}

/**
 * Проверяет импорты по правилам слоёв и возвращает нарушения.
 * Импорт своего слоя и любого нижнего слоя разрешён.
 */
function checkLayerRules(edges: Edge[]): Violation[] {
  const violations: Violation[] = [];

  for (const edge of edges) {
    const fromLayer = layerOf(edge.from);
    const toLayer = layerOf(edge.to);
    if (fromLayer === null || toLayer === null) continue;

    if (LAYER_ORDER[toLayer] > LAYER_ORDER[fromLayer]) {
      violations.push({ kind: 'up', ...edge });
    }

    const simToUi = edge.from.startsWith('sim/') && edge.to.startsWith('ui/');
    const uiToSim = edge.from.startsWith('ui/') && edge.to.startsWith('sim/');
    if (simToUi || uiToSim) {
      violations.push({ kind: 'sim-ui', ...edge });
    }

    if (fromLayer === 'base' && edge.to === 'core/world.ts') {
      violations.push({ kind: 'base-world', ...edge });
    }
  }

  return violations;
}

function collectEdges(): Edge[] {
  const edges: Edge[] = [];
  for (const from of FILE_LAYERS.keys()) {
    const file = join(SRC, from);
    for (const specifier of importSpecifiers(file)) {
      const target = resolveImport(file, specifier);
      if (target === null) continue;
      const to = toSrcPath(target);
      if (!FILE_LAYERS.has(to)) continue;
      edges.push({ from, to });
    }
  }
  return edges;
}

const EDGES = collectEdges();
const VIOLATIONS = checkLayerRules(EDGES);

describe('слои: состав src', () => {
  it('все файлы src отнесены к известному слою', () => {
    expect(UNCLASSIFIED).toEqual([]);

    const layers = [...FILE_LAYERS.values()];
    expect(layers.filter((layer) => layer === 'base')).toHaveLength(BASE_FILES.size);
    expect(FILE_LAYERS.get('core/world.ts')).toBe('core');
    expect(FILE_LAYERS.get('core/enterprise.ts')).toBe('core');
    expect(FILE_LAYERS.get('core/energy.ts')).toBe('core');
    expect(FILE_LAYERS.get('core/action.ts')).toBe('core');
    expect(layers.filter((layer) => layer === 'prototype').length).toBeGreaterThan(0);
    expect(layers.filter((layer) => layer === 'top').length).toBeGreaterThan(0);
  });

  it('в src/core нет файлов вне базы и слоя ядра', () => {
    // Проверка идёт по каталогу: layerOf читает src/core/ динамически,
    // поэтому любой новый .ts файл в core автоматически становится механикой ядра.
    const stray = FILES.map(toSrcPath).filter(
      (path) => path.startsWith('core/') && !BASE_FILES.has(path) && !CORE_MECHANIC_FILES.has(path) && path !== 'core/world.ts',
    );

    expect(stray).toEqual([]);
  });
});

describe('слои: импорты', () => {
  it('тест видит известные импорты', () => {
    expect(EDGES.length).toBeGreaterThan(0);
    expect(EDGES).toContainEqual({ from: 'prototype/market.ts', to: 'core/world.ts' });
    expect(EDGES).toContainEqual({ from: 'ui/engine.ts', to: 'prototype/market.ts' });
    expect(EDGES).toContainEqual({ from: 'core/enterprise.ts', to: 'core/energy.ts' });
  });

  it('нет импортов вверх, между sim и ui и из базы в world.ts', () => {
    expect(VIOLATIONS).toEqual([]);
  });

  it('проверка не считает нарушением импорты своего и нижних слоёв', () => {
    const allowed: Edge[] = [
      { from: 'ui/app.tsx', to: 'ui/engine.ts' },
      { from: 'core/ledger.ts', to: 'core/types.ts' },
      { from: 'core/world.ts', to: 'core/rng.ts' },
      { from: 'prototype/market.ts', to: 'core/world.ts' },
      { from: 'sim/cli.ts', to: 'prototype/market.ts' },
    ];

    expect(checkLayerRules(allowed)).toEqual([]);
  });

  it('проверка находит нарушения в искусственном наборе импортов', () => {
    const synthetic: Edge[] = [
      { from: 'core/rng.ts', to: 'core/world.ts' },
      { from: 'ui/app.tsx', to: 'sim/cli.ts' },
      { from: 'sim/cli.ts', to: 'ui/app.tsx' },
      { from: 'prototype/market.ts', 'to': 'ui/engine.ts' },
    ];

    const violations = checkLayerRules(synthetic);

    expect(violations).toContainEqual({ kind: 'up', from: 'core/rng.ts', to: 'core/world.ts' });
    expect(violations).toContainEqual({
      kind: 'base-world',
      from: 'core/rng.ts',
      to: 'core/world.ts',
    });
    expect(violations).toContainEqual({ kind: 'sim-ui', from: 'ui/app.tsx', to: 'sim/cli.ts' });
    expect(violations).toContainEqual({ kind: 'sim-ui', from: 'sim/cli.ts', to: 'ui/app.tsx' });
    expect(violations).toContainEqual({
      kind: 'up',
      from: 'prototype/market.ts',
      to: 'ui/engine.ts',
    });
    expect(violations).toHaveLength(5);
  });

  it('негативная проверка: намеренное нарушение слоя заставляет тест падать', () => {
    // Симулируем импорт из базы в core/mechanic (вверх по слоям).
    // Это искусственный edge, который должен быть пойман как нарушение 'up'.
    const violationEdge: Edge[] = [
      { from: 'core/rng.ts', to: 'core/enterprise.ts' },
    ];

    const violations = checkLayerRules(violationEdge);

    // Проверяем, что нарушение обнаружено
    expect(violations).toHaveLength(1);
    expect(violations[0]).toEqual({ kind: 'up', from: 'core/rng.ts', to: 'core/enterprise.ts' });

    // Дополнительно: проверка base-world (база не должна импортировать world.ts)
    const baseWorldViolation: Edge[] = [
      { from: 'core/rng.ts', to: 'core/world.ts' },
    ];
    const baseWorldViolations = checkLayerRules(baseWorldViolation);
    expect(baseWorldViolations).toHaveLength(2); // 'up' + 'base-world'
    expect(baseWorldViolations).toContainEqual({ kind: 'up', from: 'core/rng.ts', to: 'core/world.ts' });
    expect(baseWorldViolations).toContainEqual({ kind: 'base-world', from: 'core/rng.ts', to: 'core/world.ts' });

    // Проверка sim-ui нарушения
    const simUiViolation: Edge[] = [
      { from: 'sim/cli.ts', to: 'ui/engine.ts' },
    ];
    const simUiViolations = checkLayerRules(simUiViolation);
    expect(simUiViolations).toHaveLength(1);
    expect(simUiViolations[0]).toEqual({ kind: 'sim-ui', from: 'sim/cli.ts', to: 'ui/engine.ts' });
  });
});
