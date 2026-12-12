/**
 * Отчёт предприятия: доходы, расходы, прибыль, склад, мощность и простои.
 * Чистая функция, не мутирует входные данные.
 */
import { balance, recentPostings, type Ledger, type Posting, type PostingReason } from './ledger';
import { type Enterprise } from './enterprise';
import { type EnergySource, drawPower, grantPower, compareId, type PowerRequest } from './energy';
import { type Stock } from './energy';

/** Причины проводок, выделяемые в отчёте отдельно. */
const SEPARATE_REASONS: readonly PostingReason[] = ['market_pay', 'contract_pay', 'energy_pay'] as const;

/** Остальные причины объединяются под этим ключом. */
const OTHER_REASON_KEY = 'прочие';

/** Вид простоя предприятия. */
export type DowntimeKind = 'works' | 'no_power' | 'no_inputs' | 'no_space';

/** Снимок мощности и простоев на текущий тик. */
export interface PowerSnapshot {
  /** Доступная мощность после отбора топлива реакторами. */
  readonly availablePower: number;
  /** Потребность модулей производства по id. */
  readonly requests: readonly PowerRequest[];
  /** id модулей, которым мощности достало. */
  readonly granted: readonly string[];
  /** Диагноз простоя: первый невыполненный модуль по порядку id. */
  readonly downtime: DowntimeKind;
}

/** Доходы и расходы по причине. */
export interface ReasonAmounts {
  /** Причина → сумма (положительная для доходов, отрицательная для расходов). */
  readonly byReason: Record<string, number>;
  /** Сумма доходов (положительных значений). */
  readonly income: number;
  /** Сумма расходов (модуль отрицательных значений). */
  readonly expenses: number;
  /** Прибыль = доходы - расходы. */
  readonly profit: number;
}

/** Склад: количества и лимиты. */
export interface StockSnapshot {
  /** Товар → количество на складе. */
  readonly quantities: Readonly<Stock>;
  /** Товар → лимит (Infinity, если лимита нет). */
  readonly limits: Readonly<Record<string, number>>;
}

/** Результат отчёта предприятия. */
export interface EnterpriseReport {
  /** id предприятия. */
  readonly enterpriseId: string;
  /** id счёта предприятия в книге. */
  readonly accountId: string;
  /** Период отчёта: [fromTick, toTick). */
  readonly fromTick: number;
  readonly toTick: number;
  /** Баланс счёта на момент toTick (после проводок toTick-1). */
  readonly accountBalance: number;
  /** Доходы, расходы и прибыль по причинам за период. */
  readonly financials: ReasonAmounts;
  /** Склад на текущий тик. */
  readonly stock: StockSnapshot;
  /** Мощность и простои на текущий тик. */
  readonly power: PowerSnapshot;
}

/**
 * Считает доходы и расходы по причинам проводок за период [fromTick, toTick).
 * Причины market_pay, contract_pay, energy_pay — отдельно, остальные — под "прочие".
 */
function computeFinancials(ledger: Ledger, accountId: string, fromTick: number, toTick: number): ReasonAmounts {
  const postings = recentPostings(ledger, ledger.postings); // все проводки
  const byReason: Record<string, number> = {};

  for (const posting of postings) {
    if (posting.tick < fromTick || posting.tick >= toTick) continue;

    let key: string;
    if (SEPARATE_REASONS.includes(posting.reason)) {
      key = posting.reason;
    } else {
      key = OTHER_REASON_KEY;
    }

    // Доход — деньги пришли на счёт предприятия, расход — ушли со счёта
    const delta = posting.to === accountId ? posting.amount : posting.from === accountId ? -posting.amount : 0;
    if (delta !== 0) {
      byReason[key] = (byReason[key] ?? 0) + delta;
    }
  }

  let income = 0;
  let expenses = 0;
  for (const value of Object.values(byReason)) {
    if (value > 0) income += value;
    else if (value < 0) expenses += -value;
  }

  return {
    byReason,
    income,
    expenses,
    profit: income - expenses,
  };
}

/** Снимок склада: количества и лимиты. */
function computeStockSnapshot(enterprise: Enterprise): StockSnapshot {
  const quantities: Stock = {};
  for (const good of Object.keys(enterprise.stock)) {
    quantities[good] = enterprise.stock[good];
  }

  const limits: Record<string, number> = {};
  for (const module of enterprise.modules) {
    if (module.kind !== 'storage') continue;
    for (const good of Object.keys(module.limits)) {
      const limit = module.limits[good] as number;
      if (limits[good] === undefined) limits[good] = limit;
      else limits[good] += limit;
    }
  }

  return { quantities, limits };
}

/**
 * Диагноз простоя на копии состояния в порядке stepEnterprise:
 * 1. Мощность (drawPower + grantPower)
 * 2. Входы (hasInputs)
 * 3. Место (hasRoom)
 * Возвращает первый невыполненный модуль по порядку id или 'works'.
 */
function diagnoseDowntime(enterprise: Enterprise, sources: readonly EnergySource[]): DowntimeKind {
  // Копия склада для drawPower (реакторы потребляют топливо)
  const stockCopy: Stock = {};
  for (const good of Object.keys(enterprise.stock)) {
    stockCopy[good] = enterprise.stock[good];
  }

  const draw = drawPower(stockCopy, sources);

  const requests: PowerRequest[] = [];
  for (const module of enterprise.modules) {
    if (module.kind !== 'production') continue;
    requests.push({ id: module.id, power: module.powerPerTick });
  }
  const granted = new Set(grantPower(requests, draw.power));

  const ordered = enterprise.modules
    .filter((module): module is import('./enterprise').ProductionModule => module.kind === 'production')
    .sort((a, b) => compareId(a.id, b.id));

  for (const module of ordered) {
    if (!granted.has(module.id)) return 'no_power';
    // Проверка входов на оригинальном складе (до производства)
    let hasAllInputs = true;
    for (const good of Object.keys(module.inputs)) {
      if (enterprise.stock[good] ?? 0 < (module.inputs[good] as number)) {
        hasAllInputs = false;
        break;
      }
    }
    if (!hasAllInputs) return 'no_inputs';
    // Проверка места на оригинальном складе
    let hasRoomForOutputs = true;
    for (const good of Object.keys(module.outputs)) {
      const limit = storageLimit(enterprise, good);
      const current = enterprise.stock[good] ?? 0;
      if (limit - current < (module.outputs[good] as number)) {
        hasRoomForOutputs = false;
        break;
      }
    }
    if (!hasRoomForOutputs) return 'no_space';
  }

  return 'works';
}

// Вспомогательная функция из enterprise.ts (не экспортируется, дублируем логику)
function storageLimit(enterprise: Enterprise, good: string): number {
  let limit = 0;
  let found = false;
  for (const module of enterprise.modules) {
    if (module.kind !== 'storage') continue;
    const value = module.limits[good];
    if (value === undefined) continue;
    limit += value;
    found = true;
  }
  return found ? limit : Number.POSITIVE_INFINITY;
}

/**
 * Снимок мощности и диагноз простоя на текущий тик.
 * Не мутирует enterprise.stock (работает на копии для drawPower).
 */
function computePowerSnapshot(enterprise: Enterprise, sources: readonly EnergySource[]): PowerSnapshot {
  const stockCopy: Stock = {};
  for (const good of Object.keys(enterprise.stock)) {
    stockCopy[good] = enterprise.stock[good];
  }

  const draw = drawPower(stockCopy, sources);

  const requests: PowerRequest[] = [];
  for (const module of enterprise.modules) {
    if (module.kind !== 'production') continue;
    requests.push({ id: module.id, power: module.powerPerTick });
  }
  const granted = grantPower(requests, draw.power);
  const downtime = diagnoseDowntime(enterprise, sources);

  return {
    availablePower: draw.power,
    requests,
    granted,
    downtime,
  };
}

/**
 * Генерирует отчёт предприятия за период.
 * @param enterprise — предприятие (не мутирует)
 * @param ledger — книга проводок
 * @param fromTick — включительно
 * @param toTick — исключительно
 * @param sources — источники энергии для диагноза простоя
 * @returns EnterpriseReport
 */
export function generateEnterpriseReport(
  enterprise: Enterprise,
  ledger: Ledger,
  fromTick: number,
  toTick: number,
  sources: readonly EnergySource[],
): EnterpriseReport {
  const financials = computeFinancials(ledger, enterprise.accountId, fromTick, toTick);
  const stock = computeStockSnapshot(enterprise);
  const power = computePowerSnapshot(enterprise, sources);

  return {
    enterpriseId: enterprise.id,
    accountId: enterprise.accountId,
    fromTick,
    toTick,
    accountBalance: balance(ledger, enterprise.accountId),
    financials,
    stock,
    power,
  };
}
