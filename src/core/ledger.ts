/**
 * Книга проводок: единственное место, где меняются деньги.
 * Суммы целые, в сотых долях кредита (100 = 1.00 кр).
 *
 * Правила:
 * - баланс меняется только в post(), прямой записи в balances больше нет;
 * - минус разрешён только счёту mint, остальные счета отклоняют проводку,
 *   уводящую их ниже нуля;
 * - сумма балансов всех счетов всегда равна нулю, эмиссия идёт только
 *   проводкой mint -> счёт с причиной 'emission'.
 */

import {
  type PostingAggregate,
  recordAggregate,
} from './aggregates';

export const MINT_ACCOUNT_ID = 'mint';

/** Сколько последних проводок хранится в журнале состояния. */
export const JOURNAL_LIMIT = 200;

/** Справочник причин проводок. Копия data/rules/posting-reasons.json. */
export const POSTING_REASONS = [
  'emission',
  'trade_buy',
  'trade_sell',
  'trade_fee',
  'tax',
  'upkeep',
  'market_pay',
  'contract_pay',
  'energy_pay',
] as const;

export type PostingReason = (typeof POSTING_REASONS)[number];

export type AccountKind = 'mint' | 'treasury' | 'market' | 'player';

export interface Account {
  readonly id: string;
  readonly name: string;
  readonly kind: AccountKind;
}

export interface Posting {
  readonly tick: number;
  readonly from: string;
  readonly to: string;
  readonly amount: number;
  readonly reason: PostingReason;
}

export interface Ledger {
  /** Тик, к которому относятся новые проводки. Проставляет мир. */
  tick: number;
  accounts: Map<string, Account>;
  /** Балансы в сотых долях кредита. Меняются только в post(). */
  balances: Map<string, number>;
  /** Кольцевой буфер последних JOURNAL_LIMIT проводок. */
  journal: Posting[];
  /** Общий счётчик успешных проводок. */
  postings: number;
  /** Сколько проводок отклонено. */
  rejectedPostings: number;
  /** Сколько успешных проводок пришлось на каждую причину. */
  byReason: Record<PostingReason, number>;
  /** Агрегаты проводок по (тик, счёт, причина, направление). */
  aggregates: Map<string, PostingAggregate>;
}

export function createLedger(): Ledger {
  const byReason = {} as Record<PostingReason, number>;
  for (const reason of POSTING_REASONS) {
    byReason[reason] = 0;
  }
  return {
    tick: 0,
    accounts: new Map<string, Account>(),
    balances: new Map<string, number>(),
    journal: [],
    postings: 0,
    rejectedPostings: 0,
    byReason,
    aggregates: new Map<string, PostingAggregate>(),
  };
}

function isReason(value: string): value is PostingReason {
  return (POSTING_REASONS as readonly string[]).includes(value);
}

/**
 * Единственная точка записи баланса. Вызывается только из post().
 * Не экспортируется: снаружи книги баланс не меняется.
 */
function writeBalance(ledger: Ledger, id: string, value: number): void {
  ledger.balances.set(id, value);
}

function reject(ledger: Ledger): false {
  ledger.rejectedPostings += 1;
  return false;
}

function pushPosting(ledger: Ledger, posting: Posting): void {
  if (ledger.journal.length < JOURNAL_LIMIT) {
    ledger.journal.push(posting);
    return;
  }
  ledger.journal[ledger.postings % JOURNAL_LIMIT] = posting;
}

/**
 * Открывает счёт. Ненулевой начальный баланс создаётся эмиссией
 * (mint -> счёт, причина 'emission'), а не записью в баланс.
 */
export function openAccount(ledger: Ledger, account: Account, openingBalance = 0): void {
  if (ledger.accounts.has(account.id)) {
    throw new Error(`ledger: счёт "${account.id}" уже открыт`);
  }
  if (!Number.isInteger(openingBalance) || openingBalance < 0) {
    throw new Error(
      `ledger: начальный баланс "${account.id}" должен быть целым неотрицательным, получено ${openingBalance}`,
    );
  }
  if (account.kind === 'mint' && openingBalance !== 0) {
    throw new Error('ledger: счёт mint открывается только с нулевым балансом');
  }

  ledger.accounts.set(account.id, { ...account });

  if (openingBalance > 0) {
    const posted = post(ledger, MINT_ACCOUNT_ID, account.id, openingBalance, 'emission');
    if (!posted) {
      throw new Error(`ledger: не удалось открыть счёт "${account.id}" с балансом ${openingBalance}`);
    }
  }
}

/**
 * Проводка. Возвращает false, если проводка отклонена: неизвестная причина,
 * нецелая или неположительная сумма, неизвестный счёт, расход со счёта mint
 * не по причине 'emission', либо уход не-mint счёта ниже нуля.
 * Агрегаты обновляются после всех проверок и ДО изменения балансов.
 * Если запись агрегата не удалась (переполнение), проводка отклоняется без изменений.
 */
export function post(
  ledger: Ledger,
  from: string,
  to: string,
  amount: number,
  reason: string,
): boolean {
  if (!isReason(reason)) return reject(ledger);
  if (!Number.isInteger(amount) || amount <= 0) return reject(ledger);

  const fromAccount = ledger.accounts.get(from);
  const toAccount = ledger.accounts.get(to);
  if (!fromAccount || !toAccount) return reject(ledger);

  // Деньги покидают mint только эмиссией, эмиссия — только с mint.
  if ((fromAccount.kind === 'mint') !== (reason === 'emission')) return reject(ledger);

  const fromBalance = balance(ledger, from);
  if (fromAccount.kind !== 'mint' && fromBalance - amount < 0) return reject(ledger);

  // Агрегаты: from -> 'out', to -> 'in'. Атомарность: либо оба, либо ни одного.
  const outKey = `${ledger.tick}|${from}|${reason}|out`;
  const inKey = `${ledger.tick}|${to}|${reason}|in`;
  const outSnapshot = ledger.aggregates.get(outKey);
  const inSnapshot = ledger.aggregates.get(inKey);

  const outOk = recordAggregate(ledger.aggregates, ledger.tick, from, reason, 'out', amount);
  if (!outOk) {
    // out не влез — восстанавливаем in (на случай, если recordAggregate мутировал до проверки)
    if (inSnapshot === undefined) ledger.aggregates.delete(inKey);
    else ledger.aggregates.set(inKey, inSnapshot);
    return reject(ledger);
  }
  const inOk = recordAggregate(ledger.aggregates, ledger.tick, to, reason, 'in', amount);
  if (!inOk) {
    // in не влез — откатываем out
    if (outSnapshot === undefined) ledger.aggregates.delete(outKey);
    else ledger.aggregates.set(outKey, outSnapshot);
    return reject(ledger);
  }

  writeBalance(ledger, from, fromBalance - amount);
  writeBalance(ledger, to, balance(ledger, to) + amount);

  ledger.postings += 1;
  ledger.byReason[reason] += 1;
  pushPosting(ledger, {
    tick: ledger.tick,
    from,
    to,
    amount,
    reason,
  });

  return true;
}

export function balance(ledger: Ledger, id: string): number {
  if (!ledger.accounts.has(id)) {
    throw new Error(`ledger: нет счёта "${id}"`);
  }
  return ledger.balances.get(id) ?? 0;
}

/** Сумма балансов всех счетов. Инвариант: всегда 0. */
export function totalMoney(ledger: Ledger): number {
  let sum = 0;
  for (const id of ledger.accounts.keys()) {
    sum += ledger.balances.get(id) ?? 0;
  }
  return sum;
}

export function checkInvariant(ledger: Ledger): boolean {
  return totalMoney(ledger) === 0;
}

/** Сколько денег выпущено: минус на счёте mint. */
export function emittedMoney(ledger: Ledger): number {
  return -balance(ledger, MINT_ACCOUNT_ID);
}

/** id счетов в алфавитном порядке: канонический вид состояния. */
export function accountIds(ledger: Ledger): string[] {
  return Array.from(ledger.accounts.keys()).sort();
}

/** Последние проводки в хронологическом порядке (старые первыми). */
export function recentPostings(ledger: Ledger, limit = JOURNAL_LIMIT): Posting[] {
  const size = ledger.journal.length;
  if (size === 0) return [];

  if (size < JOURNAL_LIMIT) {
    return ledger.journal.slice(Math.max(0, size - limit));
  }

  // Буфер полон: старейшая запись лежит по индексу postings % JOURNAL_LIMIT.
  const start = ledger.postings % JOURNAL_LIMIT;
  const ordered: Posting[] = [];
  for (let index = 0; index < size; index += 1) {
    ordered.push(ledger.journal[(start + index) % size]);
  }
  return ordered.slice(Math.max(0, size - limit));
}
