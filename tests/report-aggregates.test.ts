/**
 * Тесты отчёта с агрегатами (src/core/report.ts).
 * Нетаутологичные: каждый тест должен падать, если агрегация отключена.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { createLedger, openAccount, post, type Ledger, balance, JOURNAL_LIMIT } from '../src/core/ledger';
import { createEnterprise, type Enterprise } from '../src/core/enterprise';
import { type EnergySource } from '../src/core/energy';
import { generateEnterpriseReport } from '../src/core/report';
import { createStage2World, stepStage2, type Stage2Scenario } from '../src/core/stage2';
import { stepBots } from '../src/core/policy';

function setupLedger(): Ledger {
  const ledger = createLedger();
  openAccount(ledger, { id: 'mint', name: 'Минт', kind: 'mint' });
  openAccount(ledger, { id: 'treasury', name: 'Казна', kind: 'treasury' });
  openAccount(ledger, { id: 'market', name: 'Рынок', kind: 'market' }, 100000);
  openAccount(ledger, { id: 'player', name: 'Игрок', kind: 'player' });
  openAccount(ledger, { id: 'enterprise1', name: 'Предприятие 1', kind: 'player' });
  return ledger;
}

function createTestEnterprise(): Enterprise {
  return createEnterprise({
    id: 'enterprise1',
    accountId: 'enterprise1',
    stock: { ore: 100, metal: 0, fuel: 50 },
    modules: [
      { kind: 'production', id: 'smelter', inputs: { ore: 10 }, outputs: { metal: 5 }, powerPerTick: 10 },
      { kind: 'storage', id: 'warehouse', limits: { ore: 200, metal: 100, fuel: 100 } },
    ],
  });
}

function createSources(): EnergySource[] {
  return [
    { kind: 'reactor', id: 'reactor1', power: 20 },
    { kind: 'solar', id: 'solar1', power: 10 },
  ];
}

describe('generateEnterpriseReport: финансы через агрегаты', () => {
  it('доходы и расходы по причинам за период совпадают с агрегатами', () => {
    const ledger = setupLedger();
    const enterprise = createTestEnterprise();
    const sources = createSources();

    // Проводки за тики 5-15
    ledger.tick = 5;
    post(ledger, 'market', 'enterprise1', 200, 'trade_buy');   // доход
    post(ledger, 'enterprise1', 'treasury', 50, 'trade_sell'); // расход
    post(ledger, 'enterprise1', 'treasury', 10, 'trade_fee');  // расход
    post(ledger, 'enterprise1', 'treasury', 20, 'tax');        // расход
    post(ledger, 'enterprise1', 'treasury', 30, 'upkeep');     // расход
    // Проводка вне периода — не должна попасть
    ledger.tick = 20;
    post(ledger, 'market', 'enterprise1', 500, 'trade_buy');

    const report = generateEnterpriseReport(enterprise, ledger, 5, 16, sources);

    // trade_buy: +200 (to enterprise1)
    // trade_sell: -50 (from enterprise1)
    // trade_fee: -10
    // tax: -20
    // upkeep: -30
    // Total: 200 - 50 - 10 - 20 - 30 = 90
    expect(report.financials.incomeByReason.trade_buy).toBe(200);
    expect(report.financials.expenseByReason.trade_sell).toBe(50);
    expect(report.financials.expenseByReason.trade_fee).toBe(10);
    expect(report.financials.expenseByReason.tax).toBe(20);
    expect(report.financials.expenseByReason.upkeep).toBe(30);
    expect(report.financials.profit).toBe(90);
    // market_pay, contract_pay, energy_pay отдельно, остальные в "прочие"
    // trade_buy, trade_sell, trade_fee, tax, upkeep — в "прочие"
    // Сумма по "прочим": +200 -50 -10 -20 -30 = 90
    expect(report.financials.byReason['прочие']).toBe(90);
  });

  it('market_pay, contract_pay, energy_pay выводятся отдельно, не в "прочие"', () => {
    const ledger = setupLedger();
    const enterprise = createTestEnterprise();
    const sources = createSources();

    ledger.tick = 10;
    post(ledger, 'market', 'enterprise1', 200, 'market_pay');
    post(ledger, 'enterprise1', 'treasury', 50, 'contract_pay');
    post(ledger, 'enterprise1', 'treasury', 30, 'energy_pay');

    const report = generateEnterpriseReport(enterprise, ledger, 10, 11, sources);

    // Эти причины не должны быть в byReason ("прочие")
    expect(report.financials.byReason.market_pay).toBeUndefined();
    expect(report.financials.byReason.contract_pay).toBeUndefined();
    expect(report.financials.byReason.energy_pay).toBeUndefined();
    // Но должны быть в incomeByReason/expenseByReason
    expect(report.financials.incomeByReason.market_pay).toBe(200);
    expect(report.financials.expenseByReason.contract_pay).toBe(50);
    expect(report.financials.expenseByReason.energy_pay).toBe(30);
  });

  it('эмиссия считается как доход предприятия', () => {
    const ledger = setupLedger();
    const enterprise = createTestEnterprise();
    const sources = createSources();

    ledger.tick = 1;
    post(ledger, 'mint', 'enterprise1', 5000, 'emission');

    const report = generateEnterpriseReport(enterprise, ledger, 0, 10, sources);
    expect(report.financials.incomeByReason.emission).toBe(5000);
    expect(report.financials.profit).toBe(5000);
  });

  it('пустой период (fromTick === toTick) даёт нулевые финансы', () => {
    const ledger = setupLedger();
    const enterprise = createTestEnterprise();
    const sources = createSources();

    const report = generateEnterpriseReport(enterprise, ledger, 10, 10, sources);

    expect(report.financials.profit).toBe(0);
    expect(report.financials.incomeByReason.trade_buy).toBe(0);
    expect(report.financials.expenseByReason.trade_sell).toBe(0);
  });

  it('период без проводок даёт нулевые финансы', () => {
    const ledger = setupLedger();
    const enterprise = createTestEnterprise();
    const sources = createSources();

    const report = generateEnterpriseReport(enterprise, ledger, 100, 200, sources);

    expect(report.financials.profit).toBe(0);
  });

  it('финансы не зависят от журнала проводок (JOURNAL_LIMIT)', () => {
    const ledger = setupLedger();
    const enterprise = createTestEnterprise();
    const sources = createSources();

    // Наполняем журнал больше лимита (200)
    ledger.tick = 1;
    for (let i = 0; i < 250; i += 1) {
      post(ledger, 'market', 'enterprise1', 10, 'trade_buy');
    }
    // Последние 50 проводок в журнале, но агрегаты имеют все 250

    const report = generateEnterpriseReport(enterprise, ledger, 0, 2, sources);

    // Все 250 проводок должны быть учтены через агрегаты
    expect(report.financials.incomeByReason.trade_buy).toBe(2500);
    expect(report.financials.profit).toBe(2500);
  });

  it('агрегаты учитывают только проводки в периоде [fromTick, toTick)', () => {
    const ledger = setupLedger();
    const enterprise = createTestEnterprise();
    const sources = createSources();

    ledger.tick = 5;
    post(ledger, 'market', 'enterprise1', 100, 'trade_buy');
    ledger.tick = 10;
    post(ledger, 'market', 'enterprise1', 200, 'trade_buy');
    ledger.tick = 15;
    post(ledger, 'market', 'enterprise1', 300, 'trade_buy');

    // Период [10, 15) — только вторая проводка
    const report = generateEnterpriseReport(enterprise, ledger, 10, 15, sources);
    expect(report.financials.incomeByReason.trade_buy).toBe(200);
    expect(report.financials.profit).toBe(200);
  });

  it('несколько предприятий: агрегаты изолированы по accountId', () => {
    const ledger = setupLedger();
    openAccount(ledger, { id: 'enterprise2', name: 'Предприятие 2', kind: 'player' });
    const enterprise1 = createTestEnterprise();
    const enterprise2 = createEnterprise({
      id: 'enterprise2',
      accountId: 'enterprise2',
      stock: { ore: 0, metal: 0, fuel: 50 },
      modules: [
        { kind: 'production', id: 'smelter', inputs: { ore: 10 }, outputs: { metal: 5 }, powerPerTick: 10 },
        { kind: 'storage', id: 'warehouse', limits: { ore: 200, metal: 100, fuel: 100 } },
      ],
    });
    const sources = createSources();

    ledger.tick = 5;
    post(ledger, 'market', 'enterprise1', 100, 'trade_buy');
    post(ledger, 'market', 'enterprise2', 200, 'trade_buy');

    const report1 = generateEnterpriseReport(enterprise1, ledger, 0, 10, sources);
    const report2 = generateEnterpriseReport(enterprise2, ledger, 0, 10, sources);

    expect(report1.financials.incomeByReason.trade_buy).toBe(100);
    expect(report2.financials.incomeByReason.trade_buy).toBe(200);
  });

  it('отчёт точен на реальном сценарии stage2-bots дольше журнала', () => {
    // Загружаем реальный сценарий stage2-bots
    const scenario = JSON.parse(
      readFileSync(resolve('data/scenarios/stage2-bots.json'), 'utf8'),
    ) as Stage2Scenario;

    const world = createStage2World(scenario, 42);
    const accountId = 'acc-mine-1';

    // Баланс ДО первого тика (счёт открыт эмиссией на тике 0, до этого его не было)
    const startBalance = balance(world.ledger, accountId);

    // Запускаем JOURNAL_LIMIT + 50 тиков
    const ticks = JOURNAL_LIMIT + 50;
    let endBalance = startBalance;

    // Инвариант: profit === balance_after_tick(toTick-1) - balance_after_tick(fromTick-1)
    // fromTick = 0, значит balance_after_tick(-1) = 0 (счёт не существовал)
    // Период отчёта [0, ticks) охватывает тики 0..ticks-1.
    // balance_after_tick(ticks-1) — это баланс ПОСЛЕ stepStage2 на тике ticks-1.
    // stepStage2 инкрементирует world.tick ПЕРЕД обработкой, поэтому:
    // - итерация 0: stepStage2 работает на тике 1, баланс после = balance_after_tick(1)
    // - итерация ticks-2: stepStage2 работает на тике ticks-1, баланс после = balance_after_tick(ticks-1) ← НУЖНО
    // - итерация ticks-1: stepStage2 работает на тике ticks, баланс после = balance_after_tick(ticks) ← ЛОВУШКА
    // Захватываем баланс ПЕРЕД stepStage2 последней итерации (это balance_after_tick(ticks-1)).
    for (let tick = 0; tick < ticks; tick += 1) {
      stepBots(world);
      if (tick === ticks - 1) {
        // Перед последним stepStage2 баланс равен balance_after_tick(ticks-1)
        endBalance = balance(world.ledger, accountId);
      }
      stepStage2(world);
    }

    // Журнал переполнен, но агрегаты имеют все проводки
    expect(world.ledger.postings).toBeGreaterThan(JOURNAL_LIMIT);

    // Находим предприятие mine-1 и его источники энергии
    const enterprise = world.enterprises.find((e) => e.id === 'mine-1')!;
    const sources = world.sources.get('mine-1') ?? [];

    // Период [0, ticks) — включает эмиссию на тике 0 и все торговые проводки до тика ticks-1
    const report = generateEnterpriseReport(enterprise, world.ledger, 0, ticks, sources);

    // Инвариант: profit === balance_after_tick(toTick-1) - balance_after_tick(fromTick-1)
    // fromTick = 0, значит balance_after_tick(-1) = 0 (счёт не существовал)
    // Эмиссия на тике 0 легально входит в доход периода
    expect(report.financials.profit).toBe(endBalance);

    // Эмиссия видна в доходах
    expect(report.financials.incomeByReason.emission).toBe(startBalance);

    // Торговый результат честен: profit - emission === endBalance - startBalance
    expect(report.financials.profit - report.financials.incomeByReason.emission).toBe(endBalance - startBalance);

    // Антивакуумность: прибыль не нулевая (сценарий живой, деньги ходят)
    expect(report.financials.profit).not.toBe(0);
  });
});

describe('generateEnterpriseReport: остальные поля не сломались', () => {
  it('баланс счёта берётся из книги', () => {
    const ledger = setupLedger();
    const enterprise = createTestEnterprise();
    const sources = createSources();

    post(ledger, 'mint', 'enterprise1', 5000, 'emission');

    const report = generateEnterpriseReport(enterprise, ledger, 0, 10, sources);
    expect(report.accountBalance).toBe(5000);
  });

  it('склад: включает ВСЕ товары (stock + inputs + outputs) с лимитами', () => {
    const ledger = setupLedger();
    const enterprise = createTestEnterprise();
    const sources = createSources();

    const report = generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

    expect(report.stock.ore).toBeDefined();
    expect(report.stock.metal).toBeDefined();
    expect(report.stock.fuel).toBeDefined();

    expect(report.stock.ore.quantity).toBe(100);
    expect(report.stock.metal.quantity).toBe(0);
    expect(report.stock.fuel.quantity).toBe(50);

    expect(report.stock.ore.limit).toBe(200);
    expect(report.stock.metal.limit).toBe(100);
    expect(report.stock.fuel.limit).toBe(100);
  });

  it('мощность и топливо: считаются на копии склада, оригинал не меняется', () => {
    const ledger = setupLedger();
    const enterprise = createTestEnterprise();
    const sources = createSources();

    const initialFuel = enterprise.stock.fuel;
    const report = generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

    expect(enterprise.stock.fuel).toBe(initialFuel);
    expect(report.availablePower).toBe(30);
    expect(report.fuelUsed).toBe(1);
  });

  it('простои: диагноз works/no_power/no_inputs/no_space', () => {
    const ledger = setupLedger();
    const sources = createSources();

    // works
    const enterpriseWorks = createTestEnterprise();
    let report = generateEnterpriseReport(enterpriseWorks, ledger, 0, 10, sources);
    expect(report.downtimes.find((d) => d.moduleId === 'smelter')!.reason).toBe('works');

    // no_power
    const enterpriseNoPower = createEnterprise({
      id: 'enterprise1',
      accountId: 'enterprise1',
      stock: { ore: 100, metal: 0, fuel: 50 },
      modules: [
        { kind: 'production', id: 'smelter', inputs: { ore: 10 }, outputs: { metal: 5 }, powerPerTick: 10 },
        { kind: 'storage', id: 'warehouse', limits: { ore: 200, metal: 100, fuel: 100 } },
      ],
    });
    const weakSources: EnergySource[] = [{ kind: 'solar', id: 'solar1', power: 5 }];
    report = generateEnterpriseReport(enterpriseNoPower, ledger, 0, 10, weakSources);
    expect(report.downtimes.find((d) => d.moduleId === 'smelter')!.reason).toBe('no_power');

    // no_inputs
    const enterpriseNoInputs = createEnterprise({
      id: 'enterprise1',
      accountId: 'enterprise1',
      stock: { metal: 0, fuel: 50 },
      modules: [
        { kind: 'production', id: 'smelter', inputs: { ore: 10 }, outputs: { metal: 5 }, powerPerTick: 10 },
        { kind: 'storage', id: 'warehouse', limits: { ore: 200, metal: 100, fuel: 100 } },
      ],
    });
    report = generateEnterpriseReport(enterpriseNoInputs, ledger, 0, 10, sources);
    expect(report.downtimes.find((d) => d.moduleId === 'smelter')!.reason).toBe('no_inputs');

    // no_space
    const enterpriseNoSpace = createEnterprise({
      id: 'enterprise1',
      accountId: 'enterprise1',
      stock: { ore: 100, metal: 100, fuel: 50 },
      modules: [
        { kind: 'production', id: 'smelter', inputs: { ore: 10 }, outputs: { metal: 5 }, powerPerTick: 10 },
        { kind: 'storage', id: 'warehouse', limits: { ore: 200, metal: 100, fuel: 100 } },
      ],
    });
    report = generateEnterpriseReport(enterpriseNoSpace, ledger, 0, 10, sources);
    expect(report.downtimes.find((d) => d.moduleId === 'smelter')!.reason).toBe('no_space');
  });

  it('отчёт не меняет входные данные', () => {
    const ledger = setupLedger();
    const enterprise = createTestEnterprise();
    const sources = createSources();

    const initialStock = { ...enterprise.stock };
    const initialLedgerTick = ledger.tick;
    const initialSources = sources.map((s) => ({ ...s }));

    generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

    expect(enterprise.stock).toEqual(initialStock);
    expect(ledger.tick).toBe(initialLedgerTick);
    expect(sources).toEqual(initialSources);
  });
});
