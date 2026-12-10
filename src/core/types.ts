/**
 * Описание сценария и состояния. Ядро не знает ни про DOM, ни про время
 * реального мира: всё, что можно менять, приходит из JSON-сценария.
 */

export interface ResourceConfig {
  id: string;
  name: string;
  /** Цена при равенстве потоков: предложение = спрос. */
  basePrice: number;
  /** Насколько сильно отклонение потоков двигает цену. */
  elasticity: number;
}

export interface MarketConfig {
  id: string;
  name: string;
  /** id ресурса из resources. */
  resource: string;
  /** Стартовый запас на складе. */
  stock: number;
  /** Максимальная ёмкость склада. */
  capacity: number;
  /** Единиц в час производится. */
  production: number;
  /** Единиц в час потребляется. */
  consumption: number;
}

export interface ShipConfig {
  id: string;
  name: string;
  /** Какой ресурс возит корабль. */
  resource: string;
  capacity: number;
  credits: number;
  /** Часов на переход между рынками. */
  travelHours: number;
}

export interface MarketTuning {
  /** Доля закрытия разрыва между ценой и целевой ценой за час (0..1). */
  adaptation: number;
  /** Максимальное относительное изменение цены за час. */
  maxPriceChange: number;
  /** Амплитуда случайного шума цены за час. */
  volatility: number;
  minPriceFactor: number;
  maxPriceFactor: number;
}

export interface TradeTuning {
  /** Комиссия рынка при покупке и продаже (0..1). */
  fee: number;
  /** Покупать только дешевле basePrice * (1 - buyDiscount). */
  buyDiscount: number;
  /** Продавать только дороже basePrice * (1 + sellPremium). */
  sellPremium: number;
}

export interface Scenario {
  id: string;
  name: string;
  /** Игровая дата старта: дни с 1970-01-01. */
  startEpochDay: number;
  hoursPerDay: number;
  startCredits: number;
  /** Доля стоимости проданного товара, уходящая игроку. */
  taxRate: number;
  /** Содержание одного корабля в час. */
  shipUpkeep: number;
  market: MarketTuning;
  trade: TradeTuning;
  resources: ResourceConfig[];
  markets: MarketConfig[];
  ships: ShipConfig[];
}
