/**
 * Игровой календарь без обращения к часам системы.
 * Дни считаются от 1970-01-01 (proleptic Gregorian), алгоритм Hinnant.
 */

export interface GameDate {
  year: number;
  month: number;
  day: number;
  hour: number;
}

export interface CivilDate {
  year: number;
  month: number;
  day: number;
}

const DAYS_PER_ERA = 146097;

export function civilFromDays(daysSinceEpoch: number): CivilDate {
  const z = Math.floor(daysSinceEpoch) + 719468;
  const era = Math.floor(z / DAYS_PER_ERA);
  const dayOfEra = z - era * DAYS_PER_ERA;
  const yearOfEra = Math.floor(
    (dayOfEra - Math.floor(dayOfEra / 1460) + Math.floor(dayOfEra / 36524) - Math.floor(dayOfEra / 146096)) / 365,
  );
  const year = yearOfEra + era * 400;
  const dayOfYear = dayOfEra - (365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100));
  const mp = Math.floor((5 * dayOfYear + 2) / 153);
  const day = dayOfYear - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp < 10 ? mp + 3 : mp - 9;
  return { year: year + (month <= 2 ? 1 : 0), month, day };
}

export function daysFromCivil(year: number, month: number, day: number): number {
  const y = year - (month <= 2 ? 1 : 0);
  const era = Math.floor(y / 400);
  const yearOfEra = y - era * 400;
  const mp = month > 2 ? month - 3 : month + 9;
  const dayOfYear = Math.floor((153 * mp + 2) / 5) + day - 1;
  const dayOfEra = yearOfEra * 365 + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100) + dayOfYear;
  return era * DAYS_PER_ERA + dayOfEra - 719468;
}

export function gameDate(startEpochDay: number, tick: number, hoursPerDay = 24): GameDate {
  const safeTick = Math.max(0, Math.floor(tick));
  const dayIndex = startEpochDay + Math.floor(safeTick / hoursPerDay);
  const civil = civilFromDays(dayIndex);
  return { year: civil.year, month: civil.month, day: civil.day, hour: safeTick % hoursPerDay };
}

function pad(value: number, width = 2): string {
  return String(value).padStart(width, '0');
}

export function formatGameDate(date: GameDate): string {
  return `${pad(date.year, 4)}-${pad(date.month)}-${pad(date.day)} ${pad(date.hour)}:00`;
}
