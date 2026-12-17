/**
 * T2 (spec ui-e2, §7): полнота карты отказов.
 * Все точечные литералы 'x.y' из src/core/{planet,tech,licence}.ts плюс
 * базовый список ActionReason из src/core/action.ts — ключи REFUSAL_MESSAGES;
 * неизвестный литерал refusalMessage возвращает как есть.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { REFUSAL_MESSAGES, refusalMessage } from '../../src/ui/refusal';

function readCore(file: string): string {
  return readFileSync(resolve('src/core', file), 'utf8');
}

/** Точечные литералы вида 'planet.no_planet' в исходнике ядра. */
function dottedLiterals(source: string): string[] {
  const found: string[] = [];
  for (const match of source.matchAll(/'([a-z_]+\.[a-z_]+)'/g)) {
    const literal = match[1];
    if (literal !== undefined && !found.includes(literal)) found.push(literal);
  }
  return found;
}

/** Базовый список ActionReason из action.ts: все строковые литералы объявления. */
function baseReasons(): string[] {
  const source = readCore('action.ts');
  const block = /export type ActionReason =([\s\S]*?);/.exec(source);
  if (block === null) throw new Error('ActionReason не найден в src/core/action.ts');
  const reasons: string[] = [];
  for (const match of (block[1] ?? '').matchAll(/'([a-z_.]+)'/g)) {
    const literal = match[1];
    if (literal !== undefined && !reasons.includes(literal)) reasons.push(literal);
  }
  return reasons;
}

describe('карта отказов (spec ui-e2, T2)', () => {
  it('каждый литерал причины из ядра имеет русское сообщение', () => {
    const base = baseReasons();
    expect(base).toContain('ok');
    expect(base).toContain('bad_quantity');
    expect(base).toContain('no_money');
    expect(base.length).toBe(14);

    const planet = dottedLiterals(readCore('planet.ts'));
    const tech = dottedLiterals(readCore('tech.ts'));
    const licence = dottedLiterals(readCore('licence.ts'));
    const all = [...new Set([...base, ...planet, ...tech, ...licence])];

    expect(planet.length).toBeGreaterThan(0);
    expect(tech.length).toBeGreaterThan(0);
    expect(licence.length).toBeGreaterThan(0);

    const uncovered: string[] = [];
    for (const literal of all) {
      if (!Object.prototype.hasOwnProperty.call(REFUSAL_MESSAGES, literal)) {
        uncovered.push(literal);
      }
    }
    expect(uncovered).toEqual([]);

    for (const literal of all) {
      const message = refusalMessage(literal);
      expect(message).not.toBe(literal);
      expect(message.length).toBeGreaterThan(0);
    }
  });

  it('в карте нет лишних ключей вне найденных литералов ядра', () => {
    const base = baseReasons();
    const planet = dottedLiterals(readCore('planet.ts'));
    const tech = dottedLiterals(readCore('tech.ts'));
    const licence = dottedLiterals(readCore('licence.ts'));
    const all = new Set([...base, ...planet, ...tech, ...licence]);

    const extra = Object.keys(REFUSAL_MESSAGES).filter((key) => !all.has(key));
    expect(extra).toEqual([]);
    expect(Object.keys(REFUSAL_MESSAGES).length).toBe(all.size);
  });

  it('неизвестный литерал возвращается как есть', () => {
    expect(refusalMessage('nonsense.code')).toBe('nonsense.code');
    expect(refusalMessage('')).toBe('');
    expect(refusalMessage('unknown_thing')).toBe('unknown_thing');
  });
});
