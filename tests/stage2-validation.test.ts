/**
 * Validation of scenario data in createStage2World: a scenario that declares
 * no goods or no enterprises is rejected before any state is built, and a
 * minimal valid scenario still builds.
 */
import { describe, expect, it } from 'vitest';

import { totalMoney } from '../src/core/ledger';
import type { GoodConfig } from '../src/core/market';
import {
  createStage2World,
  type Stage2AccountConfig,
  type Stage2EnterpriseConfig,
  type Stage2Scenario,
} from '../src/core/stage2';

/** The single good of the minimal scenario. */
function goods(): GoodConfig[] {
  return [{ id: 'ore', basePrice: 100, adjustRateBp: 1000, floor: 50, cap: 1000 }];
}

/** The single account of the minimal scenario; mint is opened automatically. */
function accounts(): Stage2AccountConfig[] {
  return [{ id: 'miner-acct', name: 'Miner account', kind: 'player', balance: 0 }];
}

/** The single enterprise of the minimal scenario: mines ore with a solar source. */
function enterprises(): Stage2EnterpriseConfig[] {
  return [
    {
      id: 'miner',
      accountId: 'miner-acct',
      stock: {},
      modules: [{ kind: 'production', id: 'mine', inputs: {}, outputs: { ore: 5 }, powerPerTick: 1 }],
      sources: [{ kind: 'solar', id: 'sun', power: 1 }],
    },
  ];
}

function scenario(
  scenarioGoods: readonly GoodConfig[],
  scenarioEnterprises: readonly Stage2EnterpriseConfig[],
): Stage2Scenario {
  return {
    id: 'stage2-validation-test',
    name: 'Stage2 validation test',
    startEpochDay: 0,
    goods: scenarioGoods,
    accounts: accounts(),
    enterprises: scenarioEnterprises,
  };
}

describe('stage2: validation of scenario data', () => {
  it('rejects a scenario that declares no goods', () => {
    const broken = scenario([], enterprises());
    expect(() => createStage2World(broken, 42)).toThrow(/goods/i);
  });

  it('rejects a scenario that declares no enterprises', () => {
    const broken = scenario(goods(), []);
    expect(() => createStage2World(broken, 42)).toThrow(/enterprises/i);
  });

  it('builds a minimal scenario with one good and one enterprise', () => {
    const world = createStage2World(scenario(goods(), enterprises()), 42);
    expect(world.enterprises.length).toBe(1);
    expect(world.enterprises[0].id).toBe('miner');
    expect(world.market.goods.size).toBe(1);
    expect(totalMoney(world.ledger)).toBe(0);
  });
});
