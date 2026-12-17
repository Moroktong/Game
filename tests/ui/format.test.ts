import { describe, expect, it } from 'vitest';

import { formatMoney } from '../../src/ui/format';

describe('formatMoney (spec ui-e1, T2)', () => {
  it('форматирует ноль, положительные и отрицательные суммы', () => {
    expect(formatMoney(0)).toBe('0,00 кр');
    expect(formatMoney(1)).toBe('0,01 кр');
    expect(formatMoney(99)).toBe('0,99 кр');
    expect(formatMoney(100)).toBe('1,00 кр');
    expect(formatMoney(-50)).toBe('-0,50 кр');
    expect(formatMoney(-100)).toBe('-1,00 кр');
    expect(formatMoney(123456789)).toBe('1 234 567,89 кр');
    expect(formatMoney(-123456789)).toBe('-1 234 567,89 кр');
  });

  it('ставит пробел на границах тысяч', () => {
    expect(formatMoney(99999)).toBe('999,99 кр');
    expect(formatMoney(100000)).toBe('1 000,00 кр');
    expect(formatMoney(999999)).toBe('9 999,99 кр');
    expect(formatMoney(1000000)).toBe('10 000,00 кр');
    expect(formatMoney(99999999)).toBe('999 999,99 кр');
    expect(formatMoney(100000000)).toBe('1 000 000,00 кр');
  });

  it('не теряет точность на максимуме безопасного целого', () => {
    expect(formatMoney(Number.MAX_SAFE_INTEGER)).toBe('90 071 992 547 409,91 кр');
    expect(formatMoney(Number.MIN_SAFE_INTEGER)).toBe('-90 071 992 547 409,91 кр');
  });
});
