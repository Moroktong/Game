import { describe, expect, it } from 'vitest';

import {
  createEnterprise,
  stepEnterprise,
  stockOf,
  storageLimit,
  type Enterprise,
} from '../src/core/enterprise';
import { drawPower, grantPower, type EnergySource } from '../src/core/energy';

/** Солнечный источник: мощность без расхода товара. */
function solar(id: string, power: number) {
  return { kind: 'solar' as const, id, power };
}

/** Реактор: мощность в обмен на единицу топлива за тик. */
function reactor(id: string, power: number) {
  return { kind: 'reactor' as const, id, power };
}

/** Цех: 2 руды + 1 льда -> 1 выход, мощность цеха задаётся снаружи. */
function workshop(id: string, powerPerTick: number, output = 'metal') {
  return {
    kind: 'production' as const,
    id,
    inputs: { ore: 2, ice: 1 },
    outputs: { [output]: 1 },
    powerPerTick,
  };
}

function runTicks(
  enterprise: Enterprise,
  sources: readonly EnergySource[],
  ticks: number,
): Enterprise {
  let current = enterprise;
  for (let index = 0; index < ticks; index += 1) {
    current = stepEnterprise(current, sources);
  }
  return current;
}

describe('производство', () => {
  it('съедает входы и кладёт выходы на склад', () => {
    const enterprise = createEnterprise({
      id: 'yard',
      accountId: 'acct-yard',
      stock: { ore: 10, ice: 10 },
      modules: [workshop('shop', 5)],
    });

    stepEnterprise(enterprise, [solar('sun', 5)]);

    expect(stockOf(enterprise, 'ore')).toBe(8);
    expect(stockOf(enterprise, 'ice')).toBe(9);
    expect(stockOf(enterprise, 'metal')).toBe(1);
  });

  it('без входов модуль простаивает и ничего не списывает', () => {
    const enterprise = createEnterprise({
      id: 'yard',
      accountId: 'acct-yard',
      stock: { ore: 1, ice: 10 },
      modules: [workshop('shop', 5)],
    });

    stepEnterprise(enterprise, [solar('sun', 5)]);

    expect(stockOf(enterprise, 'ore')).toBe(1);
    expect(stockOf(enterprise, 'ice')).toBe(10);
    expect(stockOf(enterprise, 'metal')).toBe(0);
  });
});

describe('нехватка мощности', () => {
  it('работает модуль с меньшим id, остальные простаивают', () => {
    const enterprise = createEnterprise({
      id: 'yard',
      accountId: 'acct-yard',
      stock: { ore: 20, ice: 20 },
      // Выходы разные, чтобы порядок раздачи было видно по складу.
      modules: [workshop('shop-b', 4, 'parts'), workshop('shop-a', 4, 'metal')],
    });

    stepEnterprise(enterprise, [solar('sun', 4)]);

    // Мощности хватило только на shop-a: 2 руды и 1 лёд ушли, металл один,
    // деталей нет.
    expect(stockOf(enterprise, 'ore')).toBe(18);
    expect(stockOf(enterprise, 'ice')).toBe(19);
    expect(stockOf(enterprise, 'metal')).toBe(1);
    expect(stockOf(enterprise, 'parts')).toBe(0);
  });

  it('заявка, которая не помещается целиком, и следующие за ней стоят', () => {
    // Заявки поданы не по порядку: раздача обязана идти по возрастанию id.
    const granted = grantPower(
      [
        { id: 'b', power: 5 },
        { id: 'c', power: 1 },
        { id: 'a', power: 3 },
      ],
      4,
    );

    expect(granted).toEqual(['a']);
  });

  it('мощность достаётся модулю без входов и следующему не переходит', () => {
    // shop-a забирает всю мощность, но руды ему не хватает. Мощность
    // пропадает: shop-b с исправными входами простаивает.
    const enterprise = createEnterprise({
      id: 'yard',
      accountId: 'acct-yard',
      stock: { ore: 2, ice: 20 },
      modules: [
        {
          kind: 'production',
          id: 'shop-a',
          inputs: { ore: 5 },
          outputs: { metal: 1 },
          powerPerTick: 4,
        },
        workshop('shop-b', 4, 'parts'),
      ],
    });

    stepEnterprise(enterprise, [solar('sun', 4)]);

    expect(stockOf(enterprise, 'ore')).toBe(2);
    expect(stockOf(enterprise, 'ice')).toBe(20);
    expect(stockOf(enterprise, 'metal')).toBe(0);
    expect(stockOf(enterprise, 'parts')).toBe(0);
  });

  it('мощности нет — не работает ни один модуль', () => {
    const enterprise = createEnterprise({
      id: 'yard',
      accountId: 'acct-yard',
      stock: { ore: 20, ice: 20 },
      modules: [workshop('shop', 1)],
    });

    stepEnterprise(enterprise, []);

    expect(stockOf(enterprise, 'ore')).toBe(20);
    expect(stockOf(enterprise, 'metal')).toBe(0);
  });
});

describe('лимит склада', () => {
  it('не даёт превысить лимит модуля склада', () => {
    const enterprise = createEnterprise({
      id: 'yard',
      accountId: 'acct-yard',
      stock: { ore: 100, ice: 100, metal: 4 },
      modules: [
        workshop('shop', 1),
        { kind: 'storage', id: 'depot', limits: { metal: 5 } },
      ],
    });

    expect(storageLimit(enterprise, 'metal')).toBe(5);

    for (let index = 0; index < 10; index += 1) {
      stepEnterprise(enterprise, [solar('sun', 1)]);
    }

    expect(stockOf(enterprise, 'metal')).toBe(5);
    // Место кончилось, поэтому металл не растёт, но руда и лёд тоже целы:
    // модуль простаивает целиком, полупартий нет.
    expect(stockOf(enterprise, 'ore')).toBe(98);
    expect(stockOf(enterprise, 'ice')).toBe(99);
  });

  it('товар без модуля склада лимита не имеет', () => {
    const enterprise = createEnterprise({
      id: 'yard',
      accountId: 'acct-yard',
      modules: [{ kind: 'storage', id: 'depot', limits: { metal: 5 } }],
    });

    expect(storageLimit(enterprise, 'ore')).toBe(Number.POSITIVE_INFINITY);
    expect(storageLimit(enterprise, 'metal')).toBe(5);
  });

  it('лимиты нескольких складов по одному товару складываются', () => {
    const enterprise = createEnterprise({
      id: 'yard',
      accountId: 'acct-yard',
      modules: [
        { kind: 'storage', id: 'depot-a', limits: { metal: 5 } },
        { kind: 'storage', id: 'depot-b', limits: { metal: 7 } },
      ],
    });

    expect(storageLimit(enterprise, 'metal')).toBe(12);
  });
});

describe('реактор и солнечный источник', () => {
  it('реактор без топлива мощности не даёт и ничего не списывает', () => {
    const stock = { fuel: 0, ore: 10, ice: 10 };
    const draw = drawPower(stock, [reactor('r1', 10)]);

    expect(draw).toEqual({ power: 0, fuelUsed: 0 });
    expect(stock.fuel).toBe(0);
  });

  it('реактор тратит ровно единицу топлива за тик', () => {
    const stock = { fuel: 3 };
    const sources = [reactor('r1', 10), solar('sun', 2)];

    const first = drawPower(stock, sources);
    const second = drawPower(stock, sources);

    expect(first).toEqual({ power: 12, fuelUsed: 1 });
    expect(second).toEqual({ power: 12, fuelUsed: 1 });
    expect(stock.fuel).toBe(1);

    drawPower(stock, sources);
    expect(stock.fuel).toBe(0);

    const empty = drawPower(stock, sources);
    expect(empty).toEqual({ power: 2, fuelUsed: 0 });
    expect(stock.fuel).toBe(0);
  });

  it('топливо достаётся реакторам по возрастанию id', () => {
    // Топлива хватает одному реактору: работает тот, у кого меньше id.
    const stock = { fuel: 1 };
    const draw = drawPower(stock, [reactor('r2', 5), reactor('r1', 3), solar('sun', 1)]);

    expect(draw).toEqual({ power: 4, fuelUsed: 1 });
    expect(stock.fuel).toBe(0);
  });

  it('предприятие без топлива стоит, с топливом работает', () => {
    const enterprise = createEnterprise({
      id: 'yard',
      accountId: 'acct-yard',
      stock: { ore: 10, ice: 10, fuel: 1 },
      modules: [workshop('shop', 3)],
    });

    stepEnterprise(enterprise, [reactor('r1', 3)]);
    expect(stockOf(enterprise, 'metal')).toBe(1);
    expect(stockOf(enterprise, 'fuel')).toBe(0);

    stepEnterprise(enterprise, [reactor('r1', 3)]);
    expect(stockOf(enterprise, 'metal')).toBe(1);
    expect(stockOf(enterprise, 'ore')).toBe(8);
  });
});

describe('проверки описания', () => {
  it('модуль неизвестного вида отвергается доменной ошибкой', () => {
    // Вид приходит из данных, а не из типов: проверка должна ловить опечатку,
    // а не падать на TypeError внутри ветки storage.
    const broken = { kind: 'refinery', id: 'shop-a', limits: {} } as never;
    expect(() =>
      createEnterprise({ id: 'yard', accountId: 'acct-yard', modules: [broken] }),
    ).toThrow(/неизвестный вид: refinery/);
  });

  it('модуль с повторным id отвергается', () => {
    expect(() =>
      createEnterprise({
        id: 'yard',
        accountId: 'acct-yard',
        modules: [workshop('shop', 1, 'metal'), workshop('shop', 1, 'parts')],
      }),
    ).toThrow(/объявлен у "yard" дважды/);
  });

  it('дробное и отрицательное количество отвергается', () => {
    expect(() =>
      createEnterprise({ id: 'yard', accountId: 'acct-yard', stock: { ore: 1.5 } }),
    ).toThrow(/не целое неотрицательное количество/);
    expect(() =>
      createEnterprise({ id: 'yard', accountId: 'acct-yard', stock: { ore: -1 } }),
    ).toThrow(/не целое неотрицательное количество/);
  });
});

describe('детерминизм', () => {
  it('два одинаковых прогона дают одинаковый склад', () => {
    const build = () => {
      const enterprise = createEnterprise({
        id: 'yard',
        accountId: 'acct-yard',
        stock: { ore: 50, ice: 50, fuel: 20 },
        modules: [
          workshop('shop-b', 5, 'parts'),
          workshop('shop-a', 5, 'metal'),
          { kind: 'storage', id: 'depot', limits: { metal: 100, parts: 100 } },
        ],
      });
      return runTicks(enterprise, [reactor('r1', 5), solar('sun', 5)], 20);
    };

    const first = build();
    const second = build();

    expect(first.stock).toEqual(second.stock);
    // Оба цеха работают, пока есть руда: 50 руды / 4 за тик = 12 полных тиков,
    // тринадцатый тик успевает только shop-a.
    expect(stockOf(first, 'metal')).toBe(13);
    expect(stockOf(first, 'parts')).toBe(12);
    expect(stockOf(first, 'ore')).toBe(0);
    expect(stockOf(first, 'fuel')).toBe(0);
  });
});
