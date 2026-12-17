import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  createPrototypeWorld,
  prototypeStateHash,
  prototypeCanonicalState,
  stepPrototype,
} from '../src/prototype/market';
import type { PrototypeScenario } from '../src/prototype/market';
import { totalMoney, recentPostings, POSTING_REASONS } from '../src/core/ledger';
import { storageLimit } from '../src/core/enterprise';
import type { Stage2World } from '../src/core/stage2';
import { runStage2Scenario } from './helpers/sim';

const scenario = JSON.parse(
  readFileSync(resolve('data/scenarios/prototype-market.json'), 'utf8'),
) as PrototypeScenario;

const TICKS = 1000;

const a = createPrototypeWorld(scenario, 42);
const b = createPrototypeWorld(scenario, 42);
const other = createPrototypeWorld(scenario, 43);

function assertInvariants(world: ReturnType<typeof createPrototypeWorld>): void {
  // Баланс книги всегда 0
  expect(totalMoney(world.ledger)).toBe(0);

  // Нет NaN/Infinity в балансах книги
  for (const value of world.ledger.balances.values()) {
    expect(Number.isFinite(value)).toBe(true);
  }

  // Нет NaN/Infinity в числовом состоянии рынков
  for (const market of world.markets) {
    expect(Number.isFinite(market.stock)).toBe(true);
    expect(Number.isFinite(market.price)).toBe(true);
    expect(Number.isFinite(market.producedLastTick)).toBe(true);
    expect(Number.isFinite(market.deliveredLastTick)).toBe(true);
    expect(Number.isFinite(market.soldLastTick)).toBe(true);
    expect(Number.isFinite(market.unmetLastTick)).toBe(true);
    expect(Number.isFinite(market.totalSold)).toBe(true);
    expect(Number.isFinite(market.totalUnmet)).toBe(true);
    expect(Number.isFinite(market.capacity)).toBe(true);
  }

  // Нет NaN/Infinity в числовом состоянии кораблей
  for (const ship of world.ships) {
    expect(Number.isFinite(ship.cargo)).toBe(true);
    expect(Number.isFinite(ship.cargoCost)).toBe(true);
    expect(Number.isFinite(ship.profit)).toBe(true);
    expect(Number.isFinite(ship.eta)).toBe(true);
    expect(Number.isFinite(ship.trades)).toBe(true);
  }

  // Нет NaN/Infinity в состоянии RNG
  expect(Number.isFinite(world.rng.state)).toBe(true);

  // Нет отрицательных остатков на рынках
  for (const market of world.markets) {
    expect(market.stock).toBeGreaterThanOrEqual(0);
    expect(market.capacity).toBeGreaterThanOrEqual(market.stock);
  }

  // Нет отрицательных грузов у кораблей
  for (const ship of world.ships) {
    expect(ship.cargo).toBeGreaterThanOrEqual(0);
  }

  // Причины проводок из справочника POSTING_REASONS (журнал текущего состояния)
  const postings = recentPostings(world.ledger);
  for (const posting of postings) {
    expect(POSTING_REASONS).toContain(posting.reason);
  }
}

for (let tick = 0; tick < TICKS; tick += 1) {
  stepPrototype(a);
  stepPrototype(b);
  stepPrototype(other);

  // Утверждаем инварианты для a и b параллельно после каждого тика
  assertInvariants(a);
  assertInvariants(b);
}

describe('инварианты: prototype-market', () => {
  it('детерминизм: одинаковый seed даёт одинаковый stateHash', () => {
    expect(prototypeStateHash(a)).toBe(prototypeStateHash(b));
  });

  it('детерминизм: разный seed даёт другой stateHash', () => {
    expect(prototypeStateHash(other)).not.toBe(prototypeStateHash(a));
  });

  it('детерминизм: финальный canonicalState байт-идентичен', () => {
    expect(prototypeCanonicalState(a)).toBe(prototypeCanonicalState(b));
  });
});

/**
 * Инварианты stage2-мира после тика (спека 1d, §5.3): книга, RNG, журнал и
 * рыночное состояние. У core-рынка этапа 2 нет счётчиков prototype-рынка
 * (stock/price/producedLastTick/.../capacity), поэтому проверяются его
 * доступные поля (цены и заявки) плюс остатки предприятий: остаток >= 0 и не
 * выше лимита склада.
 */
function collectStage2Violations(world: Stage2World, tick: number, out: string[]): void {
  if (totalMoney(world.ledger) !== 0) {
    out.push(`тик ${tick}: totalMoney != 0`);
  }
  for (const [id, value] of world.ledger.balances) {
    if (!Number.isFinite(value)) {
      out.push(`тик ${tick}: баланс ${id} не конечен`);
    }
  }
  for (const [island, market] of world.markets) {
    for (const [good, price] of market.prices) {
      if (!Number.isFinite(price)) {
        out.push(`тик ${tick}: цена ${island}.${good} не конечна`);
      }
    }
    for (const [good, config] of market.goods) {
      const fields: readonly (readonly [string, number])[] = [
        ['basePrice', config.basePrice],
        ['adjustRateBp', config.adjustRateBp],
        ['floor', config.floor],
        ['cap', config.cap],
      ];
      for (const [name, value] of fields) {
        if (!Number.isFinite(value)) {
          out.push(`тик ${tick}: ${island}.${good}.${name} не конечно`);
        }
      }
    }
    // Заявка на рынке острова обязана принадлежать предприятию этого острова (GEO-04).
    const islandEnterpriseIds = new Set(
      world.enterprises
        .filter((enterprise) => enterprise.island === island)
        .map((enterprise) => enterprise.id),
    );
    for (const order of [...market.buyOrders, ...market.sellOrders]) {
      if (!Number.isFinite(order.quantity)) {
        out.push(`тик ${tick}: количество заявки не конечно`);
      }
      if (!islandEnterpriseIds.has(order.enterpriseId)) {
        out.push(`тик ${tick}: заявка ${order.enterpriseId} на рынке чужого острова ${island}`);
      }
    }
  }
  for (const enterprise of world.enterprises) {
    for (const [good, amount] of Object.entries(enterprise.stock)) {
      if (!Number.isFinite(amount)) {
        out.push(`тик ${tick}: остаток ${enterprise.id}.${good} не конечен`);
      }
      if (amount < 0) {
        out.push(`тик ${tick}: остаток ${enterprise.id}.${good} < 0`);
      }
      const limit = storageLimit(enterprise, good);
      if (Number.isFinite(limit) && amount > limit) {
        out.push(`тик ${tick}: остаток ${enterprise.id}.${good} выше лимита склада`);
      }
    }
  }
  if (!Number.isFinite(world.rng.state)) {
    out.push(`тик ${tick}: rng.state не конечно`);
  }
  const reasons: readonly string[] = POSTING_REASONS;
  for (const posting of recentPostings(world.ledger)) {
    if (!reasons.includes(posting.reason)) {
      out.push(`тик ${tick}: причина проводки ${posting.reason} вне POSTING_REASONS`);
    }
  }
}

describe('инварианты: stage2-миры (seed 42, 1000 тиков)', () => {
  for (const scenarioName of ['stage2', 'stage2-bots', 'stage2-live', 'stage2-islands'] as const) {
    it(
      `${scenarioName}: инварианты держатся после каждого тика`,
      () => {
        const violations: string[] = [];
        runStage2Scenario(scenarioName, 42, 1000, (world, tick) => {
          collectStage2Violations(world, tick, violations);
        });
        expect(violations).toEqual([]);
      },
      60_000,
    );
  }
});
