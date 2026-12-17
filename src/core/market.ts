/**
 * Рынок системы: локальные цены, заявки на один тик, атомарные сделки.
 *
 * Товары задаются данными: у каждого basePrice, adjustRateBp, floor, cap — целые.
 * Цена: одно целое текущее значение на товар.
 * Каждый тик: спрос = сумма заявок покупки, предложение = сумма заявок продажи.
 * Новая цена = старая + старая * (спрос - предложение) / max(спрос, предложение, 1) * adjustRateBp / 10000,
 * зажатая между floor и cap. Только целочисленная арифметика.
 * Заявки живут один тик. Сделка по цене рынка на начало тика.
 * Покупатели обслуживаются по возрастанию id предприятия, пока хватает предложения;
 * продавцы так же по id. Комиссии нет. Покупка у себя запрещена.
 * Сделка = одна проводка market_pay + передача товара между складами одной функцией.
 */
import { balance, post, type Ledger } from './ledger';
import { stockOf, storageLimit, type Enterprise } from './enterprise';
import { compareId } from './energy';

/** Конфигурация товара на рынке. */
export interface GoodConfig {
  /** id товара (например, 'ore', 'metal', 'parts'). */
  readonly id: string;
  /** Базовая цена в сотых долях кредита. */
  readonly basePrice: number;
  /** Скорость корректировки в базисных пунктах (1/10000). */
  readonly adjustRateBp: number;
  /** Нижняя граница цены. */
  readonly floor: number;
  /** Верхняя граница цены. */
  readonly cap: number;
  /**
   * Вес единицы товара (целое ≥ 1); не задан — 1. Входит в грузоподъёмность
   * корабля (spec geo-freight): единиц товара не больше floor(capacityWeight / weightPerUnit).
   */
  readonly weightPerUnit?: number;
  /**
   * Объём единицы товара (целое ≥ 1); не задан — 1. Единиц товара не больше
   * floor(capacityVolume / volumePerUnit).
   */
  readonly volumePerUnit?: number;
}

/** Конфигурация рынка. */
export interface MarketConfig {
  /** Товары, торгуемые на этом рынке. */
  readonly goods: readonly GoodConfig[];
}

/** Сторона заявки. */
export type OrderSide = 'buy' | 'sell';

/** Заявка предприятия. */
export interface Order {
  /** id предприятия, подавшего заявку. */
  readonly enterpriseId: string;
  /** id товара. */
  readonly good: string;
  /** Сторона: 'buy' или 'sell'. */
  readonly side: OrderSide;
  /** Количество товара (целое, > 0). */
  readonly quantity: number;
}

/** Внутреннее состояние заявки с полем для отслеживания остатка. */
interface ActiveOrder {
  readonly enterpriseId: string;
  readonly good: string;
  readonly side: OrderSide;
  readonly price: number;
  quantity: number;
}

/** Состояние рынка. */
export interface Market {
  /** Текущие цены по товарам (id -> цена в сотых долях). */
  readonly prices: Map<string, number>;
  /** Конфигурация товаров. */
  readonly goods: Map<string, GoodConfig>;
  /** Заявки на покупку текущего тика. */
  readonly buyOrders: Order[];
  /** Заявки на продажу текущего тика. */
  readonly sellOrders: Order[];
}

function checkWhole(label: string, value: number): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`market: ${label} должна быть целой неотрицательной, получено ${value}`);
  }
}

function checkPositive(label: string, value: number): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`market: ${label} должна быть целой положительной, получено ${value}`);
  }
}

/** Создаёт рынок из конфигурации. Начальные цены = basePrice. */
export function createMarket(config: MarketConfig): Market {
  const goods = new Map<string, GoodConfig>();
  const prices = new Map<string, number>();

  for (const good of config.goods) {
    checkWhole(`basePrice товара "${good.id}"`, good.basePrice);
    checkWhole(`adjustRateBp товара "${good.id}"`, good.adjustRateBp);
    checkWhole(`floor товара "${good.id}"`, good.floor);
    checkWhole(`cap товара "${good.id}"`, good.cap);
    if (good.floor > good.cap) {
      throw new Error(`market: floor товара "${good.id}" (${good.floor}) > cap (${good.cap})`);
    }
    if (good.basePrice < good.floor || good.basePrice > good.cap) {
      throw new Error(`market: basePrice товара "${good.id}" (${good.basePrice}) вне границ [${good.floor}, ${good.cap}]`);
    }
    // Вес и объём единицы товара необязательны: не заданы — единица.
    if (good.weightPerUnit !== undefined) {
      checkPositive(`weightPerUnit товара "${good.id}"`, good.weightPerUnit);
    }
    if (good.volumePerUnit !== undefined) {
      checkPositive(`volumePerUnit товара "${good.id}"`, good.volumePerUnit);
    }
    if (goods.has(good.id)) {
      throw new Error(`market: товар "${good.id}" объявлен дважды`);
    }
    goods.set(good.id, good);
    prices.set(good.id, good.basePrice);
  }

  return {
    prices,
    goods,
    buyOrders: [],
    sellOrders: [],
  };
}

/** Добавляет заявку в рынок. Заявка живёт один тик. */
export function submitOrder(market: Market, order: Order): void {
  if (!market.goods.has(order.good)) {
    throw new Error(`market: товар "${order.good}" не торгуется на этом рынке`);
  }
  checkPositive(`quantity заявки`, order.quantity);
  if (order.side !== 'buy' && order.side !== 'sell') {
    throw new Error(`market: сторона заявки должна быть 'buy' или 'sell', получено ${order.side}`);
  }

  if (order.side === 'buy') {
    market.buyOrders.push(order);
  } else {
    market.sellOrders.push(order);
  }
}

/**
 * Пытается исполнить сделку между покупателем и продавцом.
 * Возвращает true, если сделка прошла, false — если отклонена (деньги, товар, место).
 * Атомарна: либо всё меняется, либо ничего.
 */
function tryExecuteTrade(
  buyerId: string,
  sellerId: string,
  good: string,
  quantity: number,
  price: number,
  enterprises: readonly Enterprise[],
  ledger: Ledger,
): boolean {
  if (buyerId === sellerId) return false;

  const buyer = enterprises.find((e) => e.id === buyerId);
  const seller = enterprises.find((e) => e.id === sellerId);
  if (!buyer || !seller) return false;

  const buyerAccount = buyer.accountId;
  const sellerAccount = seller.accountId;

  // Проверка денег у покупателя
  const cost = quantity * price;
  if (balance(ledger, buyerAccount) < cost) return false;

  // Проверка товара у продавца
  const sellerStock = stockOf(seller, good);
  if (sellerStock < quantity) return false;

  // Проверка места на складе у покупателя
  const buyerLimit = storageLimit(buyer, good);
  const buyerStock = stockOf(buyer, good);
  if (buyerLimit !== Number.POSITIVE_INFINITY && buyerStock + quantity > buyerLimit) return false;

  // Все проверки пройдены — выполняем атомарно
  // 1. Проводка: деньги от покупателя к продавцу
  const posted = post(ledger, buyerAccount, sellerAccount, cost, 'market_pay');
  if (!posted) return false;

  // 2. Передача товара: списываем у продавца, зачисляем покупателю
  seller.stock[good] = sellerStock - quantity;
  buyer.stock[good] = buyerStock + quantity;

  return true;
}

/** Один тик рынка: исполняет заявки, пересчитывает цены, очищает заявки. */
export function stepMarket(
  market: Market,
  enterprises: readonly Enterprise[],
  ledger: Ledger,
  tick: number,
): Market {
  ledger.tick = tick;

  // Группируем заявки по товарам
  const buyByGood = new Map<string, ActiveOrder[]>();
  const sellByGood = new Map<string, ActiveOrder[]>();

  for (const order of market.buyOrders) {
    const price = market.prices.get(order.good) ?? 0;
    const active: ActiveOrder = {
      enterpriseId: order.enterpriseId,
      good: order.good,
      side: 'buy',
      price,
      quantity: order.quantity,
    };
    const arr = buyByGood.get(order.good) ?? [];
    arr.push(active);
    buyByGood.set(order.good, arr);
  }

  for (const order of market.sellOrders) {
    const price = market.prices.get(order.good) ?? 0;
    const active: ActiveOrder = {
      enterpriseId: order.enterpriseId,
      good: order.good,
      side: 'sell',
      price,
      quantity: order.quantity,
    };
    const arr = sellByGood.get(order.good) ?? [];
    arr.push(active);
    sellByGood.set(order.good, arr);
  }

  // Сортируем покупателей и продавцов по id предприятия
  for (const arr of buyByGood.values()) {
    arr.sort((a, b) => compareId(a.enterpriseId, b.enterpriseId));
  }
  for (const arr of sellByGood.values()) {
    arr.sort((a, b) => compareId(a.enterpriseId, b.enterpriseId));
  }

  // Исполняем сделки по каждому товару
  for (const [good, buyers] of buyByGood) {
    const sellers = sellByGood.get(good);
    if (!sellers || sellers.length === 0) continue;

    let sellerIndex = 0;
    for (const buyer of buyers) {
      while (buyer.quantity > 0 && sellerIndex < sellers.length) {
        const seller = sellers[sellerIndex];
        if (seller.quantity === 0) {
          sellerIndex++;
          continue;
        }

        const tradeQty = Math.min(buyer.quantity, seller.quantity);
        const executed = tryExecuteTrade(
          buyer.enterpriseId,
          seller.enterpriseId,
          good,
          tradeQty,
          buyer.price, // цена на начало тика
          enterprises,
          ledger,
        );

        if (executed) {
          buyer.quantity -= tradeQty;
          seller.quantity -= tradeQty;
        }

        if (seller.quantity === 0) {
          sellerIndex++;
        }
        // Если сделка не прошла — переходим к следующему продавцу,
        // иначе зацикливаемся на одной паре (нет денег, нет товара, нет места, сам себе).
        if (!executed) {
          sellerIndex++;
        }
      }
    }
  }

  // Пересчёт цен для следующего тика
  // Спрос = сумма исходных заявок покупки, предложение = сумма исходных заявок продажи
  for (const [good, config] of market.goods) {
    let demand = 0;
    for (const order of market.buyOrders) {
      if (order.good === good) demand += order.quantity;
    }
    let supply = 0;
    for (const order of market.sellOrders) {
      if (order.good === good) supply += order.quantity;
    }

    const oldPrice = market.prices.get(good) ?? config.basePrice;
    const maxDS = Math.max(demand, supply, 1);
    // delta = oldPrice * (demand - supply) * adjustRateBp / (maxDS * 10000)
    const numerator = oldPrice * (demand - supply) * config.adjustRateBp;
    const denominator = maxDS * 10000;
    const delta = Math.trunc(numerator / denominator);
    let newPrice = oldPrice + delta;
    if (newPrice < config.floor) newPrice = config.floor;
    if (newPrice > config.cap) newPrice = config.cap;
    market.prices.set(good, newPrice);
  }

  // Очищаем заявки
  market.buyOrders.length = 0;
  market.sellOrders.length = 0;

  return market;
}
