/**
 * Грузоперевозки (spec geo-freight, GEO-18): корабли как обычные предприятия,
 * груз в пути и оплата по прибытии.
 *
 * Главный тест гоняет сценарий stage2-freight (seed 42, 300 тиков) ровно как CLI
 * (stepStage2, боты — система реестра №1) и снимает после каждого тика только
 * копии: балансы, агрегаты contract_pay этого тика, склады, позиции кораблей и
 * реестр контрактов (плюс база на тике 0 для дельт). Наблюдение read-only —
 * stateHash от сэмплирования не меняется. Проверяются приёмочные пункты L1–L8
 * спеки и замороженный хеш.
 *
 * Юнит-тесты ниже проверяют правила R1–R5 на маленьких сценариях: отсутствие
 * рейса, пока клин меньше фрахта, недостижимый получатель, провал засеянного
 * контракта при нехватке товара, ожидание прибытия из-за места и баланса,
 * ограничение количества грузоподъёмностью, условные ключи канонического
 * состояния и валидацию секции freight.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { stockOf, type ShipModule } from '../src/core/enterprise';
import type { FreightContract, FreightSeed } from '../src/core/freight';
import type { GoodConfig } from '../src/core/market';
import {
  createStage2World,
  stage2CanonicalState,
  stage2StateHash,
  stepStage2,
  type Stage2Scenario,
  type Stage2World,
} from '../src/core/stage2';

/** Seed и длина прогона сценария stage2-freight (§9 спеки). */
const FREIGHT_SEED = 42;
const FREIGHT_TICKS = 300;
/** Замороженный канонический хеш stage2-freight (seed 42, 300 тиков). */
const EXPECTED_FINAL_HASH = 'fdf5b79d';
/** Счета двух кораблей сценария (id книги: остров + сырой id счёта). */
const SHIP_ACCOUNTS = ['core:ship-acc-01', 'core:ship-acc-02'] as const;
/** Порог L3: суммарный фрахт, проведённый на счета кораблей. */
const MIN_FREIGHT_FEES = 900;

/** Агрегат contract_pay одного счёта за тик: приход и расход. */
interface ContractPayDelta {
  in: number;
  out: number;
}

/** Снимок наблюдений после тика: только копии, без ссылок на состояние мира. */
interface TickSample {
  readonly tick: number;
  readonly balances: Map<string, number>;
  readonly contractPay: Map<string, ContractPayDelta>;
  readonly stocks: Map<string, number>;
  readonly positions: Map<string, string>;
  readonly contracts: readonly FreightContract[];
  readonly rejectedPostings: number;
}

/** Ключ склада в снимке: предприятие и товар. */
function stockKey(enterpriseId: string, good: string): string {
  return `${enterpriseId}|${good}`;
}

/** Сценарий stage2-freight из файла: свежий разбор JSON на каждый вызов. */
function loadFreightScenario(): Stage2Scenario {
  // Рабочий каталог vitest — корень репозитория, как в tests/liveness.test.ts.
  return JSON.parse(
    readFileSync(resolve('data/scenarios/stage2-freight.json'), 'utf8'),
  ) as Stage2Scenario;
}

/**
 * Снимок после тика. Агрегаты contract_pay читаются только за текущий тик:
 * журнал книги — кольцевой буфер, а агрегаты хранят суммы по (тик, счёт,
 * причина, направление) навсегда.
 */
function captureSample(world: Stage2World): TickSample {
  const contractPay = new Map<string, ContractPayDelta>();
  for (const aggregate of world.ledger.aggregates.values()) {
    if (aggregate.reason !== 'contract_pay') continue;
    if (aggregate.tick !== world.tick) continue;
    const entry = contractPay.get(aggregate.accountId) ?? { in: 0, out: 0 };
    if (aggregate.direction === 'in') entry.in += aggregate.amount;
    else entry.out += aggregate.amount;
    contractPay.set(aggregate.accountId, entry);
  }

  const stocks = new Map<string, number>();
  for (const enterprise of world.enterprises) {
    for (const good of Object.keys(enterprise.stock)) {
      stocks.set(stockKey(enterprise.id, good), stockOf(enterprise, good));
    }
  }

  return {
    tick: world.tick,
    balances: new Map(world.ledger.balances),
    contractPay,
    stocks,
    positions: new Map<string, string>(world.shipPositions ?? []),
    contracts: (world.freight ?? []).map((contract) => ({ ...contract })),
    rejectedPostings: world.ledger.rejectedPostings,
  };
}

/** Прогон stage2-freight на seed 42: мир плюс снимок после каждого тика (и база на тике 0). */
function runFreight(ticks: number): { world: Stage2World; samples: TickSample[] } {
  const world = createStage2World(loadFreightScenario(), FREIGHT_SEED);
  // Снимок тика 0 — база для дельт: сам он ничего не проверяет.
  const samples: TickSample[] = [captureSample(world)];
  for (let tick = 0; tick < ticks; tick += 1) {
    stepStage2(world);
    samples.push(captureSample(world));
  }
  return { world, samples };
}

/** Счёт предприятия по его id; нет такого — ошибка теста. */
function accountOf(world: Stage2World, enterpriseId: string): string {
  const enterprise = world.enterprises.find((item) => item.id === enterpriseId);
  if (enterprise === undefined) throw new Error(`нет предприятия "${enterpriseId}"`);
  return enterprise.accountId;
}

/** Модуль корабля предприятия; нет такого — ошибка теста. */
function shipModuleOf(world: Stage2World, shipId: string): ShipModule {
  const enterprise = world.enterprises.find((item) => item.id === shipId);
  const module = enterprise?.modules.find((item): item is ShipModule => item.kind === 'ship');
  if (module === undefined) throw new Error(`у предприятия "${shipId}" нет модуля ship`);
  return module;
}

/** Конфигурация товара из любого рынка мира (товары у островов одни и те же). */
function goodConfigOf(world: Stage2World, good: string): GoodConfig {
  for (const market of world.markets.values()) {
    const config = market.goods.get(good);
    if (config !== undefined) return config;
  }
  throw new Error(`товар "${good}" не объявлен`);
}

/** Остаток товара на складе предприятия мира. */
function stockIn(world: Stage2World, enterpriseId: string, good: string): number {
  const enterprise = world.enterprises.find((item) => item.id === enterpriseId);
  if (enterprise === undefined) throw new Error(`нет предприятия "${enterpriseId}"`);
  return stockOf(enterprise, good);
}

/** Все агрегаты contract_pay мира: `тик|счёт|направление` → сумма. */
function contractPayTotals(world: Stage2World): Map<string, number> {
  const totals = new Map<string, number>();
  for (const aggregate of world.ledger.aggregates.values()) {
    if (aggregate.reason !== 'contract_pay') continue;
    const key = `${aggregate.tick}|${aggregate.accountId}|${aggregate.direction}`;
    totals.set(key, (totals.get(key) ?? 0) + aggregate.amount);
  }
  return totals;
}

describe('stage2-freight: груз в пути и оплата по прибытии (spec geo-freight)', () => {
  it(
    'мир stage2-freight (seed 42, 300 тиков) держит L1–L8 и замороженный хеш',
    () => {
      const { world, samples } = runFreight(FREIGHT_TICKS);
      const contracts = world.freight ?? [];
      const delivered = contracts.filter((contract) => contract.state === 'delivered');

      // L1: к 300-му тику доставлено не меньше двух контрактов.
      expect(delivered.length).toBeGreaterThanOrEqual(2);

      // L2: среди доставленных есть хотя бы один рейс ИИ (id начинается с 'auto-').
      expect(delivered.filter((contract) => contract.id.startsWith('auto-')).length).toBeGreaterThanOrEqual(1);

      // L3: суммарный фрахт, проведённый на счета двух кораблей, не меньше 900.
      let feesToShips = 0;
      for (const sample of samples) {
        for (const account of SHIP_ACCOUNTS) {
          feesToShips += sample.contractPay.get(account)?.in ?? 0;
        }
      }
      expect(feesToShips).toBeGreaterThanOrEqual(MIN_FREIGHT_FEES);

      // L4: в пути (тики строго между отправкой и прибытием) корабль не получает
      // денег, а проводки contract_pay бывают ровно на тиках прибытия.
      const transitViolations: string[] = [];
      for (const contract of delivered) {
        const shipAccount = accountOf(world, contract.ship);
        for (const sample of samples) {
          if (sample.tick <= contract.departTick || sample.tick >= contract.arrivalTick) continue;
          const entry = sample.contractPay.get(shipAccount);
          if (entry !== undefined && (entry.in > 0 || entry.out > 0)) {
            transitViolations.push(`${contract.id}: тик ${sample.tick}`);
          }
        }
      }
      expect(transitViolations).toEqual([]);

      const payTicks = samples
        .filter((sample) => sample.contractPay.size > 0)
        .map((sample) => sample.tick);
      const arrivalTicks = [...new Set(delivered.map((contract) => contract.arrivalTick))].sort(
        (left, right) => left - right,
      );
      expect(payTicks).toEqual(arrivalTicks);

      // L5: проводки доставки попадают в дельту снимка тика прибытия: получатель
      // платит quantity × pricePerUnit поставщику и quantity × feePerUnit кораблю.
      const expectedPay = new Map<number, Map<string, number>>();
      for (const contract of delivered) {
        const perTick = expectedPay.get(contract.arrivalTick) ?? new Map<string, number>();
        const supplierAccount = accountOf(world, contract.from);
        const shipAccount = accountOf(world, contract.ship);
        perTick.set(
          supplierAccount,
          (perTick.get(supplierAccount) ?? 0) + contract.quantity * contract.pricePerUnit,
        );
        perTick.set(
          shipAccount,
          (perTick.get(shipAccount) ?? 0) + contract.quantity * contract.feePerUnit,
        );
        expectedPay.set(contract.arrivalTick, perTick);
      }

      const payViolations: string[] = [];
      for (const sample of samples) {
        const expected = expectedPay.get(sample.tick) ?? new Map<string, number>();
        const actual = new Map<string, number>();
        for (const [account, entry] of sample.contractPay) {
          if (entry.in > 0) actual.set(account, entry.in);
        }
        const accounts = new Set<string>([...expected.keys(), ...actual.keys()]);
        for (const account of accounts) {
          const want = expected.get(account) ?? 0;
          const got = actual.get(account) ?? 0;
          if (want !== got) {
            payViolations.push(`тик ${sample.tick} ${account}: ожидалось ${want}, получено ${got}`);
          }
        }
      }
      expect(payViolations).toEqual([]);

      // Груз приходит на склад получателя ровно на тике прибытия.
      const stockViolations: string[] = [];
      for (const contract of delivered) {
        const index = samples.findIndex((sample) => sample.tick === contract.arrivalTick);
        const key = stockKey(contract.to, contract.good);
        const before = index > 0 ? (samples[index - 1].stocks.get(key) ?? 0) : 0;
        const after = samples[index].stocks.get(key) ?? 0;
        if (after - before !== contract.quantity) {
          stockViolations.push(
            `${contract.id}: склад ${contract.to} вырос на ${after - before} вместо ${contract.quantity}`,
          );
        }
      }
      expect(stockViolations).toEqual([]);

      // L6: количество любого контракта ограничено грузоподъёмностью корабля.
      const capacityViolations: string[] = [];
      for (const contract of contracts) {
        const module = shipModuleOf(world, contract.ship);
        const config = goodConfigOf(world, contract.good);
        const capacityWeight = Math.floor(module.capacityWeight / (config.weightPerUnit ?? 1));
        const capacityVolume = Math.floor(module.capacityVolume / (config.volumePerUnit ?? 1));
        if (contract.quantity > capacityWeight) {
          capacityViolations.push(
            `${contract.id}: ${contract.quantity} > веса ${capacityWeight}`,
          );
        }
        if (contract.quantity > capacityVolume) {
          capacityViolations.push(
            `${contract.id}: ${contract.quantity} > объёма ${capacityVolume}`,
          );
        }
      }
      expect(capacityViolations).toEqual([]);

      // Рейс ИИ упирается именно в вес: floor(40 / 2) = 20 < floor(90 / 3) = 30.
      const autoHaul = delivered.find((contract) => contract.id.startsWith('auto-'));
      expect(autoHaul?.quantity).toBe(20);

      // L8: за весь прогон ни одна проводка не отклонена.
      expect(samples.every((sample) => sample.rejectedPostings === 0)).toBe(true);
      expect(world.ledger.rejectedPostings).toBe(0);

      // Деньги на счетах кораблей меняются только фрахтом и содержанием (R6):
      // дельта баланса за тик = contract_pay приход − расход − upkeepPerTick.
      const upkeepPerTick = world.sinks.upkeepPerTick;
      const balanceViolations: string[] = [];
      for (let index = 1; index < samples.length; index += 1) {
        const previous = samples[index - 1];
        const current = samples[index];
        for (const account of SHIP_ACCOUNTS) {
          const delta =
            (current.balances.get(account) ?? 0) - (previous.balances.get(account) ?? 0);
          const pay = current.contractPay.get(account);
          const expected = (pay?.in ?? 0) - (pay?.out ?? 0) - upkeepPerTick;
          if (delta !== expected) {
            balanceViolations.push(`тик ${current.tick} ${account}: ${delta} вместо ${expected}`);
          }
        }
      }
      expect(balanceViolations).toEqual([]);

      // Реестр контрактов только растёт, состояния идут только вперёд, у корабля не
      // больше одного активного контракта, а позиция меняется только доставкой.
      const allowedTransitions: Record<string, readonly string[]> = {
        scheduled: ['scheduled', 'in_transit', 'failed'],
        in_transit: ['in_transit', 'delivered'],
        delivered: ['delivered'],
        failed: ['failed'],
      };
      const registryViolations: string[] = [];
      for (let index = 1; index < samples.length; index += 1) {
        const previous = samples[index - 1];
        const current = samples[index];
        if (current.contracts.length < previous.contracts.length) {
          registryViolations.push(`тик ${current.tick}: реестр контрактов сократился`);
        }
        for (let position = 0; position < previous.contracts.length; position += 1) {
          const before = previous.contracts[position];
          const after = current.contracts[position];
          if (before.id !== after.id) {
            registryViolations.push(
              `тик ${current.tick}: контракт ${before.id} заменён на ${after.id}`,
            );
            continue;
          }
          if (!allowedTransitions[before.state].includes(after.state)) {
            registryViolations.push(
              `тик ${current.tick}: ${before.id} ${before.state} -> ${after.state}`,
            );
          }
        }
        const busy = new Map<string, number>();
        for (const contract of current.contracts) {
          if (contract.state !== 'scheduled' && contract.state !== 'in_transit') continue;
          busy.set(contract.ship, (busy.get(contract.ship) ?? 0) + 1);
        }
        for (const [ship, count] of busy) {
          if (count > 1) {
            registryViolations.push(`тик ${current.tick}: у корабля ${ship} ${count} активных контракта`);
          }
        }
        for (const [ship, island] of current.positions) {
          const was = previous.positions.get(ship);
          if (was === island) continue;
          const delivered = current.contracts.some(
            (contract) =>
              contract.ship === ship &&
              contract.state === 'delivered' &&
              contract.arrivalTick === current.tick,
          );
          if (!delivered) {
            registryViolations.push(
              `тик ${current.tick}: ${ship} сменил остров ${String(was)} -> ${island} без доставки`,
            );
          }
        }
      }
      expect(registryViolations).toEqual([]);

      // Замороженный канонический хеш сценария.
      expect(stage2StateHash(world)).toBe(EXPECTED_FINAL_HASH);
    },
  );

  it('L7: два полных прогона подряд дают одинаковый stateHash', () => {
    const first = runFreight(FREIGHT_TICKS).world;
    const second = runFreight(FREIGHT_TICKS).world;

    expect(stage2StateHash(first)).toBe(stage2StateHash(second));
    expect(stage2StateHash(first)).toBe(EXPECTED_FINAL_HASH);
  });

  it('система «ships» и условные ключи freight/shipPositions есть только с секцией freight', () => {
    const scenario = loadFreightScenario();
    const withFreight = createStage2World(scenario, FREIGHT_SEED);

    expect(withFreight.systems?.map((system) => system.id)).toEqual([
      'bots',
      'world',
      'enterprises',
      'contracts',
      'market',
      'sinks',
      'ships',
    ]);
    const canonical = JSON.parse(stage2CanonicalState(withFreight)) as Record<string, unknown>;
    expect(Object.keys(canonical).slice(-2)).toEqual(['freight', 'shipPositions']);
    expect(canonical.shipPositions).toEqual([
      ['ship-01', 'core'],
      ['ship-02', 'core'],
    ]);

    // Пустой реестр контрактов — ключи всё равно есть (секция freight задана).
    const emptyRegistry = createStage2World(
      { ...scenario, freight: { feePerUnitPerTick: 0, contracts: [] } },
      FREIGHT_SEED,
    );
    const emptyCanonical = JSON.parse(stage2CanonicalState(emptyRegistry)) as Record<string, unknown>;
    expect(emptyCanonical.freight).toEqual([]);
    expect(emptyCanonical.shipPositions).toEqual([
      ['ship-01', 'core'],
      ['ship-02', 'core'],
    ]);

    // Без секции freight корабль — обычное предприятие: ключей и системы нет.
    const withoutFreight = createStage2World({ ...scenario, freight: undefined }, FREIGHT_SEED);
    expect(withoutFreight.freight).toBeUndefined();
    expect(withoutFreight.shipPositions).toBeUndefined();
    expect(withoutFreight.systems?.map((system) => system.id)).toEqual([
      'bots',
      'world',
      'enterprises',
      'contracts',
      'market',
      'sinks',
    ]);
    const plain = JSON.parse(stage2CanonicalState(withoutFreight)) as Record<string, unknown>;
    expect('freight' in plain).toBe(false);
    expect('shipPositions' in plain).toBe(false);
  });
});

/** Товар-образец: вес и объём единицы, цена не двигается (adjustRateBp 0). */
const ORE: GoodConfig = {
  id: 'ore',
  basePrice: 100,
  adjustRateBp: 0,
  floor: 50,
  cap: 200,
  weightPerUnit: 1,
  volumePerUnit: 1,
};
/** Второй товар для модуля производства получателя. */
const INGOT: GoodConfig = { id: 'ingot', basePrice: 100, adjustRateBp: 0, floor: 50, cap: 200 };

/**
 * Мини-сценарий перевозок: острова a и b, маршрут 2 тика, один корабль.
 * Ставка фрахта 2 за тик пути даёт фрахт 4 — больше клина 0, поэтому ИИ сам
 * рейсов не создаёт и тест видит только засеянные контракты.
 */
function freightScenario(overrides: Partial<Stage2Scenario> = {}): Stage2Scenario {
  return {
    id: 'stage2-freight-test',
    name: 'Freight test',
    startEpochDay: 0,
    islands: [
      { id: 'a', kind: 'core' },
      { id: 'b', kind: 'frontier' },
    ],
    routes: [{ from: 'a', to: 'b', ticks: 2 }],
    goods: [ORE],
    accounts: [
      { id: 'sup-acc', name: 'Supplier', kind: 'player', balance: 10000, island: 'a' },
      { id: 'recv-acc', name: 'Receiver', kind: 'player', balance: 10000, island: 'b' },
      { id: 'ship-acc', name: 'Ship', kind: 'player', balance: 10000, island: 'a' },
    ],
    enterprises: [
      { id: 'sup-01', accountId: 'sup-acc', stock: { ore: 100 } },
      {
        id: 'recv-01',
        accountId: 'recv-acc',
        stock: {},
        modules: [{ kind: 'storage', id: 'recv-store', limits: { ore: 100 } }],
      },
      {
        id: 'ship-01',
        accountId: 'ship-acc',
        modules: [{ kind: 'ship', id: 'ship-mod', capacityWeight: 10, capacityVolume: 10 }],
      },
    ],
    freight: { feePerUnitPerTick: 2, contracts: [] },
    ...overrides,
  };
}

/** Засеянный контракт-образец: 5 единиц по 10, фрахт 2 за единицу. */
function seedContract(overrides: Partial<FreightSeed> = {}): FreightSeed {
  return {
    id: 'seed-1',
    ship: 'ship-01',
    from: 'sup-01',
    to: 'recv-01',
    good: 'ore',
    quantity: 5,
    pricePerUnit: 10,
    feePerUnit: 2,
    departTick: 0,
    ...overrides,
  };
}

describe('рейсы ИИ: постоянный приказ «делать прибыль» (R5)', () => {
  it('пока клин меньше фрахта, auto-контракта нет; он появляется на первом выгодном тике', () => {
    const world = createStage2World(loadFreightScenario(), FREIGHT_SEED);

    stepStage2(world);
    const corePrice = world.markets.get('core')?.prices.get('ore') ?? 0;
    const fringePrice = world.markets.get('fringe')?.prices.get('ore') ?? 0;
    // Тик 1: клин 1020 − 1000 = 20 меньше фрахта 30 — рейс невыгоден.
    expect(fringePrice - corePrice).toBe(20);
    expect((world.freight ?? []).filter((contract) => contract.id.startsWith('auto-'))).toEqual([]);

    // Тик 2: клин 1040 − 1000 = 40 ≥ 30 — корабль ship-01 уходит в рейс.
    stepStage2(world);
    const auto = (world.freight ?? []).filter((contract) => contract.id.startsWith('auto-'));
    expect(auto.map((contract) => contract.id)).toEqual(['auto-2-ship-01']);
    expect(auto[0].state).toBe('in_transit');
    expect(auto[0].departTick).toBe(2);
    expect(auto[0].arrivalTick).toBe(5);
    expect(auto[0].quantity).toBe(20);
    expect(auto[0].pricePerUnit).toBe(1000);
    expect(auto[0].feePerUnit).toBe(30);
  });

  it('недостижимый получатель (нет маршрута) не получает рейса', () => {
    const unreachable = freightScenario({
      islands: [
        { id: 'a', kind: 'core' },
        { id: 'b', kind: 'frontier' },
        { id: 'c', kind: 'frontier' },
      ],
      routes: [{ from: 'a', to: 'c', ticks: 2 }],
      accounts: [
        { id: 'sup-acc', name: 'Supplier', kind: 'player', balance: 10000, island: 'a' },
        { id: 'recv-acc', name: 'Receiver', kind: 'player', balance: 10000, island: 'b' },
        { id: 'ship-acc', name: 'Ship', kind: 'player', balance: 10000, island: 'a' },
      ],
      freight: { feePerUnitPerTick: 0, contracts: [] },
    });
    const world = createStage2World(unreachable, FREIGHT_SEED);
    for (let tick = 0; tick < 5; tick += 1) stepStage2(world);
    expect(world.freight).toEqual([]);

    // Контроль: тот же мир, но получатель на достижимом острове c — рейс есть.
    const reachable = freightScenario({
      islands: [
        { id: 'a', kind: 'core' },
        { id: 'b', kind: 'frontier' },
        { id: 'c', kind: 'frontier' },
      ],
      routes: [{ from: 'a', to: 'c', ticks: 2 }],
      accounts: [
        { id: 'sup-acc', name: 'Supplier', kind: 'player', balance: 10000, island: 'a' },
        { id: 'recv-acc', name: 'Receiver', kind: 'player', balance: 10000, island: 'c' },
        { id: 'ship-acc', name: 'Ship', kind: 'player', balance: 10000, island: 'a' },
      ],
      freight: { feePerUnitPerTick: 0, contracts: [] },
    });
    const control = createStage2World(reachable, FREIGHT_SEED);
    stepStage2(control);
    expect((control.freight ?? []).map((contract) => contract.id)).toEqual(['auto-1-ship-01']);
    expect(control.freight?.[0].arrivalTick).toBe(3);
  });

  it('количество ограничено и весом, и объёмом грузоподъёмности', () => {
    const weightBound = createStage2World(
      freightScenario({
        goods: [
          { id: 'ore', basePrice: 100, adjustRateBp: 0, floor: 50, cap: 200, weightPerUnit: 2, volumePerUnit: 3 },
        ],
        enterprises: [
          { id: 'sup-01', accountId: 'sup-acc', stock: { ore: 100 } },
          {
            id: 'recv-01',
            accountId: 'recv-acc',
            stock: {},
            modules: [{ kind: 'storage', id: 'recv-store', limits: { ore: 100 } }],
          },
          {
            id: 'ship-01',
            accountId: 'ship-acc',
            modules: [{ kind: 'ship', id: 'ship-mod', capacityWeight: 40, capacityVolume: 90 }],
          },
        ],
        freight: { feePerUnitPerTick: 0, contracts: [] },
      }),
      FREIGHT_SEED,
    );
    stepStage2(weightBound);
    // floor(40 / 2) = 20 меньше floor(90 / 3) = 30 — упирается в вес.
    expect(weightBound.freight?.[0].quantity).toBe(20);

    const volumeBound = createStage2World(
      freightScenario({
        goods: [
          { id: 'ore', basePrice: 100, adjustRateBp: 0, floor: 50, cap: 200, weightPerUnit: 1, volumePerUnit: 3 },
        ],
        enterprises: [
          { id: 'sup-01', accountId: 'sup-acc', stock: { ore: 100 } },
          {
            id: 'recv-01',
            accountId: 'recv-acc',
            stock: {},
            modules: [{ kind: 'storage', id: 'recv-store', limits: { ore: 100 } }],
          },
          {
            id: 'ship-01',
            accountId: 'ship-acc',
            modules: [{ kind: 'ship', id: 'ship-mod', capacityWeight: 100, capacityVolume: 6 }],
          },
        ],
        freight: { feePerUnitPerTick: 0, contracts: [] },
      }),
      FREIGHT_SEED,
    );
    stepStage2(volumeBound);
    // floor(6 / 3) = 2 меньше floor(100 / 1) = 100 — упирается в объём.
    expect(volumeBound.freight?.[0].quantity).toBe(2);
  });
});

describe('отправка и прибытие засеянных контрактов (R3, R4)', () => {
  it('нехватка товара у поставщика на тике отправки — контракт навсегда failed', () => {
    const world = createStage2World(
      freightScenario({
        enterprises: [
          { id: 'sup-01', accountId: 'sup-acc', stock: { ore: 3 } },
          {
            id: 'recv-01',
            accountId: 'recv-acc',
            stock: {},
            modules: [{ kind: 'storage', id: 'recv-store', limits: { ore: 100 } }],
          },
          {
            id: 'ship-01',
            accountId: 'ship-acc',
            modules: [{ kind: 'ship', id: 'ship-mod', capacityWeight: 10, capacityVolume: 10 }],
          },
        ],
        freight: { feePerUnitPerTick: 2, contracts: [seedContract()] },
      }),
      FREIGHT_SEED,
    );

    for (let tick = 0; tick < 3; tick += 1) stepStage2(world);

    expect(world.freight?.map((contract) => contract.state)).toEqual(['failed']);
    // Груз не двигается, проводок нет, отказов нет.
    expect(stockIn(world, 'sup-01', 'ore')).toBe(3);
    expect(stockIn(world, 'recv-01', 'ore')).toBe(0);
    expect(contractPayTotals(world).size).toBe(0);
    expect(world.ledger.rejectedPostings).toBe(0);
  });

  it('прибытие ждёт места на складе получателя и доставляет, когда место освободилось', () => {
    const world = createStage2World(
      freightScenario({
        goods: [ORE, INGOT],
        enterprises: [
          { id: 'sup-01', accountId: 'sup-acc', stock: { ore: 100 } },
          {
            id: 'recv-01',
            accountId: 'recv-acc',
            stock: { ore: 10 },
            modules: [
              { kind: 'storage', id: 'recv-store', limits: { ore: 10 } },
              // Производство освобождает по единице руды за тик.
              {
                kind: 'production',
                id: 'recv-prod',
                inputs: { ore: 1 },
                outputs: { ingot: 1 },
                powerPerTick: 0,
              },
            ],
          },
          {
            id: 'ship-01',
            accountId: 'ship-acc',
            modules: [{ kind: 'ship', id: 'ship-mod', capacityWeight: 10, capacityVolume: 10 }],
          },
        ],
        freight: { feePerUnitPerTick: 2, contracts: [seedContract()] },
      }),
      FREIGHT_SEED,
    );

    // Тик 1: контракт уходит в путь, товар списан со склада поставщика.
    stepStage2(world);
    expect(world.freight?.[0].state).toBe('in_transit');
    expect(stockIn(world, 'sup-01', 'ore')).toBe(95);
    expect(stockIn(world, 'recv-01', 'ore')).toBe(9);

    // Тики 2–4: места не хватает (нужно 5, свободно 2, 3, 4) — ждём без проводок.
    for (let tick = 0; tick < 3; tick += 1) {
      stepStage2(world);
      expect(world.freight?.[0].state).toBe('in_transit');
      expect(contractPayTotals(world).size).toBe(0);
    }
    expect(stockIn(world, 'recv-01', 'ore')).toBe(6);

    // Тик 5: место освободилось — груз принят, деньги проведены.
    stepStage2(world);
    expect(world.freight?.[0].state).toBe('delivered');
    expect(stockIn(world, 'recv-01', 'ore')).toBe(10);
    const totals = contractPayTotals(world);
    expect(totals.get('5|b:recv-acc|out')).toBe(60);
    expect(totals.get('5|a:sup-acc|in')).toBe(50);
    expect(totals.get('5|a:ship-acc|in')).toBe(10);
    expect(world.shipPositions?.get('ship-01')).toBe('b');
    expect(world.ledger.rejectedPostings).toBe(0);
  });

  it('прибытие ждёт баланса получателя: контракт остаётся в пути без проводок', () => {
    const world = createStage2World(
      freightScenario({
        accounts: [
          { id: 'sup-acc', name: 'Supplier', kind: 'player', balance: 10000, island: 'a' },
          { id: 'recv-acc', name: 'Receiver', kind: 'player', balance: 0, island: 'b' },
          { id: 'ship-acc', name: 'Ship', kind: 'player', balance: 10000, island: 'a' },
        ],
        freight: { feePerUnitPerTick: 2, contracts: [seedContract()] },
      }),
      FREIGHT_SEED,
    );

    for (let tick = 0; tick < 10; tick += 1) stepStage2(world);

    // 5 × (10 + 2) = 60 при нулевом балансе получателя — ждём без таймаута.
    expect(world.freight?.[0].state).toBe('in_transit');
    expect(stockIn(world, 'sup-01', 'ore')).toBe(95);
    expect(stockIn(world, 'recv-01', 'ore')).toBe(0);
    expect(contractPayTotals(world).size).toBe(0);
    expect(world.ledger.rejectedPostings).toBe(0);
  });
});

describe('валидация секции freight (R1)', () => {
  /** Ожидает ошибку создания мира с упоминанием freight. */
  function expectFreightError(scenario: Stage2Scenario, pattern: RegExp): void {
    expect(() => createStage2World(scenario, FREIGHT_SEED)).toThrow(pattern);
  }

  it('feePerUnitPerTick должен быть целым неотрицательным', () => {
    expectFreightError(
      freightScenario({ freight: { feePerUnitPerTick: 1.5, contracts: [] } }),
      /feePerUnitPerTick/,
    );
    expectFreightError(
      freightScenario({ freight: { feePerUnitPerTick: -1, contracts: [] } }),
      /feePerUnitPerTick/,
    );
  });

  it('id засеянного контракта не может начинаться с auto- и не может повторяться', () => {
    expectFreightError(
      freightScenario({
        freight: { feePerUnitPerTick: 2, contracts: [seedContract({ id: 'auto-1' })] },
      }),
      /auto-/,
    );
    expectFreightError(
      freightScenario({
        enterprises: [
          { id: 'sup-01', accountId: 'sup-acc', stock: { ore: 100 } },
          {
            id: 'recv-01',
            accountId: 'recv-acc',
            stock: {},
            modules: [{ kind: 'storage', id: 'recv-store', limits: { ore: 100 } }],
          },
          {
            id: 'ship-01',
            accountId: 'ship-acc',
            modules: [{ kind: 'ship', id: 'ship-mod', capacityWeight: 10, capacityVolume: 10 }],
          },
          {
            id: 'ship-02',
            accountId: 'ship-acc',
            modules: [{ kind: 'ship', id: 'ship-mod-2', capacityWeight: 10, capacityVolume: 10 }],
          },
        ],
        freight: {
          feePerUnitPerTick: 2,
          contracts: [seedContract(), seedContract({ ship: 'ship-02' })],
        },
      }),
      /дважды/,
    );
  });

  it('у корабля не больше одного засеянного контракта', () => {
    expectFreightError(
      freightScenario({
        freight: {
          feePerUnitPerTick: 2,
          contracts: [seedContract(), seedContract({ id: 'seed-2' })],
        },
      }),
      /уже есть контракт/,
    );
  });

  it('корабль обязан быть объявленным предприятием с модулем ship', () => {
    expectFreightError(
      freightScenario({
        freight: { feePerUnitPerTick: 2, contracts: [seedContract({ ship: 'ship-99' })] },
      }),
      /корабль "ship-99"/,
    );
    expectFreightError(
      freightScenario({
        enterprises: [
          { id: 'sup-01', accountId: 'sup-acc', stock: { ore: 100 } },
          {
            id: 'recv-01',
            accountId: 'recv-acc',
            stock: {},
            modules: [{ kind: 'storage', id: 'recv-store', limits: { ore: 100 } }],
          },
          { id: 'ship-01', accountId: 'ship-acc' },
        ],
        freight: { feePerUnitPerTick: 2, contracts: [seedContract()] },
      }),
      /модуля ship/,
    );
  });

  it('поставщик и получатель должны быть на разных островах с маршрутом', () => {
    expectFreightError(
      freightScenario({
        accounts: [
          { id: 'sup-acc', name: 'Supplier', kind: 'player', balance: 10000, island: 'a' },
          { id: 'recv-acc', name: 'Receiver', kind: 'player', balance: 10000, island: 'a' },
          { id: 'ship-acc', name: 'Ship', kind: 'player', balance: 10000, island: 'a' },
        ],
        freight: { feePerUnitPerTick: 2, contracts: [seedContract()] },
      }),
      /одном острове/,
    );
    expectFreightError(
      freightScenario({
        islands: [
          { id: 'a', kind: 'core' },
          { id: 'b', kind: 'frontier' },
          { id: 'c', kind: 'frontier' },
        ],
        routes: [{ from: 'a', to: 'c', ticks: 2 }],
        freight: { feePerUnitPerTick: 2, contracts: [seedContract()] },
      }),
      /нет маршрута/,
    );
  });

  it('домашний остров корабля совпадает с островом поставщика', () => {
    expectFreightError(
      freightScenario({
        accounts: [
          { id: 'sup-acc', name: 'Supplier', kind: 'player', balance: 10000, island: 'a' },
          { id: 'recv-acc', name: 'Receiver', kind: 'player', balance: 10000, island: 'b' },
          { id: 'ship-acc', name: 'Ship', kind: 'player', balance: 10000, island: 'b' },
        ],
        freight: { feePerUnitPerTick: 2, contracts: [seedContract()] },
      }),
      /домашний остров/,
    );
  });

  it('товар, количество, цена, фрахт и тик отправки проверяются по типу', () => {
    expectFreightError(
      freightScenario({
        freight: { feePerUnitPerTick: 2, contracts: [seedContract({ good: 'gold' })] },
      }),
      /неизвестный товар/,
    );
    expectFreightError(
      freightScenario({
        freight: { feePerUnitPerTick: 2, contracts: [seedContract({ quantity: 0 })] },
      }),
      /quantity/,
    );
    expectFreightError(
      freightScenario({
        freight: { feePerUnitPerTick: 2, contracts: [seedContract({ pricePerUnit: 0 })] },
      }),
      /pricePerUnit/,
    );
    expectFreightError(
      freightScenario({
        freight: { feePerUnitPerTick: 2, contracts: [seedContract({ feePerUnit: -1 })] },
      }),
      /feePerUnit/,
    );
    expectFreightError(
      freightScenario({
        freight: { feePerUnitPerTick: 2, contracts: [seedContract({ departTick: -1 })] },
      }),
      /departTick/,
    );
  });
});
