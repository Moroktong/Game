/**
 * Правила слоёв: импорты идут только вниз.
 *
 * Порядок снизу вверх:
 *   база      — src/core/rng.ts, hash.ts, calendar.ts, ledger.ts, types.ts
 *   ядро      — src/core/world.ts
 *   прототип  — src/prototype/*
 *   верх      — src/sim/*, src/ui/*
 *
 * Тест читает исходники и разбирает import/export ... from и require(...).
 * Код не чинит: нарушения либо перечислены явными исключениями с TODO,
 * либо валят тест.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

import { describe, expect, it } from 'vitest';

const SRC = resolve('src');

type Layer = 'base' | 'core' | 'prototype' | 'top';

const LAYER_ORDER: Record<Layer, number> = {
  base: 0,
  core: 1,
  prototype: 2,
  top: 3,
};

const BASE_FILES = new Set([
  'core/rng.ts',
  'core/hash.ts',
  'core/calendar.ts',
  'core/ledger.ts',
  'core/types.ts',
]);

/** Явные исключения из правила «только вниз»: prototype → core и верх → core/prototype. */
const ALLOWED_UP_EDGES = new Set(['prototype->core', 'top->core', 'top->prototype']);

/**
 * TODO: текущие нарушения правила 1 — файлы одного слоя (src/ui) импортируют
 * друг друга. Код в этой задаче не чиним, исключения только фиксируют факт.
 */
const TODO_SAME_LAYER_EXCEPTIONS = new Set([
  'ui/main.tsx->ui/app.tsx',
  'ui/main.tsx->ui/engine.ts',
  'ui/app.tsx->ui/engine.ts',
]);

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
  if (pathInSrc === 'core/world.ts') return 'core';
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

function edgesInLayer(): Edge[] {
  return EDGES.filter((edge) => {
    const fromLayer = FILE_LAYERS.get(edge.from) as Layer;
    const toLayer = FILE_LAYERS.get(edge.to) as Layer;
    return LAYER_ORDER[toLayer] >= LAYER_ORDER[fromLayer];
  });
}

describe('слои: состав src', () => {
  it('все файлы src отнесены к известному слою', () => {
    expect(UNCLASSIFIED).toEqual([]);

    const layers = [...FILE_LAYERS.values()];
    expect(layers.filter((layer) => layer === 'base')).toHaveLength(BASE_FILES.size);
    expect(layers.filter((layer) => layer === 'core')).toHaveLength(1);
    expect(layers.filter((layer) => layer === 'prototype').length).toBeGreaterThan(0);
    expect(layers.filter((layer) => layer === 'top').length).toBeGreaterThan(0);
  });
});

describe('слои: импорты', () => {
  it('тест видит известные импорты', () => {
    expect(EDGES.length).toBeGreaterThan(0);
    expect(EDGES).toContainEqual({ from: 'prototype/market.ts', to: 'core/world.ts' });
    expect(EDGES).toContainEqual({ from: 'ui/engine.ts', to: 'prototype/market.ts' });
  });

  it('файл импортирует только слои ниже, кроме явных исключений', () => {
    const violations = edgesInLayer().filter((edge) => {
      const fromLayer = FILE_LAYERS.get(edge.from) as Layer;
      const toLayer = FILE_LAYERS.get(edge.to) as Layer;
      if (ALLOWED_UP_EDGES.has(`${fromLayer}->${toLayer}`)) return false;
      if (TODO_SAME_LAYER_EXCEPTIONS.has(`${edge.from}->${edge.to}`)) return false;
      return true;
    });

    expect(violations).toEqual([]);
  });

  it('sim и ui не импортируют друг друга', () => {
    const violations = EDGES.filter(
      (edge) =>
        (edge.from.startsWith('sim/') && edge.to.startsWith('ui/')) ||
        (edge.from.startsWith('ui/') && edge.to.startsWith('sim/')),
    );

    expect(violations).toEqual([]);
  });

  it('файлы базы не импортируют world.ts', () => {
    const violations = EDGES.filter(
      (edge) => FILE_LAYERS.get(edge.from) === 'base' && edge.to === 'core/world.ts',
    );

    expect(violations).toEqual([]);
  });
});
