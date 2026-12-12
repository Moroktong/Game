/**
 * Отчёт предприятия: доходы, расходы, прибыль, склад, мощность и простой.
 * Чистая функция, не мутирует входные данные.
 */
import { balance, recentPostings, type Ledger, type Posting, type PostingReason } from './ledger';
import { drawPower, grantPower, type EnergySource, type PowerDraw, type PowerRequest, type Stock } from './energy';
import { compareId, storageLimit, stockOf, type Enterprise, type ProductionModule } from './enterprise';

/** Причина простоя предприятия. */
export type DowntimeReason = 'works' | 'no_power' | 'no_inputs' | 'no_space';

/** Доходы и расходы по группе причин. */
export interface ReasonGroup {
  /** Сумма в сотых долях кредита. */
  amount: number;
  /** Детализация по отдельным причинам внутри группы. */
  byReason: Record<PostingReason, number>;
}

/** Сводка по складу: количество и лимит для каждого товара. */
export interface StockSnapshot {
  /** Товар → текущее количество. */
  quantities: Record<string, number>;
  /** Товар → лимит (Infinity, если лимита нет). */
  limits: Record<string, number>;
}

/** Снимок мощности на текущий тик. */
export interface PowerSnapshot {
  /** Доступная мощность от источников. */
  available: number;
  /** Потребность модулей производства. */
  requested: number;
  /** Мощность, выданная модулям (id модулей, которым досталось). */
  granted: string[];
  /** Топливо, израсходованное реакторами. */
  fuelUsed: number;
}

/** Результат отчёта предприятия. */
export interface EnterpriseReport {
  /** id предприятия. */
  enterpriseId: string;
  /** Период отчёта: [fromTick, toTick). */
  fromTick: number;
  toTick: number;
  /** Баланс счёта предприятия на момент toTick. */
  accountBalance: number;
  /** Доходы за период. */
  income: ReasonGroup;
  /** Расходы за период. */
  expenses: ReasonGroup;
  /** Прибыль = доходы - расходы. */
  profit: number;
  /** Склад на текущий тик. */
  stock: StockSnapshot;
  /** Мощность на текущий тик. */
  power: PowerSnapshot;
  /** Причина простоя (если есть производственные модули). */
  downtime?: DowntimeReason;
}

const SEPARATE_REASONS: readonly PostingReason[] = ['market_pay', 'contract_pay', 'energy_pay'] as const;

function isSeparateReason(reason: PostingReason): boolean {
  return SEPARATE_REASONS.includes(reason);
}

function groupPostings(
  postings: readonly Posting[],
  fromTick: number,
  toTick: number,
  accountId: string,
): { income: Record<PostingReason, number>; expenses: Record<PostingReason, number> } {
  const income: Record<PostingReason, number> = {};
  const expenses: Record<PostingReason, number> = {};

  for (const reason of ['emission', 'trade_buy', 'trade_sell', 'trade_fee', 'tax', 'upkeep', 'market_pay', 'contract_pay', 'energy_pay'] as PostingReason[]) {
    income[reason] = 0;
    expenses[reason] = 0;
  }

  for (const posting of postings) {
    if (posting.tick < fromTick || posting.tick >= toTick) continue;
    if (posting.to === accountId) {
      income[posting.reason] += posting.amount;
    } else if (posting.from === accountId) {
      expenses[posting.reason] += posting.amount;
    }
  }

  return { income, expenses };
}

function buildReasonGroup(
  byReason: Record<PostingReason, number>,
  separateReasons: readonly PostingReason[],
): ReasonGroup {
  let amount = 0;
  const groupByReason: Record<PostingReason, number> = {};

  for (const reason of ['emission', 'trade_buy', 'trade_sell', 'trade_fee', 'tax', 'upkeep', 'market_pay', 'contract_pay', 'energy_pay'] as PostingReason[]) {
    const value = byReason[reason] ?? 0;
    if (separateReasons.includes(reason)) {
      groupByReason[reason] = value;
    } else {
      amount += value;
    }
  }

  // Остальные причины под «прочие»
  groupByReason['прочие' as PostingReason] = amount;

  return { amount, byReason: groupByReason };
}

function diagnoseDowntime(
  enterprise: Enterprise,
  sources: readonly EnergySource[],
): DowntimeReason | undefined {
  // Копия склада для симуляции drawPower (оно мутирует stock)
  const stockCopy: Stock = { ...enterprise.stock };
  const draw = drawPower(stockCopy, sources);

  // Заявки на мощность от модулей производства
  const requests: PowerRequest[] = [];
  for (const module of enterprise.modules) {
    if (module.kind !== 'production') continue;
    requests.push({ id: module.id, power: module.powerPerTick });
  }

  if (requests.length === 0) {
    return undefined; // Нет производственных модулей — простоя нет
  }

  const granted = new Set(grantPower(requests, draw.power));

  // Модули производства по возрастанию id (как в stepEnterprise)
  const productionModules = enterprise.modules
    .filter((m): m is ProductionModule => m.kind === 'production')
    .sort((a, b) => compareId(a.id, b.id));

  for (const module of productionModules) {
    if (!granted.has(module.id)) {
      return 'no_power';
    }
    // Проверка входов
    let hasInputs = true;
    for (const good of Object.keys(module.inputs)) {
      if (stockOf(enterprise, good) < (module.inputs[good] as number)) {
        hasInputs = false;
        break;
      }
    }
    if (!hasInputs) {
      return 'no_inputs';
    }
    // Проверка места под выходы
    let hasRoom = true;
    for (const good of Object.keys(module.outputs)) {
      const limit = storageLimit(enterprise, good);
      const current = stockOf(enterprise, good);
      const needed = module.outputs[good] as number;
      if (limit - current < needed) {
        hasRoom = false;
        break;
      }
    }
    if (!hasRoom) {
      return 'no_space';
    }
    // Первый же работающий модуль — предприятие работает
    return 'works';
  }

  return undefined; // Не должно случиться, но на случай пустого списка
}

/**
 * Генерирует отчёт предприятия за период.
 * @param enterprise — предприятие (не мутирует)
 * @param ledger — книга проводок
 * @param fromTick — включительно
 * @param toTick — исключительно
 * @param sources — источники энергии для диагноза простоя
 * @returns отчёт предприятия
 */
export function generateEnterpriseReport(
  enterprise: Enterprise,
  ledger: Ledger,
  fromTick: number,
  toTick: number,
  sources: readonly EnergySource[],
): EnterpriseReport {
  // Проводки за период
  const postings = recentPostings(ledger);
  const { income: incomeByReason, expenses: expensesByReason } = groupPostings(
    postings,
    fromTick,
    toTick,
    enterprise.accountId,
  );

  // Суммарные доходы и расходы
  let totalIncome = 0;
  let totalExpenses = 0;
  for (const reason of ['emission', 'trade_buy', 'trade_sell', 'trade_fee', 'tax', 'upkeep', 'market_pay', 'contract_pay', 'energy_pay'] as PostingReason[]) {
    totalIncome += incomeByReason[reason] ?? 0;
    totalExpenses += expensesByReason[reason] ?? 0;
  }

  // Группировка: отдельные причины + «прочие"
  const income = buildReasonGroup(incomeByReason, SEPARATE_REASONS);
  const expenses = buildReasonGroup(expensesByReason, SEPARATE_REASONS);

  // Баланс счёта
  const accountBalance = balance(ledger, enterprise.accountId);

  // Склад
  const quantities: Record<string, number> = {};
  const limits: Record<string, number> = {};
  const allGoods = new Set<string>([
    ...Object.keys(enterprise.stock),
    ...enterprise.modules.flatMap((m) => m.kind === 'storage' ? Object.keys(m.limits) : []),
  ]);
  for (const good of allGoods) {
    quantities[good] = stockOf(enterprise, good);
    limits[good] = storageLimit(enterprise, good);
  }

  // Мощность (снимок на текущий тик)
  const stockForPower: Stock = { ...enterprise.stock };
  const draw = drawPower(stockForPower, sources);
  const requests: PowerRequest[] = [];
  for (const module of enterprise.modules) {
    if (module.kind !== 'production') continue;
    requests.push({ id: module.id, power: module.powerPerTick });
  }
  const granted = grantPower(requests, draw.power);
  const requested = requests.reduce((sum, r) => sum + r.power, 0);

  const power: PowerSnapshot = {
    available: draw.power,
    requested,
    granted,
    fuelUsed: draw.fuelUsed,
  };

  // Простой
  const downtime = diagnoseDowntime(enterprise, sources);

  return {
    enterpriseId: enterprise.id,
    fromTick,
    toTick,
    accountBalance,
    income,
    expenses,
    profit: totalIncome - totalExpenses,
    stock: { quantities, limits },
    power,
    downtime,
  };
}
