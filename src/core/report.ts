/**
 * Отчёт предприятия за период.
 *
 * Вычисляется из книги проводок и текущего состояния предприятия.
 * Не меняет входные данные. Функции чистые и детерминированные.
 */
import { balance, recentPostings, type Ledger, type PostingReason } from './ledger';
import { stockOf, storageLimit, type Enterprise, type ProductionModule } from './enterprise';
import { drawPower, grantPower, type EnergySource, type PowerRequest, type Stock } from './energy';
import { compareId } from './energy';

/** Причины проводок, которые выводятся отдельно в финансовом отчёте. */
const SEPARATE_REASONS: readonly PostingReason[] = ['market_pay', 'contract_pay', 'energy_pay'] as const;

/** Диагноз простоя модуля производства. */
export type DowntimeReason = 'works' | 'no_power' | 'no_inputs' | 'no_space';

/** Снимок склада: количество и лимит для товара. */
export interface StockSnapshot {
  /** Текущее количество на складе. */
  readonly quantity: number;
  /** Лимит склада (Infinity, если лимита нет). */
  readonly limit: number;
}

/** Финансовые показатели за период. */
export interface Financials {
  /** Доходы по причинам (только положительные суммы для предприятия). */
  readonly incomeByReason: Readonly<Record<PostingReason, number>>;
  /** Расходы по причинам (только положительные суммы для предприятия). */
  readonly expenseByReason: Readonly<Record<PostingReason, number>>;
  /** Прибыль = доходы - расходы. */
  readonly profit: number;
  /** Суммы по причинам, не входящим в SEPARATE_REASONS (доходы минус расходы). */
  readonly byReason: Readonly<Record<string, number>>;
}

/** Результат диагностики простоя для одного модуля. */
export interface ModuleDowntime {
  readonly moduleId: string;
  readonly reason: DowntimeReason;
}

/** Полный отчёт предприятия. */
export interface EnterpriseReport {
  /** id предприятия. */
  readonly enterpriseId: string;
  /** Начало периода (включительно). */
  readonly fromTick: number;
  /** Конец периода (исключительно). */
  readonly toTick: number;
  /** Финансовые показатели за период. */
  readonly financials: Financials;
  /** Текущий баланс счёта предприятия. */
  readonly accountBalance: number;
  /** Снимок склада на текущий тик: все товары, которые предприятие обрабатывает. */
  readonly stock: Readonly<Record<string, StockSnapshot>>;
  /** Доступная мощность на текущий тик (после drawPower). */
  readonly availablePower: number;
  /** Потраченное топливо на текущий тик. */
  readonly fuelUsed: number;
  /** Диагнозы простоя модулей производства на текущий тик. */
  readonly downtimes: readonly ModuleDowntime[];
}

/**
 * Собирает множество всех товаров, с которыми работает предприятие:
 * текущий склад + входы и выходы всех модулей производства.
 */
function collectAllGoods(enterprise: Enterprise): Set<string> {
  const goods = new Set<string>(Object.keys(enterprise.stock));
  for (const module of enterprise.modules) {
    if (module.kind === 'production') {
      for (const good of Object.keys(module.inputs)) goods.add(good);
      for (const good of Object.keys(module.outputs)) goods.add(good);
    }
  }
  return goods;
}

/**
 * Вычисляет финансовые показатели за период [fromTick, toTick).
 * Учитывает проводки, где участвует счёт предприятия.
 */
function computeFinancials(
  ledger: Ledger,
  accountId: string,
  fromTick: number,
  toTick: number,
): Financials {
  const postings = recentPostings(ledger, ledger.postings); // все проводки из журнала
  const incomeByReason: Record<PostingReason, number> = {} as Record<PostingReason, number>;
  const expenseByReason: Record<PostingReason, number> = {} as Record<PostingReason, number>;
  const byReason: Record<string, number> = {};

  // Инициализируем нулями все известные причины
  for (const reason of ['emission', 'trade_buy', 'trade_sell', 'trade_fee', 'tax', 'upkeep', 'market_pay', 'contract_pay', 'energy_pay'] as PostingReason[]) {
    incomeByReason[reason] = 0;
    expenseByReason[reason] = 0;
  }

  for (const posting of postings) {
    if (posting.tick < fromTick || posting.tick >= toTick) continue;
    if (posting.from !== accountId && posting.to !== accountId) continue;

    const reason = posting.reason;
    const amount = posting.amount;

    if (posting.to === accountId) {
      // Деньги пришли на счёт предприятия — доход
      incomeByReason[reason] = (incomeByReason[reason] ?? 0) + amount;
    } else if (posting.from === accountId) {
      // Деньги ушли со счёта предприятия — расход
      expenseByReason[reason] = (expenseByReason[reason] ?? 0) + amount;
    }
  }

  // Считаем profit и byReason (только "прочие")
  let totalIncome = 0;
  let totalExpense = 0;

  for (const reason of Object.keys(incomeByReason) as PostingReason[]) {
    totalIncome += incomeByReason[reason];
  }
  for (const reason of Object.keys(expenseByReason) as PostingReason[]) {
    totalExpense += expenseByReason[reason];
  }

  const profit = totalIncome - totalExpense;

  // byReason: агрегируем все причины, НЕ входящие в SEPARATE_REASONS, в один ключ "прочие"
  // Значение = сумма (доходы по причине - расходы по причине) для всех таких причин
  const separateSet = new Set(SEPARATE_REASONS);
  let otherTotal = 0;
  for (const reason of Object.keys(incomeByReason) as PostingReason[]) {
    if (!separateSet.has(reason)) {
      otherTotal += (incomeByReason[reason] ?? 0) - (expenseByReason[reason] ?? 0);
    }
  }
  // На случай, если есть расходы по причине, которой нет в доходах
  for (const reason of Object.keys(expenseByReason) as PostingReason[]) {
    if (!separateSet.has(reason) && !(reason in incomeByReason)) {
      otherTotal -= (expenseByReason[reason] ?? 0);
    }
  }
  byReason['прочие'] = otherTotal;

  return {
    incomeByReason,
    expenseByReason,
    profit,
    byReason,
  };
}

/**
 * Диагностирует простой модулей производства на копии состояния.
 * Порядок: мощность -> входы -> место (как в stepEnterprise).
 */
function diagnoseDowntimes(
  enterprise: Enterprise,
  sources: readonly EnergySource[],
): ModuleDowntime[] {
  // Копия склада для симуляции
  const stockCopy: Stock = { ...enterprise.stock };

  // 1. drawPower на копии склада
  const draw = drawPower(stockCopy, sources);

  // Заявки на мощность
  const requests: PowerRequest[] = [];
  for (const module of enterprise.modules) {
    if (module.kind !== 'production') continue;
    requests.push({ id: module.id, power: module.powerPerTick });
  }
  const granted = new Set(grantPower(requests, draw.power));

  // Модули производства по возрастанию id
  const productionModules = enterprise.modules
    .filter((module): module is ProductionModule => module.kind === 'production')
    .sort((a, b) => compareId(a.id, b.id));

  const downtimes: ModuleDowntime[] = [];

  for (const module of productionModules) {
    let reason: DowntimeReason = 'works';

    if (!granted.has(module.id)) {
      reason = 'no_power';
    } else {
      // 2. Проверка входов на stockCopy (ПОСЛЕ drawPower)
      let hasInputs = true;
      for (const good of Object.keys(module.inputs)) {
        if ((stockCopy[good] ?? 0) < (module.inputs[good] as number)) {
          hasInputs = false;
          break;
        }
      }
      if (!hasInputs) {
        reason = 'no_inputs';
      } else {
        // 3. Проверка места на stockCopy
        let hasRoom = true;
        for (const good of Object.keys(module.outputs)) {
          const limit = storageLimit(enterprise, good);
          const current = stockCopy[good] ?? 0;
          if (limit - current < (module.outputs[good] as number)) {
            hasRoom = false;
            break;
          }
        }
        if (!hasRoom) {
          reason = 'no_space';
        } else {
          // Модуль работает — применяем производство на копии для следующих модулей
          for (const good of Object.keys(module.inputs)) {
            stockCopy[good] = (stockCopy[good] ?? 0) - (module.inputs[good] as number);
          }
          for (const good of Object.keys(module.outputs)) {
            stockCopy[good] = (stockCopy[good] ?? 0) + (module.outputs[good] as number);
          }
        }
      }
    }

    downtimes.push({ moduleId: module.id, reason });
  }

  return downtimes;
}

/**
 * Генерирует отчёт предприятия за период.
 *
 * @param enterprise — предприятие
 * @param ledger — книга проводок
 * @param fromTick — начало периода (включительно)
 * @param toTick — конец периода (исключительно)
 * @param sources — источники энергии для диагностики простоя
 * @returns отчёт предприятия
 */
export function generateEnterpriseReport(
  enterprise: Enterprise,
  ledger: Ledger,
  fromTick: number,
  toTick: number,
  sources: readonly EnergySource[],
): EnterpriseReport {
  const financials = computeFinancials(ledger, enterprise.accountId, fromTick, toTick);
  const accountBalance = balance(ledger, enterprise.accountId);

  // Снимок склада: все товары, которые предприятие обрабатывает
  const allGoods = collectAllGoods(enterprise);
  const stock: Record<string, StockSnapshot> = {};
  for (const good of allGoods) {
    stock[good] = {
      quantity: stockOf(enterprise, good),
      limit: storageLimit(enterprise, good),
    };
  }

  // Мощность и топливо на текущий тик (на копии, чтобы не мутировать оригинал)
  const stockForPower: Stock = { ...enterprise.stock };
  const draw = drawPower(stockForPower, sources);

  // Диагнозы простоя
  const downtimes = diagnoseDowntimes(enterprise, sources);

  return {
    enterpriseId: enterprise.id,
    fromTick,
    toTick,
    financials,
    accountBalance,
    stock,
    availablePower: draw.power,
    fuelUsed: draw.fuelUsed,
    downtimes,
  };
}
