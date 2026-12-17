/**
 * Политика ботов: декларативные правила торговли предприятий.
 *
 * Политика — неизменяемые данные, задаваемые в сценарии. Бот — то же
 * предприятие, что и игрок: особого пути изменения состояния у ботов нет.
 * Случайности нет. Все решения детерминированы состоянием мира и политикой.
 */
import { compareId } from './energy';
import { balance } from './ledger';
import { stockOf, storageLimit, type Enterprise } from './enterprise';
import { planetAsk, planetBid } from './planet';
import {
  applyAction,
  type PlaceOrderAction,
  type PlanetBuyAction,
  type PlanetSellAction,
  type ActionWorld,
} from './action';
import type { OrderSide } from './market';

/** Правило по одному товару: роль покупателя и/или продавца. */
export interface BotPolicyGood {
  /** id товара. */
  readonly good: string;
  /** Покупать, пока запас < buyUpTo. */
  readonly buyUpTo?: number;
  /** Продавать, пока запас > sellAbove. */
  readonly sellAbove?: number;
  /** Неснижаемый остаток при продаже (по умолчанию 0). Требует sellAbove. */
  readonly reserve?: number;
}

/** Политика одного предприятия: набор правил по товарам. */
export interface BotPolicy {
  /** Правила по товарам; порядок не важен, decideBotActions сортирует по id. */
  readonly goods: readonly BotPolicyGood[];
}

/** Мир с политиками ботов. Расширяет ActionWorld для доступа к applyAction. */
export interface BotWorld extends ActionWorld {
  /** Политики по id предприятия. */
  readonly policies: ReadonlyMap<string, BotPolicy>;
}

/**
 * Решение бота: рыночная заявка или действие планеты (spec planet-anchor).
 *
 * У действий планеты поле товара называется `goodId` (D3/D4), а стороны нет
 * вовсе — сторона задана типом. Необязательные `good`/`side` в типе нужны
 * только для совместимости с существующими вызовами, которые читают решение
 * как заявку (tests/policy.test.ts: action.good, action.side): в самих
 * действиях планеты этих полей нет.
 */
export type BotDecision = (PlaceOrderAction | PlanetSellAction | PlanetBuyAction) &
  Readonly<{ good?: string; side?: OrderSide }>;

/**
 * Валидирует политику предприятия.
 * Бросает Error с сообщением, начинающимся с "policy:", при нарушении:
 * - товар не из goodIds;
 * - товар повторяется в политике;
 * - нет ни buyUpTo, ни sellAbove;
 * - заданы обе роли (buyUpTo и sellAbove одновременно);
 * - reserve задан без sellAbove;
 * - число не целое или отрицательное;
 * - reserve > sellAbove.
 */
export function validatePolicy(
  owner: string,
  policy: BotPolicy,
  goodIds: ReadonlySet<string>,
): void {
  const seenGoods = new Set<string>();

  for (const rule of policy.goods) {
    // Товар должен быть из списка товаров сценария
    if (!goodIds.has(rule.good)) {
      throw new Error(`policy: предприятие "${owner}" ссылается на неизвестный товар "${rule.good}"`);
    }

    // Товар не должен повторяться
    if (seenGoods.has(rule.good)) {
      throw new Error(`policy: предприятие "${owner}" задаёт товар "${rule.good}" дважды`);
    }
    seenGoods.add(rule.good);

    const hasBuy = rule.buyUpTo !== undefined;
    const hasSell = rule.sellAbove !== undefined;

    // Должна быть хотя бы одна роль
    if (!hasBuy && !hasSell) {
      throw new Error(`policy: предприятие "${owner}", товар "${rule.good}" — нет ни buyUpTo, ни sellAbove`);
    }

    // Нельзя задавать обе роли одновременно
    if (hasBuy && hasSell) {
      throw new Error(`policy: предприятие "${owner}", товар "${rule.good}" — заданы обе роли (buyUpTo и sellAbove)`);
    }

    // reserve требует sellAbove
    if (rule.reserve !== undefined && !hasSell) {
      throw new Error(`policy: предприятие "${owner}", товар "${rule.good}" — reserve без sellAbove`);
    }

    // Проверка чисел: целые и неотрицательные
    if (hasBuy) {
      const v = rule.buyUpTo!;
      if (!Number.isInteger(v) || v < 0) {
        throw new Error(`policy: предприятие "${owner}", товар "${rule.good}" — buyUpTo должно быть целым неотрицательным, получено ${v}`);
      }
    }
    if (hasSell) {
      const v = rule.sellAbove!;
      if (!Number.isInteger(v) || v < 0) {
        throw new Error(`policy: предприятие "${owner}", товар "${rule.good}" — sellAbove должно быть целым неотрицательным, получено ${v}`);
      }
    }
    if (rule.reserve !== undefined) {
      const v = rule.reserve;
      if (!Number.isInteger(v) || v < 0) {
        throw new Error(`policy: предприятие "${owner}", товар "${rule.good}" — reserve должно быть целым неотрицательным, получено ${v}`);
      }
      // reserve не может быть больше sellAbove
      if (v > rule.sellAbove!) {
        throw new Error(`policy: предприятие "${owner}", товар "${rule.good}" — reserve (${v}) > sellAbove (${rule.sellAbove!})`);
      }
    }
  }
}

/**
 * Решает действия бота для одного предприятия.
 * Чистая функция: не мутирует мир, не использует случайность.
 * Товары перебираются по возрастанию id (compareId).
 * Возвращает только выполнимые действия: рыночные заявки и, если в мире есть
 * планета, действия планеты вместо заявки в тех же ветках (spec planet-anchor):
 * - ветка продажи: если bid планеты выше локальной цены рынка — planet_sell
 *   на весь запас сверх reserve вместо рыночной продажи;
 * - ветка покупки: если ask планеты ниже локальной цены рынка — planet_buy на
 *   min(место на складе, floor(деньги / ask)) вместо рыночной покупки.
 * Без планеты (world.planet пуст или null) решение байт в байт как раньше.
 */
export function decideBotActions(
  world: BotWorld,
  enterprise: Enterprise,
  policy: BotPolicy,
): BotDecision[] {
  const actions: BotDecision[] = [];
  let remainingMoney = balance(world.ledger, enterprise.accountId);

  // Товары по возрастанию id
  const sortedGoods = [...policy.goods].sort((a, b) => compareId(a.good, b.good));
  // Цены берутся с рынка острова предприятия (GEO-04); рынка нет — цен нет.
  const market = world.markets.get(enterprise.island);
  // Планета (spec planet-anchor); нет секции planet — null и хук не работает.
  const planet = world.planet ?? null;

  for (const rule of sortedGoods) {
    const good = rule.good;
    const currentStock = stockOf(enterprise, good);
    const marketPrice = market?.prices.get(good) ?? 0;

    // Пропускаем товары с неположительной ценой
    if (marketPrice <= 0) continue;

    // Роль "покупать"
    if (rule.buyUpTo !== undefined) {
      const buyUpTo = rule.buyUpTo;
      if (currentStock < buyUpTo) {
        // Планета (spec planet-anchor, D5): если ask планеты дешевле цены
        // рынка — покупка у планеты ВМЕСТО рыночной заявки. Количество
        // ограничено только местом и деньгами, а не buyUpTo − запас.
        const ask = planet === null ? 0 : planetAsk(planet, good);
        if (planet !== null && ask >= 1 && ask < marketPrice) {
          const limit = storageLimit(enterprise, good);
          const room =
            limit === Number.POSITIVE_INFINITY ? Number.POSITIVE_INFINITY : limit - currentStock;
          const maxByMoney = Math.floor(remainingMoney / ask);
          const qty = Math.min(room, maxByMoney);
          if (qty >= 1) {
            actions.push({
              type: 'planet_buy',
              enterpriseId: enterprise.id,
              goodId: good,
              quantity: qty,
            });
            remainingMoney -= qty * ask;
          }
        } else {
          let qty = buyUpTo - currentStock;

          // Урезаем по месту на складе
          const limit = storageLimit(enterprise, good);
          if (limit !== Number.POSITIVE_INFINITY) {
            const space = limit - currentStock;
            if (space <= 0) continue;
            if (qty > space) qty = space;
          }

          // Урезаем по деньгам
          const maxByMoney = Math.floor(remainingMoney / marketPrice);
          if (maxByMoney <= 0) continue;
          if (qty > maxByMoney) qty = maxByMoney;

          if (qty > 0) {
            actions.push({
              type: 'placeOrder',
              enterpriseId: enterprise.id,
              good,
              side: 'buy',
              quantity: qty,
            });
            remainingMoney -= qty * marketPrice;
          }
        }
      }
    }

    // Роль "продавать"
    if (rule.sellAbove !== undefined) {
      const sellAbove = rule.sellAbove;
      const reserve = rule.reserve ?? 0;
      if (currentStock > sellAbove) {
        const qty = currentStock - reserve;
        if (qty > 0) {
          // Планета (spec planet-anchor, D5): если bid планеты выше цены рынка —
          // продажа планете ВМЕСТО рыночной заявки. Ветка та же, что и раньше
          // (запас > sellAbove), поэтому поведение без планеты не меняется.
          if (planet !== null && planetBid(planet, good) > marketPrice) {
            actions.push({
              type: 'planet_sell',
              enterpriseId: enterprise.id,
              goodId: good,
              quantity: qty,
            });
          } else {
            actions.push({
              type: 'placeOrder',
              enterpriseId: enterprise.id,
              good,
              side: 'sell',
              quantity: qty,
            });
          }
        }
      }
    }
  }

  return actions;
}

/**
 * Один шаг всех ботов: предприятия по возрастанию id, у кого есть политика.
 * Для каждого вызывает decideBotActions и применяет каждое действие (рыночную
 * заявку или действие планеты — одинаково, через applyAction).
 * Возвращает число применённых действий. Исключений не бросает.
 */
export function stepBots(world: BotWorld): number {
  let appliedCount = 0;

  // Предприятия по возрастанию id
  const orderedEnterprises = [...world.enterprises].sort((a, b) => compareId(a.id, b.id));

  for (const enterprise of orderedEnterprises) {
    const policy = world.policies.get(enterprise.id);
    if (!policy) continue;

    const actions = decideBotActions(world, enterprise, policy);
    for (const action of actions) {
      const result = applyAction(world, action);
      if (result.ok) {
        appliedCount += 1;
      }
    }
  }

  return appliedCount;
}
