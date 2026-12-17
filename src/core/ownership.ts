/**
 * Реестр долей: книга капитала рядом с книгой денег (spec/corp-ownership).
 *
 * Доля — целое число базисных пунктов (bp); полная капитализация компании
 * равна FULL_CAPITAL_BP = 10000, то есть 1 bp = 0.01% капитала. Записи
 * реестра живут в двух направлениях: holderId → companyId → bp. Нулевых
 * записей в реестре не бывает: опустевшая запись удаляется вместе с пустой
 * внутренней картой.
 *
 * Деньги и доли меняются только вместе: executeShareDeal сначала проверяет
 * все условия реестра, затем проводит оплату через post() книги и лишь после
 * успешной проводки переносит долю. Отказ любой из сторон не меняет ничего.
 *
 * Реестр не знает про мир и про шаг: им пользуются stage2.ts (загрузка
 * сценария и каноническое состояние) и будущие механики корпораций.
 */
import { post, type Ledger } from './ledger';

/** Полная капитализация компании в базисных пунктах. */
export const FULL_CAPITAL_BP = 10000;

/** Реестр долей: holderId → companyId → базисные пункты. */
export interface Ownership {
  readonly holdings: Map<string, Map<string, number>>;
}

/** Сделка купли-продажи доли: деньги и акции меняются местами атомарно. */
export interface ShareDeal {
  readonly buyerHolder: string;
  readonly sellerHolder: string;
  readonly buyerAccount: string;
  readonly sellerAccount: string;
  readonly companyId: string;
  /** Сколько базисных пунктов покупается. */
  readonly bp: number;
  /** Полная цена в сотых долях кредита (целая, > 0). */
  readonly priceCents: number;
}

export function createOwnership(): Ownership {
  return { holdings: new Map<string, Map<string, number>>() };
}

/** Сколько bp компании держит holder (0, если ничего). */
export function heldShares(ownership: Ownership, holderId: string, companyId: string): number {
  return ownership.holdings.get(holderId)?.get(companyId) ?? 0;
}

/** Сумма всех размещённых bp компании. */
export function totalHeld(ownership: Ownership, companyId: string): number {
  let sum = 0;
  for (const byCompany of ownership.holdings.values()) {
    sum += byCompany.get(companyId) ?? 0;
  }
  return sum;
}

/** Свободный остаток: FULL_CAPITAL_BP − totalHeld. */
export function freeFloat(ownership: Ownership, companyId: string): number {
  return FULL_CAPITAL_BP - totalHeld(ownership, companyId);
}

/** Запись bp за держателем; пустые записи и пустые карты удаляются. */
function writeHolding(
  ownership: Ownership,
  holderId: string,
  companyId: string,
  bp: number,
): void {
  if (bp === 0) {
    const byCompany = ownership.holdings.get(holderId);
    if (byCompany === undefined) return;
    byCompany.delete(companyId);
    if (byCompany.size === 0) ownership.holdings.delete(holderId);
    return;
  }
  let byCompany = ownership.holdings.get(holderId);
  if (byCompany === undefined) {
    byCompany = new Map<string, number>();
    ownership.holdings.set(holderId, byCompany);
  }
  byCompany.set(companyId, bp);
}

/**
 * Размещает долю из свободного остатка. Откатывается целиком.
 * false: bp не целое или ≤ 0; holder === company; totalHeld + bp > FULL_CAPITAL_BP.
 */
export function issueShares(
  ownership: Ownership,
  holderId: string,
  companyId: string,
  bp: number,
): boolean {
  if (!Number.isInteger(bp) || bp <= 0) return false;
  if (holderId === companyId) return false;
  if (totalHeld(ownership, companyId) + bp > FULL_CAPITAL_BP) return false;

  writeHolding(ownership, holderId, companyId, heldShares(ownership, holderId, companyId) + bp);
  return true;
}

/**
 * Переносит bp между держателями. Откатывается целиком.
 * false: bp не целое или ≤ 0; from === to; from === company; to === company;
 * у from недостаточно доли. Пустые записи (bp = 0) удаляются из реестра.
 */
export function transferShares(
  ownership: Ownership,
  fromHolder: string,
  toHolder: string,
  companyId: string,
  bp: number,
): boolean {
  if (!Number.isInteger(bp) || bp <= 0) return false;
  if (fromHolder === toHolder) return false;
  if (fromHolder === companyId || toHolder === companyId) return false;

  const fromStake = heldShares(ownership, fromHolder, companyId);
  if (fromStake < bp) return false;

  writeHolding(ownership, fromHolder, companyId, fromStake - bp);
  writeHolding(ownership, toHolder, companyId, heldShares(ownership, toHolder, companyId) + bp);
  return true;
}

/**
 * Атомарная сделка: сначала все проверки реестра, затем post(), затем перенос доли.
 * Проводка идёт с причиной 'trade_buy' от buyerAccount к sellerAccount.
 * false (без любых изменений книги и реестра): bp не целое или ≤ 0;
 * buyerHolder === sellerHolder; buyerHolder === companyId; sellerHolder === companyId;
 * buyerAccount === sellerAccount; у продавца недостаточно доли;
 * post() отклонил проводку (неизвестный счёт, недостаточно денег).
 */
export function executeShareDeal(ledger: Ledger, ownership: Ownership, deal: ShareDeal): boolean {
  const { buyerHolder, sellerHolder, companyId, bp, priceCents } = deal;

  if (!Number.isInteger(bp) || bp <= 0) return false;
  if (!Number.isInteger(priceCents) || priceCents <= 0) return false;
  if (buyerHolder === sellerHolder) return false;
  if (buyerHolder === companyId || sellerHolder === companyId) return false;
  if (deal.buyerAccount === deal.sellerAccount) return false;
  if (heldShares(ownership, sellerHolder, companyId) < bp) return false;

  // Все проверки реестра пройдены: либо пройдут оба шага, либо ни один.
  if (!post(ledger, deal.buyerAccount, deal.sellerAccount, priceCents, 'trade_buy')) return false;
  return transferShares(ownership, sellerHolder, buyerHolder, companyId, bp);
}

/** Список нарушений инвариантов реестра (пустой список = всё хорошо). */
export function validateOwnership(ownership: Ownership): string[] {
  const violations: string[] = [];
  const totals = new Map<string, number>();

  for (const [holderId, byCompany] of ownership.holdings) {
    for (const [companyId, bp] of byCompany) {
      const label = `доля ${holderId} → ${companyId}`;
      if (!Number.isInteger(bp) || bp <= 0) {
        violations.push(`ownership: ${label} должна быть целой положительной, получено ${bp}`);
        continue;
      }
      if (holderId === companyId) {
        violations.push(`ownership: ${label} — держатель совпадает с компанией`);
      }
      totals.set(companyId, (totals.get(companyId) ?? 0) + bp);
    }
  }

  for (const [companyId, total] of totals) {
    if (total > FULL_CAPITAL_BP) {
      violations.push(
        `ownership: у компании ${companyId} размещено ${total} bp при капитале ${FULL_CAPITAL_BP} bp`,
      );
    }
  }

  return violations;
}

/** Есть ли хотя бы одна запись в реестре. */
export function hasHoldings(ownership: Ownership): boolean {
  for (const byCompany of ownership.holdings.values()) {
    if (byCompany.size > 0) return true;
  }
  return false;
}

/** Канонический вид реестра: [holder, company, bp], отсортировано по (holder, company). */
export function ownershipCanonical(ownership: Ownership): [string, string, number][] {
  const rows: [string, string, number][] = [];
  for (const [holderId, byCompany] of ownership.holdings) {
    for (const [companyId, bp] of byCompany) {
      rows.push([holderId, companyId, bp]);
    }
  }
  rows.sort((a, b) => {
    if (a[0] !== b[0]) return a[0] < b[0] ? -1 : 1;
    if (a[1] !== b[1]) return a[1] < b[1] ? -1 : 1;
    return 0;
  });
  return rows;
}

export interface OwnershipStats {
  /** Сколько компаний имеют хотя бы одного держателя. */
  companies: number;
  /** Сколько записей (holder, company) с bp > 0. */
  heldEntries: number;
  /** Сумма всех размещённых bp. */
  totalHeldBp: number;
  /** Сколько компаний, где один держатель имеет строго больше 5000 bp. */
  controlling: number;
}

/** Метрика реестра. Порог контроля (> 5000 bp) — отчётная величина, не игровое правило. */
export function ownershipStats(ownership: Ownership): OwnershipStats {
  const perCompany = new Map<string, { total: number; max: number }>();
  let heldEntries = 0;

  for (const byCompany of ownership.holdings.values()) {
    for (const [companyId, bp] of byCompany) {
      if (!Number.isInteger(bp) || bp <= 0) continue;
      heldEntries += 1;
      const entry = perCompany.get(companyId);
      if (entry === undefined) {
        perCompany.set(companyId, { total: bp, max: bp });
        continue;
      }
      entry.total += bp;
      if (bp > entry.max) entry.max = bp;
    }
  }

  let totalHeldBp = 0;
  let controlling = 0;
  for (const entry of perCompany.values()) {
    totalHeldBp += entry.total;
    // Контроль — отчётный порог: строго больше половины капитала.
    if (entry.max > 5000) controlling += 1;
  }

  return {
    companies: perCompany.size,
    heldEntries,
    totalHeldBp,
    controlling,
  };
}
