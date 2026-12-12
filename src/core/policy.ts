/**
 * Политика предприятий-ботов: правила покупки и продажи на рынке.
 *
 * Политика — данные, задаваемые в сценарии. Бот — то же предприятие, что и
 * игрок: особого пути изменения состояния у ботов нет. Случайности нет.
 * Все решения детерминированы состоянием мира и политикой.
 */
import { balance } from './ledger';
import { stockOf, storageLimit, type Enterprise } from './enterprise';
import { compareId } from './energy';
import { applyAction, type PlaceOrderAction, type ActionWorld } from './action';

/** Правило для одного товара в политике предприятия. */
export interface BotPolicyGood {
  /** id товара. */
  readonly good: string;
  /** Покупать, пока запас меньше этого значения (включительно: stock < buyUpTo). */
  readonly buyUpTo?: number;
  /** Продавать, пока запас больше этого значения (строго: stock > sellAbove). */
  readonly sellAbove?: number;
  /** Неснижаемый остаток при продаже (по умолчанию 0). Требует sellAbove. */
  readonly reserve?: number;
}

/** Политика одного предприятия: набор правил по товарам. */
export interface BotPolicy {
  /** Правила по товарам; порядок не важен, decideBotActions сортирует по id. */
  readonly goods: readonly BotPolicyGood[];
}

/** Мир с политиками ботов. Расширяет ActionWorld для applyAction. */
export interface BotWorld extends ActionWorld {
  /** Политики по id предприятия. */
  readonly policies: ReadonlyMap<string, BotPolicy>;
}

/**
 * Проверяет политику на корректность.
 * Бросает Error с сообщением, начинающимся с "policy:", при любом нарушении:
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
  goodIds: readonly string[],
): void {
  const goodIdSet = new Set(goodIds);
  const seenGoods = new Set<string>();

  for (const rule of policy.goods) {
    // Товар должен быть из списка товаров сценария
    if (!goodIdSet.has(rule.good)) {
      throw new Error(`policy: "${owner}" товар "${rule.good}" не объявлен в сценарии`);
    }

    // Товар не должен повторяться в политике
    if (seenGoods.has(rule.good)) {
      throw new Error(`policy: "${owner}" товар "${rule.good}" повторяется в политике`);
    }
    seenGoods.add(rule.good);

    const hasBuy = rule.buyUpTo !== undefined;
    const hasSell = rule.sellAbove !== undefined;

    // Должна быть хотя бы одна роль
    if (!hasBuy && !hasSell) {
      throw new Error(`policy: "${owner}" товар "${rule.good}" не задано ни buyUpTo, ни sellAbove`);
    }

    // Нельзя задавать обе роли одновременно
    if (hasBuy && hasSell) {
      throw new Error(`policy: "${owner}" товар "${rule.good}" заданы обе роли (buyUpTo и sellAbove)`);
    }

    // reserve требует sellAbove
    if (rule.reserve !== undefined && !hasSell) {
      throw new Error(`policy: "${owner}" товар "${rule.good}" reserve задан без sellAbove`);
    }

    // Проверка чисел: целые и неотрицательные
    if (hasBuy) {
      const v = rule.buyUpTo!;
      if (!Number.isInteger(v) || v < 0) {
        throw new Error(`policy: "${owner}" товар "${rule.good}" buyUpTo должно быть целым неотрицательным, получено ${v}`);
      }
    }
    if (hasSell) {
      const v = rule.sellAbove!;
      if (!Number.isInteger(v) || v < 0) {
        throw new Error(`policy: "${owner}" товар "${rule.good}" sellAbove должно быть целым неотрицательным, получено ${v}`);
      }
    }
    if (rule.reserve !== undefined) {
      const v = rule.reserve;
      if (!Number.isInteger(v) || v < 0) {
        throw new Error(`policy: "${owner}" товар "${rule.good}" reserve должно быть целым неотрицательным, получено ${v}`);
      }
      // reserve не может быть больше sellAbove
      if (v > rule.sellAbove!) {
        throw new Error(`policy: "${owner}" товар "${rule.good}" reserve (${v}) > sellAbove (${rule.sellAbove!})`);
      }
    }
  }
}

/**
 * Решает действия бота для одного предприятия.
 * Чистая функция: не меняет мир, случайности нет.
 * Товары перебираются по возрастанию id (compareId).
 * Возвращает только выполнимые заявки PlaceOrderAction[].
 *
 * Покупка (buyUpTo):
 *   - если stock < buyUpTo, желаемое количество = buyUpTo - stock
 *   - урезается пределом склада (storageLimit - stock, если лимит конечен)
 *   - урезается остатком денег: floor(remainingMoney / marketPrice)
 *   - остаток денег уменьшается на qty * price по каждой заявке покупки этого бота
 *   - если цена <= 0 или после урезания qty = 0 — заявки нет
 *
 * Продажа (sellAbove):
 *   - если stock > sellAbove, количество = stock - (reserve ?? 0)
 *   - если 0 — заявки нет
 */
export function decideBotActions(
  world: BotWorld,
  enterprise: Enterprise,
  policy: BotPolicy,
): PlaceOrderAction[] {
  const actions: PlaceOrderAction[] = [];
  let remainingMoney = balance(world.ledger, enterprise.accountId);

  // Товары по возрастанию id
  const sortedRules = [...policy.goods].sort((a, b) => compareId(a.good, b.good));

  for (const rule of sortedRules) {
    const currentStock = stockOf(enterprise, rule.good);
    const marketPrice = world.market.prices.get(rule.good) ?? 0;

    if (rule.buyUpTo !== undefined) {
      // Роль "покупать"
      if (currentStock < rule.buyUpTo && marketPrice > 0) {
        let qty = rule.buyUpTo - currentStock;

        // Ограничение по месту на складе
        const limit = storageLimit(enterprise, rule.good);
        if (limit !== Number.POSITIVE_INFINITY) {
          const space = limit - currentStock;
          if (space < qty) qty = space;
        }

        // Ограничение по деньгам
        if (remainingMoney > 0) {
          const maxByMoney = Math.floor(remainingMoney / marketPrice);
          if (maxByMoney < qty) qty = maxByMoney;
        } else {
          qty = 0;
        }

        if (qty > 0) {
          actions.push({
            type: 'placeOrder',
            enterpriseId: enterprise.id,
            good: rule.good,
            side: 'buy',
            quantity: qty,
          });
          remainingMoney -= qty * marketPrice;
        }
      }
    } else if (rule.sellAbove !== undefined) {
      // Роль "продавать"
      const reserve = rule.reserve ?? 0;
      if (currentStock > rule.sellAbove) {
        const qty = currentStock - reserve;
        if (qty > 0 && marketPrice > 0) {
          actions.push({
            type: 'placeOrder',
            enterpriseId: enterprise.id,
            good: rule.good,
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
 * Один шаг всех ботов: перебирает предприятия по возрастанию id,
 * у тех, у кого есть политика, вызывает decideBotActions и применяет
 * каждое действие через applyAction.
 * Возвращает число применённых действий. Исключений не бросает.
 */
export function stepBots(world: BotWorld): number {
  let applied = 0;

  // Предприятия по возрастанию id
  const orderedEnterprises = [...world.enterprises].sort((a, b) => compareId(a.id, b.id));

  for (const enterprise of orderedEnterprises) {
    const policy = world.policies.get(enterprise.id);
    if (!policy) continue;

    const actions = decideBotActions(world, enterprise, policy);
    for (const action of actions) {
      const result = applyAction(world, action);
      if (result.ok) {
        applied += 1;
      }
    }
  }

  return applied;
}
