/**
 * T1 (spec ui-e2, §7): действия игрока.
 * Реальный маленький мир сценария: для всех 8 типов Action — счастливый путь
 * через engine.act (мир меняется по балансам/проводкам/реестрам) плюс отказы
 * по семействам с русским сообщением на экране: tech.unknown_tech,
 * licence.seller_no_right, bad_quantity.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';

import type { Stage2Scenario } from '../../src/core/stage2';
import { ActionsPanel } from '../../src/ui/actions';
import { refusalMessage } from '../../src/ui/refusal';
import {
  createStage2Engine,
  type Stage2Engine,
  type Stage2Snapshot,
  type Stage2TechView,
} from '../../src/ui/stage2Engine';

afterEach(() => {
  cleanup();
});

/**
 * Маленький мир: два предприятия (a с рудой, b пустой), планета с ore/food,
 * два тира технологий (smelting открывается при 10 принятых, refining при 20;
 * у smelting есть slotPrice — лицензии включены).
 */
const SCENARIO: Stage2Scenario = {
  id: 'ui-e2-actions',
  name: 'ui-e2: тестовый мир действий',
  startEpochDay: 83966,
  hoursPerDay: 24,
  goods: [
    { id: 'ore', basePrice: 1000, adjustRateBp: 2000, floor: 500, cap: 2000 },
    { id: 'food', basePrice: 500, adjustRateBp: 1000, floor: 250, cap: 1000 },
  ],
  accounts: [
    { id: 'acc-a', name: 'Счёт A', kind: 'player', balance: 1000000 },
    { id: 'acc-b', name: 'Счёт B', kind: 'player', balance: 1000000 },
    { id: 'acc-treasury', name: 'Казна', kind: 'treasury', balance: 0 },
  ],
  enterprises: [
    { id: 'a', accountId: 'acc-a', stock: { ore: 100 } },
    { id: 'b', accountId: 'acc-b', stock: {} },
  ],
  sinks: { taxRateBp: 0, upkeepPerTick: 0, energyPricePerUnit: 0 },
  planet: {
    premiumBp: 2000,
    goods: [
      { id: 'ore', bidStart: 700, risePerUnit: 1 },
      { id: 'food', bidStart: 100, risePerUnit: 0 },
    ],
  },
  techs: [
    { id: 'smelting', basePrice: 50000, priceFloor: 1000, openAtReceived: 10, slotPrice: 5000 },
    { id: 'refining', basePrice: 200000, priceFloor: 2000, openAtReceived: 20 },
  ],
};

function makeEngine(): Stage2Engine {
  const engine = createStage2Engine({ scenario: SCENARIO, seed: 42 });
  engine.setSpeed(0);
  return engine;
}

/** Продаёт планете 25 руды (открывает smelting и refining), покупает smelting и слот. */
function openAndOwn(engine: Stage2Engine): void {
  const sold = engine.act({
    type: 'planet_sell',
    enterpriseId: 'a',
    goodId: 'ore',
    quantity: 25,
  });
  expect(sold).toEqual({ ok: true, reason: 'ok' });
  const bought = engine.act({ type: 'tech_buy', enterprise: 'a', tech: 'smelting' });
  expect(bought).toEqual({ ok: true, reason: 'ok' });
  const slots = engine.act({
    type: 'tech_capacity_buy',
    enterprise: 'a',
    tech: 'smelting',
    slots: 1,
  });
  expect(slots).toEqual({ ok: true, reason: 'ok' });
}

function balanceOf(snapshot: Stage2Snapshot, enterpriseId: string): number {
  const view = snapshot.enterprises.find((item) => item.id === enterpriseId);
  if (view === undefined) throw new Error(`нет предприятия ${enterpriseId}`);
  return view.balanceCents;
}

function lastPosting(snapshot: Stage2Snapshot) {
  const posting = snapshot.postings[snapshot.postings.length - 1];
  if (posting === undefined) throw new Error('проводок нет');
  return posting;
}

describe('8 типов Action — счастливый путь через engine.act (spec ui-e2, T1)', () => {
  it('placeOrder: заявка на продажу появляется на рынке', () => {
    const engine = makeEngine();
    try {
      const result = engine.act({
        type: 'placeOrder',
        enterpriseId: 'a',
        good: 'ore',
        side: 'sell',
        quantity: 3,
      });
      expect(result).toEqual({ ok: true, reason: 'ok' });
      const snapshot = engine.getSnapshot();
      const market = snapshot.markets.find((item) => item.good === 'ore');
      expect(market?.sellOrders).toBe(1);
      expect(market?.sellQuantity).toBe(3);
      expect(snapshot.playerActed).toBe(true);
    } finally {
      engine.stop();
    }
  });

  it('createContract: договор появляется в реестре', () => {
    const engine = makeEngine();
    try {
      const result = engine.act({
        type: 'createContract',
        from: 'a',
        to: 'b',
        good: 'ore',
        quantityPerPeriod: 2,
        pricePerUnit: 500,
        periodTicks: 10,
        totalPayments: 3,
      });
      expect(result).toEqual({ ok: true, reason: 'ok' });
      const snapshot = engine.getSnapshot();
      expect(snapshot.contracts).toHaveLength(1);
      const contract = snapshot.contracts[0]!;
      expect(contract.from).toBe('a');
      expect(contract.to).toBe('b');
      expect(contract.good).toBe('ore');
      expect(contract.quantityPerPeriod).toBe(2);
      expect(contract.pricePerUnitCents).toBe(500);
      expect(contract.periodTicks).toBe(10);
      expect(contract.paymentCount).toBe(3);
    } finally {
      engine.stop();
    }
  });

  it('planet_sell: эмиссия, склад и принятое планетой', () => {
    const engine = makeEngine();
    try {
      const result = engine.act({
        type: 'planet_sell',
        enterpriseId: 'a',
        goodId: 'ore',
        quantity: 25,
      });
      expect(result).toEqual({ ok: true, reason: 'ok' });
      const snapshot = engine.getSnapshot();
      expect(snapshot.planet?.goods.find((good) => good.good === 'ore')?.received).toBe(25);
      const view = snapshot.enterprises.find((item) => item.id === 'a');
      expect(view?.stock.ore).toBe(75);
      expect(balanceOf(snapshot, 'a')).toBe(1000000 + 25 * 700);
      const posting = lastPosting(snapshot);
      expect(posting.reason).toBe('emission');
      expect(posting.amountCents).toBe(17500);
      expect(posting.toName).toBe('Счёт A');
    } finally {
      engine.stop();
    }
  });

  it('planet_buy: сжигание, склад растёт, принятое планетой не меняется', () => {
    const engine = makeEngine();
    try {
      const result = engine.act({
        type: 'planet_buy',
        enterpriseId: 'b',
        goodId: 'food',
        quantity: 2,
      });
      expect(result).toEqual({ ok: true, reason: 'ok' });
      const snapshot = engine.getSnapshot();
      // ask = bid 100 + ceil(100 * 2000 / 10000) = 120; 2 * 120 = 240.
      expect(balanceOf(snapshot, 'b')).toBe(1000000 - 240);
      const view = snapshot.enterprises.find((item) => item.id === 'b');
      expect(view?.stock.food).toBe(2);
      expect(snapshot.planet?.goods.find((good) => good.good === 'food')?.received).toBe(0);
      const posting = lastPosting(snapshot);
      expect(posting.reason).toBe('market_pay');
      expect(posting.amountCents).toBe(240);
      expect(posting.fromName).toBe('Счёт B');
    } finally {
      engine.stop();
    }
  });

  it('tech_buy: владелец и счётчик покупок, платёж на счёт mint', () => {
    const engine = makeEngine();
    try {
      const sold = engine.act({
        type: 'planet_sell',
        enterpriseId: 'a',
        goodId: 'ore',
        quantity: 25,
      });
      expect(sold).toEqual({ ok: true, reason: 'ok' });
      const result = engine.act({ type: 'tech_buy', enterprise: 'a', tech: 'smelting' });
      expect(result).toEqual({ ok: true, reason: 'ok' });
      const snapshot = engine.getSnapshot();
      const tech = snapshot.techs?.techs.find((item) => item.id === 'smelting');
      expect(tech?.owners).toEqual(['a']);
      expect(tech?.purchases).toBe(1);
      expect(balanceOf(snapshot, 'a')).toBe(1000000 + 17500 - 50000);
      const posting = lastPosting(snapshot);
      expect(posting.reason).toBe('market_pay');
      expect(posting.amountCents).toBe(50000);
      expect(posting.fromName).toBe('Счёт A');

      const again = engine.act({ type: 'tech_buy', enterprise: 'a', tech: 'smelting' });
      expect(again).toEqual({ ok: false, reason: 'tech.already_owned' });
    } finally {
      engine.stop();
    }
  });

  it('tech_capacity_buy: слоты и сжигание слота', () => {
    const engine = makeEngine();
    try {
      const result = engine.act({
        type: 'tech_capacity_buy',
        enterprise: 'a',
        tech: 'smelting',
        slots: 2,
      });
      expect(result).toEqual({ ok: true, reason: 'ok' });
      const snapshot = engine.getSnapshot();
      const tech = snapshot.techs?.techs.find((item) => item.id === 'smelting');
      expect(tech?.slots).toEqual([{ enterprise: 'a', slots: 2 }]);
      expect(balanceOf(snapshot, 'a')).toBe(1000000 - 2 * 5000);
      const posting = lastPosting(snapshot);
      expect(posting.reason).toBe('market_pay');
      expect(posting.amountCents).toBe(10000);
    } finally {
      engine.stop();
    }
  });

  it('tech_licence_sell: лицензия в реестре и проводка покупатель → продавец', () => {
    const engine = makeEngine();
    try {
      openAndOwn(engine);
      const result = engine.act({
        type: 'tech_licence_sell',
        seller: 'a',
        buyer: 'b',
        tech: 'smelting',
        price: 10000,
      });
      expect(result).toEqual({ ok: true, reason: 'ok' });
      const snapshot = engine.getSnapshot();
      const tech = snapshot.techs?.techs.find((item) => item.id === 'smelting');
      expect(tech?.licences).toEqual([{ id: 1, issuer: 'a', holder: 'b', parent: 'own' }]);
      expect(balanceOf(snapshot, 'a')).toBe(1000000 + 17500 - 50000 - 5000 + 10000);
      expect(balanceOf(snapshot, 'b')).toBe(1000000 - 10000);
      const posting = lastPosting(snapshot);
      expect(posting.reason).toBe('market_pay');
      expect(posting.amountCents).toBe(10000);
      expect(posting.fromName).toBe('Счёт B');
      expect(posting.toName).toBe('Счёт A');
    } finally {
      engine.stop();
    }
  });

  it('tech_licence_revoke: лицензия исчезает, деньги не двигаются', () => {
    const engine = makeEngine();
    try {
      openAndOwn(engine);
      const sold = engine.act({
        type: 'tech_licence_sell',
        seller: 'a',
        buyer: 'b',
        tech: 'smelting',
        price: 10000,
      });
      expect(sold.ok).toBe(true);
      const before = engine.getSnapshot();
      const result = engine.act({
        type: 'tech_licence_revoke',
        enterprise: 'a',
        tech: 'smelting',
        licenceId: 1,
      });
      expect(result).toEqual({ ok: true, reason: 'ok' });
      const snapshot = engine.getSnapshot();
      const tech = snapshot.techs?.techs.find((item) => item.id === 'smelting');
      expect(tech?.licences).toEqual([]);
      expect(balanceOf(snapshot, 'a')).toBe(balanceOf(before, 'a'));
      expect(balanceOf(snapshot, 'b')).toBe(balanceOf(before, 'b'));
      expect(snapshot.postings.length).toBe(before.postings.length);
    } finally {
      engine.stop();
    }
  });
});

describe('формы действий: отказы с русским сообщением (spec ui-e2, T1)', () => {
  it('licence.seller_no_right: продажа лицензии без права', () => {
    const engine = makeEngine();
    try {
      render(<ActionsPanel engine={engine} state={engine.getSnapshot()} />);
      fireEvent.change(screen.getByTestId('action-type'), {
        target: { value: 'tech_licence_sell' },
      });
      fireEvent.change(screen.getByLabelText('Продавец'), { target: { value: 'b' } });
      fireEvent.change(screen.getByLabelText('Покупатель'), { target: { value: 'a' } });
      fireEvent.click(screen.getByTestId('action-submit'));

      expect(screen.getByTestId('action-result').textContent).toBe(
        `Отказ: ${refusalMessage('licence.seller_no_right')} (licence.seller_no_right)`,
      );
      expect(engine.getSnapshot().playerActed).toBe(false);
    } finally {
      engine.stop();
    }
  });

  it('bad_quantity: заявка с нулевым количеством', () => {
    const engine = makeEngine();
    try {
      render(<ActionsPanel engine={engine} state={engine.getSnapshot()} />);
      fireEvent.change(screen.getByTestId('action-type'), { target: { value: 'placeOrder' } });
      fireEvent.input(screen.getByLabelText('Количество'), { target: { value: '0' } });
      fireEvent.click(screen.getByTestId('action-submit'));

      expect(screen.getByTestId('action-result').textContent).toBe(
        `Отказ: ${refusalMessage('bad_quantity')} (bad_quantity)`,
      );
      expect(engine.getSnapshot().playerActed).toBe(false);
    } finally {
      engine.stop();
    }
  });

  it('tech.unknown_tech: устаревший снимок предлагает неизвестную технологию', () => {
    const engine = makeEngine();
    try {
      const base = engine.getSnapshot();
      if (base.techs === undefined) throw new Error('в тестовом мире нет технологий');
      const ghost: Stage2TechView = {
        id: 'ghost',
        basePrice: 1,
        priceFloor: 1,
        openAtReceived: 1,
        opened: false,
        purchases: 0,
        owners: [],
        slots: [],
        licences: [],
      };
      const stale: Stage2Snapshot = {
        ...base,
        techs: { ...base.techs, techs: [...base.techs.techs, ghost] },
      };

      render(<ActionsPanel engine={engine} state={stale} />);
      fireEvent.change(screen.getByTestId('action-type'), { target: { value: 'tech_buy' } });
      fireEvent.change(screen.getByLabelText('Технология'), { target: { value: 'ghost' } });
      fireEvent.click(screen.getByTestId('action-submit'));

      expect(screen.getByTestId('action-result').textContent).toBe(
        `Отказ: ${refusalMessage('tech.unknown_tech')} (tech.unknown_tech)`,
      );
      expect(engine.getSnapshot().playerActed).toBe(false);
    } finally {
      engine.stop();
    }
  });
});

describe('формы действий: типы и отправка (spec ui-e2, D2)', () => {
  it('у каждого из 8 типов действий есть своя форма', () => {
    const engine = makeEngine();
    try {
      render(<ActionsPanel engine={engine} state={engine.getSnapshot()} />);

      fireEvent.change(screen.getByTestId('action-type'), { target: { value: 'placeOrder' } });
      expect(screen.getByLabelText('Сторона')).toBeTruthy();
      expect(screen.getByLabelText('Товар')).toBeTruthy();

      fireEvent.change(screen.getByTestId('action-type'), {
        target: { value: 'createContract' },
      });
      expect(screen.getByLabelText('Поставщик')).toBeTruthy();
      expect(screen.getByLabelText('Получатель')).toBeTruthy();
      expect(screen.getByLabelText('Цена за единицу')).toBeTruthy();

      fireEvent.change(screen.getByTestId('action-type'), { target: { value: 'planet_sell' } });
      expect(screen.getByLabelText('Количество')).toBeTruthy();

      fireEvent.change(screen.getByTestId('action-type'), { target: { value: 'planet_buy' } });
      expect(screen.getByLabelText('Количество')).toBeTruthy();

      fireEvent.change(screen.getByTestId('action-type'), { target: { value: 'tech_buy' } });
      expect(screen.getByLabelText('Технология')).toBeTruthy();

      fireEvent.change(screen.getByTestId('action-type'), {
        target: { value: 'tech_capacity_buy' },
      });
      expect(screen.getByLabelText('Слоты')).toBeTruthy();

      fireEvent.change(screen.getByTestId('action-type'), {
        target: { value: 'tech_licence_sell' },
      });
      expect(screen.getByLabelText('Цена лицензии (копейки)')).toBeTruthy();
      expect(screen.getByLabelText('Покупатель')).toBeTruthy();

      fireEvent.change(screen.getByTestId('action-type'), {
        target: { value: 'tech_licence_revoke' },
      });
      expect(screen.getByLabelText('Лицензия')).toBeTruthy();
    } finally {
      engine.stop();
    }
  });

  it('успешная заявка из формы: «Принято» и мир изменился', () => {
    const engine = makeEngine();
    try {
      render(<ActionsPanel engine={engine} state={engine.getSnapshot()} />);
      fireEvent.change(screen.getByTestId('action-type'), { target: { value: 'placeOrder' } });
      fireEvent.change(screen.getByLabelText('Товар'), { target: { value: 'ore' } });
      fireEvent.change(screen.getByLabelText('Сторона'), { target: { value: 'sell' } });
      fireEvent.input(screen.getByLabelText('Количество'), { target: { value: '2' } });
      fireEvent.click(screen.getByTestId('action-submit'));

      expect(screen.getByTestId('action-result').textContent).toBe('Принято');
      const snapshot = engine.getSnapshot();
      const market = snapshot.markets.find((item) => item.good === 'ore');
      expect(market?.sellOrders).toBe(1);
      expect(market?.sellQuantity).toBe(2);
      expect(snapshot.playerActed).toBe(true);
    } finally {
      engine.stop();
    }
  });

  it('нецелое число блокируется клиентом с подсказкой, действие не уходит', () => {
    const engine = makeEngine();
    try {
      render(<ActionsPanel engine={engine} state={engine.getSnapshot()} />);
      fireEvent.change(screen.getByTestId('action-type'), { target: { value: 'placeOrder' } });
      fireEvent.input(screen.getByLabelText('Количество'), { target: { value: '1.5' } });
      fireEvent.click(screen.getByTestId('action-submit'));

      expect(screen.getByTestId('action-error').textContent).toContain('Количество');
      expect(screen.queryByTestId('action-result')).toBeNull();
      expect(engine.getSnapshot().playerActed).toBe(false);
    } finally {
      engine.stop();
    }
  });
});
