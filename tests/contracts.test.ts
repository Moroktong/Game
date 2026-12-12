import { describe, expect, it } from 'vitest';

import {
  balance,
  createLedger,
  openAccount,
  totalMoney,
  type Ledger,
} from '../src/core/ledger';
import {
  createEnterprise,
  stockOf,
  type Enterprise,
} from '../src/core/enterprise';
import {
  createContract,
  stepContracts,
  type Contract,
  PERPETUAL,
  DEFAULT_MAX_CONSECUTIVE_MISSES,
} from '../src/core/contracts';

/** Создаёт книгу с двумя предприятиями и деньгами. */
function createTestLedger(): Ledger {
  const ledger = createLedger();
  ledger.tick = 0;
  openAccount(ledger, { id: 'mint', name: 'Эмиссия', kind: 'mint' });
  openAccount(ledger, { id: 'acct-supplier', name: 'Поставщик', kind: 'player' }, 0);
  openAccount(ledger, { id: 'acct-buyer', name: 'Покупатель', kind: 'player' }, 10_000);
  return ledger;
}

/** Создаёт книгу с покупателем, у которого мало денег. */
function createTestLedgerLowBuyerBalance(buyerBalance: number): Ledger {
  const ledger = createLedger();
  ledger.tick = 0;
  openAccount(ledger, { id: 'mint', name: 'Эмиссия', kind: 'mint' });
  openAccount(ledger, { id: 'acct-supplier', name: 'Поставщик', kind: 'player' }, 0);
  openAccount(ledger, { id: 'acct-buyer', name: 'Покупатель', kind: 'player' }, buyerBalance);
  return ledger;
}

/** Создаёт предприятие-поставщика с товаром на складе. */
function createSupplier(stock: Record<string, number> = { ore: 100 }): Enterprise {
  return createEnterprise({
    id: 'supplier',
    accountId: 'acct-supplier',
    stock,
    modules: [
      { kind: 'storage', id: 'depot', limits: { ore: 200, metal: 200 } },
    ],
  });
}

/** Создаёт предприятие-покупателя с деньгами и местом на складе. */
function createBuyer(stock: Record<string, number> = {}): Enterprise {
  return createEnterprise({
    id: 'buyer',
    accountId: 'acct-buyer',
    stock,
    modules: [
      { kind: 'storage', id: 'depot', limits: { ore: 200, metal: 200 } },
    ],
  });
}

/** Запускает stepContracts на заданном тике. */
function runContractsAtTick(
  contracts: Contract[],
  enterprises: Map<string, Enterprise>,
  ledger: Ledger,
  tick: number,
): Contract[] {
  ledger.tick = tick;
  return stepContracts(contracts, enterprises, ledger, tick);
}

describe('createContract', () => {
  it('создаёт контракт с правильными полями', () => {
    const contract = createContract({
      from: 'supplier',
      to: 'buyer',
      good: 'ore',
      quantityPerPeriod: 10,
      pricePerUnit: 50,
      period: 5,
      paymentCount: 10,
      createdAtTick: 0,
    });

    expect(contract.from).toBe('supplier');
    expect(contract.to).toBe('buyer');
    expect(contract.good).toBe('ore');
    expect(contract.quantityPerPeriod).toBe(10);
    expect(contract.pricePerUnit).toBe(50);
    expect(contract.period).toBe(5);
    expect(contract.paymentCount).toBe(10);
    expect(contract.maxConsecutiveMisses).toBe(DEFAULT_MAX_CONSECUTIVE_MISSES);
    expect(contract.nextPaymentTick).toBe(5); // createdAtTick + period
    expect(contract.paymentsMade).toBe(0);
    expect(contract.consecutiveMisses).toBe(0);
    expect(contract.terminated).toBe(false);
  });

  it('бессрочный контракт: paymentCount = -1', () => {
    const contract = createContract({
      from: 'supplier',
      to: 'buyer',
      good: 'ore',
      quantityPerPeriod: 10,
      pricePerUnit: 50,
      period: 5,
      paymentCount: PERPETUAL,
      createdAtTick: 0,
    });

    expect(contract.paymentCount).toBe(PERPETUAL);
  });

  it('пользовательский maxConsecutiveMisses', () => {
    const contract = createContract({
      from: 'supplier',
      to: 'buyer',
      good: 'ore',
      quantityPerPeriod: 10,
      pricePerUnit: 50,
      period: 5,
      paymentCount: 10,
      maxConsecutiveMisses: 5,
      createdAtTick: 0,
    });

    expect(contract.maxConsecutiveMisses).toBe(5);
  });

  it('отвергает неположительные quantityPerPeriod, pricePerUnit, period', () => {
    const base = {
      from: 'supplier',
      to: 'buyer',
      good: 'ore',
      quantityPerPeriod: 10,
      pricePerUnit: 50,
      period: 5,
      paymentCount: 10,
      createdAtTick: 0,
    };

    expect(() => createContract({ ...base, quantityPerPeriod: 0 })).toThrow(/> 0/);
    expect(() => createContract({ ...base, quantityPerPeriod: -1 })).toThrow(/> 0/);
    expect(() => createContract({ ...base, quantityPerPeriod: 1.5 })).toThrow(/цел/);

    expect(() => createContract({ ...base, pricePerUnit: 0 })).toThrow(/> 0/);
    expect(() => createContract({ ...base, period: 0 })).toThrow(/> 0/);
  });

  it('отвергает невалидный paymentCount', () => {
    const base = {
      from: 'supplier',
      to: 'buyer',
      good: 'ore',
      quantityPerPeriod: 10,
      pricePerUnit: 50,
      period: 5,
      createdAtTick: 0,
    };

    expect(() => createContract({ ...base, paymentCount: 0 })).toThrow(/> 0 или -1/);
    expect(() => createContract({ ...base, paymentCount: -2 })).toThrow(/> 0 или -1/);
    expect(() => createContract({ ...base, paymentCount: 1.5 })).toThrow(/цел/);
  });

  it('отвергает невалидный createdAtTick', () => {
    const base = {
      from: 'supplier',
      to: 'buyer',
      good: 'ore',
      quantityPerPeriod: 10,
      pricePerUnit: 50,
      period: 5,
      paymentCount: 10,
    };

    expect(() => createContract({ ...base, createdAtTick: -1 })).toThrow(/>= 0/);
    expect(() => createContract({ ...base, createdAtTick: 1.5 })).toThrow(/цел/);
  });
});

describe('stepContracts: платёж и поставка по расписанию', () => {
  it('на тике платежа: списывает деньги у покупателя, товар у поставщика, кладёт на склад покупателю', () => {
    const ledger = createTestLedger();
    const supplier = createSupplier({ ore: 100 });
    const buyer = createBuyer();
    const enterprises = new Map([
      ['supplier', supplier],
      ['buyer', buyer],
    ]);

    const contract = createContract({
      from: 'supplier',
      to: 'buyer',
      good: 'ore',
      quantityPerPeriod: 10,
      pricePerUnit: 50, // 50 сотых = 0.50 кр за единицу
      period: 5,
      paymentCount: 3,
      createdAtTick: 0,
    });
    const contracts = [contract];

    // Тик 4 — платёж ещё не наступил.
    runContractsAtTick(contracts, enterprises, ledger, 4);
    expect(stockOf(supplier, 'ore')).toBe(100);
    expect(stockOf(buyer, 'ore')).toBe(0);
    expect(balance(ledger, 'acct-buyer')).toBe(10_000);
    expect(balance(ledger, 'acct-supplier')).toBe(0);
    expect(contract.paymentsMade).toBe(0);
    expect(contract.nextPaymentTick).toBe(5);

    // Тик 5 — первый платёж.
    runContractsAtTick(contracts, enterprises, ledger, 5);
    expect(stockOf(supplier, 'ore')).toBe(90);
    expect(stockOf(buyer, 'ore')).toBe(10);
    expect(balance(ledger, 'acct-buyer')).toBe(10_000 - 10 * 50); // 9500
    expect(balance(ledger, 'acct-supplier')).toBe(10 * 50); // 500
    expect(contract.paymentsMade).toBe(1);
    expect(contract.consecutiveMisses).toBe(0);
    expect(contract.nextPaymentTick).toBe(10);

    // Тик 10 — второй платёж.
    runContractsAtTick(contracts, enterprises, ledger, 10);
    expect(stockOf(supplier, 'ore')).toBe(80);
    expect(stockOf(buyer, 'ore')).toBe(20);
    expect(balance(ledger, 'acct-buyer')).toBe(10_000 - 20 * 50); // 9000
    expect(balance(ledger, 'acct-supplier')).toBe(20 * 50); // 1000
    expect(contract.paymentsMade).toBe(2);
    expect(contract.nextPaymentTick).toBe(15);

    // Тик 15 — третий (последний) платёж.
    runContractsAtTick(contracts, enterprises, ledger, 15);
    expect(contract.paymentsMade).toBe(3);
    expect(contract.terminated).toBe(true);
  });

  it('бессрочный контракт продолжается после всех тиков', () => {
    const ledger = createTestLedger();
    const supplier = createSupplier({ ore: 1000 });
    const buyer = createBuyer();
    const enterprises = new Map([
      ['supplier', supplier],
      ['buyer', buyer],
    ]);

    const contract = createContract({
      from: 'supplier',
      to: 'buyer',
      good: 'ore',
      quantityPerPeriod: 10,
      pricePerUnit: 50,
      period: 5,
      paymentCount: PERPETUAL,
      createdAtTick: 0,
    });
    const contracts = [contract];

    for (let tick = 5; tick <= 25; tick += 5) {
      runContractsAtTick(contracts, enterprises, ledger, tick);
      expect(contract.terminated).toBe(false);
      expect(contract.paymentsMade).toBe(tick / 5);
    }
  });

  it('проводка имеет причину contract_pay', () => {
    const ledger = createTestLedger();
    const supplier = createSupplier({ ore: 100 });
    const buyer = createBuyer();
    const enterprises = new Map([
      ['supplier', supplier],
      ['buyer', buyer],
    ]);

    const contract = createContract({
      from: 'supplier',
      to: 'buyer',
      good: 'ore',
      quantityPerPeriod: 10,
      pricePerUnit: 50,
      period: 5,
      paymentCount: 1,
      createdAtTick: 0,
    });
    const contracts = [contract];

    runContractsAtTick(contracts, enterprises, ledger, 5);

    // Проверяем, что проводка прошла с правильной причиной.
    // В ledger.byReason['contract_pay'] должен быть 1.
    expect(ledger.byReason.contract_pay).toBe(1);
  });
});

describe('stepContracts: нехватка денег у покупателя', () => {
  it('пропускает период, счётчик пропусков +1, деньги и товар не меняются', () => {
    // Создаём книгу с малым балансом покупателя.
    const ledger = createTestLedgerLowBuyerBalance(100); // 1.00 кр

    const supplier = createSupplier({ ore: 100 });
    const buyer = createBuyer();
    const enterprises = new Map([
      ['supplier', supplier],
      ['buyer', buyer],
    ]);

    const contract = createContract({
      from: 'supplier',
      to: 'buyer',
      good: 'ore',
      quantityPerPeriod: 10,
      pricePerUnit: 50, // 500 сотых = 5.00 кр — больше, чем у покупателя
      period: 5,
      paymentCount: 3,
      createdAtTick: 0,
    });
    const contracts = [contract];

    runContractsAtTick(contracts, enterprises, ledger, 5);

    // Ничего не изменилось.
    expect(stockOf(supplier, 'ore')).toBe(100);
    expect(stockOf(buyer, 'ore')).toBe(0);
    expect(balance(ledger, 'acct-buyer')).toBe(100);
    expect(balance(ledger, 'acct-supplier')).toBe(0);
    expect(contract.paymentsMade).toBe(0);
    expect(contract.consecutiveMisses).toBe(1);
    expect(contract.terminated).toBe(false);
    expect(contract.nextPaymentTick).toBe(10);
  });
});

describe('stepContracts: нехватка товара у поставщика', () => {
  it('пропускает период, счётчик пропусков +1', () => {
    const ledger = createTestLedger();
    const supplier = createSupplier({ ore: 5 }); // меньше, чем quantityPerPeriod=10
    const buyer = createBuyer();
    const enterprises = new Map([
      ['supplier', supplier],
      ['buyer', buyer],
    ]);

    const contract = createContract({
      from: 'supplier',
      to: 'buyer',
      good: 'ore',
      quantityPerPeriod: 10,
      pricePerUnit: 50,
      period: 5,
      paymentCount: 3,
      createdAtTick: 0,
    });
    const contracts = [contract];

    runContractsAtTick(contracts, enterprises, ledger, 5);

    expect(stockOf(supplier, 'ore')).toBe(5);
    expect(stockOf(buyer, 'ore')).toBe(0);
    expect(balance(ledger, 'acct-buyer')).toBe(10_000);
    expect(balance(ledger, 'acct-supplier')).toBe(0);
    expect(contract.consecutiveMisses).toBe(1);
    expect(contract.terminated).toBe(false);
  });
});

describe('stepContracts: нехватка места на складе покупателя', () => {
  it('пропускает период, счётчик пропусков +1', () => {
    const ledger = createTestLedger();
    const supplier = createSupplier({ ore: 100 });
    // У покупателя лимит 5, а нужно 10.
    const buyer = createEnterprise({
      id: 'buyer',
      accountId: 'acct-buyer',
      stock: {},
      modules: [
        { kind: 'storage', id: 'depot', limits: { ore: 5 } },
      ],
    });
    const enterprises = new Map([
      ['supplier', supplier],
      ['buyer', buyer],
    ]);

    const contract = createContract({
      from: 'supplier',
      to: 'buyer',
      good: 'ore',
      quantityPerPeriod: 10,
      pricePerUnit: 50,
      period: 5,
      paymentCount: 3,
      createdAtTick: 0,
    });
    const contracts = [contract];

    runContractsAtTick(contracts, enterprises, ledger, 5);

    expect(stockOf(supplier, 'ore')).toBe(100);
    expect(stockOf(buyer, 'ore')).toBe(0);
    expect(balance(ledger, 'acct-buyer')).toBe(10_000);
    expect(balance(ledger, 'acct-supplier')).toBe(0);
    expect(contract.consecutiveMisses).toBe(1);
    expect(contract.terminated).toBe(false);
  });

  it('товар без модуля склада — лимита нет, поставка проходит', () => {
    const ledger = createTestLedger();
    const supplier = createSupplier({ ore: 100 });
    // У покупателя нет модуля склада для ore — лимит бесконечный.
    const buyer = createEnterprise({
      id: 'buyer',
      accountId: 'acct-buyer',
      stock: {},
      modules: [
        { kind: 'storage', id: 'depot', limits: { metal: 50 } },
      ],
    });
    const enterprises = new Map([
      ['supplier', supplier],
      ['buyer', buyer],
    ]);

    const contract = createContract({
      from: 'supplier',
      to: 'buyer',
      good: 'ore',
      quantityPerPeriod: 10,
      pricePerUnit: 50,
      period: 5,
      paymentCount: 1,
      createdAtTick: 0,
    });
    const contracts = [contract];

    runContractsAtTick(contracts, enterprises, ledger, 5);

    expect(stockOf(buyer, 'ore')).toBe(10);
    expect(contract.paymentsMade).toBe(1);
  });
});

describe('stepContracts: счётчик просрочки и расторжение после K пропусков', () => {
  it('по умолчанию K=3: после 3 подряд пропусков контракт расторгается', () => {
    const ledger = createTestLedger();
    const supplier = createSupplier({ ore: 5 }); // всегда не хватает товара
    const buyer = createBuyer();
    const enterprises = new Map([
      ['supplier', supplier],
      ['buyer', buyer],
    ]);

    const contract = createContract({
      from: 'supplier',
      to: 'buyer',
      good: 'ore',
      quantityPerPeriod: 10,
      pricePerUnit: 50,
      period: 5,
      paymentCount: 10,
      createdAtTick: 0,
    });
    const contracts = [contract];

    // Тик 5 — пропуск 1
    runContractsAtTick(contracts, enterprises, ledger, 5);
    expect(contract.consecutiveMisses).toBe(1);
    expect(contract.terminated).toBe(false);

    // Тик 10 — пропуск 2
    runContractsAtTick(contracts, enterprises, ledger, 10);
    expect(contract.consecutiveMisses).toBe(2);
    expect(contract.terminated).toBe(false);

    // Тик 15 — пропуск 3 → расторжение
    runContractsAtTick(contracts, enterprises, ledger, 15);
    expect(contract.consecutiveMisses).toBe(3);
    expect(contract.terminated).toBe(true);

    // Тик 20 — контракт уже расторгнут, ничего не происходит
    runContractsAtTick(contracts, enterprises, ledger, 20);
    expect(contract.terminated).toBe(true);
    expect(contract.consecutiveMisses).toBe(3);
  });

  it('пользовательский K: maxConsecutiveMisses=2 расторгает после 2 пропусков', () => {
    const ledger = createTestLedger();
    const supplier = createSupplier({ ore: 5 });
    const buyer = createBuyer();
    const enterprises = new Map([
      ['supplier', supplier],
      ['buyer', buyer],
    ]);

    const contract = createContract({
      from: 'supplier',
      to: 'buyer',
      good: 'ore',
      quantityPerPeriod: 10,
      pricePerUnit: 50,
      period: 5,
      paymentCount: 10,
      maxConsecutiveMisses: 2,
      createdAtTick: 0,
    });
    const contracts = [contract];

    runContractsAtTick(contracts, enterprises, ledger, 5);
    expect(contract.consecutiveMisses).toBe(1);
    expect(contract.terminated).toBe(false);

    runContractsAtTick(contracts, enterprises, ledger, 10);
    expect(contract.consecutiveMisses).toBe(2);
    expect(contract.terminated).toBe(true);
  });

  it('успешный платёж сбрасывает счётчик пропусков', () => {
    const ledger = createTestLedger();
    const supplier = createSupplier({ ore: 100 });
    const buyer = createBuyer();
    const enterprises = new Map([
      ['supplier', supplier],
      ['buyer', buyer],
    ]);

    const contract = createContract({
      from: 'supplier',
      to: 'buyer',
      good: 'ore',
      quantityPerPeriod: 10,
      pricePerUnit: 50,
      period: 5,
      paymentCount: 10,
      createdAtTick: 0,
    });
    const contracts = [contract];

    // Тик 5 — не хватает товара (поставим 5 вместо 10)
    supplier.stock.ore = 5;
    runContractsAtTick(contracts, enterprises, ledger, 5);
    expect(contract.consecutiveMisses).toBe(1);

    // Тик 10 — товар есть
    supplier.stock.ore = 100;
    runContractsAtTick(contracts, enterprises, ledger, 10);
    expect(contract.consecutiveMisses).toBe(0);
    expect(contract.paymentsMade).toBe(1);

    // Тик 15 — снова не хватает
    supplier.stock.ore = 5;
    runContractsAtTick(contracts, enterprises, ledger, 15);
    expect(contract.consecutiveMisses).toBe(1);
  });
});

describe('stepContracts: детерминизм', () => {
  it('два одинаковых прогона дают одинаковое состояние', () => {
    function runScenario() {
      const ledger = createTestLedger();
      const supplier = createSupplier({ ore: 1000 });
      const buyer = createBuyer();
      const enterprises = new Map([
        ['supplier', supplier],
        ['buyer', buyer],
      ]);

      const contract = createContract({
        from: 'supplier',
        to: 'buyer',
        good: 'ore',
        quantityPerPeriod: 10,
        pricePerUnit: 50,
        period: 5,
        paymentCount: PERPETUAL,
        createdAtTick: 0,
      });
      const contracts = [contract];

      for (let tick = 5; tick <= 50; tick += 5) {
        runContractsAtTick(contracts, enterprises, ledger, tick);
      }

      return {
        supplierStock: { ...supplier.stock },
        buyerStock: { ...buyer.stock },
        buyerBalance: balance(ledger, 'acct-buyer'),
        supplierBalance: balance(ledger, 'acct-supplier'),
        paymentsMade: contract.paymentsMade,
        terminated: contract.terminated,
      };
    }

    const first = runScenario();
    const second = runScenario();

    expect(first).toEqual(second);
  });

  it('порядок контрактов не влияет на результат: сортировка по from/to/good', () => {
    const ledger = createTestLedger();
    const supplier1 = createSupplier({ ore: 100 });
    const supplier2 = createEnterprise({
      id: 'supplier2',
      accountId: 'acct-supplier2',
      stock: { ore: 100 },
      modules: [
        { kind: 'storage', id: 'depot', limits: { ore: 200, metal: 200 } },
      ],
    });
    openAccount(ledger, { id: 'acct-supplier2', name: 'Поставщик2', kind: 'player' }, 0);

    const buyer = createBuyer();
    const enterprises = new Map([
      ['supplier', supplier1],
      ['supplier2', supplier2],
      ['buyer', buyer],
    ]);

    // Два контракта: supplier2→buyer и supplier→buyer
    // В массиве в обратном алфавитном порядке.
    const contract2 = createContract({
      from: 'supplier2',
      to: 'buyer',
      good: 'ore',
      quantityPerPeriod: 10,
      pricePerUnit: 50,
      period: 5,
      paymentCount: 1,
      createdAtTick: 0,
    });
    const contract1 = createContract({
      from: 'supplier',
      to: 'buyer',
      good: 'ore',
      quantityPerPeriod: 10,
      pricePerUnit: 50,
      period: 5,
      paymentCount: 1,
      createdAtTick: 0,
    });
    const contracts = [contract2, contract1]; // намеренно перепутанный порядок

    runContractsAtTick(contracts, enterprises, ledger, 5);

    // Оба должны исполниться, порядок не важен для результата.
    expect(contract1.paymentsMade).toBe(1);
    expect(contract2.paymentsMade).toBe(1);
    expect(stockOf(buyer, 'ore')).toBe(20);
  });
});

describe('stepContracts: сумма балансов не меняется (инвариант книги)', () => {
  it('после серии платежей сумма балансов всех счетов равна 0', () => {
    const ledger = createTestLedger();
    const supplier = createSupplier({ ore: 1000 });
    const buyer = createBuyer();
    const enterprises = new Map([
      ['supplier', supplier],
      ['buyer', buyer],
    ]);

    const contract = createContract({
      from: 'supplier',
      to: 'buyer',
      good: 'ore',
      quantityPerPeriod: 10,
      pricePerUnit: 50,
      period: 5,
      paymentCount: PERPETUAL,
      createdAtTick: 0,
    });
    const contracts = [contract];

    expect(totalMoney(ledger)).toBe(0);

    for (let tick = 5; tick <= 100; tick += 5) {
      runContractsAtTick(contracts, enterprises, ledger, tick);
      expect(totalMoney(ledger)).toBe(0);
    }
  });

  it('пропуски не меняют сумму балансов', () => {
    const ledger = createTestLedger();
    const supplier = createSupplier({ ore: 5 }); // всегда не хватает
    const buyer = createBuyer();
    const enterprises = new Map([
      ['supplier', supplier],
      ['buyer', buyer],
    ]);

    const contract = createContract({
      from: 'supplier',
      to: 'buyer',
      good: 'ore',
      quantityPerPeriod: 10,
      pricePerUnit: 50,
      period: 5,
      paymentCount: 10,
      createdAtTick: 0,
    });
    const contracts = [contract];

    expect(totalMoney(ledger)).toBe(0);

    for (let tick = 5; tick <= 20; tick += 5) {
      runContractsAtTick(contracts, enterprises, ledger, tick);
      expect(totalMoney(ledger)).toBe(0);
    }
  });
});

describe('stepContracts: граничные случаи', () => {
  it('контракт с paymentCount=1 завершается после одного платежа', () => {
    const ledger = createTestLedger();
    const supplier = createSupplier({ ore: 100 });
    const buyer = createBuyer();
    const enterprises = new Map([
      ['supplier', supplier],
      ['buyer', buyer],
    ]);

    const contract = createContract({
      from: 'supplier',
      to: 'buyer',
      good: 'ore',
      quantityPerPeriod: 10,
      pricePerUnit: 50,
      period: 5,
      paymentCount: 1,
      createdAtTick: 0,
    });
    const contracts = [contract];

    runContractsAtTick(contracts, enterprises, ledger, 5);
    expect(contract.paymentsMade).toBe(1);
    expect(contract.terminated).toBe(true);

    // Следующий тик — контракт уже завершён
    runContractsAtTick(contracts, enterprises, ledger, 10);
    expect(contract.paymentsMade).toBe(1);
  });

  it('контракт не исполняется до тика платежа', () => {
    const ledger = createTestLedger();
    const supplier = createSupplier({ ore: 100 });
    const buyer = createBuyer();
    const enterprises = new Map([
      ['supplier', supplier],
      ['buyer', buyer],
    ]);

    const contract = createContract({
      from: 'supplier',
      to: 'buyer',
      good: 'ore',
      quantityPerPeriod: 10,
      pricePerUnit: 50,
      period: 10,
      paymentCount: 3,
      createdAtTick: 0,
    });
    const contracts = [contract];

    // Тик 9 — ещё рано
    runContractsAtTick(contracts, enterprises, ledger, 9);
    expect(contract.paymentsMade).toBe(0);
    expect(contract.nextPaymentTick).toBe(10);

    // Тик 10 — платёж
    runContractsAtTick(contracts, enterprises, ledger, 10);
    expect(contract.paymentsMade).toBe(1);
    expect(contract.nextPaymentTick).toBe(20);
  });

  it('несуществующие предприятия: контракт пропускает период', () => {
    const ledger = createTestLedger();
    const supplier = createSupplier({ ore: 100 });
    const buyer = createBuyer();
    const enterprises = new Map([
      ['supplier', supplier],
      ['buyer', buyer],
    ]);

    const contract = createContract({
      from: 'supplier',
      to: 'nonexistent',
      good: 'ore',
      quantityPerPeriod: 10,
      pricePerUnit: 50,
      period: 5,
      paymentCount: 3,
      createdAtTick: 0,
    });
    const contracts = [contract];

    runContractsAtTick(contracts, enterprises, ledger, 5);
    expect(contract.consecutiveMisses).toBe(1);
    expect(contract.terminated).toBe(false);
  });

  it('несколько контрактов одновременно: каждый исполняется независимо', () => {
    const ledger = createTestLedger();
    const supplier = createSupplier({ ore: 1000, metal: 1000 });
    const buyer = createBuyer();
    const enterprises = new Map([
      ['supplier', supplier],
      ['buyer', buyer],
    ]);

    const contract1 = createContract({
      from: 'supplier',
      to: 'buyer',
      good: 'ore',
      quantityPerPeriod: 10,
      pricePerUnit: 50,
      period: 5,
      paymentCount: 2,
      createdAtTick: 0,
    });
    const contract2 = createContract({
      from: 'supplier',
      to: 'buyer',
      good: 'metal',
      quantityPerPeriod: 5,
      pricePerUnit: 100,
      period: 5,
      paymentCount: 2,
      createdAtTick: 0,
    });
    const contracts = [contract1, contract2];

    runContractsAtTick(contracts, enterprises, ledger, 5);

    expect(stockOf(supplier, 'ore')).toBe(990);
    expect(stockOf(supplier, 'metal')).toBe(995);
    expect(stockOf(buyer, 'ore')).toBe(10);
    expect(stockOf(buyer, 'metal')).toBe(5);
    expect(balance(ledger, 'acct-buyer')).toBe(10_000 - 10 * 50 - 5 * 100);
    expect(balance(ledger, 'acct-supplier')).toBe(10 * 50 + 5 * 100);
  });
});
