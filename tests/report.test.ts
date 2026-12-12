/**
 * Тесты отчёта предприятия (src/core/report.ts).
 */
import { describe, expect, it } from 'vitest';

import { createLedger, openAccount, post, type Ledger } from '../src/core/ledger';
import { createEnterprise, stockOf, type Enterprise, type ProductionModule } from '../src/core/enterprise';
import { type EnergySource } from '../src/core/energy';
import { generateEnterpriseReport } from '../src/core/report';
import { stepEnterprise } from '../src/core/enterprise';

/** Создаёт книгу с базовыми счетами для тестов. */
function setupLedger(): Ledger {
  const ledger = createLedger();
  openAccount(ledger, { id: 'mint', name: 'Минт', kind: 'mint' });
  openAccount(ledger, { id: 'treasury', name: 'Казна', kind: 'treasury' });
  openAccount(ledger, { id: 'market', name: 'Рынок', kind: 'market' }, 100000);
  openAccount(ledger, { id: 'player', name: 'Игрок', kind: 'player' });
  openAccount(ledger, { id: 'enterprise1', name: 'Предприятие 1', kind: 'player' });
  openAccount(ledger, { id: 'enterprise2', name: 'Предприятие 2', kind: 'player' });
  return ledger;
}

/** Создаёт предприятие с производством металла из руды. */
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

/** Источники энергии: реактор + солнечный. */
function createSources(): EnergySource[] {
  return [
    { kind: 'reactor', id: 'reactor1', power: 20 },
    { kind: 'solar', id: 'solar1', power: 10 },
  ];
}

describe('generateEnterpriseReport', () => {
  it('возвращает отчёт с правильной структурой', () => {
    const ledger = setupLedger();
    const enterprise = createTestEnterprise();
    const sources = createSources();

    const report = generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

    expect(report.enterpriseId).toBe('enterprise1');
    expect(report.fromTick).toBe(0);
    expect(report.toTick).toBe(10);
    expect(typeof report.financials.profit).toBe('number');
    expect(typeof report.accountBalance).toBe('number');
    expect(typeof report.availablePower).toBe('number');
    expect(typeof report.fuelUsed).toBe('number');
    expect(Array.isArray(report.downtimes)).toBe(true);
    expect(typeof report.stock).toBe('object');
  });

  it('финансы: доходы и расходы по причинам за период', () => {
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

  it('финансы: market_pay, contract_pay, energy_pay выводятся отдельно, не в "прочие"', () => {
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

  it('баланс счёта берётся из книги', () => {
    const ledger = setupLedger();
    const enterprise = createTestEnterprise();
    const sources = createSources();

    // Начальный баланс 0, делаем эмиссию
    post(ledger, 'mint', 'enterprise1', 5000, 'emission');

    const report = generateEnterpriseReport(enterprise, ledger, 0, 10, sources);
    expect(report.accountBalance).toBe(5000);
  });

  it('склад: включает ВСЕ товары (stock + inputs + outputs) с лимитами', () => {
    const ledger = setupLedger();
    const enterprise = createTestEnterprise();
    const sources = createSources();

    const report = generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

    // Товары из stock: ore, metal, fuel
    // Входы: ore
    // Выходы: metal
    // Всего: ore, metal, fuel
    expect(report.stock.ore).toBeDefined();
    expect(report.stock.metal).toBeDefined();
    expect(report.stock.fuel).toBeDefined();

    // Проверяем количества
    expect(report.stock.ore.quantity).toBe(100);
    expect(report.stock.metal.quantity).toBe(0);
    expect(report.stock.fuel.quantity).toBe(50);

    // Проверяем лимиты (от модуля склада)
    expect(report.stock.ore.limit).toBe(200);
    expect(report.stock.metal.limit).toBe(100);
    expect(report.stock.fuel.limit).toBe(100);
  });

  it('склад: товар без лимита имеет limit = Infinity', () => {
    const ledger = setupLedger();
    // Предприятие без модуля склада
    const enterprise = createEnterprise({
      id: 'enterprise1',
      accountId: 'enterprise1',
      stock: { ore: 50 },
      modules: [
        { kind: 'production', id: 'smelter', inputs: { ore: 10 }, outputs: { metal: 5 }, powerPerTick: 10 },
      ],
    });
    const sources = createSources();

    const report = generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

    expect(report.stock.ore.limit).toBe(Number.POSITIVE_INFINITY);
    expect(report.stock.metal.limit).toBe(Number.POSITIVE_INFINITY);
  });

  it('мощность и топливо: считаются на копии склада, оригинал не меняется', () => {
    const ledger = setupLedger();
    const enterprise = createTestEnterprise();
    const sources = createSources();

    const initialFuel = enterprise.stock.fuel;
    const report = generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

    // Оригинальный склад не должен измениться
    expect(enterprise.stock.fuel).toBe(initialFuel);
    // Отчёт показывает доступную мощность и потраченное топливо
    expect(report.availablePower).toBe(30); // reactor 20 + solar 10
    expect(report.fuelUsed).toBe(1); // один реактор съел 1 топливо
  });

  describe('простои: диагноз на копии состояния', () => {
    it('works: модуль получает мощность, есть входы и место', () => {
      const ledger = setupLedger();
      const enterprise = createTestEnterprise();
      const sources = createSources(); // 30 мощности, smelter нужно 10

      const report = generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

      const smelterDowntime = report.downtimes.find((d) => d.moduleId === 'smelter');
      expect(smelterDowntime).toBeDefined();
      expect(smelterDowntime!.reason).toBe('works');
    });

    it('no_power: модулю не хватает мощности', () => {
      const ledger = setupLedger();
      const enterprise = createTestEnterprise();
      // Только солнечный 5 мощности, smelter нужно 10
      const sources: EnergySource[] = [{ kind: 'solar', id: 'solar1', power: 5 }];

      const report = generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

      const smelterDowntime = report.downtimes.find((d) => d.moduleId === 'smelter');
      expect(smelterDowntime!.reason).toBe('no_power');
    });

    it('no_inputs: есть мощность, но нет входов на складе', () => {
      const ledger = setupLedger();
      // Предприятие без руды
      const enterprise = createEnterprise({
        id: 'enterprise1',
        accountId: 'enterprise1',
        stock: { metal: 0, fuel: 50 },
        modules: [
          { kind: 'production', id: 'smelter', inputs: { ore: 10 }, outputs: { metal: 5 }, powerPerTick: 10 },
          { kind: 'storage', id: 'warehouse', limits: { ore: 200, metal: 100, fuel: 100 } },
        ],
      });
      const sources = createSources();

      const report = generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

      const smelterDowntime = report.downtimes.find((d) => d.moduleId === 'smelter');
      expect(smelterDowntime!.reason).toBe('no_inputs');
    });

    it('no_space: есть мощность и входы, но нет места под выходы', () => {
      const ledger = setupLedger();
      // Склад металла забит под завязку
      const enterprise = createEnterprise({
        id: 'enterprise1',
        accountId: 'enterprise1',
        stock: { ore: 100, metal: 100, fuel: 50 },
        modules: [
          { kind: 'production', id: 'smelter', inputs: { ore: 10 }, outputs: { metal: 5 }, powerPerTick: 10 },
          { kind: 'storage', id: 'warehouse', limits: { ore: 200, metal: 100, fuel: 100 } },
        ],
      });
      const sources = createSources();

      const report = generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

      const smelterDowntime = report.downtimes.find((d) => d.moduleId === 'smelter');
      expect(smelterDowntime!.reason).toBe('no_space');
    });

    it('несколько модулей: диагноз каждого независим, порядок по id', () => {
      const ledger = setupLedger();
      const enterprise = createEnterprise({
        id: 'enterprise1',
        accountId: 'enterprise1',
        stock: { ore: 100, metal: 0, parts: 0, fuel: 50 },
        modules: [
          { kind: 'production', id: 'smelter', inputs: { ore: 10 }, outputs: { metal: 5 }, powerPerTick: 10 },
          { kind: 'production', id: 'factory', inputs: { metal: 5 }, outputs: { parts: 2 }, powerPerTick: 10 },
          { kind: 'storage', id: 'warehouse', limits: { ore: 200, metal: 100, parts: 50, fuel: 100 } },
        ],
      });
      const sources = createSources(); // 30 мощности, нужно 20 суммарно

      const report = generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

      expect(report.downtimes).toHaveLength(2);
      // Порядок по id: factory, smelter
      expect(report.downtimes[0].moduleId).toBe('factory');
      expect(report.downtimes[1].moduleId).toBe('smelter');
      // factory: нет metal на входе -> no_inputs
      expect(report.downtimes[0].reason).toBe('no_inputs');
      // smelter: работает -> works
      expect(report.downtimes[1].reason).toBe('works');
    });

    it('модули без мощности не потребляют входы и не производят выходы (на копии)', () => {
      const ledger = setupLedger();
      const enterprise = createEnterprise({
        id: 'enterprise1',
        accountId: 'enterprise1',
        stock: { ore: 100, metal: 0, fuel: 50 },
        modules: [
          { kind: 'production', id: 'smelter1', inputs: { ore: 10 }, outputs: { metal: 5 }, powerPerTick: 10 },
          { kind: 'production', id: 'smelter2', inputs: { ore: 10 }, outputs: { metal: 5 }, powerPerTick: 10 },
          { kind: 'storage', id: 'warehouse', limits: { ore: 200, metal: 100, fuel: 100 } },
        ],
      });
      // Только 10 мощности — хватит только на один модуль (по id: smelter1)
      const sources: EnergySource[] = [{ kind: 'solar', id: 'solar1', power: 10 }];

      const report = generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

      const d1 = report.downtimes.find((d) => d.moduleId === 'smelter1');
      const d2 = report.downtimes.find((d) => d.moduleId === 'smelter2');
      expect(d1!.reason).toBe('works');
      expect(d2!.reason).toBe('no_power');
    });
  });

  it('отчёт не меняет входные данные (предприятие, книгу, источники)', () => {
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

  describe('тест согласованности с stepEnterprise', () => {
    it('диагноз отчёта совпадает с результатом stepEnterprise на копии', () => {
      const ledger = setupLedger();
      const enterprise = createTestEnterprise();
      const sources = createSources();

      // Копия предприятия для stepEnterprise
      const enterpriseCopy = createEnterprise({
        id: enterprise.id,
        accountId: enterprise.accountId,
        stock: { ...enterprise.stock },
        modules: enterprise.modules.map((m) => ({ ...m })),
      });

      // Запускаем stepEnterprise на копии
      stepEnterprise(enterpriseCopy, sources);

      // Получаем отчёт
      const report = generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

      // Сравниваем диагнозы
      for (const downtime of report.downtimes) {
        const module = enterprise.modules.find((m) => m.id === downtime.moduleId && m.kind === 'production') as ProductionModule | undefined;
        if (!module) continue;

        const outputGood = Object.keys(module.outputs)[0];
        const produced = enterpriseCopy.stock[outputGood] > enterprise.stock[outputGood];

        if (downtime.reason === 'works') {
          expect(produced).toBe(true);
        } else {
          expect(produced).toBe(false);
        }
      }
    });

    it('согласованность: no_power -> модуль не производит', () => {
      const ledger = setupLedger();
      const enterprise = createTestEnterprise();
      const sources: EnergySource[] = [{ kind: 'solar', id: 'solar1', power: 5 }]; // мало мощности

      const enterpriseCopy = createEnterprise({
        id: enterprise.id,
        accountId: enterprise.accountId,
        stock: { ...enterprise.stock },
        modules: enterprise.modules.map((m) => ({ ...m })),
      });

      stepEnterprise(enterpriseCopy, sources);
      const report = generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

      const smelterDowntime = report.downtimes.find((d) => d.moduleId === 'smelter');
      expect(smelterDowntime!.reason).toBe('no_power');

      // На копии производство не должно было произойти
      const produced = enterpriseCopy.stock.metal > stockOf(enterprise, 'metal');
      expect(produced).toBe(false);
    });

    it('согласованность: no_inputs -> модуль не производит', () => {
      const ledger = setupLedger();
      const enterprise = createEnterprise({
        id: 'enterprise1',
        accountId: 'enterprise1',
        stock: { metal: 0, fuel: 50 }, // нет руды
        modules: [
          { kind: 'production', id: 'smelter', inputs: { ore: 10 }, outputs: { metal: 5 }, powerPerTick: 10 },
          { kind: 'storage', id: 'warehouse', limits: { ore: 200, metal: 100, fuel: 100 } },
        ],
      });
      const sources = createSources();

      const enterpriseCopy = createEnterprise({
        id: enterprise.id,
        accountId: enterprise.accountId,
        stock: { ...enterprise.stock },
        modules: enterprise.modules.map((m) => ({ ...m })),
      });

      stepEnterprise(enterpriseCopy, sources);
      const report = generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

      const smelterDowntime = report.downtimes.find((d) => d.moduleId === 'smelter');
      expect(smelterDowntime!.reason).toBe('no_inputs');

      const produced = enterpriseCopy.stock.metal > stockOf(enterprise, 'metal');
      expect(produced).toBe(false);
    });

    it('согласованность: no_space -> модуль не производит', () => {
      const ledger = setupLedger();
      const enterprise = createEnterprise({
        id: 'enterprise1',
        accountId: 'enterprise1',
        stock: { ore: 100, metal: 100, fuel: 50 }, // металл на лимите
        modules: [
          { kind: 'production', id: 'smelter', inputs: { ore: 10 }, outputs: { metal: 5 }, powerPerTick: 10 },
          { kind: 'storage', id: 'warehouse', limits: { ore: 200, metal: 100, fuel: 100 } },
        ],
      });
      const sources = createSources();

      const enterpriseCopy = createEnterprise({
        id: enterprise.id,
        accountId: enterprise.accountId,
        stock: { ...enterprise.stock },
        modules: enterprise.modules.map((m) => ({ ...m })),
      });

      stepEnterprise(enterpriseCopy, sources);
      const report = generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

      const smelterDowntime = report.downtimes.find((d) => d.moduleId === 'smelter');
      expect(smelterDowntime!.reason).toBe('no_space');

      const produced = enterpriseCopy.stock.metal > stockOf(enterprise, 'metal');
      expect(produced).toBe(false);
    });

    it('согласованность: works -> модуль производит', () => {
      const ledger = setupLedger();
      const enterprise = createTestEnterprise();
      const sources = createSources();

      const enterpriseCopy = createEnterprise({
        id: enterprise.id,
        accountId: enterprise.accountId,
        stock: { ...enterprise.stock },
        modules: enterprise.modules.map((m) => ({ ...m })),
      });

      stepEnterprise(enterpriseCopy, sources);
      const report = generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

      const smelterDowntime = report.downtimes.find((d) => d.moduleId === 'smelter');
      expect(smelterDowntime!.reason).toBe('works');

      const produced = enterpriseCopy.stock.metal > stockOf(enterprise, 'metal');
      expect(produced).toBe(true);
    });

    it('согласованность: проверка места на stockCopy учитывает предыдущие модули', () => {
      const ledger = setupLedger();
      // Два модуля, второй не помещается по месту после первого
      const enterprise = createEnterprise({
        id: 'enterprise1',
        accountId: 'enterprise1',
        stock: { ore: 100, metal: 95, fuel: 50 }, // metal почти на лимите 100
        modules: [
          { kind: 'production', id: 'smelter1', inputs: { ore: 10 }, outputs: { metal: 5 }, powerPerTick: 10 },
          { kind: 'production', id: 'smelter2', inputs: { ore: 10 }, outputs: { metal: 5 }, powerPerTick: 10 },
          { kind: 'storage', id: 'warehouse', limits: { ore: 200, metal: 100, fuel: 100 } },
        ],
      });
      const sources = createSources(); // 30 мощности, хватает на оба

      const enterpriseCopy = createEnterprise({
        id: enterprise.id,
        accountId: enterprise.accountId,
        stock: { ...enterprise.stock },
        modules: enterprise.modules.map((m) => ({ ...m })),
      });

      stepEnterprise(enterpriseCopy, sources);
      const report = generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

      // smelter1 работает, smelter2 — no_space (место кончилось после smelter1)
      const d1 = report.downtimes.find((d) => d.moduleId === 'smelter1');
      const d2 = report.downtimes.find((d) => d.moduleId === 'smelter2');
      expect(d1!.reason).toBe('works');
      expect(d2!.reason).toBe('no_space');

      // На копии: smelter1 произвёл, smelter2 нет
      expect(enterpriseCopy.stock.metal).toBe(100); // 95 + 5 = 100 (лимит)
    });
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
});
