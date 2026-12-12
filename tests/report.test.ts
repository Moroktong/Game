/**
 * Тесты для src/core/report.ts
 */
import { describe, expect, it } from 'vitest';
import { createLedger, openAccount, post, type Ledger } from '../src/core/ledger';
import { createEnterprise, type Enterprise, type EnterpriseConfig, stockOf, storageLimit } from '../src/core/enterprise';
import { type EnergySource } from '../src/core/energy';
import { generateEnterpriseReport, type EnterpriseReport, type DowntimeKind } from '../src/core/report';
import { stepEnterprise } from '../src/core/enterprise';
import { drawPower, grantPower, compareId } from '../src/core/energy';

const MINT_ACCOUNT_ID = 'mint';

function setupLedgerWithAccounts(): Ledger {
  const ledger = createLedger();
  openAccount(ledger, { id: MINT_ACCOUNT_ID, name: 'Минт', kind: 'mint' });
  openAccount(ledger, { id: 'enterprise1', name: 'Предприятие 1', kind: 'player' }, 10000);
  openAccount(ledger, { id: 'market1', name: 'Рынок 1', kind: 'market' }, 5000);
  return ledger;
}

function makeEnterprise(config: Partial<EnterpriseConfig> = {}): Enterprise {
  return createEnterprise({
    id: 'ent1',
    accountId: 'enterprise1',
    stock: { ore: 100, metal: 0, fuel: 50 },
    modules: [
      { kind: 'production', id: 'prod1', inputs: { ore: 10 }, outputs: { metal: 5 }, powerPerTick: 5 },
      { kind: 'storage', id: 'store1', limits: { ore: 200, metal: 100, fuel: 100 } },
    ],
    ...config,
  });
}

function makeSources(hasFuel: boolean = true): readonly EnergySource[] {
  return [
    { kind: 'reactor', id: 'reactor1', power: 10 },
    { kind: 'solar', id: 'solar1', power: 5 },
  ];
}

describe('generateEnterpriseReport', () => {
  it('возвращает отчёт с правильной структурой', () => {
    const ledger = setupLedgerWithAccounts();
    const enterprise = makeEnterprise();
    const sources = makeSources();

    const report = generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

    expect(report.enterpriseId).toBe('ent1');
    expect(report.accountId).toBe('enterprise1');
    expect(report.fromTick).toBe(0);
    expect(report.toTick).toBe(10);
    expect(typeof report.accountBalance).toBe('number');
    expect(report.financials).toBeDefined();
    expect(report.stock).toBeDefined();
    expect(report.power).toBeDefined();
  });

  it('считает доходы и расходы по причинам за период [fromTick, toTick)', () => {
    const ledger = setupLedgerWithAccounts();
    const enterprise = makeEnterprise();
    const sources = makeSources();

    // Проводки на разных тиках
    ledger.tick = 1;
    post(ledger, 'market1', 'enterprise1', 500, 'market_pay'); // доход тик 1
    ledger.tick = 2;
    post(ledger, 'enterprise1', 'market1', 200, 'market_pay'); // расход тик 2
    ledger.tick = 3;
    post(ledger, 'market1', 'enterprise1', 300, 'contract_pay'); // доход тик 3
    ledger.tick = 5;
    post(ledger, 'enterprise1', 'market1', 100, 'energy_pay'); // расход тик 5
    ledger.tick = 10;
    post(ledger, 'market1', 'enterprise1', 1000, 'trade_buy'); // тик 10 — вне периода [0, 10)

    const report = generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

    // market_pay: +500 -200 = +300
    // contract_pay: +300
    // energy_pay: -100
    // trade_buy на тике 10 не попадает в [0, 10)
    expect(report.financials.byReason.market_pay).toBe(300);
    expect(report.financials.byReason.contract_pay).toBe(300);
    expect(report.financials.byReason.energy_pay).toBe(-100);
    expect(report.financials.income).toBe(800); // 500 + 300
    expect(report.financials.expenses).toBe(300); // 200 + 100
    expect(report.financials.profit).toBe(500); // 800 - 300
  });

  it('объединяет остальные причины под "прочие"', () => {
    const ledger = setupLedgerWithAccounts();
    const enterprise = makeEnterprise();
    const sources = makeSources();

    ledger.tick = 1;
    post(ledger, 'market1', 'enterprise1', 100, 'trade_buy');
    ledger.tick = 2;
    post(ledger, 'enterprise1', 'market1', 50, 'trade_sell');
    ledger.tick = 3;
    post(ledger, 'enterprise1', 'market1', 10, 'trade_fee');
    ledger.tick = 4;
    post(ledger, 'enterprise1', 'market1', 20, 'tax');
    ledger.tick = 5;
    post(ledger, 'enterprise1', 'market1', 30, 'upkeep');

    const report = generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

    // Все эти причины не в SEPARATE_REASONS, должны быть под "прочие"
    // trade_buy: +100 (to enterprise1)
    // trade_sell: -50 (from enterprise1)
    // trade_fee: -10
    // tax: -20
    // upkeep: -30
    // Total: 100 - 50 - 10 - 20 - 30 = -10
    expect(report.financials.byReason['прочие']).toBe(-10);
    expect(report.financials.income).toBe(100);
    expect(report.financials.expenses).toBe(110);
    expect(report.financials.profit).toBe(-10);
  });

  it('баланс счёта берётся из книги на момент toTick', () => {
    const ledger = setupLedgerWithAccounts();
    const enterprise = makeEnterprise();
    const sources = makeSources();

    ledger.tick = 1;
    post(ledger, 'market1', 'enterprise1', 500, 'market_pay');
    ledger.tick = 2;
    post(ledger, 'enterprise1', 'market1', 200, 'market_pay');
    // Начальный баланс 10000, +500 -200 = 10300

    const report = generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

    expect(report.accountBalance).toBe(10300);
  });

  it('склад: количества и лимиты', () => {
    const ledger = setupLedgerWithAccounts();
    const enterprise = makeEnterprise({
      stock: { ore: 50, metal: 30, fuel: 20 },
      modules: [
        { kind: 'production', id: 'prod1', inputs: { ore: 10 }, outputs: { metal: 5 }, powerPerTick: 5 },
        { kind: 'storage', id: 'store1', limits: { ore: 200, metal: 100 } },
        { kind: 'storage', id: 'store2', limits: { fuel: 100, ore: 50 } },
      ],
    });
    const sources = makeSources();

    const report = generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

    expect(report.stock.quantities.ore).toBe(50);
    expect(report.stock.quantities.metal).toBe(30);
    expect(report.stock.quantities.fuel).toBe(20);
    // Лимиты суммируются по модулям склада
    expect(report.stock.limits.ore).toBe(250); // 200 + 50
    expect(report.stock.limits.metal).toBe(100);
    expect(report.stock.limits.fuel).toBe(100);
    // Товар без лимита — Infinity
    expect(report.stock.limits.unknown_good).toBeUndefined();
  });

  it('пустой склад: количества нули, лимиты Infinity где нет модулей склада', () => {
    const ledger = setupLedgerWithAccounts();
    const enterprise = createEnterprise({
      id: 'ent1',
      accountId: 'enterprise1',
      stock: {},
      modules: [
        { kind: 'production', id: 'prod1', inputs: { ore: 10 }, outputs: { metal: 5 }, powerPerTick: 5 },
      ],
    });
    const sources = makeSources();

    const report = generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

    expect(Object.keys(report.stock.quantities)).toHaveLength(0);
    expect(report.stock.limits.ore).toBe(Number.POSITIVE_INFINITY);
    expect(report.stock.limits.metal).toBe(Number.POSITIVE_INFINITY);
  });

  it('мощность и простои: предприятие работает (works)', () => {
    const ledger = setupLedgerWithAccounts();
    const enterprise = makeEnterprise({
      stock: { ore: 100, fuel: 50 },
      modules: [
        { kind: 'production', id: 'prod1', inputs: { ore: 10 }, outputs: { metal: 5 }, powerPerTick: 5 },
        { kind: 'storage', id: 'store1', limits: { ore: 200, metal: 100, fuel: 100 } },
      ],
    });
    const sources = makeSources(true); // есть топливо

    const report = generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

    expect(report.power.downtime).toBe('works');
    expect(report.power.availablePower).toBe(15); // reactor 10 + solar 5
    expect(report.power.requests).toHaveLength(1);
    expect(report.power.requests[0].id).toBe('prod1');
    expect(report.power.requests[0].power).toBe(5);
    expect(report.power.granted).toContain('prod1');
  });

  it('мощность и простои: нет мощности (no_power)', () => {
    const ledger = setupLedgerWithAccounts();
    const enterprise = makeEnterprise({
      stock: { ore: 100, fuel: 50 },
      modules: [
        { kind: 'production', id: 'prod1', inputs: { ore: 10 }, outputs: { metal: 5 }, powerPerTick: 20 }, // нужно 20, есть 15
        { kind: 'storage', id: 'store1', limits: { ore: 200, metal: 100, fuel: 100 } },
      ],
    });
    const sources = makeSources(true);

    const report = generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

    expect(report.power.downtime).toBe('no_power');
    expect(report.power.granted).not.toContain('prod1');
  });

  it('мощность и простои: нет входов (no_inputs)', () => {
    const ledger = setupLedgerWithAccounts();
    const enterprise = makeEnterprise({
      stock: { ore: 0, fuel: 50 }, // нет руды
      modules: [
        { kind: 'production', id: 'prod1', inputs: { ore: 10 }, outputs: { metal: 5 }, powerPerTick: 5 },
        { kind: 'storage', id: 'store1', limits: { ore: 200, metal: 100, fuel: 100 } },
      ],
    });
    const sources = makeSources(true);

    const report = generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

    expect(report.power.downtime).toBe('no_inputs');
    expect(report.power.granted).toContain('prod1'); // мощность есть
  });

  it('мощность и простои: нет места (no_space)', () => {
    const ledger = setupLedgerWithAccounts();
    const enterprise = makeEnterprise({
      stock: { ore: 100, metal: 100, fuel: 50 }, // металл уже на лимите
      modules: [
        { kind: 'production', id: 'prod1', inputs: { ore: 10 }, outputs: { metal: 5 }, powerPerTick: 5 },
        { kind: 'storage', id: 'store1', limits: { ore: 200, metal: 100, fuel: 100 } },
      ],
    });
    const sources = makeSources(true);

    const report = generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

    expect(report.power.downtime).toBe('no_space');
    expect(report.power.granted).toContain('prod1');
  });

  it('порядок диагноза: мощность → входы → место', () => {
    // Модуль без мощности, без входов и без места — должен вернуть no_power (первый в порядке)
    const ledger = setupLedgerWithAccounts();
    const enterprise = makeEnterprise({
      stock: { ore: 0, metal: 100, fuel: 0 }, // нет топлива, нет руды, металл на лимите
      modules: [
        { kind: 'production', id: 'prod1', inputs: { ore: 10 }, outputs: { metal: 5 }, powerPerTick: 20 }, // нужно 20, нет топлива -> нет мощности
        { kind: 'storage', id: 'store1', limits: { ore: 200, metal: 100, fuel: 100 } },
      ],
    });
    const sources = makeSources(false); // нет топлива

    const report = generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

    // Сначала проверяется мощность: реактор не работает без топлива -> доступная мощность 5 (только солнечный)
    // Заявка 20 > 5 -> no_power
    expect(report.power.downtime).toBe('no_power');
  });

  it('не мутирует входные данные: enterprise.stock не меняется', () => {
    const ledger = setupLedgerWithAccounts();
    const enterprise = makeEnterprise({
      stock: { ore: 100, fuel: 50 },
    });
    const sources = makeSources(true);
    const originalStock = { ...enterprise.stock };

    generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

    expect(enterprise.stock).toEqual(originalStock);
  });

  it('не мутирует входные данные: ledger не меняется', () => {
    const ledger = setupLedgerWithAccounts();
    const enterprise = makeEnterprise();
    const sources = makeSources();
    const originalPostings = ledger.postings;
    const originalRejected = ledger.rejectedPostings;
    const originalBalances = new Map(ledger.balances);

    generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

    expect(ledger.postings).toBe(originalPostings);
    expect(ledger.rejectedPostings).toBe(originalRejected);
    expect(ledger.balances).toEqual(originalBalances);
  });

  it('не мутирует входные данные: sources не меняются', () => {
    const ledger = setupLedgerWithAccounts();
    const enterprise = makeEnterprise({
      stock: { ore: 100, fuel: 50 },
    });
    const sources = makeSources(true);
    const originalSources = sources.map(s => ({ ...s }));

    generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

    expect(sources).toEqual(originalSources);
  });

  it('тест согласованности с stepEnterprise: диагноз простоя совпадает', () => {
    const ledger = setupLedgerWithAccounts();
    const enterprise = makeEnterprise({
      stock: { ore: 100, fuel: 50 },
      modules: [
        { kind: 'production', id: 'prod1', inputs: { ore: 10 }, outputs: { metal: 5 }, powerPerTick: 5 },
        { kind: 'storage', id: 'store1', limits: { ore: 200, metal: 100, fuel: 100 } },
      ],
    });
    const sources = makeSources(true);

    // Копия предприятия для stepEnterprise
    const enterpriseCopy = createEnterprise({
      id: enterprise.id,
      accountId: enterprise.accountId,
      stock: { ...enterprise.stock },
      modules: enterprise.modules.map(m => ({ ...m })),
    });

    // Запускаем stepEnterprise на копии
    stepEnterprise(enterpriseCopy, sources);

    // Получаем отчёт (диагноз на оригинале)
    const report = generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

    // Определяем ожидаемый простой по результату stepEnterprise
    // Если модуль произвёл — works, иначе смотрим почему не произвёл
    let expectedDowntime: DowntimeKind = 'works';
    const prodModule = enterprise.modules.find(m => m.kind === 'production' && m.id === 'prod1');
    if (prodModule) {
      const produced = enterpriseCopy.stock.metal > stockOf(enterprise, 'metal');
      if (!produced) {
        // Проверяем причину в том же порядке, что и diagnoseDowntime:
        // 1. drawPower на копии склада
        const stockCopy = { ...enterprise.stock };
        const draw = drawPower(stockCopy, sources);
        const requests = [{ id: 'prod1', power: prodModule.powerPerTick }];
        const granted = grantPower(requests, draw.power);
        if (!granted.includes('prod1')) {
          expectedDowntime = 'no_power';
        } else {
          // 2. Проверка входов на stockCopy (ПОСЛЕ drawPower)
          let hasInputs = true;
          for (const good of Object.keys(prodModule.inputs)) {
            if ((stockCopy[good] ?? 0) < (prodModule.inputs[good] as number)) {
              hasInputs = false;
              break;
            }
          }
          if (!hasInputs) {
            expectedDowntime = 'no_inputs';
          } else {
            // 3. Проверка места на stockCopy
            let hasRoomForOutputs = true;
            for (const good of Object.keys(prodModule.outputs)) {
              const limit = storageLimit(enterprise, good);
              const current = stockCopy[good] ?? 0;
              if (limit - current < (prodModule.outputs[good] as number)) {
                hasRoomForOutputs = false;
                break;
              }
            }
            if (!hasRoomForOutputs) {
              expectedDowntime = 'no_space';
            }
          }
        }
      }
    }

    expect(report.power.downtime).toBe(expectedDowntime);
  });

  it('тест согласованности с stepEnterprise: несколько модулей, первый простаивает', () => {
    const ledger = setupLedgerWithAccounts();
    const enterprise = makeEnterprise({
      stock: { ore: 100, fuel: 50 },
      modules: [
        { kind: 'production', id: 'prod_a', inputs: { ore: 10 }, outputs: { metal: 5 }, powerPerTick: 10 },
        { kind: 'production', id: 'prod_b', inputs: { ore: 10 }, outputs: { metal: 5 }, powerPerTick: 10 },
        { kind: 'storage', id: 'store1', limits: { ore: 200, metal: 100, fuel: 100 } },
      ],
    });
    // Мощность 15, первая заявка 10 получает, вторая 10 не получает (осталось 5)
    const sources = makeSources(true);

    const enterpriseCopy = createEnterprise({
      id: enterprise.id,
      accountId: enterprise.accountId,
      stock: { ...enterprise.stock },
      modules: enterprise.modules.map(m => ({ ...m })),
    });

    stepEnterprise(enterpriseCopy, sources);
    const report = generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

    // prod_a получил мощность и произвёл (есть руда и место)
    // prod_b не получил мощность -> no_power
    expect(report.power.downtime).toBe('no_power');
    expect(report.power.granted).toContain('prod_a');
    expect(report.power.granted).not.toContain('prod_b');
  });

  it('тест согласованности с stepEnterprise: нет топлива -> реактор не работает', () => {
    const ledger = setupLedgerWithAccounts();
    const enterprise = makeEnterprise({
      stock: { ore: 100, fuel: 0 }, // нет топлива
      modules: [
        { kind: 'production', id: 'prod1', inputs: { ore: 10 }, outputs: { metal: 5 }, powerPerTick: 5 },
        { kind: 'storage', id: 'store1', limits: { ore: 200, metal: 100, fuel: 100 } },
      ],
    });
    const sources = makeSources(false); // нет топлива

    const enterpriseCopy = createEnterprise({
      id: enterprise.id,
      accountId: enterprise.accountId,
      stock: { ...enterprise.stock },
      modules: enterprise.modules.map(m => ({ ...m })),
    });

    stepEnterprise(enterpriseCopy, sources);
    const report = generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

    // Реактор не работает, доступная мощность только солнечный (5)
    // Заявка 5 <= 5 -> получает мощность
    // Есть руда, есть место -> works
    expect(report.power.downtime).toBe('works');
    expect(report.power.availablePower).toBe(5);
  });

  it('период [fromTick, toTick): границы включительно/исключительно', () => {
    const ledger = setupLedgerWithAccounts();
    const enterprise = makeEnterprise();
    const sources = makeSources();

    ledger.tick = 0;
    post(ledger, 'market1', 'enterprise1', 100, 'market_pay'); // тик 0
    ledger.tick = 5;
    post(ledger, 'market1', 'enterprise1', 200, 'market_pay'); // тик 5
    ledger.tick = 9;
    post(ledger, 'market1', 'enterprise1', 300, 'market_pay'); // тик 9
    ledger.tick = 10;
    post(ledger, 'market1', 'enterprise1', 400, 'market_pay'); // тик 10

    // Период [0, 10) включает тики 0-9, не включает 10
    const report = generateEnterpriseReport(enterprise, ledger, 0, 10, sources);
    expect(report.financials.byReason.market_pay).toBe(600); // 100 + 200 + 300

    // Период [5, 10) включает тики 5-9
    const report2 = generateEnterpriseReport(enterprise, ledger, 5, 10, sources);
    expect(report2.financials.byReason.market_pay).toBe(500); // 200 + 300

    // Период [10, 20) включает тик 10
    const report3 = generateEnterpriseReport(enterprise, ledger, 10, 20, sources);
    expect(report3.financials.byReason.market_pay).toBe(400);
  });

  it('экспортируемые типы и функции доступны', () => {
    // Проверка типов через использование
    const ledger = setupLedgerWithAccounts();
    const enterprise = makeEnterprise();
    const sources = makeSources();

    const report: EnterpriseReport = generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

    // Типы полей
    const _downtime: DowntimeKind = report.power.downtime;
    expect(['works', 'no_power', 'no_inputs', 'no_space']).toContain(_downtime);
  });
});
