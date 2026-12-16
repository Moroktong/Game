/**
 * Экономические стоки мира этапа 2: налог с оборота, содержание за тик и
 * плата за энергию.
 *
 * Вызывается один раз за тик, В КОНЦЕ тика, после шага рынка. Деньги движутся
 * только проводками post() из книги: файл не меняет балансы сам.
 *
 * Детерминизм: случайности нет, предприятия перебираются по возрастанию id,
 * порядок проводок у предприятия постоянный — tax, upkeep, energy_pay. Суммы
 * целые, в сотых долях кредита. Все ставки нулевые — стоки выключены, шаг
 * ничего не делает (поведение мира не меняется).
 *
 * Файл ничего не знает про сценарий и рынок: на входе готовый мир этапа 2.
 */
import { aggregateTotals } from './aggregates';
import { accountIds, post } from './ledger';
import { compareId } from './energy';
import type { Stage2World } from './stage2';

/** Ставки стоков. Ноль в любой ставке выключает соответствующий сток. */
export interface SinkRates {
  /** Базисные пункты с оборота; 0 = выключено. */
  readonly taxRateBp: number;
  /** Сотые доли кредита за тик; 0 = выключено. */
  readonly upkeepPerTick: number;
  /** Сотые доли кредита за единицу мощности; 0 = выключено. */
  readonly energyPricePerUnit: number;
}

/** Ставки из сценария: любой член может отсутствовать, это ноль. */
export interface SinkRatesInput {
  readonly taxRateBp?: number;
  readonly upkeepPerTick?: number;
  readonly energyPricePerUnit?: number;
}

/** Выключенные стоки: все ставки нулевые. */
export const ZERO_SINK_RATES: SinkRates = {
  taxRateBp: 0,
  upkeepPerTick: 0,
  energyPricePerUnit: 0,
};

function parseRate(owner: string, member: keyof SinkRates, value: number | undefined): number {
  if (value === undefined) return 0;
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(
      `sinks: scenario "${owner}" ${member} must be a non-negative integer, got ${value}`,
    );
  }
  return value;
}

/**
 * Разбирает ставки стоков из описания сценария.
 * Не задано вовсе — ZERO_SINK_RATES; отсутствующий член — ноль.
 * Нецелое или отрицательное значение — ошибка с id сценария в сообщении.
 * Входные данные не меняются, возвращается свежий объект.
 */
export function parseSinkRates(owner: string, raw: SinkRatesInput | undefined): SinkRates {
  if (raw === undefined) return ZERO_SINK_RATES;

  return {
    taxRateBp: parseRate(owner, 'taxRateBp', raw.taxRateBp),
    upkeepPerTick: parseRate(owner, 'upkeepPerTick', raw.upkeepPerTick),
    energyPricePerUnit: parseRate(owner, 'energyPricePerUnit', raw.energyPricePerUnit),
  };
}

/**
 * Стоки за тик: предприятия по возрастанию id платят в казну.
 *
 * 1. tax — доля оборота рынка этого тика (поступления с причиной market_pay),
 *    ставка в базисных пунктах, округление до целой сотой;
 * 2. upkeep — плоская плата за тик;
 * 3. energy_pay — плата за мощность, потреблённую модулями за этот тик.
 *
 * Нулевые суммы не проводятся. Отказ проводки (уход в минус) не ошибка:
 * книга отклоняет её сама и считает в rejectedPostings, частичных проводок нет.
 */
export function stepSinks(world: Stage2World): void {
  const rates = world.sinks;
  if (rates.taxRateBp === 0 && rates.upkeepPerTick === 0 && rates.energyPricePerUnit === 0) {
    return;
  }

  const treasuries: string[] = [];
  for (const id of accountIds(world.ledger)) {
    if (world.ledger.accounts.get(id)?.kind === 'treasury') treasuries.push(id);
  }
  if (treasuries.length !== 1) {
    throw new Error(
      `sinks: world must have exactly one treasury account, found ${treasuries.length}`,
    );
  }
  const treasuryId = treasuries[0];

  const enterprises = [...world.enterprises].sort((a, b) => compareId(a.id, b.id));

  for (const enterprise of enterprises) {
    const totals = aggregateTotals(
      world.ledger.aggregates,
      enterprise.accountId,
      world.tick,
      world.tick + 1,
      ['market_pay'],
    );
    const grossMarketPay = totals.incomeByReason['market_pay'] ?? 0;
    const tax = Math.round((grossMarketPay * rates.taxRateBp) / 10000);
    if (tax > 0) {
      post(world.ledger, enterprise.accountId, treasuryId, tax, 'tax');
    }

    const upkeep = rates.upkeepPerTick;
    if (upkeep > 0) {
      post(world.ledger, enterprise.accountId, treasuryId, upkeep, 'upkeep');
    }

    const energyPay = (world.powerConsumedThisTick[enterprise.id] ?? 0) * rates.energyPricePerUnit;
    if (energyPay > 0) {
      post(world.ledger, enterprise.accountId, treasuryId, energyPay, 'energy_pay');
    }
  }
}
