import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  balance,
  checkInvariant,
  createLedger,
  emittedMoney,
  JOURNAL_LIMIT,
  MINT_ACCOUNT_ID,
  openAccount,
  post,
  POSTING_REASONS,
  recentPostings,
  totalMoney,
  type Ledger,
} from '../src/core/ledger';
import { createRng, nextInt } from '../src/core/rng';
import {
  createPrototypeWorld,
  MARKET_OPENING_BALANCE,
  PLAYER_OPENING_BALANCE,
} from '../src/prototype/market';
import type { PrototypeScenario } from '../src/prototype/market';

const scenario = JSON.parse(
  readFileSync(resolve('data/scenarios/prototype-market.json'), 'utf8'),
) as PrototypeScenario;

/** Маленькая книга с деньгами: tick 5, у player 10 000 сотых, у market 1 000. */
function createFundedLedger(): Ledger {
  const ledger = createLedger();
  ledger.tick = 5;
  openAccount(ledger, { id: MINT_ACCOUNT_ID, name: 'Эмиссия', kind: 'mint' });
  openAccount(ledger, { id: 'player', name: 'Касса игрока', kind: 'player' }, 10_000);
  openAccount(ledger, { id: 'market', name: 'Рынок', kind: 'market' }, 1_000);
  return ledger;
}

describe('книга проводок', () => {
  it('после создания мира сумма всех балансов равна 0', () => {
    const world = createPrototypeWorld(scenario, 1);
    expect(totalMoney(world.ledger)).toBe(0);
    expect(checkInvariant(world.ledger)).toBe(true);
    expect(emittedMoney(world.ledger)).toBe(
      PLAYER_OPENING_BALANCE + MARKET_OPENING_BALANCE * scenario.markets.length,
    );
  });

  it('10 000 случайных проводок сохраняют сумму 0 и не уводят не-mint счета в минус', () => {
    const { ledger } = createPrototypeWorld(scenario, 7);
    const ids = Array.from(ledger.accounts.keys());
    const rng = createRng(2026);

    for (let index = 0; index < 10_000; index += 1) {
      const from = ids[nextInt(rng, 0, ids.length - 1)] as string;
      const to = ids[nextInt(rng, 0, ids.length - 1)] as string;
      const amount = nextInt(rng, 1, 50_000);
      const reason = POSTING_REASONS[nextInt(rng, 0, POSTING_REASONS.length - 1)] as string;

      post(ledger, from, to, amount, reason);
      expect(totalMoney(ledger)).toBe(0);
    }

    for (const id of ids) {
      if (ledger.accounts.get(id)?.kind === 'mint') continue;
      expect(balance(ledger, id)).toBeGreaterThanOrEqual(0);
    }
  });

  it('отклоняет неизвестную причину, нецелую и неположительную сумму', () => {
    const ledger = createFundedLedger();
    const before = {
      player: balance(ledger, 'player'),
      market: balance(ledger, 'market'),
      postings: ledger.postings,
      rejected: ledger.rejectedPostings,
    };

    expect(post(ledger, 'player', 'market', 100, 'gift')).toBe(false);
    expect(post(ledger, 'player', 'market', 0, 'trade_buy')).toBe(false);
    expect(post(ledger, 'player', 'market', -100, 'trade_buy')).toBe(false);
    expect(post(ledger, 'player', 'market', 10.5, 'trade_buy')).toBe(false);
    expect(post(ledger, 'player', 'unknown', 100, 'trade_buy')).toBe(false);

    expect(balance(ledger, 'player')).toBe(before.player);
    expect(balance(ledger, 'market')).toBe(before.market);
    expect(ledger.postings).toBe(before.postings);
    expect(ledger.rejectedPostings).toBe(before.rejected + 5);
    expect(totalMoney(ledger)).toBe(0);
  });

  it('хранит в журнале только последние 200 проводок', () => {
    const ledger = createFundedLedger();
    const opened = ledger.postings;
    for (let index = 0; index < JOURNAL_LIMIT + 50; index += 1) {
      expect(post(ledger, 'player', 'market', 1, 'trade_buy')).toBe(true);
    }

    const recent = recentPostings(ledger);
    expect(recent).toHaveLength(JOURNAL_LIMIT);
    expect(recent[recent.length - 1]?.tick).toBe(ledger.tick);
    expect(ledger.postings).toBe(opened + JOURNAL_LIMIT + 50);
  });

  it('не разрешает эмиссию не с mint, минус на обычном счёте и расход с mint', () => {
    const ledger = createFundedLedger();
    expect(post(ledger, 'player', 'market', 1, 'emission')).toBe(false);
    expect(post(ledger, 'mint', 'market', 1, 'trade_buy')).toBe(false);
    expect(post(ledger, 'market', 'player', balance(ledger, 'market') + 1, 'trade_sell')).toBe(false);

    expect(balance(ledger, 'market')).toBe(1_000);
    expect(totalMoney(ledger)).toBe(0);
  });
});

describe('справочник причин', () => {
  it('data/rules/posting-reasons.json совпадает с POSTING_REASONS', () => {
    const catalog = JSON.parse(
      readFileSync(resolve('data/rules/posting-reasons.json'), 'utf8'),
    ) as Array<{ id: string; description: string }>;

    expect(catalog.map((item) => item.id)).toEqual([...POSTING_REASONS]);
    for (const item of catalog) {
      expect(item.description.length).toBeGreaterThan(0);
    }
  });
});
