/**
 * Единый вход действий: единственное место, где состояние мира меняется
 * снаружи шага (сценарий, боты, игрок).
 *
 * Действие — простые сериализуемые данные (JSON), поэтому снаружи нельзя
 * передать функцию, ссылку на объект или что-то ещё, что нельзя сохранить.
 * Два действия первого среза:
 * - `placeOrder` — заявка предприятия на рынок системы;
 * - `createContract` — контракт поставки между двумя предприятиями.
 *
 * Действия планеты (spec planet-anchor): `planet_sell` — предприятие продаёт
 * товар планете (планета платит эмиссией со счёта mint), `planet_buy` —
 * покупает у планеты (платёж на счёт mint, деньги уходят из оборота).
 * Формулы, проверки и изменение склада — в src/core/planet.ts; здесь только
 * разбор действия и отказ с причиной `planet.*`.
 *
 * Покупка технологии (spec tech-ladder, D5): `tech_buy` — предприятие платит
 * планете за технологию на счёт mint с причиной 'market_pay' (сжигание).
 * Лестница, кривая цены и владельцы — в src/core/tech.ts; здесь только разбор
 * действия и отказ с причиной `tech.*`.
 *
 * Лицензии на технологии (spec licences, D4): `tech_capacity_buy` — покупка
 * слотов ёмкости за сжигание, `tech_licence_sell` — платная выдача лицензии
 * (обычная проводка между предприятиями), `tech_licence_revoke` — отзыв
 * лицензии с каскадом по потомкам. Реестр лицензий, гарды и проводки — в
 * src/core/licence.ts; здесь только разбор действия и отказ `licence.*`.
 *
 * Заявка уходит только на рынок своего острова (GEO-04): предприятие торгует
 * там, где стоит, и цену берёт с того же рынка.
 *
 * Правила:
 * - `applyAction` не бросает исключений: отклонённое действие возвращает
 *   `{ ok: false, reason }` и не меняет мир;
 * - все условия проверяются ДО изменения, как в сделке рынка и контракта;
 * - слой: action читает market, contracts, enterprise, планету и книгу;
 *   никто из них не импортирует action значениями (planet.ts берёт из него
 *   только типы действий);
 * - случайности и часов в файле нет: результат зависит только от состояния
 *   мира и самого действия, поэтому одинаковый seed и одинаковый список
 *   действий дают одинаковое состояние.
 */
import { balance } from './ledger';
import { stockOf, storageLimit, type Enterprise } from './enterprise';
import { submitOrder, type Market, type OrderSide } from './market';
import { createContract, PERPETUAL, type Contract } from './contracts';
import {
  applyPlanetBuy,
  applyPlanetSell,
  type Planet,
  type PlanetReason,
} from './planet';
import {
  applyCapacityBuy,
  applyLicenceRevoke,
  applyLicenceSell,
  type LicenceReason,
} from './licence';
import { buyTech, type TechReason, type TechsState } from './tech';
import type { World } from './world';

/**
 * Мир, которого достаточно действию: ядро этапа 1 плюс реестры этапа 2.
 * Сборка такого мира — задача 3e (stage2.ts); здесь только требование к форме.
 */
export interface ActionWorld extends World {
  /** Рынки по id острова: цены, товары и заявки текущего тика (DEFAULT_ISLAND — мир без островов). */
  readonly markets: ReadonlyMap<string, Market>;
  /** Предприятия системы; порядок хранения свободный. */
  readonly enterprises: readonly Enterprise[];
  /** Контракты поставки; новые действия дописывают сюда. */
  readonly contracts: Contract[];
  /**
   * Планета (spec planet-anchor): особый контрагент вне реестра предприятий,
   * без счёта и без острова. Не задана или null — секции planet в сценарии
   * нет, и любое планетное действие отклоняется с 'planet.no_planet'.
   */
  readonly planet?: Planet | null;
  /**
   * Реестр технологий (spec tech-ladder, D5): лестница планеты, счётчики
   * покупок и владельцы. Не задан — секции techs в сценарии нет, и любое
   * действие tech_buy отклоняется с 'tech.no_techs'.
   */
  readonly techs?: TechsState;
}

/** Заявка предприятия на рынок системы. */
export interface PlaceOrderAction {
  readonly type: 'placeOrder';
  /** id предприятия, подающего заявку. */
  readonly enterpriseId: string;
  /** id товара. */
  readonly good: string;
  /** Сторона: 'buy' или 'sell'. */
  readonly side: OrderSide;
  /** Количество товара (целое, > 0). */
  readonly quantity: number;
}

/** Контракт поставки: поставщик from — получателю to, оплата по расписанию. */
export interface CreateContractAction {
  readonly type: 'createContract';
  /** id предприятия-поставщика (откуда товар). */
  readonly from: string;
  /** id предприятия-получателя (куда товар и кто платит). */
  readonly to: string;
  /** id товара. */
  readonly good: string;
  /** Количество товара за период (целое, > 0). */
  readonly quantityPerPeriod: number;
  /** Цена за единицу в сотых долях кредита (целое, > 0). */
  readonly pricePerUnit: number;
  /** Период в тиках (целое, > 0). */
  readonly periodTicks: number;
  /** Число платежей; не задано — бессрочный (PERPETUAL). */
  readonly totalPayments?: number;
}

/**
 * Продажа предприятия планете: планета покупает товар и платит эмиссией
 * со счёта mint (spec planet-anchor, D3).
 */
export interface PlanetSellAction {
  readonly type: 'planet_sell';
  /** id предприятия-продавца. */
  readonly enterpriseId: string;
  /** id товара. */
  readonly goodId: string;
  /** Количество товара (целое, > 0). */
  readonly quantity: number;
}

/**
 * Покупка предприятия у планеты: предприятие платит на счёт mint с причиной
 * 'market_pay' — деньги уходят из оборота (spec planet-anchor, D4).
 */
export interface PlanetBuyAction {
  readonly type: 'planet_buy';
  /** id предприятия-покупателя. */
  readonly enterpriseId: string;
  /** id товара. */
  readonly goodId: string;
  /** Количество товара (целое, > 0). */
  readonly quantity: number;
}

/**
 * Покупка технологии у планеты (spec tech-ladder, D5): предприятие платит на
 * счёт mint с причиной 'market_pay' — деньги уходят из оборота (сжигание).
 * Продать технологию нельзя (решение владельца 17.12 00:22).
 */
export interface TechBuyAction {
  readonly type: 'tech_buy';
  /** id предприятия-покупателя. */
  readonly enterprise: string;
  /** id технологии. */
  readonly tech: string;
}

/**
 * Покупка слотов ёмкости технологии (spec licences, D4): предприятие платит
 * на счёт mint с причиной 'market_pay' — вливание СГОРАЕТ (Q22), тот же класс
 * сжигания, что `tech_buy` и `planet_buy`.
 */
export interface TechCapacityBuyAction {
  readonly type: 'tech_capacity_buy';
  /** id предприятия-покупателя ёмкости. */
  readonly enterprise: string;
  /** id технологии. */
  readonly tech: string;
  /** Сколько слотов купить, целое ≥ 1. */
  readonly slots: number;
}

/**
 * Продажа лицензии на технологию (spec licences, D4): обычная проводка
 * покупатель → продавец, бесплатной выдачи нет (TEC-06, цена ≥ 1).
 */
export interface TechLicenceSellAction {
  readonly type: 'tech_licence_sell';
  /** id предприятия-продавца лицензии. */
  readonly seller: string;
  /** id предприятия-покупателя лицензии. */
  readonly buyer: string;
  /** id технологии. */
  readonly tech: string;
  /** Цена лицензии в сотых долях кредита, целое ≥ 1. */
  readonly price: number;
}

/**
 * Отзыв лицензии (spec licences, D4): лицензия и все её потомки умирают,
 * денег отзыв не двигает.
 */
export interface LicenceRevokeAction {
  readonly type: 'tech_licence_revoke';
  /** id предприятия-отзывателя (должен быть эмитентом лицензии). */
  readonly enterprise: string;
  /** id технологии. */
  readonly tech: string;
  /** id отзываемой лицензии. */
  readonly licenceId: number;
}

export type Action =
  | PlaceOrderAction
  | CreateContractAction
  | PlanetSellAction
  | PlanetBuyAction
  | TechBuyAction
  | TechCapacityBuyAction
  | TechLicenceSellAction
  | LicenceRevokeAction;

/** Причина отклонения действия. 'ok' — действие применено. */
export type ActionReason =
  | 'ok'
  | 'unknown_action'
  | 'bad_action'
  | 'unknown_enterprise'
  | 'unknown_account'
  | 'unknown_good'
  | 'bad_quantity'
  | 'bad_side'
  | 'bad_contract'
  | 'same_party'
  | 'self_trade'
  | 'no_money'
  | 'no_goods'
  | 'no_space'
  | PlanetReason
  | TechReason
  | LicenceReason;

/** Результат действия: либо применено, либо отклонено с причиной. */
export interface ActionResult {
  readonly ok: boolean;
  /** 'ok' при ok === true; иначе причина отклонения. */
  readonly reason: ActionReason;
}

function reject(reason: ActionReason): ActionResult {
  return { ok: false, reason };
}

function ok(): ActionResult {
  return { ok: true, reason: 'ok' };
}

function findEnterprise(world: ActionWorld, id: string): Enterprise | undefined {
  for (const enterprise of world.enterprises) {
    if (enterprise.id === id) return enterprise;
  }
  return undefined;
}

/** Проверяет, что целое число положительное (для количества, цены, периода). */
function isPositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

/**
 * Заявка. Проверяются предприятие, товар, сторона, количество и ресурсная
 * база (деньги/товар/место). Покупка у себя отклоняется до исполнения: если у
 * предприятия уже стоит встречная заявка на тот же товар, это самоторговля.
 */
function applyPlaceOrder(world: ActionWorld, action: PlaceOrderAction): ActionResult {
  const enterprise = findEnterprise(world, action.enterpriseId);
  if (!enterprise) return reject('unknown_enterprise');
  if (action.side !== 'buy' && action.side !== 'sell') return reject('bad_side');
  if (!isPositiveInt(action.quantity)) return reject('bad_quantity');

  // Заявка идёт только на рынок острова предприятия; рынка нет — это
  // нарушенная сборка мира (валидация сценария такого не допускает).
  const market = world.markets.get(enterprise.island);
  if (market === undefined) {
    throw new Error(`action: у острова "${enterprise.island}" нет рынка`);
  }
  if (!market.goods.has(action.good)) return reject('unknown_good');
  if (!world.ledger.accounts.has(enterprise.accountId)) return reject('unknown_account');

  // Покупка у себя: у предприятия уже стоит встречная заявка на тот же товар.
  const opposite = action.side === 'buy' ? market.sellOrders : market.buyOrders;
  for (const order of opposite) {
    if (order.enterpriseId === enterprise.id && order.good === action.good) {
      return reject('self_trade');
    }
  }

  if (action.side === 'buy') {
    const price = market.prices.get(action.good) ?? 0;
    const cost = action.quantity * price;
    if (balance(world.ledger, enterprise.accountId) < cost) return reject('no_money');
    const limit = storageLimit(enterprise, action.good);
    if (limit !== Number.POSITIVE_INFINITY && stockOf(enterprise, action.good) + action.quantity > limit) {
      return reject('no_space');
    }
  } else if (stockOf(enterprise, action.good) < action.quantity) {
    return reject('no_goods');
  }

  submitOrder(market, {
    enterpriseId: enterprise.id,
    good: action.good,
    side: action.side,
    quantity: action.quantity,
  });
  return ok();
}

/** Контракт. Проверяются стороны, различие сторон и параметры расписания. */
function applyCreateContract(world: ActionWorld, action: CreateContractAction): ActionResult {
  const from = findEnterprise(world, action.from);
  if (!from) return reject('unknown_enterprise');
  const to = findEnterprise(world, action.to);
  if (!to) return reject('unknown_enterprise');
  if (from.id === to.id) return reject('same_party');
  if (typeof action.good !== 'string' || action.good === '') return reject('bad_contract');
  if (!isPositiveInt(action.quantityPerPeriod)) return reject('bad_contract');
  if (!isPositiveInt(action.pricePerUnit)) return reject('bad_contract');
  if (!isPositiveInt(action.periodTicks)) return reject('bad_contract');

  const totalPayments = action.totalPayments ?? PERPETUAL;
  if (totalPayments !== PERPETUAL && !isPositiveInt(totalPayments)) return reject('bad_contract');

  const contract = createContract({
    from: from.id,
    to: to.id,
    good: action.good,
    quantityPerPeriod: action.quantityPerPeriod,
    pricePerUnit: action.pricePerUnit,
    period: action.periodTicks,
    paymentCount: totalPayments,
    createdAtTick: world.tick,
  });
  world.contracts.push(contract);
  return ok();
}

/**
 * Применяет действие к миру и возвращает результат.
 * Не бросает исключений: отклонённое действие не меняет мир, но считается.
 */
export function applyAction(world: ActionWorld, action: Action): ActionResult {
  try {
    switch (action.type) {
      case 'placeOrder':
        return applyPlaceOrder(world, action);
      case 'createContract':
        return applyCreateContract(world, action);
      case 'planet_sell': {
        const outcome = applyPlanetSell(world, action);
        return outcome.ok ? ok() : reject(outcome.reason);
      }
      case 'planet_buy': {
        const outcome = applyPlanetBuy(world, action);
        return outcome.ok ? ok() : reject(outcome.reason);
      }
      case 'tech_buy':
        return buyTech(world, world.ledger, action);
      case 'tech_capacity_buy':
        return applyCapacityBuy(world, action);
      case 'tech_licence_sell':
        return applyLicenceSell(world, action);
      case 'tech_licence_revoke':
        return applyLicenceRevoke(world, action);
      default:
        return reject('unknown_action');
    }
  } catch {
    // Действие приходит извне как данные: защита от малформленного JSON.
    return reject('bad_action');
  }
}
