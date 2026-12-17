/**
 * Юнит-тесты реестра долей (spec/corp-ownership, §3.4).
 *
 * Реестр — книга капитала рядом с книгой денег: доли в базисных пунктах
 * (FULL_CAPITAL_BP = 10000), а executeShareDeal двигает деньги и доли только
 * вместе. Проверяются выпуск, перенос, атомарная сделка, инварианты и метрика.
 */
import { describe, expect, it } from 'vitest';

import { balance, createLedger, MINT_ACCOUNT_ID, openAccount, type Ledger } from '../src/core/ledger';
import {
  createOwnership,
  executeShareDeal,
  freeFloat,
  FULL_CAPITAL_BP,
  hasHoldings,
  heldShares,
  issueShares,
  ownershipCanonical,
  ownershipStats,
  totalHeld,
  transferShares,
  validateOwnership,
  type Ownership,
  type ShareDeal,
} from '../src/core/ownership';

/** Книга с покупателем, продавцом и mint. */
function createTestLedger(buyerBalance = 1_000_000): Ledger {
  const ledger = createLedger();
  ledger.tick = 0;
  openAccount(ledger, { id: MINT_ACCOUNT_ID, name: 'Эмиссия', kind: 'mint' });
  openAccount(ledger, { id: 'acc-buyer', name: 'Покупатель', kind: 'player' }, buyerBalance);
  openAccount(ledger, { id: 'acc-seller', name: 'Продавец', kind: 'player' }, 0);
  return ledger;
}

/** Реестр из готовых долей: [holder, company, bp]. */
function ownershipOf(rows: readonly [string, string, number][]): Ownership {
  const ownership = createOwnership();
  for (const [holder, company, bp] of rows) {
    if (!issueShares(ownership, holder, company, bp)) {
      throw new Error(`ownership.test: не удалось разместить ${bp} bp (${holder} → ${company})`);
    }
  }
  return ownership;
}

/** Сделка по умолчанию: buyer-1 покупает 1000 bp mine-1 у seller-1. */
function dealOf(overrides: Partial<ShareDeal> = {}): ShareDeal {
  return {
    buyerHolder: 'buyer-1',
    sellerHolder: 'seller-1',
    buyerAccount: 'acc-buyer',
    sellerAccount: 'acc-seller',
    companyId: 'mine-1',
    bp: 1000,
    priceCents: 50_000,
    ...overrides,
  };
}

describe('реестр долей: выпуск', () => {
  it('выпуск согласован с heldShares, totalHeld и freeFloat', () => {
    const ownership = createOwnership();
    expect(FULL_CAPITAL_BP).toBe(10000);
    expect(heldShares(ownership, 'holder-1', 'mine-1')).toBe(0);
    expect(totalHeld(ownership, 'mine-1')).toBe(0);
    expect(freeFloat(ownership, 'mine-1')).toBe(FULL_CAPITAL_BP);

    expect(issueShares(ownership, 'holder-1', 'mine-1', 4000)).toBe(true);
    expect(issueShares(ownership, 'holder-2', 'mine-1', 1500)).toBe(true);
    expect(issueShares(ownership, 'holder-1', 'mine-1', 500)).toBe(true);

    expect(heldShares(ownership, 'holder-1', 'mine-1')).toBe(4500);
    expect(heldShares(ownership, 'holder-2', 'mine-1')).toBe(1500);
    expect(totalHeld(ownership, 'mine-1')).toBe(6000);
    expect(freeFloat(ownership, 'mine-1')).toBe(FULL_CAPITAL_BP - 6000);
    expect(validateOwnership(ownership)).toEqual([]);
    expect(hasHoldings(ownership)).toBe(true);
  });

  it('выпуск отклоняет нецелые и неположительные bp, самовладение и перебор капитала', () => {
    const ownership = createOwnership();

    expect(issueShares(ownership, 'holder-1', 'mine-1', 1.5)).toBe(false);
    expect(issueShares(ownership, 'holder-1', 'mine-1', 0)).toBe(false);
    expect(issueShares(ownership, 'holder-1', 'mine-1', -100)).toBe(false);
    expect(issueShares(ownership, 'holder-1', 'mine-1', Number.NaN)).toBe(false);
    expect(issueShares(ownership, 'mine-1', 'mine-1', 100)).toBe(false);
    expect(issueShares(ownership, 'holder-1', 'mine-1', FULL_CAPITAL_BP + 1)).toBe(false);
    expect(hasHoldings(ownership)).toBe(false);
    expect(heldShares(ownership, 'holder-1', 'mine-1')).toBe(0);

    expect(issueShares(ownership, 'holder-1', 'mine-1', 9000)).toBe(true);
    expect(issueShares(ownership, 'holder-2', 'mine-1', 1001)).toBe(false);
    expect(issueShares(ownership, 'holder-2', 'mine-1', 1000)).toBe(true);

    expect(heldShares(ownership, 'holder-2', 'mine-1')).toBe(1000);
    expect(totalHeld(ownership, 'mine-1')).toBe(FULL_CAPITAL_BP);
    expect(freeFloat(ownership, 'mine-1')).toBe(0);
    expect(issueShares(ownership, 'holder-3', 'mine-1', 1)).toBe(false);
    expect(validateOwnership(ownership)).toEqual([]);
  });
});

describe('реестр долей: перенос', () => {
  it('переносит долю и удаляет опустевшие записи', () => {
    const ownership = ownershipOf([
      ['holder-1', 'mine-1', 6000],
      ['holder-2', 'mine-1', 1000],
    ]);

    expect(transferShares(ownership, 'holder-1', 'holder-2', 'mine-1', 1500)).toBe(true);
    expect(heldShares(ownership, 'holder-1', 'mine-1')).toBe(4500);
    expect(heldShares(ownership, 'holder-2', 'mine-1')).toBe(2500);

    // Последний остаток уходит целиком: запись и пустая карта удаляются.
    expect(transferShares(ownership, 'holder-2', 'holder-1', 'mine-1', 2500)).toBe(true);
    expect(heldShares(ownership, 'holder-2', 'mine-1')).toBe(0);
    expect(ownership.holdings.has('holder-2')).toBe(false);
    expect(ownershipCanonical(ownership)).toEqual([['holder-1', 'mine-1', 7000]]);
    expect(totalHeld(ownership, 'mine-1')).toBe(7000);
    expect(validateOwnership(ownership)).toEqual([]);
  });

  it('перенос отклоняется без изменений: мало доли, самоперенос, нецелые bp, компания-держатель', () => {
    const ownership = ownershipOf([['holder-1', 'mine-1', 1000]]);
    const canonicalBefore = JSON.stringify(ownershipCanonical(ownership));

    expect(transferShares(ownership, 'holder-1', 'holder-2', 'mine-1', 1001)).toBe(false);
    expect(transferShares(ownership, 'holder-1', 'holder-1', 'mine-1', 500)).toBe(false);
    expect(transferShares(ownership, 'holder-1', 'holder-2', 'mine-1', 1.5)).toBe(false);
    expect(transferShares(ownership, 'holder-1', 'holder-2', 'mine-1', 0)).toBe(false);
    expect(transferShares(ownership, 'holder-1', 'holder-2', 'mine-1', -10)).toBe(false);
    expect(transferShares(ownership, 'mine-1', 'holder-2', 'mine-1', 100)).toBe(false);
    expect(transferShares(ownership, 'holder-1', 'mine-1', 'mine-1', 100)).toBe(false);

    expect(JSON.stringify(ownershipCanonical(ownership))).toBe(canonicalBefore);
    expect(heldShares(ownership, 'holder-1', 'mine-1')).toBe(1000);
    expect(heldShares(ownership, 'holder-2', 'mine-1')).toBe(0);
  });
});

describe('реестр долей: атомарная сделка', () => {
  it('успешная сделка двигает и деньги, и долю', () => {
    const ledger = createTestLedger(1_000_000);
    const ownership = ownershipOf([['seller-1', 'mine-1', 5000]]);

    const ok = executeShareDeal(ledger, ownership, dealOf());
    expect(ok).toBe(true);

    expect(balance(ledger, 'acc-buyer')).toBe(950_000);
    expect(balance(ledger, 'acc-seller')).toBe(50_000);
    expect(ledger.postings).toBe(2);
    expect(ledger.rejectedPostings).toBe(0);
    expect(ledger.byReason.trade_buy).toBe(1);

    expect(heldShares(ownership, 'seller-1', 'mine-1')).toBe(4000);
    expect(heldShares(ownership, 'buyer-1', 'mine-1')).toBe(1000);
    expect(totalHeld(ownership, 'mine-1')).toBe(5000);
    expect(validateOwnership(ownership)).toEqual([]);
  });

  it('у покупателя нет денег: проводка отклонена, реестр и балансы не изменились', () => {
    const ledger = createTestLedger(10_000);
    const ownership = ownershipOf([['seller-1', 'mine-1', 5000]]);
    const buyerBefore = balance(ledger, 'acc-buyer');
    const sellerBefore = balance(ledger, 'acc-seller');

    const ok = executeShareDeal(ledger, ownership, dealOf({ priceCents: 50_000 }));
    expect(ok).toBe(false);

    expect(balance(ledger, 'acc-buyer')).toBe(buyerBefore);
    expect(balance(ledger, 'acc-seller')).toBe(sellerBefore);
    expect(ledger.rejectedPostings).toBe(1);
    expect(ledger.postings).toBe(1);
    expect(heldShares(ownership, 'seller-1', 'mine-1')).toBe(5000);
    expect(heldShares(ownership, 'buyer-1', 'mine-1')).toBe(0);
  });

  it('неизвестный счёт: false, книга и реестр не изменились', () => {
    const ledger = createTestLedger(1_000_000);
    const ownership = ownershipOf([['seller-1', 'mine-1', 5000]]);

    expect(executeShareDeal(ledger, ownership, dealOf({ buyerAccount: 'acc-zzz' }))).toBe(false);
    expect(executeShareDeal(ledger, ownership, dealOf({ sellerAccount: 'acc-zzz' }))).toBe(false);

    expect(balance(ledger, 'acc-buyer')).toBe(1_000_000);
    expect(ledger.postings).toBe(1);
    expect(ledger.rejectedPostings).toBe(2);
    expect(heldShares(ownership, 'seller-1', 'mine-1')).toBe(5000);
    expect(heldShares(ownership, 'buyer-1', 'mine-1')).toBe(0);
  });

  it('проверки реестра идут до проводки: брак сделки не трогает книгу', () => {
    const ledger = createTestLedger(1_000_000);
    const ownership = ownershipOf([['seller-1', 'mine-1', 1000]]);

    expect(executeShareDeal(ledger, ownership, dealOf({ bp: 1001 }))).toBe(false);
    expect(executeShareDeal(ledger, ownership, dealOf({ bp: 0 }))).toBe(false);
    expect(executeShareDeal(ledger, ownership, dealOf({ bp: 1.5 }))).toBe(false);
    expect(executeShareDeal(ledger, ownership, dealOf({ priceCents: 0 }))).toBe(false);
    expect(executeShareDeal(ledger, ownership, dealOf({ priceCents: 1.5 }))).toBe(false);
    expect(executeShareDeal(ledger, ownership, dealOf({ buyerHolder: 'seller-1' }))).toBe(false);
    expect(executeShareDeal(ledger, ownership, dealOf({ buyerHolder: 'mine-1' }))).toBe(false);
    expect(executeShareDeal(ledger, ownership, dealOf({ sellerHolder: 'mine-1' }))).toBe(false);
    expect(executeShareDeal(ledger, ownership, dealOf({ buyerAccount: 'acc-seller' }))).toBe(false);

    // Ни одной проводки и ни одного отказа проводки: до post() дело не дошло.
    expect(ledger.postings).toBe(1);
    expect(ledger.rejectedPostings).toBe(0);
    expect(balance(ledger, 'acc-buyer')).toBe(1_000_000);
    expect(heldShares(ownership, 'seller-1', 'mine-1')).toBe(1000);
    expect(heldShares(ownership, 'buyer-1', 'mine-1')).toBe(0);
  });
});

describe('реестр долей: инварианты и метрика', () => {
  it('validateOwnership молчит на корректном реестре и перечисляет каждую порчу', () => {
    expect(validateOwnership(createOwnership())).toEqual([]);
    expect(
      validateOwnership(
        ownershipOf([
          ['holder-1', 'mine-1', 4000],
          ['holder-2', 'mine-1', 6000],
          ['holder-1', 'mine-2', 5100],
        ]),
      ),
    ).toEqual([]);

    // Руками собранный битый реестр: самовладение, перебор капитала,
    // нецелые и неположительные bp.
    const bad = createOwnership();
    bad.holdings.set('holder-a', new Map([['holder-a', 100]]));
    bad.holdings.set('holder-b', new Map([['mine-1', 6000]]));
    bad.holdings.set('holder-c', new Map([['mine-1', 4500]]));
    bad.holdings.set('holder-d', new Map([['mine-2', 1.5]]));
    bad.holdings.set('holder-e', new Map([['mine-3', 0]]));

    const violations = validateOwnership(bad);
    expect(violations).toHaveLength(4);
    expect(violations.some((v) => v.includes('holder-a → holder-a'))).toBe(true);
    expect(violations.some((v) => v.includes('mine-1') && v.includes('10500'))).toBe(true);
    expect(violations.some((v) => v.includes('holder-d → mine-2'))).toBe(true);
    expect(violations.some((v) => v.includes('holder-e → mine-3'))).toBe(true);
  });

  it('ownershipStats считает компании, записи, сумму bp и контроль', () => {
    const ownership = ownershipOf([
      ['holding-1', 'mine-1', 4000],
      ['smelter-1', 'mine-1', 5000],
      ['holding-1', 'mine-2', 5100],
      ['mine-1', 'mine-2', 3000],
      ['smelter-1', 'factory-1', 4000],
    ]);

    expect(ownershipStats(ownership)).toEqual({
      companies: 3,
      heldEntries: 5,
      totalHeldBp: 21100,
      controlling: 1,
    });
    expect(ownershipStats(createOwnership())).toEqual({
      companies: 0,
      heldEntries: 0,
      totalHeldBp: 0,
      controlling: 0,
    });

    // Ровно 5000 bp — ещё не контроль: порог строгий.
    const half = ownershipOf([['holder-1', 'mine-1', 5000]]);
    expect(ownershipStats(half).controlling).toBe(0);
    expect(ownershipStats(ownershipOf([['holder-1', 'mine-1', 5001]])).controlling).toBe(1);
  });

  it('ownershipCanonical сортирует по (holder, company) и не содержит нулей', () => {
    const ownership = ownershipOf([
      ['smelter-1', 'factory-1', 4000],
      ['holding-1', 'mine-2', 5100],
      ['holding-1', 'mine-1', 4000],
      ['mine-1', 'mine-2', 3000],
    ]);

    expect(ownershipCanonical(ownership)).toEqual([
      ['holding-1', 'mine-1', 4000],
      ['holding-1', 'mine-2', 5100],
      ['mine-1', 'mine-2', 3000],
      ['smelter-1', 'factory-1', 4000],
    ]);

    expect(transferShares(ownership, 'mine-1', 'holding-1', 'mine-2', 3000)).toBe(true);
    expect(ownershipCanonical(ownership)).toEqual([
      ['holding-1', 'mine-1', 4000],
      ['holding-1', 'mine-2', 8100],
      ['smelter-1', 'factory-1', 4000],
    ]);
    expect(hasHoldings(ownership)).toBe(true);
    expect(hasHoldings(createOwnership())).toBe(false);
  });
});
