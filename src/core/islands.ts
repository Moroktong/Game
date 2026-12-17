/**
 * Острова: пространство имён для id счетов книги.
 *
 * Счёт острова получает id вида `остров:счёт`; сценарии без островов
 * сохраняют прежние id байт в байт. Разделитель — `:`; id острова ограничен
 * [a-z0-9-], поэтому префиксация однозначна (обратима). Символ `|` в id
 * счетов по-прежнему запрещён: на нём строится ключ агрегатов проводок.
 *
 * Случайности и часов здесь нет: только строки.
 */

/** Остров по умолчанию: id счёта остаётся как есть. */
export const DEFAULT_ISLAND = '';

/** Допустимый id острова: строчные латинские буквы, цифры и дефис, с буквы/цифры. */
const ISLAND_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

/**
 * Итоговый id счёта: остров не задан или пуст — id без изменений,
 * иначе `${island}:${accountId}`.
 */
export function islandAccountId(island: string | undefined, accountId: string): string {
  if (island === undefined || island === DEFAULT_ISLAND) return accountId;
  return `${island}:${accountId}`;
}

/** Проверяет id острова; при нарушении бросает Error. */
export function validateIslandId(island: string): void {
  if (typeof island !== 'string' || !ISLAND_PATTERN.test(island)) {
    throw new Error(`islands: недопустимый id острова "${String(island)}"`);
  }
}

/**
 * Проверяет набор id счетов: непустой, без пустых строк, без `|` и без
 * повторов. При нарушении бросает Error.
 */
export function validateAccountIds(ids: Iterable<string>): void {
  const list = [...ids];
  if (list.length === 0) {
    throw new Error('islands: список id счетов пуст');
  }

  const seen = new Set<string>();
  for (const id of list) {
    if (typeof id !== 'string' || id === '') {
      throw new Error('islands: id счёта должен быть непустой строкой');
    }
    if (id.includes('|')) {
      throw new Error(`islands: id счёта "${id}" не должен содержать "|"`);
    }
    if (seen.has(id)) {
      throw new Error(`islands: id счёта "${id}" объявлен дважды`);
    }
    seen.add(id);
  }
}
