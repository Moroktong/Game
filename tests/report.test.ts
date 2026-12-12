import { describe, expect, it } from 'vitest';

import {
  createEnterprise,
  stepEnterprise,
  stockOf,
  type Enterprise,
} from '../src/core/enterprise';
import { drawPower, grantPower, type EnergySource } from '../src/core/energy';
import { createLedger, openAccount, post, type Ledger } from '../src/core/ledger';
import {
  generateEnterpriseReport,
  type EnterpriseReport,
  type DowntimeReason,
} from '../src/core/report';

/** Солнечный источник: мощность без расхода товара. */
function solar(id: string, power: number): EnergySource {
  return { kind: 'solar' as const, id, power };
}

/** Реактор: мощность в обмен на единицу топлива за тик. */
function reactor(id: string, power: number): EnergySource {
  return { kind: 'reactor' as const, id, power };
}

/** Цех: 2 руды + 1 лёд -> 1 металл, мощность задаётся снаружи. */
function workshop(id: string, powerPerTick: number) {
  return {
    kind: 'production' as const,
    id,
    inputs: { ore: 2, ice: 1 },
    outputs: { metal: 1 },
    powerPerTick,
  };
}

function storage(id: string, limits: Record<string, number>) {
  return { kind: 'storage' as const, id, limits };
}

function createTestLedger(): Ledger {
  const ledger = createLedger();
  openAccount(ledger, { id: 'mint', name: 'Эмиссия', kind: 'mint' });
  openAccount(ledger, { id: 'acct-yard', name: 'Счёт предприятия', kind: 'player' }, 10_000);
  openAccount(ledger, { id: 'market-1', name: 'Рынок 1', kind: 'market' }, 5_000);
  openAccount(ledger, { id: 'contractor', name: 'Подрядчик', kind: 'player' }, 5_000);
  return ledger;
}

describe('generateEnterpriseReport', () => {
  it('предприятие с простоем: нет мощности', () => {
    const enterprise = createEnterprise({
      id: 'yard',
      accountId: 'acct-yard',
      stock: { ore: 10, ice: 10 },
      modules: [workshop('shop', 5)],
    });

    const ledger = createTestLedger();
    // Нет источников энергии — нет мощности
    const report = generateEnterpriseReport(enterprise, ledger, 0, 10, []);

    expect(report.downtime).toBe('no_power');
    expect(report.enterpriseId).toBe('yard');
    expect(report.fromTick).toBe(0);
    expect(report.toTick).toBe(10);
    expect(report.accountBalance).toBe(10_000);
    expect(report.profit).toBe(0);
    expect(report.income.amount).toBe(0);
    expect(report.expenses.amount).toBe(0);
  });

  it('предприятие с простоем: нет входов', () => {
    const enterprise = createEnterprise({
      id: 'yard',
      accountId: 'acct-yard',
      stock: { ore: 0, ice: 10 }, // нет руды
      modules: [workshop('shop', 5)],
    });

    const ledger = createTestLedger();
    const report = generateEnterpriseReport(enterprise, ledger, 0, 10, [solar('sun', 5)]);

    expect(report.downtime).toBe('no_inputs');
  });

  it('предприятие с простоем: нет места на складе', () => {
    const enterprise = createEnterprise({
      id: 'yard',
      accountId: 'acct-yard',
      stock: { ore: 10, ice: 10, metal: 5 }, // склад полон (лимит 5)
      modules: [workshop('shop', 5), storage('depot', { metal: 5 })],
    });

    const ledger = createTestLedger();
    const report = generateEnterpriseReport(enterprise, ledger, 0, 10, [solar('sun', 5)]);

    expect(report.downtime).toBe('no_space');
  });

  it('предприятие без простоя: работает', () => {
    const enterprise = createEnterprise({
      id: 'yard',
      accountId: 'acct-yard',
      stock: { ore: 10, ice: 10 },
      modules: [workshop('shop', 5)],
    });

    const ledger = createTestLedger();
    const report = generateEnterpriseReport(enterprise, ledger, 0, 10, [solar('sun', 5)]);

    expect(report.downtime).toBe('works');
  });

  it('пустой склад: товары без модулей склада имеют лимит Infinity', () => {
    const enterprise = createEnterprise({
      id: 'yard',
      accountId: 'acct-yard',
      stock: { ore: 100, ice: 50 },
      modules: [workshop('shop', 5)], // нет модуля склада
    });

    const ledger = createTestLedger();
    const report = generateEnterpriseReport(enterprise, ledger, 0, 10, [solar('sun', 5)]);

    expect(report.stock.quantities.ore).toBe(100);
    expect(report.stock.quantities.ice).toBe(50);
    expect(report.stock.limits.ore).toBe(Number.POSITIVE_INFINITY);
    expect(report.stock.limits.ice).toBe(Number.POSITIVE_INFINITY);
    // metal есть в лимитах (0), так как он есть в outputs модуля
    expect(report.stock.quantities.metal).toBe(0);
    expect(report.stock.limits.metal).toBe(Number.POSITIVE_INFINITY);
  });

  it('период по проводкам: доходы и расходы за [fromTick, toTick)', () => {
    const enterprise = createEnterprise({
      id: 'yard',
      accountId: 'acct-yard',
      stock: { ore: 10, ice: 10 },
      modules: [workshop('shop', 5)],
    });

    const ledger = createTestLedger();
    ledger.tick = 5;
    // Проводки на разных тиках
    post(ledger, 'market-1', 'acct-yard', 1_000, 'market_pay'); // tick 5
    ledger.tick = 6;
    post(ledger, 'acct-yard', 'contractor', 500, 'contract_pay'); // tick 6
    ledger.tick = 7;
    post(ledger, 'market-1', 'acct-yard', 2_000, 'trade_sell'); // tick 7

    // Период [5, 7) — включает tick 5 и 6, не включает 7
    const report = generateEnterpriseReport(enterprise, ledger, 5, 7, [solar('sun', 5)]);

    expect(report.income.byReason.market_pay).toBe(1_000);
    expect(report.expenses.byReason.contract_pay).toBe(500);
    expect(report.income.byReason.trade_sell).toBe(0); // tick 7 не входит
    expect(report.profit).toBe(1_000 - 500);
  });

  it('отчёт не меняет входные данные (enterprise, ledger, sources)', () => {
    const enterprise = createEnterprise({
      id: 'yard',
      accountId: 'acct-yard',
      stock: { ore: 10, ice: 10, fuel: 5 },
      modules: [workshop('shop', 5)],
    });
    const enterpriseStockBefore = { ...enterprise.stock };
    const enterpriseModulesBefore = enterprise.modules.map((m) => ({ ...m }));

    const ledger = createTestLedger();
    const ledgerBalancesBefore = new Map(ledger.balances);
    const ledgerPostingsBefore = ledger.postings;
    const ledgerRejectedBefore = ledger.rejectedPostings;

    const sources: EnergySource[] = [reactor('r1', 5)];
    const sourcesBefore = sources.map((s) => ({ ...s }));

    generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

    // enterprise не мутировал
    expect(enterprise.stock).toEqual(enterpriseStockBefore);
    expect(enterprise.modules).toEqual(enterpriseModulesBefore);
    // ledger не мутировал
    expect(new Map(ledger.balances)).toEqual(ledgerBalancesBefore);
    expect(ledger.postings).toBe(ledgerPostingsBefore);
    expect(ledger.rejectedPostings).toBe(ledgerRejectedBefore);
    // sources не мутировал (drawPower мутирует stock, но не sources)
    expect(sources).toEqual(sourcesBefore);
  });

  it('тест согласованности с stepEnterprise: диагноз простоя совпадает', () => {
    // Фикстура: предприятие с реактором и солнечным источником
    const enterprise = createEnterprise({
      id: 'yard',
      accountId: 'acct-yard',
      stock: { ore: 10, ice: 10, fuel: 2 },
      modules: [
        workshop('shop-a', 3),
        workshop('shop-b', 4),
        storage('depot', { metal: 100 }),
      ],
    });

    const sources: EnergySource[] = [reactor('r1', 3), solar('sun', 2)]; // всего 5 мощности

    // Запускаем stepEnterprise на копии предприятия
    const enterpriseCopy = createEnterprise({
      id: enterprise.id,
      accountId: enterprise.accountId,
      stock: { ...enterprise.stock },
      modules: enterprise.modules.map((m) => ({ ...m })),
    });
    stepEnterprise(enterpriseCopy, sources);

    // Определяем, простаивало ли предприятие в stepEnterprise
    // stepEnterprise работает, если хотя бы один модуль произвёл партию
    // Проверяем по изменению склада: если metal увеличился — работал
    const workedInStep = stockOf(enterpriseCopy, 'metal') > stockOf(enterprise, 'metal');

    // Отчёт должен дать тот же диагноз
    const ledger = createTestLedger();
    const report = generateEnterpriseReport(enterprise, ledger, 0, 1, sources);

    if (workedInStep) {
      expect(report.downtime).toBe('works');
    } else {
      // stepEnterprise мог простаивать по разным причинам
      // Проверяем, что отчёт даёт одну из причин простоя (не works)
      expect(report.downtime).not.toBe('works');
      expect(['no_power', 'no_inputs', 'no_space']).toContain(report.downtime);
    }
  });

  it('причины market_pay, contract_pay, energy_pay выделены отдельно, остальные в «прочие»', () => {
    const enterprise = createEnterprise({
      id: 'yard',
      accountId: 'acct-yard',
      stock: { ore: 10, ice: 10 },
      modules: [workshop('shop', 5)],
    });

    const ledger = createTestLedger();
    ledger.tick = 1;
    post(ledger, 'market-1', 'acct-yard', 1_000, 'market_pay');
    post(ledger, 'contractor', 'acct-yard', 500, 'contract_pay');
    post(ledger, 'market-1', 'acct-yard', 200, 'energy_pay');
    post(ledger, 'market-1', 'acct-yard', 300, 'trade_sell'); // в «прочие»
    post(ledger, 'acct-yard', 'market-1', 400, 'trade_buy'); // расход в «прочие»

    const report = generateEnterpriseReport(enterprise, ledger, 0, 10, [solar('sun', 5)]);

    // Доходы
    expect(report.income.byReason.market_pay).toBe(1_000);
    expect(report.income.byReason.contract_pay).toBe(500);
    expect(report.income.byReason.energy_pay).toBe(200);
    expect(report.income.byReason['прочие']).toBe(300); // trade_sell
    expect(report.income.amount).toBe(1_000 + 500 + 200); // только отдельные причины

    // Расходы
    expect(report.expenses.byReason.trade_buy).toBe(0); // не в отдельных
    expect(report.expenses.byReason['прочие']).toBe(400); // trade_buy в «прочие"
    expect(report.expenses.amount).toBe(0); // нет отдельных причин расхода
  });

  it('предприятие без производственных модулей: downtime = undefined', () => {
    const enterprise = createEnterprise({
      id: 'yard',
      accountId: 'acct-yard',
      stock: { ore: 100 },
      modules: [storage('depot', { ore: 200 })], // только склад
    });

    const ledger = createTestLedger();
    const report = generateEnterpriseReport(enterprise, ledger, 0, 10, []);

    expect(report.downtime).toBeUndefined();
  });

  it('снимок мощности: available, requested, granted, fuelUsed', () => {
    const enterprise = createEnterprise({
      id: 'yard',
      accountId: 'acct-yard',
      stock: { ore: 10, ice: 10, fuel: 3 },
      modules: [workshop('shop-a', 3), workshop('shop-b', 4)],
    });

    const ledger = createTestLedger();
    const sources: EnergySource[] = [reactor('r1', 3), solar('sun', 2)]; // 5 мощности, 1 топливо
    const report = generateEnterpriseReport(enterprise, ledger, 0, 10, sources);

    expect(report.power.available).toBe(5);
    expect(report.power.requested).toBe(7); // 3 + 4
    expect(report.power.granted).toEqual(['shop-a']); // только shop-a помещается (3 <= 5)
    expect(report.power.fuelUsed).toBe(1);
  });
});
