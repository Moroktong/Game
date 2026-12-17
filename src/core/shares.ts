/**
 * Рынок долей, срез 1 (spec/share-market): боты-инвесторы торгуют долями
 * компаний по оценке, посчитанной из потоков книги компании.
 *
 * На компанию за тик приходится одна целая цена в сотых долях кредита: это
 * чистая функция книги, без стакана заявок, поиска цены, спреда и комиссии.
 * Рефлексивность исключена правилом: вход оценки (operatingProfit) не видит
 * причину 'trade_buy', а в ядре этапа 2 'trade_buy' проводит только
 * executeShareDeal (ownership.ts), поэтому торговля долями не может сдвинуть
 * собственный вход цены.
 *
 * Своего состояния у рынка долей нет: оценка пересчитывается каждый тик из
 * агрегатов книги, а мир меняется только книгой и реестром долей
 * (executeShareDeal). В каноническое состояние модуль ничего не добавляет,
 * новой причины проводки и случайности здесь тоже нет.
 */
import { aggregateTotals } from './aggregates';
import { compareId } from './energy';
import { POSTING_REASONS, type Ledger, type PostingReason } from './ledger';
import {
  executeShareDeal,
  heldShares,
  type Ownership,
  type ShareDeal,
} from './ownership';
import type { Stage2World } from './stage2';
import type { MechanicsSystem } from './systems';

/** Компания рынка долей: база оценки, множитель прибыли и границы цены. */
export interface ShareCompanyConfig {
  /** id предприятия-компании (enterprise id). */
  readonly company: string;
  /** База оценки, сотые доли кредита (целое ≥ 0). */
  readonly baseValuationCents: number;
  /** Множитель операционной прибыли, bp (целое ≥ 0). */
  readonly profitMultipleBp: number;
  /** Нижняя граница оценки (целое ≥ 1). */
  readonly floor: number;
  /** Верхняя граница оценки (целое ≥ floor). */
  readonly cap: number;
}

/** Секция сценария shareMarket: инвесторы, окно прибыли, интервал, лот и компании. */
export interface ShareMarketConfig {
  /** Инвесторы: id предприятий (≥ 1, без повторов). */
  readonly investors: readonly string[];
  /** Окно прибыли в тиках (целое > 0). */
  readonly windowTicks: number;
  /** Интервал сделок в тиках (целое > 0). */
  readonly intervalTicks: number;
  /** Размер лота в базисных пунктах (целое > 0, ≤ 10000). */
  readonly lotBp: number;
  /** Торгуемые компании (≥ 1, id без повторов). */
  readonly companies: readonly ShareCompanyConfig[];
}

/**
 * Причины, входящие в операционную прибыль: все причины книги, кроме
 * 'trade_buy'. Доходы и расходы по сделкам долей в оценку не входят —
 * это и есть правило нерефлексивности.
 */
const PROFIT_REASONS: readonly PostingReason[] = POSTING_REASONS.filter(
  (reason): boolean => reason !== 'trade_buy',
);

/**
 * Операционная прибыль счёта за полуоткрытый период [fromTick, toTick):
 * сумма (доход − расход) по всем причинам книги, кроме 'trade_buy'.
 * Ключи агрегатов могут отсутствовать, поэтому каждое значение читается
 * через ?? 0. Случайности и часов здесь нет: функция читает только агрегаты.
 */
export function operatingProfit(
  ledger: Ledger,
  accountId: string,
  fromTick: number,
  toTick: number,
): number {
  const { incomeByReason, expenseByReason } = aggregateTotals(
    ledger.aggregates,
    accountId,
    fromTick,
    toTick,
    PROFIT_REASONS,
  );

  let profit = 0;
  for (const reason of PROFIT_REASONS) {
    profit += (incomeByReason[reason] ?? 0) - (expenseByReason[reason] ?? 0);
  }
  return profit;
}

/**
 * Оценка компании в сотых долях кредита: чистая функция прибыли и настроек.
 * trunc(baseValuationCents + profitMultipleBp * profit / 10000) в границах
 * [floor, cap] включительно; целая арифметика и усечение к нулю — те же
 * соглашения, что у пересчёта цены рынка (market.ts, stepMarket).
 */
export function shareValuationCents(profit: number, config: ShareCompanyConfig): number {
  const raw = Math.trunc(
    config.baseValuationCents + (config.profitMultipleBp * profit) / 10000,
  );
  if (raw < config.floor) return config.floor;
  if (raw > config.cap) return config.cap;
  return raw;
}

/**
 * Крупнейший сторонний держатель компании: максимум bp среди всех держателей,
 * кроме excludeHolder. Равные доли разрешаются меньшим id (compareId).
 * undefined — других держателей у компании нет.
 */
export function largestOtherHolder(
  ownership: Ownership,
  companyId: string,
  excludeHolder: string,
): string | undefined {
  let bestHolder: string | undefined;
  let bestBp = 0;

  for (const [holderId, byCompany] of ownership.holdings) {
    if (holderId === excludeHolder) continue;
    const bp = byCompany.get(companyId) ?? 0;
    if (bp <= 0) continue;
    if (bestHolder === undefined || bp > bestBp || (bp === bestBp && compareId(holderId, bestHolder) < 0)) {
      bestHolder = holderId;
      bestBp = bp;
    }
  }

  return bestHolder;
}

/**
 * Система «shares»: раз в intervalTicks тиков боты-инвесторы торгуют долями
 * компаний по оценке из операционной прибыли компании за последние
 * windowTicks тиков.
 *
 * Порядок обхода постоянен: инвесторы по возрастанию id (compareId), внутри
 * инвестора — компании по возрастанию id. Прибыль > 0 — инвестор покупает
 * lotBp у крупнейшего стороннего держателя; прибыль < 0 — продаёт ему же
 * lotBp (если у инвестора есть лот); прибыль 0 — сделок нет. Цена одна на
 * компанию за тик и равна оценке; каждая сделка идёт только через
 * executeShareDeal, отказ — тихий пропуск (ни повтора, ни частичного
 * исполнения, ни исключения).
 */
export function createShareMarketSystem(config: ShareMarketConfig): MechanicsSystem {
  // Порядок обхода не зависит от порядка строк в сценарии.
  const investors = [...config.investors].sort(compareId);
  const companies = [...config.companies].sort((a, b) => compareId(a.company, b.company));

  return {
    id: 'shares',
    step: (world: Stage2World): void => {
      const tick = world.tick;
      if (config.intervalTicks <= 0 || tick % config.intervalTicks !== 0) return;

      const enterprisesById = new Map(world.enterprises.map((e) => [e.id, e]));
      const fromTick = Math.max(0, tick - config.windowTicks);

      for (const investorId of investors) {
        const investor = enterprisesById.get(investorId);
        if (investor === undefined) continue;

        for (const company of companies) {
          const target = enterprisesById.get(company.company);
          if (target === undefined) continue;

          const profit = operatingProfit(world.ledger, target.accountId, fromTick, tick);
          if (profit === 0) continue;

          const price = shareValuationCents(profit, company);
          if (price <= 0) continue;

          const counterpartyId = largestOtherHolder(world.ownership, company.company, investorId);
          if (counterpartyId === undefined) continue;
          const counterparty = enterprisesById.get(counterpartyId);
          if (counterparty === undefined) continue;

          // Прибыль > 0 — покупка лота у стороннего держателя.
          if (profit > 0) {
            executeShareDeal(world.ledger, world.ownership, {
              buyerHolder: investorId,
              sellerHolder: counterpartyId,
              buyerAccount: investor.accountId,
              sellerAccount: counterparty.accountId,
              companyId: company.company,
              bp: config.lotBp,
              priceCents: price,
            });
            continue;
          }

          // Прибыль < 0 — продажа лота; продать нечего — сделки нет.
          if (heldShares(world.ownership, investorId, company.company) < config.lotBp) continue;
          const sellDeal: ShareDeal = {
            buyerHolder: counterpartyId,
            sellerHolder: investorId,
            buyerAccount: counterparty.accountId,
            sellerAccount: investor.accountId,
            companyId: company.company,
            bp: config.lotBp,
            priceCents: price,
          };
          executeShareDeal(world.ledger, world.ownership, sellDeal);
        }
      }
    },
  };
}
