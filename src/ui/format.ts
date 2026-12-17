/**
 * Формат денег для новых экранов (spec ui-e1, D8).
 * Деньги в ядре — целые сотые доли кредита; форматтер только отображение:
 * знак, пробелы между тысячами, запятая перед сотыми, суффикс «кр».
 * Например: 0 → «0,00 кр», 123456789 → «1 234 567,89 кр», -50 → «-0,50 кр».
 * Целочисленная арифметика через строку: максимум безопасного целого
 * (9007199254740991) не теряет точность.
 */
export function formatMoney(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const digits = String(Math.abs(Math.trunc(cents))).padStart(3, '0');
  const whole = digits.slice(0, -2);
  const fraction = digits.slice(-2);
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${sign}${grouped},${fraction} кр`;
}
