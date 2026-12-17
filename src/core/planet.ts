/**
 * Планета (spec planet-anchor): особый контрагент ВНЕ реестра предприятий.
 *
 * У планеты нет счёта в книге, нет острова и нет местоположения: это не
 * предприятие, в реестр предприятий, доли и рынок она не входит. Деньги за
 * сделки с ней двигаются только проводками книги, поэтому эмиссия и сжигание
 * остаются обычными проводками со счётом mint:
 * - планета ПОКУПАЕТ у предприятия (`planet_sell`) — эмиссия
 *   post(mint → счёт, quantity × bid, 'emission'), денег в обороте становится
 *   больше;
 * - планета ПРОДАЁТ предприятию (`planet_buy`) — платёж НА счёт mint с
 *   причиной 'market_pay' (не эмиссия): баланс mint растёт (меньше минуса),
 *   то есть выпущенных денег в обороте становится меньше — сжигание.
 *
 * Цены считаются на месте, целочисленно, без потолка и без остановки (канон C3):
 *   bid(g) = bidStart(g) + received(g) × risePerUnit(g)
 *   ask(g) = bid(g) + ceil_div(bid(g) × premiumBp, 10000)
 * Единственное изменяемое состояние планеты — `received`: сколько единиц
 * каждого товара планета КУПИЛА у предприятий. Собственные продажи планеты
 * received не меняют (bid растёт только от полученного).
 *
 * Случайности и часов здесь нет: результат зависит только от состояния мира.
 */
import { compareId, type Stock } from './energy';
import { balance, MINT_ACCOUNT_ID, post, type Ledger } from './ledger';
import { stockOf, storageLimit, type Enterprise } from './enterprise';
import type { GoodConfig } from './market';
import type { PlanetBuyAction, PlanetSellAction } from './action';

/** Премия планеты по умолчанию: 2000 bp = 20 % (канон владельца). */
export const DEFAULT_PLANET_PREMIUM_BP = 2000;

/** Ставки одного товара из сценария: чего нет — берётся по умолчанию (D1). */
export interface PlanetGoodInput {
  /** id товара сценария. */
  readonly id: string;
  /** Начальный bid, целое ≥ 0; не задано — basePrice товара. */
  readonly bidStart?: number;
  /** Прирост bid за каждую купленную единицу, целое ≥ 0; не задано — 0. */
  readonly risePerUnit?: number;
}

/** Секция planet сценария (spec planet-anchor, D1). */
export interface PlanetConfig {
  /** Премия ask над bid в базисных пунктах, целое ≥ 0; не задано — 2000. */
  readonly premiumBp?: number;
  /** Исключения по товарам; товары не из списка торгуются на умолчаниях. */
  readonly goods?: readonly PlanetGoodInput[];
}

/** Ставки планеты по одному товару: неизменяемая часть конфигурации. */
export interface PlanetGood {
  readonly bidStart: number;
  readonly risePerUnit: number;
}

/**
 * Планета мира. `perGood` покрывает ВСЕ товары сценария: планета торгует
 * любым товаром, у необъявленного товара ставки по умолчанию.
 */
export interface Planet {
  readonly premiumBp: number;
  readonly perGood: ReadonlyMap<string, PlanetGood>;
  /**
   * Сколько единиц каждого товара планета купила у предприятий (накопленно).
   * Единственное изменяемое состояние планеты; ключа нет — ноль.
   */
  readonly received: Stock;
}

/**
 * Мир, которого достаточно планете: книга, предприятия и сама планета.
 * `planet` необязателен: у мира без секции planet его нет (или он null), и
 * тогда любое планетное действие отклоняется с 'planet.no_planet'.
 */
export interface PlanetWorld {
  readonly planet?: Planet | null;
  readonly ledger: Ledger;
  readonly enterprises: readonly Enterprise[];
}

/** Причина отклонения планетного действия. Все начинаются с 'planet.'. */
export type PlanetReason =
  | 'planet.no_planet'
  | 'planet.unknown_enterprise'
  | 'planet.unknown_good'
  | 'planet.bad_quantity'
  | 'planet.no_stock'
  | 'planet.zero_amount'
  | 'planet.no_money'
  | 'planet.no_room'
  | 'planet.post_failed';

/** Исход планетного действия: либо применено, либо отказ с причиной. */
export type PlanetOutcome = { readonly ok: true } | { readonly ok: false; readonly reason: PlanetReason };

const APPLIED: PlanetOutcome = { ok: true };

function refuse(reason: PlanetReason): PlanetOutcome {
  return { ok: false, reason };
}

function isWholeNonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/**
 * Разбирает и проверяет секцию planet сценария (D1, D8).
 * Возвращает свежую планету: premiumBp, ставки по ВСЕМ товарам сценария и
 * пустой received. Бросает Error в стиле валидаторов stage2 при нарушении:
 * - premiumBp не целое или отрицательное;
 * - запись goods ссылается на неизвестный товар;
 * - товар указан в goods дважды;
 * - bidStart или risePerUnit не целое или отрицательное.
 * Товары, которых нет в goods, получают bidStart = basePrice и risePerUnit = 0.
 */
export function parsePlanet(
  scenarioId: string,
  config: PlanetConfig,
  goods: readonly GoodConfig[],
): Planet {
  const prefix = `stage2: сценарий "${scenarioId}" planet`;

  const premiumBp = config.premiumBp ?? DEFAULT_PLANET_PREMIUM_BP;
  if (!isWholeNonNegative(premiumBp)) {
    throw new Error(
      `${prefix}: premiumBp должно быть целым неотрицательным, получено ${String(config.premiumBp)}`,
    );
  }

  const goodsById = new Map<string, GoodConfig>();
  for (const good of goods) {
    goodsById.set(good.id, good);
  }

  // Умолчания для всех товаров сценария: планета торгует любым товаром.
  const perGood = new Map<string, PlanetGood>();
  for (const good of goods) {
    perGood.set(good.id, { bidStart: good.basePrice, risePerUnit: 0 });
  }

  const rows = config.goods ?? [];
  const seen = new Set<string>();
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    const label = `goods[${index}]`;
    const base = goodsById.get(row.id);
    if (base === undefined) {
      throw new Error(`${prefix} ${label}: неизвестный товар "${String(row.id)}"`);
    }
    if (seen.has(row.id)) {
      throw new Error(`${prefix} ${label}: товар "${row.id}" указан дважды`);
    }
    seen.add(row.id);

    const bidStart = row.bidStart ?? base.basePrice;
    if (!isWholeNonNegative(bidStart)) {
      throw new Error(
        `${prefix} ${label}: bidStart должно быть целым неотрицательным, получено ${String(row.bidStart)}`,
      );
    }
    const risePerUnit = row.risePerUnit ?? 0;
    if (!isWholeNonNegative(risePerUnit)) {
      throw new Error(
        `${prefix} ${label}: risePerUnit должно быть целым неотрицательным, получено ${String(row.risePerUnit)}`,
      );
    }
    perGood.set(row.id, { bidStart, risePerUnit });
  }

  return { premiumBp, perGood, received: {} };
}

/** Сколько единиц товара планета уже купила у предприятий. */
export function planetReceived(planet: Planet, good: string): number {
  return planet.received[good] ?? 0;
}

/**
 * Цена, по которой планета покупает товар: bidStart + received × risePerUnit.
 * Монотонно не убывает по received; потолка и остановки нет (канон C3).
 * Неизвестный товар — 0 (гарды действий отсекают его раньше).
 */
export function planetBid(planet: Planet, good: string): number {
  const rates = planet.perGood.get(good);
  if (rates === undefined) return 0;
  return rates.bidStart + planetReceived(planet, good) * rates.risePerUnit;
}

/**
 * Цена, по которой планета продаёт товар: bid + ceil(bid × premiumBp / 10000).
 * Только целые числа: при premiumBp = 2000 выходит ровно ask ≥ bid × 1.2.
 */
export function planetAsk(planet: Planet, good: string): number {
  const bid = planetBid(planet, good);
  return bid + ceilDiv(bid * planet.premiumBp, 10000);
}

/** Целое деление с округлением вверх: floor((a + b − 1) / b), b > 0. */
function ceilDiv(a: number, b: number): number {
  return Math.floor((a + b - 1) / b);
}

/**
 * Канонический вид планеты (D6): пары [goodId, received] только для товаров
 * с received > 0, по возрастанию id товара. premiumBp, bidStart и risePerUnit —
 * конфигурация и в каноническое состояние не входят.
 */
export function planetCanonical(planet: Planet): [string, number][] {
  const rows: [string, number][] = [];
  for (const good of Object.keys(planet.received)) {
    const amount = planet.received[good] ?? 0;
    if (amount > 0) rows.push([good, amount]);
  }
  rows.sort((left, right) => compareId(left[0], right[0]));
  return rows;
}

function findEnterprise(enterprises: readonly Enterprise[], id: string): Enterprise | undefined {
  for (const enterprise of enterprises) {
    if (enterprise.id === id) return enterprise;
  }
  return undefined;
}

/**
 * Действие `planet_sell` — предприятие продаёт товар планете (D3).
 * Планета платит эмиссией со счёта mint. Все гарды проверяются ДО проводки;
 * состояние меняется только после успешной проводки: received растёт, склад
 * предприятия уменьшается. Неудачная проводка не меняет ничего.
 */
export function applyPlanetSell(world: PlanetWorld, action: PlanetSellAction): PlanetOutcome {
  const planet = world.planet ?? null;
  if (planet === null) return refuse('planet.no_planet');

  const enterprise = findEnterprise(world.enterprises, action.enterpriseId);
  if (enterprise === undefined) return refuse('planet.unknown_enterprise');
  if (!planet.perGood.has(action.goodId)) return refuse('planet.unknown_good');
  if (!Number.isInteger(action.quantity) || action.quantity < 1) return refuse('planet.bad_quantity');

  const stock = stockOf(enterprise, action.goodId);
  if (stock < action.quantity) return refuse('planet.no_stock');

  const amount = action.quantity * planetBid(planet, action.goodId);
  if (!Number.isInteger(amount) || amount < 1) return refuse('planet.zero_amount');

  // Деньги уходят только проводкой: эмиссия со счёта mint (ledger.ts:163/166).
  if (!post(world.ledger, MINT_ACCOUNT_ID, enterprise.accountId, amount, 'emission')) {
    return refuse('planet.post_failed');
  }

  // received и склад меняются вместе и только после успешной проводки.
  planet.received[action.goodId] = planetReceived(planet, action.goodId) + action.quantity;
  enterprise.stock[action.goodId] = stock - action.quantity;
  return APPLIED;
}

/**
 * Действие `planet_buy` — предприятие покупает товар у планеты (D4).
 * Платёж идёт НА счёт mint с причиной 'market_pay' (не эмиссия): выпущенных
 * денег в обороте становится меньше — сжигание. received не меняется: bid
 * растёт только от того, что планета купила сама.
 */
export function applyPlanetBuy(world: PlanetWorld, action: PlanetBuyAction): PlanetOutcome {
  const planet = world.planet ?? null;
  if (planet === null) return refuse('planet.no_planet');

  const enterprise = findEnterprise(world.enterprises, action.enterpriseId);
  if (enterprise === undefined) return refuse('planet.unknown_enterprise');
  if (!planet.perGood.has(action.goodId)) return refuse('planet.unknown_good');
  if (!Number.isInteger(action.quantity) || action.quantity < 1) return refuse('planet.bad_quantity');

  const amount = action.quantity * planetAsk(planet, action.goodId);
  if (!Number.isInteger(amount) || amount < 1) return refuse('planet.zero_amount');

  // Счёта нет — проводка всё равно не прошла бы; баланс читаем без исключения.
  const available = world.ledger.accounts.has(enterprise.accountId)
    ? balance(world.ledger, enterprise.accountId)
    : 0;
  if (available < amount) return refuse('planet.no_money');

  const stock = stockOf(enterprise, action.goodId);
  const limit = storageLimit(enterprise, action.goodId);
  if (limit !== Number.POSITIVE_INFINITY && stock + action.quantity > limit) {
    return refuse('planet.no_room');
  }

  if (!post(world.ledger, enterprise.accountId, MINT_ACCOUNT_ID, amount, 'market_pay')) {
    return refuse('planet.post_failed');
  }

  enterprise.stock[action.goodId] = stock + action.quantity;
  return APPLIED;
}
