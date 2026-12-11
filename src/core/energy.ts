/**
 * Энергия ядра этапа 2: два источника фиксированной мощности.
 *
 * - «реактор» даёт свою мощность, пока на складе есть топливо: каждый тик он
 *   съедает 1 единицу товара «топливо». Нет топлива — мощность 0.
 * - «солнечный» даёт свою мощность и товара не расходует.
 *
 * Мощность не копится и не делится: заявка получает потребность целиком или
 * простаивает. Порядок раздачи — по возрастанию id заявки, детерминированный
 * и не зависящий от локали.
 *
 * Файл ничего не знает про предприятие и деньги: на входе склад и источники.
 */

/** Товар → количество. Нет ключа — ноль. */
export type Stock = Record<string, number>;

/** id товара, который расходует реактор. */
export const FUEL_GOOD = 'fuel';

/** Сколько единиц топлива реактор съедает за тик. */
export const FUEL_PER_TICK = 1;

export interface ReactorSource {
  readonly kind: 'reactor';
  readonly id: string;
  /** Мощность за тик, целое. */
  readonly power: number;
}

export interface SolarSource {
  readonly kind: 'solar';
  readonly id: string;
  /** Мощность за тик, целое. */
  readonly power: number;
}

export type EnergySource = ReactorSource | SolarSource;

/** Сколько мощности дали источники за тик и сколько топлива ушло со склада. */
export interface PowerDraw {
  readonly power: number;
  readonly fuelUsed: number;
}

/** Заявка модуля на мощность. */
export interface PowerRequest {
  readonly id: string;
  /** Потребность за тик, целое. */
  readonly power: number;
}

/** Сравнение строк по коду символа: не зависит от локали. */
export function compareId(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function checkWhole(label: string, value: number): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`energy: ${label} должна быть целой неотрицательной, получено ${value}`);
  }
}

/**
 * Мощность источников на один тик. Источники перебираются по возрастанию id;
 * реактор запускается, только если на складе есть топливо, и сразу списывает
 * его. Склад меняется на месте.
 */
export function drawPower(stock: Stock, sources: readonly EnergySource[]): PowerDraw {
  const ordered = [...sources].sort((a, b) => compareId(a.id, b.id));
  let power = 0;
  let fuelUsed = 0;

  for (const source of ordered) {
    checkWhole(`мощность источника "${source.id}"`, source.power);

    if (source.kind === 'solar') {
      power += source.power;
      continue;
    }

    if ((stock[FUEL_GOOD] ?? 0) < FUEL_PER_TICK) continue;
    stock[FUEL_GOOD] = (stock[FUEL_GOOD] ?? 0) - FUEL_PER_TICK;
    fuelUsed += FUEL_PER_TICK;
    power += source.power;
  }

  return { power, fuelUsed };
}

/**
 * id заявок, которым мощности достало, в порядке возрастания id.
 *
 * Заявки идут по порядку id; заявка получает всю потребность, пока хватает
 * мощности. На первой не поместившейся заявке раздача останавливается: она и
 * все следующие простаивают, остаток мощности пропадает.
 */
export function grantPower(requests: readonly PowerRequest[], power: number): string[] {
  checkWhole('доступная мощность', power);

  const ordered = [...requests].sort((a, b) => compareId(a.id, b.id));
  const granted: string[] = [];
  let left = power;

  for (const request of ordered) {
    checkWhole(`потребность заявки "${request.id}"`, request.power);
    if (request.power > left) break;
    left -= request.power;
    granted.push(request.id);
  }

  return granted;
}
