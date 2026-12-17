/**
 * Economic sinks of stage 2 (src/core/sinks.ts): turnover tax, per-tick upkeep
 * and payment for consumed power. The suite covers the money flow in a live
 * market world, the exact tax base (market revenue only), the protection
 * against overdrawing an account and the validation of sink rates.
 */
import { describe, expect, it } from 'vitest';

import { applyAction, type PlaceOrderAction } from '../src/core/action';
import { aggregateTotals } from '../src/core/aggregates';
import { PERPETUAL } from '../src/core/contracts';
import { stockOf, type Enterprise, type EnterpriseModule } from '../src/core/enterprise';
import { balance, checkInvariant, totalMoney } from '../src/core/ledger';
import { DEFAULT_ISLAND } from '../src/core/islands';
import type { GoodConfig } from '../src/core/market';
import {
  createStage2World,
  stage2StateHash,
  stepStage2,
  type Stage2AccountConfig,
  type Stage2EnterpriseConfig,
  type Stage2Scenario,
  type Stage2World,
} from '../src/core/stage2';
import { parseSinkRates, ZERO_SINK_RATES, type SinkRatesInput } from '../src/core/sinks';

/** The posting reasons a treasury account is filled with by the sinks. */
const TREASURY_REASONS = ['tax', 'upkeep', 'energy_pay'] as const;

/** Length of the long sinks-on run of the money flow test. */
const SINKS_TICKS = 1000;
/** Tick at which the treasury balance is sampled in the middle of that run. */
const HALF_TICKS = 500;
/** Length of the sinks-off comparison run. */
const OFF_TICKS = 50;
/** Length of the determinism run with sinks on. */
const DETERMINISM_TICKS = 100;

/** Market with a single good: ore at 100 cents, 10% price adjustment per tick. */
function oreGoods(): GoodConfig[] {
  return [{ id: 'ore', basePrice: 100, adjustRateBp: 1000, floor: 50, cap: 1000 }];
}

/** Market of the energy test: fuel for the reactor plus ore as its product. */
function fuelGoods(): GoodConfig[] {
  return [
    { id: 'fuel', basePrice: 100, adjustRateBp: 1000, floor: 50, cap: 1000 },
    { id: 'ore', basePrice: 100, adjustRateBp: 1000, floor: 50, cap: 1000 },
  ];
}

function storage(id: string, limits: Record<string, number>): EnterpriseModule {
  return { kind: 'storage', id, limits };
}

function production(
  id: string,
  outputs: Record<string, number>,
  powerPerTick: number,
): EnterpriseModule {
  return { kind: 'production', id, inputs: {}, outputs, powerPerTick };
}

function buy(enterpriseId: string, good: string, quantity: number): PlaceOrderAction {
  return { type: 'placeOrder', enterpriseId, good, side: 'buy', quantity };
}

function sell(enterpriseId: string, good: string, quantity: number): PlaceOrderAction {
  return { type: 'placeOrder', enterpriseId, good, side: 'sell', quantity };
}

/** Scenario with explicit sinks: the field is only present when rates are given. */
function scenario(
  id: string,
  accounts: readonly Stage2AccountConfig[],
  enterprises: readonly Stage2EnterpriseConfig[],
  sinks?: SinkRatesInput,
  goods: readonly GoodConfig[] = oreGoods(),
): Stage2Scenario {
  const base: Stage2Scenario = {
    id,
    name: `Sinks test: ${id}`,
    startEpochDay: 0,
    goods,
    accounts,
    enterprises,
  };
  return sinks === undefined ? base : { ...base, sinks };
}

function enterpriseById(world: Stage2World, id: string): Enterprise {
  const found = world.enterprises.find((enterprise) => enterprise.id === id);
  if (!found) {
    throw new Error(`test: no enterprise "${id}" in the world`);
  }
  return found;
}

/** One tick of the shared action script: a sell and a buy order, then the step. */
function tradeTick(world: Stage2World, sellerId: string, buyerId: string, good: string): void {
  expect(applyAction(world, sell(sellerId, good, 1))).toEqual({ ok: true, reason: 'ok' });
  expect(applyAction(world, buy(buyerId, good, 1))).toEqual({ ok: true, reason: 'ok' });
  stepStage2(world);
}

/**
 * Canonical sinks world: a solar mine that produces five ore per tick, sells
 * one of them and pays upkeep and power, plus a buyer with storage and plenty
 * of money. The miner starts with one ore so the very first sell order is
 * valid before any production has happened.
 */
function tradingSinksScenario(id: string, sinks?: SinkRatesInput): Stage2Scenario {
  return scenario(
    id,
    [
      { id: 'treasury-acct', name: 'Treasury', kind: 'treasury', balance: 0 },
      { id: 'miner-acct', name: 'Miner', kind: 'player', balance: 0 },
      { id: 'buyer-acct', name: 'Buyer', kind: 'player', balance: 50_000_000 },
    ],
    [
      {
        id: 'miner',
        accountId: 'miner-acct',
        stock: { ore: 1 },
        modules: [production('mine', { ore: 5 }, 1)],
        sources: [{ kind: 'solar', id: 'sun', power: 1 }],
      },
      {
        id: 'buyer',
        accountId: 'buyer-acct',
        stock: {},
        modules: [storage('store', { ore: 100_000 })],
      },
    ],
    sinks,
  );
}

/**
 * World of the tax base test: two storage enterprises without production
 * modules (so no power is consumed at all) and the seller holding five ore.
 */
function taxBaseScenario(id: string, sinks: SinkRatesInput): Stage2Scenario {
  return scenario(
    id,
    [
      { id: 'treasury-acct', name: 'Treasury', kind: 'treasury', balance: 0 },
      { id: 'seller-acct', name: 'Seller', kind: 'player', balance: 0 },
      { id: 'buyer-acct', name: 'Buyer', kind: 'player', balance: 1_000_000 },
    ],
    [
      {
        id: 'seller',
        accountId: 'seller-acct',
        stock: { ore: 5 },
        modules: [storage('store', { ore: 100 })],
      },
      {
        id: 'buyer',
        accountId: 'buyer-acct',
        stock: {},
        modules: [storage('store', { ore: 100 })],
      },
    ],
    sinks,
  );
}

describe('sinks: money flow', () => {
  it('sinks on: tax, upkeep and energy_pay postings exist, the treasury grows and the invariant holds every tick', () => {
    const world = createStage2World(
      tradingSinksScenario('sinks-on-test', {
        taxRateBp: 500,
        upkeepPerTick: 2,
        energyPricePerUnit: 3,
      }),
      42,
    );

    let treasuryAtHalf = -1;

    for (let index = 0; index < SINKS_TICKS; index += 1) {
      tradeTick(world, 'miner', 'buyer', 'ore');
      expect(checkInvariant(world.ledger)).toBe(true);
      expect(totalMoney(world.ledger)).toBe(0);
      if (world.tick === HALF_TICKS) {
        treasuryAtHalf = balance(world.ledger, 'treasury-acct');
      }
    }

    expect(world.tick).toBe(SINKS_TICKS);

    // All three sinks actually fired; the market kept trading at the same time.
    expect(world.ledger.byReason.tax).toBeGreaterThan(0);
    expect(world.ledger.byReason.upkeep).toBeGreaterThan(0);
    expect(world.ledger.byReason.energy_pay).toBeGreaterThan(0);
    expect(world.ledger.byReason.market_pay).toBeGreaterThan(0);

    const treasury = balance(world.ledger, 'treasury-acct');
    expect(treasuryAtHalf).toBeGreaterThan(0);
    expect(treasury).toBeGreaterThan(treasuryAtHalf);

    // The treasury starts empty and is filled by the three sink reasons only.
    const inflows = aggregateTotals(
      world.ledger.aggregates,
      'treasury-acct',
      0,
      world.tick + 1,
      TREASURY_REASONS,
    ).incomeByReason;
    expect(inflows.tax).toBeGreaterThan(0);
    expect(inflows.upkeep).toBeGreaterThan(0);
    expect(inflows.energy_pay).toBeGreaterThan(0);
    expect(treasury).toBe(inflows.tax + inflows.upkeep + inflows.energy_pay);
  });

  it('sinks off: canonical state and hash are identical to a world without sinks', () => {
    const absent = createStage2World(tradingSinksScenario('sinks-off-test'), 42);
    const empty = createStage2World(tradingSinksScenario('sinks-off-test', {}), 42);
    const zeros = createStage2World(
      tradingSinksScenario('sinks-off-test', {
        taxRateBp: 0,
        upkeepPerTick: 0,
        energyPricePerUnit: 0,
      }),
      42,
    );

    expect(absent.sinks).toEqual(ZERO_SINK_RATES);
    expect(empty.sinks).toEqual(ZERO_SINK_RATES);
    expect(zeros.sinks).toEqual(ZERO_SINK_RATES);

    const worlds = [absent, empty, zeros];
    for (const world of worlds) {
      for (let index = 0; index < OFF_TICKS; index += 1) {
        tradeTick(world, 'miner', 'buyer', 'ore');
      }
    }

    expect(stage2StateHash(absent)).toBe(stage2StateHash(empty));
    expect(stage2StateHash(absent)).toBe(stage2StateHash(zeros));

    for (const world of worlds) {
      expect(world.tick).toBe(OFF_TICKS);
      expect(world.ledger.byReason.tax).toBe(0);
      expect(world.ledger.byReason.upkeep).toBe(0);
      expect(world.ledger.byReason.energy_pay).toBe(0);
      expect(balance(world.ledger, 'treasury-acct')).toBe(0);
      expect(checkInvariant(world.ledger)).toBe(true);
    }
  });

  it('tax is charged on the tick market_pay revenue only, rounded to whole cents', () => {
    const world = createStage2World(
      taxBaseScenario('sinks-tax-base-test', { taxRateBp: 500 }),
      42,
    );

    expect(applyAction(world, sell('seller', 'ore', 1))).toEqual({ ok: true, reason: 'ok' });
    expect(applyAction(world, buy('buyer', 'ore', 1))).toEqual({ ok: true, reason: 'ok' });
    stepStage2(world);

    // The first tick trades at the base price of 100 cents, demand equals
    // supply, so the price stays there: tax = round(100 * 500 / 10000) = 5.
    expect(world.markets.get(DEFAULT_ISLAND)!.prices.get('ore')).toBe(100);
    expect(world.ledger.byReason.tax).toBe(1);
    expect(world.ledger.byReason.market_pay).toBe(1);
    expect(balance(world.ledger, 'treasury-acct')).toBe(5);
    expect(balance(world.ledger, 'seller-acct')).toBe(95);
    expect(balance(world.ledger, 'buyer-acct')).toBe(1_000_000 - 100);
    // Zero amounts are never posted: no upkeep, no energy_pay (no power consumed).
    expect(world.ledger.byReason.upkeep).toBe(0);
    expect(world.ledger.byReason.energy_pay).toBe(0);
    expect(checkInvariant(world.ledger)).toBe(true);

    // The rate is rounded to the nearest cent, not truncated:
    // 100 * 350 / 10000 = 3.5 -> 4 cents of tax.
    const rounded = createStage2World(
      taxBaseScenario('sinks-tax-rounding-test', { taxRateBp: 350 }),
      42,
    );
    expect(applyAction(rounded, sell('seller', 'ore', 1))).toEqual({ ok: true, reason: 'ok' });
    expect(applyAction(rounded, buy('buyer', 'ore', 1))).toEqual({ ok: true, reason: 'ok' });
    stepStage2(rounded);

    expect(balance(rounded.ledger, 'treasury-acct')).toBe(4);
    expect(balance(rounded.ledger, 'seller-acct')).toBe(96);
    expect(balance(rounded.ledger, 'buyer-acct')).toBe(1_000_000 - 100);
  });

  it('contract revenue is not taxed (tax base is market_pay only)', () => {
    const world = createStage2World(
      scenario(
        'sinks-contract-test',
        [
          { id: 'treasury-acct', name: 'Treasury', kind: 'treasury', balance: 0 },
          { id: 'seller-acct', name: 'Seller', kind: 'player', balance: 0 },
          { id: 'buyer-acct', name: 'Buyer', kind: 'player', balance: 1_000_000 },
        ],
        [
          {
            id: 'seller',
            accountId: 'seller-acct',
            stock: { ore: 100 },
            modules: [storage('store', { ore: 1000 })],
          },
          {
            id: 'buyer',
            accountId: 'buyer-acct',
            stock: {},
            modules: [storage('store', { ore: 1000 })],
          },
        ],
        { taxRateBp: 500 },
      ),
      42,
    );

    const created = applyAction(world, {
      type: 'createContract',
      from: 'seller',
      to: 'buyer',
      good: 'ore',
      quantityPerPeriod: 1,
      pricePerUnit: 100,
      periodTicks: 1,
      totalPayments: PERPETUAL,
    });
    expect(created).toEqual({ ok: true, reason: 'ok' });

    // No market orders at all: the only money flow is contract_pay.
    for (let index = 0; index < 10; index += 1) {
      stepStage2(world);
    }

    expect(world.tick).toBe(10);
    expect(world.ledger.byReason.contract_pay).toBe(10);
    expect(world.ledger.byReason.market_pay).toBe(0);
    expect(world.ledger.byReason.tax).toBe(0);
    expect(world.ledger.byReason.upkeep).toBe(0);
    expect(world.ledger.byReason.energy_pay).toBe(0);
    expect(balance(world.ledger, 'treasury-acct')).toBe(0);
    // Ten payments of 1 * 100 cents, and the treasury did not take a share.
    expect(balance(world.ledger, 'seller-acct')).toBe(10 * 100);
    expect(balance(world.ledger, 'buyer-acct')).toBe(1_000_000 - 10 * 100);
    expect(checkInvariant(world.ledger)).toBe(true);
  });

  it('sinks never overdraw: rejected postings are counted and the balance stays >= 0', () => {
    const world = createStage2World(
      scenario(
        'sinks-overdraw-test',
        [
          { id: 'treasury-acct', name: 'Treasury', kind: 'treasury', balance: 0 },
          { id: 'broke-acct', name: 'Broke', kind: 'player', balance: 0 },
        ],
        [
          {
            id: 'broke',
            accountId: 'broke-acct',
            stock: {},
            modules: [production('mine', { ore: 1 }, 1)],
            sources: [{ kind: 'solar', id: 'sun', power: 1 }],
          },
        ],
        { upkeepPerTick: 5, energyPricePerUnit: 1 },
      ),
      42,
    );

    for (let index = 0; index < 3; index += 1) {
      stepStage2(world);
      expect(balance(world.ledger, 'broke-acct')).toBe(0);
      expect(balance(world.ledger, 'treasury-acct')).toBe(0);
      expect(checkInvariant(world.ledger)).toBe(true);
      expect(totalMoney(world.ledger)).toBe(0);
    }

    // Every tick the ledger rejects upkeep (5) and energy_pay (1); the tax is
    // zero and is never posted, so it never reaches rejectedPostings either.
    expect(world.ledger.rejectedPostings).toBe(6);
    expect(world.ledger.byReason.upkeep).toBe(0);
    expect(world.ledger.byReason.energy_pay).toBe(0);
    expect(world.ledger.byReason.tax).toBe(0);
  });

  it('energy_pay: consumed power is charged once and reactor fuel is burned only once', () => {
    const world = createStage2World(
      scenario(
        'sinks-energy-test',
        [
          { id: 'treasury-acct', name: 'Treasury', kind: 'treasury', balance: 0 },
          { id: 'gen-acct', name: 'Generator', kind: 'player', balance: 1000 },
          { id: 'idle-acct', name: 'Idle', kind: 'player', balance: 0 },
        ],
        [
          {
            id: 'gen',
            accountId: 'gen-acct',
            stock: { fuel: 10 },
            sources: [{ kind: 'reactor', id: 'r', power: 1 }],
            modules: [production('gen', { ore: 1 }, 1)],
          },
          {
            id: 'idle',
            accountId: 'idle-acct',
            stock: {},
            sources: [{ kind: 'reactor', id: 'r', power: 1 }],
            modules: [production('gen', { ore: 1 }, 1)],
          },
        ],
        { energyPricePerUnit: 4 },
        fuelGoods(),
      ),
      42,
    );

    stepStage2(world);

    const gen = enterpriseById(world, 'gen');
    const idle = enterpriseById(world, 'idle');
    // The reactor burns one fuel unit per tick. Power accounting replays the
    // draw on a copy of the stock, so exactly one unit is gone, not two.
    expect(stockOf(gen, 'fuel')).toBe(9);
    expect(stockOf(gen, 'ore')).toBe(1);
    // A reactor without fuel gives no power: no production, no energy_pay.
    expect(stockOf(idle, 'ore')).toBe(0);

    expect(world.powerConsumedThisTick.gen).toBe(1);
    expect(world.powerConsumedThisTick.idle).toBe(0);
    expect(world.ledger.byReason.energy_pay).toBe(1);
    expect(world.ledger.byReason.tax).toBe(0);
    expect(world.ledger.byReason.upkeep).toBe(0);
    expect(balance(world.ledger, 'treasury-acct')).toBe(4);
    expect(balance(world.ledger, 'gen-acct')).toBe(1000 - 4);
    expect(balance(world.ledger, 'idle-acct')).toBe(0);
    expect(checkInvariant(world.ledger)).toBe(true);
  });

  it('determinism: the same seed and the same actions give the same stateHash with sinks on', () => {
    const rates: SinkRatesInput = { taxRateBp: 500, upkeepPerTick: 2, energyPricePerUnit: 3 };
    const first = createStage2World(tradingSinksScenario('sinks-determinism-test', rates), 42);
    const second = createStage2World(tradingSinksScenario('sinks-determinism-test', rates), 42);
    // Same scenario without the sinks field: the sinks must change the state.
    const control = createStage2World(tradingSinksScenario('sinks-determinism-test'), 42);

    for (let index = 0; index < DETERMINISM_TICKS; index += 1) {
      tradeTick(first, 'miner', 'buyer', 'ore');
      tradeTick(second, 'miner', 'buyer', 'ore');
      tradeTick(control, 'miner', 'buyer', 'ore');
    }

    expect(stage2StateHash(first)).toBe(stage2StateHash(second));
    expect(stage2StateHash(first)).not.toBe(stage2StateHash(control));
    expect(first.ledger.byReason.tax).toBeGreaterThan(0);
    expect(control.ledger.byReason.tax).toBe(0);
  });
});

/** The single enterprise of the validation scenarios: a solar mine. */
function minerEnterprise(): Stage2EnterpriseConfig {
  return {
    id: 'miner',
    accountId: 'miner-acct',
    stock: {},
    modules: [production('mine', { ore: 5 }, 1)],
    sources: [{ kind: 'solar', id: 'sun', power: 1 }],
  };
}

function noTreasuryAccounts(): Stage2AccountConfig[] {
  return [{ id: 'miner-acct', name: 'Miner', kind: 'player', balance: 0 }];
}

function treasuryAccounts(): Stage2AccountConfig[] {
  return [
    { id: 'treasury-acct', name: 'Treasury', kind: 'treasury', balance: 0 },
    { id: 'miner-acct', name: 'Miner', kind: 'player', balance: 0 },
  ];
}

function twoTreasuryAccounts(): Stage2AccountConfig[] {
  return [
    { id: 'treasury-acct', name: 'Treasury', kind: 'treasury', balance: 0 },
    { id: 'treasury-two', name: 'Treasury two', kind: 'treasury', balance: 0 },
    { id: 'miner-acct', name: 'Miner', kind: 'player', balance: 0 },
  ];
}

describe('sinks validation', () => {
  it('a rate above zero without a treasury account fails world creation', () => {
    const broken = scenario('sinks-validation-test', noTreasuryAccounts(), [minerEnterprise()], {
      upkeepPerTick: 1,
    });
    expect(() => createStage2World(broken, 42)).toThrow(
      /stage2: scenario ".*" must declare exactly one treasury account/,
    );
  });

  it('two treasury accounts fail when sinks are enabled', () => {
    const broken = scenario('sinks-validation-test', twoTreasuryAccounts(), [minerEnterprise()], {
      taxRateBp: 1,
    });
    expect(() => createStage2World(broken, 42)).toThrow(
      /stage2: scenario ".*" must declare exactly one treasury account/,
    );
    expect(() => createStage2World(broken, 42)).toThrow(/found 2/);
  });

  it('zero or absent rates do not require a treasury account', () => {
    const withoutSinks = createStage2World(
      scenario('sinks-validation-test', noTreasuryAccounts(), [minerEnterprise()]),
      42,
    );
    const zeroRates = createStage2World(
      scenario('sinks-validation-test', noTreasuryAccounts(), [minerEnterprise()], {
        taxRateBp: 0,
      }),
      42,
    );

    expect(withoutSinks.sinks).toEqual(ZERO_SINK_RATES);
    expect(zeroRates.sinks).toEqual(ZERO_SINK_RATES);
  });

  it('negative and non-integer rates are rejected', () => {
    const bad: SinkRatesInput[] = [
      { taxRateBp: -1 },
      { upkeepPerTick: 1.5 },
      { energyPricePerUnit: 2.5 },
    ];

    for (const sinks of bad) {
      const broken = scenario(
        'sinks-validation-test',
        treasuryAccounts(),
        [minerEnterprise()],
        sinks,
      );
      expect(() => createStage2World(broken, 42)).toThrow(
        /sinks: scenario ".*" .* must be a non-negative integer/,
      );
    }
  });

  it('missing sinks members default to zero', () => {
    const world = createStage2World(
      scenario('sinks-validation-test', treasuryAccounts(), [minerEnterprise()], {
        upkeepPerTick: 7,
      }),
      42,
    );

    expect(world.sinks).toEqual({ taxRateBp: 0, upkeepPerTick: 7, energyPricePerUnit: 0 });
  });

  it('parseSinkRates(undefined, undefined) returns ZERO_SINK_RATES', () => {
    expect(parseSinkRates('x', undefined)).toEqual(ZERO_SINK_RATES);
    expect(parseSinkRates('x', {})).toEqual(ZERO_SINK_RATES);
  });
});
