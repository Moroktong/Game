/**
 * Лицензии на технологии (spec licences, TEC-06/08/09): ёмкость за сжигание,
 * платная выдача, цепочка перепродаж и каскадный отзыв.
 *
 * Технология по-прежнему покупается только у планеты и НИКОГДА не продаётся
 * (решение владельца 17.12 00:22, D10): лицензия — отдельный tradable-актив,
 * право применять технологию, но не сама технология. Бесплатной выдачи нет
 * (TEC-06): цена лицензии — целое ≥ 1 (гард `licence.no_free_grant`).
 *
 * Ёмкость (TEC-08, Q22): у предприятия по каждой технологии есть слоты
 * (`slots`), купленные за сжигание: `post(счёт → mint, слоты × slotPrice,
 * 'market_pay')` — тот же класс сжигания, что `planet_buy` и `tech_buy`.
 * Технология без `slotPrice` в сценарии — лицензии по ней ВЫКЛЮЧЕНЫ
 * (`licence.capacity_disabled`): так все прежние сценарии, включая
 * stage2-techs, работают байт в байт как раньше.
 *
 * Инвариант ёмкости (D5): для любой технологии T и предприятия E
 * usedSlots(E, T) ≤ slots(E, T), где usedSlots — число АКТИВНЫХ лицензий T,
 * выданных E. Инвариант держится по построению: выдача сверх ёмкости
 * отклоняется гардом `licence.capacity_full`, отзыв лицензий освобождает
 * слоты. Слот не дублируется при перепродаже (Q4): он считается по выдаче.
 *
 * Право выдачи (D3): предприятие владеет технологией (реестр владельцев
 * tech-ladder) ИЛИ держит ≥ 1 активную лицензию этой технологии. Основание
 * выдачи (`parent`) — 'own', если продавец владеет технологией, иначе
 * наименьший id активной лицензии, которую он держит: так строится дерево
 * лицензий, по которому идёт каскад отзыва (D4).
 *
 * Отзыв (D4): издатель (issuer) снимает свою лицензию вместе со всеми её
 * потомками транзитивно по `parent`; деньги не двигаются, ёмкость и счётчик
 * id не меняются. Независимые ветви выживают.
 *
 * Лицензии влияют на ёмкость, а НЕ на кривую цены технологии (Q25, TEC-07
 * отменён). Планета — не предприятие (C2) и лицензий не выдаёт и не держит.
 *
 * Случайности и часов здесь нет: всё выводится из состояния мира, поэтому
 * одинаковый seed и одинаковые действия дают одинаковый stateHash.
 */
import { compareId } from './energy';
import type {
  ActionResult,
  LicenceRevokeAction,
  TechCapacityBuyAction,
  TechLicenceSellAction,
} from './action';
import type { Enterprise } from './enterprise';
import { balance, MINT_ACCOUNT_ID, post } from './ledger';
import type { TechConfig, TechsState, TechWorld } from './tech';

/**
 * Основание лицензии (D3): 'own' — издатель сам владеет технологией; иначе id
 * активной лицензии этой же технологии, которую издатель держал на момент
 * выдачи (родитель в дереве лицензий).
 */
export type LicenceParent = 'own' | number;

/** Активная лицензия на технологию (D3). */
export interface LicenceRecord {
  /** id лицензии, уникальный внутри технологии: 1, 2, 3, ... (D2). */
  readonly id: number;
  /** id предприятия-издателя (продавца лицензии). */
  readonly issuer: string;
  /** id предприятия-держателя (покупателя лицензии). */
  readonly holder: string;
  /** Основание выдачи: 'own' или id лицензии-родителя. */
  readonly parent: LicenceParent;
}

/** Причина отклонения действия лицензий. Все начинаются с 'licence.'. */
export type LicenceReason =
  | 'licence.no_techs'
  | 'licence.unknown_enterprise'
  | 'licence.unknown_tech'
  | 'licence.capacity_disabled'
  | 'licence.invalid_slots'
  | 'licence.insufficient_funds'
  | 'licence.seller_no_right'
  | 'licence.no_free_grant'
  | 'licence.self_deal'
  | 'licence.capacity_full'
  | 'licence.unknown_licence'
  | 'licence.not_issuer'
  | 'licence.post_failed';

const APPLIED: ActionResult = { ok: true, reason: 'ok' };

function refuse(reason: LicenceReason): ActionResult {
  return { ok: false, reason };
}

function findEnterprise(enterprises: readonly Enterprise[], id: string): Enterprise | undefined {
  for (const enterprise of enterprises) {
    if (enterprise.id === id) return enterprise;
  }
  return undefined;
}

function findTech(configs: readonly TechConfig[], id: string): TechConfig | undefined {
  for (const tech of configs) {
    if (tech.id === id) return tech;
  }
  return undefined;
}

/** Баланс счёта предприятия без исключения: счёта нет — 0. */
function availableMoney(world: TechWorld, enterprise: Enterprise): number {
  return world.ledger.accounts.has(enterprise.accountId)
    ? balance(world.ledger, enterprise.accountId)
    : 0;
}

/** Активные лицензии технологии (D3); нет записи — пустой список. */
export function licencesOf(state: TechsState, techId: string): readonly LicenceRecord[] {
  return state.licences.get(techId) ?? [];
}

/** Купленная ёмкость предприятия по технологии (D2); нет записи — 0. */
export function slotCount(state: TechsState, techId: string, enterpriseId: string): number {
  return state.slots.get(techId)?.get(enterpriseId) ?? 0;
}

/**
 * Занятые слоты (D3): число активных лицензий технологии, ВЫДАННЫХ
 * предприятием. Инвариант D5: usedSlots(E, T) ≤ slotCount(E, T).
 */
export function usedSlots(state: TechsState, techId: string, enterpriseId: string): number {
  let used = 0;
  for (const licence of licencesOf(state, techId)) {
    if (licence.issuer === enterpriseId) used += 1;
  }
  return used;
}

/** Владеет ли предприятие технологией (реестр владельцев tech-ladder, D6). */
export function ownsTech(state: TechsState, techId: string, enterpriseId: string): boolean {
  return state.owners.get(techId)?.has(enterpriseId) === true;
}

/** Держит ли предприятие ≥ 1 активную лицензию технологии. */
export function holdsLicence(state: TechsState, techId: string, enterpriseId: string): boolean {
  for (const licence of licencesOf(state, techId)) {
    if (licence.holder === enterpriseId) return true;
  }
  return false;
}

/** Право выдачи (D3): владеет технологией ИЛИ держит активную лицензию. */
export function hasIssuanceRight(
  state: TechsState,
  techId: string,
  enterpriseId: string,
): boolean {
  return ownsTech(state, techId, enterpriseId) || holdsLicence(state, techId, enterpriseId);
}

/**
 * Основание выдачи (D4): 'own', если предприятие владеет технологией, иначе
 * наименьший id активной лицензии технологии, которую оно держит. Нет права
 * выдачи — null.
 */
export function licenceBasis(
  state: TechsState,
  techId: string,
  enterpriseId: string,
): LicenceParent | null {
  if (ownsTech(state, techId, enterpriseId)) return 'own';
  let best: number | null = null;
  for (const licence of licencesOf(state, techId)) {
    if (licence.holder !== enterpriseId) continue;
    if (best === null || licence.id < best) best = licence.id;
  }
  return best;
}

/**
 * Каскад отзыва (D4): множество id активных лицензий технологии, которые
 * умирают вместе с licenceId, — сама лицензия и все её потомки транзитивно по
 * `parent`. Лицензии нет среди активных — пустое множество.
 */
export function revokeCascade(
  state: TechsState,
  techId: string,
  licenceId: number,
): Set<number> {
  const active = licencesOf(state, techId);
  const dead = new Set<number>();
  let known = false;
  for (const licence of active) {
    if (licence.id === licenceId) known = true;
  }
  if (!known) return dead;

  dead.add(licenceId);
  let grew = true;
  while (grew) {
    grew = false;
    for (const licence of active) {
      if (dead.has(licence.id)) continue;
      const parent = licence.parent;
      if (parent !== 'own' && dead.has(parent)) {
        dead.add(licence.id);
        grew = true;
      }
    }
  }
  return dead;
}

/** Отказ гарда: только причина, без разобранного контекста. */
interface LicenceRefusal {
  readonly reason: LicenceReason;
}

/** Покупка ёмкости: все гарды пройдены (D4). */
interface CapacityBuyResolved {
  readonly reason: null;
  readonly state: TechsState;
  readonly enterprise: Enterprise;
  readonly cost: number;
}

/**
 * Гарды `tech_capacity_buy` (D4) в порядке: реестр технологий, предприятие (как
 * в tech.ts — до гардов D4), технология, включённая ёмкость (slotPrice),
 * количество слотов, деньги (стоимость = слоты × slotPrice).
 */
function resolveCapacityBuy(
  world: TechWorld,
  action: TechCapacityBuyAction,
): CapacityBuyResolved | LicenceRefusal {
  const state = world.techs;
  if (state === undefined) return { reason: 'licence.no_techs' };

  const enterprise = findEnterprise(world.enterprises, action.enterprise);
  if (enterprise === undefined) return { reason: 'licence.unknown_enterprise' };

  const config = findTech(state.techs, action.tech);
  if (config === undefined) return { reason: 'licence.unknown_tech' };
  if (config.slotPrice === undefined) return { reason: 'licence.capacity_disabled' };
  if (!Number.isInteger(action.slots) || action.slots < 1) {
    return { reason: 'licence.invalid_slots' };
  }

  const cost = action.slots * config.slotPrice;
  if (availableMoney(world, enterprise) < cost) return { reason: 'licence.insufficient_funds' };
  return { reason: null, state, enterprise, cost };
}

/**
 * Чистая проверка гардов `tech_capacity_buy`: null — действие прошло бы.
 * Нужна хуку политики (D6), чтобы в мир не уходили заведомо отклонённые
 * действия.
 */
export function checkCapacityBuy(
  world: TechWorld,
  action: TechCapacityBuyAction,
): LicenceReason | null {
  return resolveCapacityBuy(world, action).reason;
}

/**
 * Покупка ёмкости (D4): `tech_capacity_buy`.
 * Успех: `post(счёт → mint, слоты × slotPrice, 'market_pay')` — сжигание, тот
 * же класс, что `planet_buy` и `tech_buy`; затем слоты предприятия растут.
 * При отказе не меняется ничего.
 */
export function applyCapacityBuy(world: TechWorld, action: TechCapacityBuyAction): ActionResult {
  const resolved = resolveCapacityBuy(world, action);
  if (resolved.reason !== null) return refuse(resolved.reason);

  if (
    !post(world.ledger, resolved.enterprise.accountId, MINT_ACCOUNT_ID, resolved.cost, 'market_pay')
  ) {
    return refuse('licence.post_failed');
  }

  // Слоты растут только после успешной проводки.
  const state = resolved.state;
  let perEnterprise = state.slots.get(action.tech);
  if (perEnterprise === undefined) {
    perEnterprise = new Map<string, number>();
    state.slots.set(action.tech, perEnterprise);
  }
  perEnterprise.set(
    resolved.enterprise.id,
    (perEnterprise.get(resolved.enterprise.id) ?? 0) + action.slots,
  );
  return APPLIED;
}

/** Продажа лицензии: все гарды пройдены (D4). */
interface LicenceSellResolved {
  readonly reason: null;
  readonly state: TechsState;
  readonly seller: Enterprise;
  readonly buyer: Enterprise;
  readonly basis: LicenceParent;
}

/**
 * Гарды `tech_licence_sell` (D4) в порядке: реестр технологий, предприятие
 * (как в tech.ts — до гардов D4), технология, право выдачи продавца, цена ≥ 1
 * (бесплатной выдачи нет), сделка не с собой, включённая ёмкость, свободный
 * слот продавца (usedSlots < слоты), деньги покупателя.
 */
function resolveLicenceSell(
  world: TechWorld,
  action: TechLicenceSellAction,
): LicenceSellResolved | LicenceRefusal {
  const state = world.techs;
  if (state === undefined) return { reason: 'licence.no_techs' };

  const seller = findEnterprise(world.enterprises, action.seller);
  if (seller === undefined) return { reason: 'licence.unknown_enterprise' };
  const buyer = findEnterprise(world.enterprises, action.buyer);
  if (buyer === undefined) return { reason: 'licence.unknown_enterprise' };

  const config = findTech(state.techs, action.tech);
  if (config === undefined) return { reason: 'licence.unknown_tech' };

  const basis = licenceBasis(state, action.tech, seller.id);
  if (basis === null) return { reason: 'licence.seller_no_right' };
  if (!Number.isInteger(action.price) || action.price < 1) {
    return { reason: 'licence.no_free_grant' };
  }
  if (action.buyer === action.seller) return { reason: 'licence.self_deal' };
  if (config.slotPrice === undefined) return { reason: 'licence.capacity_disabled' };
  if (usedSlots(state, action.tech, seller.id) >= slotCount(state, action.tech, seller.id)) {
    return { reason: 'licence.capacity_full' };
  }
  if (availableMoney(world, buyer) < action.price) return { reason: 'licence.insufficient_funds' };

  return { reason: null, state, seller, buyer, basis };
}

/**
 * Чистая проверка гардов `tech_licence_sell`: null — действие прошло бы.
 * Нужна хуку политики (D6).
 */
export function checkLicenceSell(
  world: TechWorld,
  action: TechLicenceSellAction,
): LicenceReason | null {
  return resolveLicenceSell(world, action).reason;
}

/**
 * Продажа лицензии (D4): `tech_licence_sell`.
 * Успех: `post(счёт покупателя → счёт продавца, цена, 'market_pay')` — обычные
 * деньги между предприятиями (не сжигание и не эмиссия), затем новая активная
 * лицензия с очередным id и основанием `parent`. Технология и её владельцы не
 * меняются никогда (D10). При отказе не меняется ничего.
 */
export function applyLicenceSell(world: TechWorld, action: TechLicenceSellAction): ActionResult {
  const resolved = resolveLicenceSell(world, action);
  if (resolved.reason !== null) return refuse(resolved.reason);

  if (
    !post(
      world.ledger,
      resolved.buyer.accountId,
      resolved.seller.accountId,
      action.price,
      'market_pay',
    )
  ) {
    return refuse('licence.post_failed');
  }

  // Запись лицензии и счётчик id меняются только после успешной проводки.
  // nextLicenceId — СЛЕДУЮЩИЙ id: запись 0/нет — лицензий ещё не было, значит
  // первый id = 1; после выдачи id X счётчик становится X + 1.
  const state = resolved.state;
  const stored = state.nextLicenceId.get(action.tech) ?? 0;
  const id = stored === 0 ? 1 : stored;
  state.nextLicenceId.set(action.tech, id + 1);
  let list = state.licences.get(action.tech);
  if (list === undefined) {
    list = [];
    state.licences.set(action.tech, list);
  }
  list.push({ id, issuer: resolved.seller.id, holder: resolved.buyer.id, parent: resolved.basis });
  return APPLIED;
}

/** Отзыв лицензии: все гарды пройдены (D4). */
interface RevokeResolved {
  readonly reason: null;
  readonly state: TechsState;
  readonly dead: Set<number>;
}

/**
 * Гарды `tech_licence_revoke` (D4) в порядке: реестр технологий, предприятие
 * (как в tech.ts — до гардов D4), технология, существование активной лицензии,
 * издатель (отзывать может только тот, кто выдал).
 */
function resolveRevoke(
  world: TechWorld,
  action: LicenceRevokeAction,
): RevokeResolved | LicenceRefusal {
  const state = world.techs;
  if (state === undefined) return { reason: 'licence.no_techs' };

  if (findEnterprise(world.enterprises, action.enterprise) === undefined) {
    return { reason: 'licence.unknown_enterprise' };
  }
  if (findTech(state.techs, action.tech) === undefined) {
    return { reason: 'licence.unknown_tech' };
  }

  let licence: LicenceRecord | undefined;
  for (const record of licencesOf(state, action.tech)) {
    if (record.id === action.licenceId) licence = record;
  }
  if (licence === undefined) return { reason: 'licence.unknown_licence' };
  if (licence.issuer !== action.enterprise) return { reason: 'licence.not_issuer' };

  return { reason: null, state, dead: revokeCascade(state, action.tech, action.licenceId) };
}

/**
 * Отзыв лицензии с каскадом (D4): `tech_licence_revoke`.
 * Успех: из активных лицензий технологии убираются сама лицензия и все её
 * потомки. Деньги не двигаются вовсе, ёмкость (slots) и счётчик nextLicenceId
 * не меняются: отзыв лишь освобождает занятые слоты издателя.
 */
export function applyLicenceRevoke(
  world: TechWorld,
  action: LicenceRevokeAction,
): ActionResult {
  const resolved = resolveRevoke(world, action);
  if (resolved.reason !== null) return refuse(resolved.reason);

  const state = resolved.state;
  const remaining = licencesOf(state, action.tech).filter(
    (licence) => !resolved.dead.has(licence.id),
  );
  state.licences.set(action.tech, remaining);
  return APPLIED;
}

/**
 * Условные ключи канонического вида технологии (D7, spec licences):
 * `slots` (пары [id предприятия, слоты] по возрастанию id, только > 0),
 * `licences` (четвёрки [id, issuer, holder, parent] по возрастанию id),
 * `nextLicenceId` (> 0). Ключи добавляются в этом фиксированном порядке и
 * только непустые/ненулевые. Ни одного — null: строка канонического вида
 * остаётся тройкой tech-ladder, и прежние пины (stage2-techs) не меняются.
 */
export function licenceCanonical(
  state: TechsState,
  techId: string,
): Record<string, unknown> | null {
  const slots: [string, number][] = [];
  const perEnterprise = state.slots.get(techId);
  if (perEnterprise !== undefined) {
    for (const [enterpriseId, count] of perEnterprise) {
      if (count > 0) slots.push([enterpriseId, count]);
    }
    slots.sort((left, right) => compareId(left[0], right[0]));
  }

  const licences: [number, string, string, LicenceParent][] = [...licencesOf(state, techId)]
    .sort((left, right) => left.id - right.id)
    .map((licence) => [licence.id, licence.issuer, licence.holder, licence.parent]);

  const nextLicenceId = state.nextLicenceId.get(techId) ?? 0;

  const extras: Record<string, unknown> = {};
  if (slots.length > 0) extras.slots = slots;
  if (licences.length > 0) extras.licences = licences;
  if (nextLicenceId > 0) extras.nextLicenceId = nextLicenceId;

  return Object.keys(extras).length === 0 ? null : extras;
}
