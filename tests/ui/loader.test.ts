import { describe, expect, it } from 'vitest';

import { loadScenarios } from '../../src/ui/loader';

const entries = loadScenarios();

describe('загрузчик сценариев (spec ui-e1, T1)', () => {
  it('видит все файлы data/scenarios: 16 записей, 14 stage2, 1 prototype, 1 unknown', () => {
    // В базе после licences 16 файлов (spec писал 15/13 до stage2-licences).
    expect(entries).toHaveLength(16);
    expect(entries.filter((entry) => entry.kind === 'stage2')).toHaveLength(14);
    expect(entries.filter((entry) => entry.kind === 'prototype')).toHaveLength(1);
    expect(entries.filter((entry) => entry.kind === 'unknown')).toHaveLength(1);
  });

  it('определяет вид по форме данных: stage2 первым, затем prototype, иначе unknown', () => {
    const stage2 = entries.filter((entry) => entry.kind === 'stage2');
    for (const entry of stage2) {
      const data = entry.data as { enterprises?: unknown; markets?: unknown };
      expect(Array.isArray(data.enterprises)).toBe(true);
    }

    const prototype = entries.filter((entry) => entry.kind === 'prototype');
    expect(prototype.map((entry) => entry.file)).toEqual(['prototype-market.json']);
    const prototypeData = prototype[0]?.data as { markets?: unknown; enterprises?: unknown };
    expect(Array.isArray(prototypeData.markets)).toBe(true);
    expect(Array.isArray(prototypeData.enterprises)).toBe(false);

    const unknown = entries.filter((entry) => entry.kind === 'unknown');
    expect(unknown.map((entry) => entry.file)).toEqual(['base.json']);
    const unknownData = unknown[0]?.data as { enterprises?: unknown; markets?: unknown };
    expect(Array.isArray(unknownData.enterprises)).toBe(false);
    expect(Array.isArray(unknownData.markets)).toBe(false);
  });

  it('возвращает id и name из данных сценария', () => {
    const byFile = new Map(entries.map((entry) => [entry.file, entry]));
    expect(byFile.get('stage2-planet.json')).toMatchObject({
      file: 'stage2-planet.json',
      id: 'stage2-planet',
      kind: 'stage2',
    });
    expect(byFile.get('stage2-licences.json')).toMatchObject({
      file: 'stage2-licences.json',
      id: 'stage2-licences',
      kind: 'stage2',
    });
    expect(byFile.get('prototype-market.json')).toMatchObject({
      file: 'prototype-market.json',
      id: 'prototype-market',
      name: 'Прототип рынка',
      kind: 'prototype',
    });
    expect(byFile.get('base.json')).toMatchObject({
      file: 'base.json',
      id: 'base',
      name: 'Базовая экономика',
      kind: 'unknown',
    });
  });

  it('сортирует по имени файла', () => {
    const files = entries.map((entry) => entry.file);
    const sorted = files.slice().sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
    expect(files).toEqual(sorted);
    expect(new Set(files).size).toBe(files.length);
  });

  it('чистая и идемпотентная: повторный вызов даёт тот же результат, данные не меняются', () => {
    const before = JSON.stringify(entries.map((entry) => entry.data));
    const again = loadScenarios();
    expect(again.map((entry) => entry.file)).toEqual(entries.map((entry) => entry.file));
    expect(again.map((entry) => entry.id)).toEqual(entries.map((entry) => entry.id));
    expect(again.map((entry) => entry.kind)).toEqual(entries.map((entry) => entry.kind));
    expect(again).toEqual(entries);
    expect(JSON.stringify(entries.map((entry) => entry.data))).toBe(before);
  });
});
