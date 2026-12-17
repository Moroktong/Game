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
import { applyAction, type PlaceOrderAction, type ActionWorld } from './action';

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
 * Возвращает только выполнимые заявки (PlaceOrderAction[]).
 */
export function decideBotActions(
  world: BotWorld,
  enterprise: Enterprise,
  policy: BotPolicy,
): PlaceOrderAction[] {
  const actions: PlaceOrderAction[] = [];
  let remainingMoney = balance(world.ledger, enterprise.accountId);

  // Товары по возрастанию id
  const sortedGoods = [...policy.goods].sort((a, b) => compareId(a.good, b.good));
  // Цены берутся с рынка острова предприятия (GEO-04); рынка нет — цен нет.
  const market = world.markets.get(enterprise.island);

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

    // Роль "продавать"
    if (rule.sellAbove !== undefined) {
      const sellAbove = rule.sellAbove;
      const reserve = rule.reserve ?? 0;
      if (currentStock > sellAbove) {
        const qty = currentStock - reserve;
        if (qty > 0) {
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

  return actions;
}

/**
 * Один шаг всех ботов: предприятия по возрастанию id, у кого есть политика.
 * Для каждого вызывает decideBotActions и применяет каждое действие через applyAction.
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
