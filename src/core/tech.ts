/**
 * Технологии (spec tech-ladder): лестница технологий планеты, покупка за
 * сжигание и кривая цены 0.7^n.
 *
 * Технологии открывает планета своим развитием (PLN-04): метрика развития —
 * суммарный принятый объём `totalReceived` (сумма `received` по всем товарам
 * планеты). Лестница задаётся секцией сценария `techs` в порядке открытия
 * (D1); пороги строго растут. Статус тира НЕ хранится и выводится из планеты
 * (D3): тир k открыт, если `totalReceived >= openAtReceived[k]`; купить тир k
 * в космосе можно, только когда планета открыла СЛЕДУЮЩИЙ тир (TEC-01/02:
 * технология устаревает у планеты — тогда её продают предприятиям). Последний
 * тир открывается, но не покупается никогда: следующего тира нет.
 *
 * Цена (D4) — только целые числа, детерминированно, по счётчику ПОКУПОК n
 * технологии (монотонен, не сбрасывается):
 *   price(0) = basePrice;
 *   price(n+1) = max(priceFloor, trunc(price(n) × 7000 / 10000)).
 * Покупатель номер n+1 платит price(n): первый — basePrice, второй — 70 % от
 * него (округление вниз на каждом шаге, та же дисциплина trunc, что у дельты
 * цены рынка), и так далее до пола.
 *
 * Покупка (D5, TEC-05 / решение C1): платёж уходит НА счёт mint с причиной
 * 'market_pay' — как у `planet_buy` (ADR 36): баланс mint растёт (меньше
 * минуса), выпущенных денег в обороте становится меньше, то есть платёж за
 * технологию СЖИГАЕТСЯ. Отдельная причина `tech_pay` отложена до owner-merge:
 * POSTING_REASONS — закрытый список в защищённой книге.
 *
 * Приобретённая технология остаётся у предприятия навсегда (D6): у технологии
 * множество владельцев, у предприятия — множество технологий; продать
 * технологию нельзя (решение владельца 17.12 00:22). Реестр владельцев и
 * счётчики покупок входят в каноническое состояние (сборка — в stage2.ts, D8).
 *
 * Лицензии (spec licences, D2/D7): у каждой технологии есть необязательная
 * ёмкость — слоты предприятий, активные лицензии и счётчик их id. Сами
 * переходы лицензий, гарды и канонические ключи живут в src/core/licence.ts;
 * здесь только поля состояния и сборка строки канонического вида.
 *
 * Случайности и часов здесь нет: всё выводится из состояния мира, поэтому
 * одинаковый seed и одинаковые действия дают одинаковый stateHash. Про
 * производство и способности предприятий модуль не знает: в этом срезе эффекта
 * на выпуск нет (D11).
 */
import { compareId } from './energy';
import type { ActionResult, TechBuyAction } from './action';
import type { Enterprise } from './enterprise';
import { licenceCanonical, type LicenceRecord } from './licence';
import { balance, MINT_ACCOUNT_ID, post, type Ledger } from './ledger';
import { planetReceived, type Planet } from './planet';

/** Конфигурация одной технологии из сценария (D1). */
export interface TechConfig {
  /** id технологии. */
  readonly id: string;
  /** Цена первой покупки, целое ≥ 1 (астрономический старт, TEC-03). */
  readonly basePrice: number;
  /** Пол цены, целое от 1 до basePrice. */
  readonly priceFloor: number;
  /** Порог открытия планетой, целое ≥ 1; строго растёт по массиву. */
  readonly openAtReceived: number;
  /**
   * Цена одного слота ёмкости, целое ≥ 1 (spec licences, D1). Не задано —
   * ёмкость и лицензии по технологии ВЫКЛЮЧЕНЫ (`licence.capacity_disabled`),
   * и поведение прежних сценариев не меняется байт в байт.
   */
  readonly slotPrice?: number;
}

/**
 * Состояние технологий мира (D5/D6): неизменяемая лестница сценария плюс
 * изменяемые счётчик покупок и реестр владельцев. Статус тира не хранится —
 * он выводится из планеты (D3).
 */
export interface TechsState {
  /** Лестница в порядке массива сценария (порядок открытия планетой). */
  readonly techs: TechConfig[];
  /** id технологии → число покупок n (монотонно, не сбрасывается). */
  readonly purchases: Map<string, number>;
  /** id технологии → id предприятий-владельцев. */
  readonly owners: Map<string, Set<string>>;
  /**
   * id технологии → (id предприятия → купленные слоты ёмкости), только > 0
   * (spec licences, D2). Слоты покупаются за сжигание (licence.ts).
   */
  readonly slots: Map<string, Map<string, number>>;
  /** id технологии → активные лицензии в порядке выдачи (spec licences, D2). */
  readonly licences: Map<string, LicenceRecord[]>;
  /**
   * id технологии → следующий id лицензии: 0 (нет записи) — лицензий ещё не
   * выдавали, первый id = 1 (spec licences, D2/D7).
   */
  readonly nextLicenceId: Map<string, number>;
}

/**
 * Мир, которого достаточно технологиям: реестр технологий, планета (её
 * `received`), предприятия и книга. Как PlanetWorld у планеты, это структурный
 * минимум: Stage2World и ActionWorld ему удовлетворяют.
 */
export interface TechWorld {
  readonly techs?: TechsState;
  readonly planet?: Planet | null;
  readonly ledger: Ledger;
  readonly enterprises: readonly Enterprise[];
}

/** Причина отклонения покупки технологии. Все начинаются с 'tech.'. */
export type TechReason =
  | 'tech.no_techs'
  | 'tech.unknown_enterprise'
  | 'tech.unknown_tech'
  | 'tech.not_buyable'
  | 'tech.already_owned'
  | 'tech.insufficient_funds'
  | 'tech.post_failed';

const APPLIED: ActionResult = { ok: true, reason: 'ok' };

function refuse(reason: TechReason): ActionResult {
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

/**
 * Разбирает и проверяет секцию techs сценария (D1, D2).
 * Возвращает свежий реестр: лестницу в порядке массива и пустые счётчики и
 * владельцев. Бросает Error в стиле валидаторов stage2 при нарушении:
 * - id технологии не непустая строка или повторяется;
 * - basePrice не целое ≥ 1 или priceFloor не целое от 1 до basePrice;
 * - openAtReceived не целое ≥ 1;
 * - openAtReceived не больше предыдущего по массиву (пороги строго растут).
 * Секция techs без секции planet проверяется в stage2.ts (D2).
 */
export function parseTechs(scenarioId: string, configs: readonly TechConfig[]): TechsState {
  const techs: TechConfig[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < configs.length; index += 1) {
    const config = configs[index];
    const id = config.id;
    if (typeof id !== 'string' || id === '') {
      throw new Error(
        `stage2: сценарий "${scenarioId}": techs[${index}] — id технологии должен быть непустой строкой`,
      );
    }
    if (seen.has(id)) {
      throw new Error(
        `stage2: сценарий "${scenarioId}" содержит повторение идентификатора технологии "${id}"`,
      );
    }
    seen.add(id);

    const { basePrice, priceFloor, openAtReceived } = config;
    if (
      !Number.isInteger(basePrice) ||
      basePrice < 1 ||
      !Number.isInteger(priceFloor) ||
      priceFloor < 1 ||
      priceFloor > basePrice
    ) {
      throw new Error(
        `stage2: сценарий "${scenarioId}": у технологии "${id}" basePrice должен быть ≥ 1, а priceFloor — от 1 до basePrice`,
      );
    }
    // Лицензии (spec licences, D1): slotPrice необязателен, но если задан —
    // целое ≥ 1; иначе ёмкость по технологии выключена.
    const slotPrice = config.slotPrice;
    if (slotPrice !== undefined && (!Number.isInteger(slotPrice) || slotPrice < 1)) {
      throw new Error(
        `stage2: сценарий "${scenarioId}": у технологии "${id}" slotPrice должен быть ≥ 1`,
      );
    }
    if (!Number.isInteger(openAtReceived) || openAtReceived < 1) {
      throw new Error(
        `stage2: сценарий "${scenarioId}": у технологии "${id}" openAtReceived должно быть целым ≥ 1`,
      );
    }
    const previous = techs[techs.length - 1];
    if (previous !== undefined && openAtReceived <= previous.openAtReceived) {
      throw new Error(
        `stage2: сценарий "${scenarioId}": порог открытия технологии "${id}" должен быть больше предыдущего`,
      );
    }

    techs.push({
      id,
      basePrice,
      priceFloor,
      openAtReceived,
      ...(slotPrice === undefined ? {} : { slotPrice }),
    });
  }

  return {
    techs,
    purchases: new Map<string, number>(),
    owners: new Map<string, Set<string>>(),
    slots: new Map<string, Map<string, number>>(),
    licences: new Map<string, LicenceRecord[]>(),
    nextLicenceId: new Map<string, number>(),
  };
}

/**
 * Развитие планеты (PLN-04): суммарный принятый объём — сумма `received` по
 * всем товарам планеты. Планеты в мире нет — ноль.
 */
export function totalReceived(world: TechWorld): number {
  const planet = world.planet ?? null;
  if (planet === null) return 0;
  let total = 0;
  for (const good of planet.perGood.keys()) {
    total += planetReceived(planet, good);
  }
  return total;
}

/**
 * Покупаема ли технология в космосе (D3, TEC-01/02): тир k открыт планетой
 * (`totalReceived >= openAtReceived[k]`) И тир k+1 существует и тоже открыт.
 * Последний тир не покупается никогда: у него нет следующего. Неизвестная
 * технология и мир без секции techs — false.
 */
export function isTechBuyable(world: TechWorld, techId: string): boolean {
  const state = world.techs;
  if (state === undefined) return false;
  const index = state.techs.findIndex((tech) => tech.id === techId);
  if (index < 0) return false;
  const next = state.techs[index + 1];
  if (next === undefined) return false;
  const received = totalReceived(world);
  return received >= state.techs[index].openAtReceived && received >= next.openAtReceived;
}

/**
 * Цена следующей покупки технологии (D4): price(n) по счётчику покупок
 * n = purchases[techId], где price(0) = basePrice, а
 * price(n+1) = max(priceFloor, trunc(price(n) × 7000 / 10000)).
 * Неизвестная технология или мир без секции techs — 0 (гарды действий
 * отсекают её раньше).
 */
export function techPrice(world: TechWorld, techId: string): number {
  const state = world.techs;
  if (state === undefined) return 0;
  const config = findTech(state.techs, techId);
  if (config === undefined) return 0;
  const purchases = state.purchases.get(techId) ?? 0;
  let price = config.basePrice;
  for (let step = 0; step < purchases; step += 1) {
    price = Math.max(config.priceFloor, Math.trunc((price * 7000) / 10000));
  }
  return price;
}

/**
 * Покупка технологии (D5): действие `tech_buy`.
 * Гарды до проводки: секция techs в мире, существование предприятия (как в
 * planet.ts — до гардов D5), существование технологии, покупаемость (D3),
 * технология ещё не принадлежит предприятию, баланс ≥ цене. Только после всех
 * гардов — проводка `post(счёт предприятия → mint, цена, 'market_pay')`:
 * сжигание, тот же класс, что `planet_buy`. При успехе счётчик покупок +1 и
 * предприятие добавляется во владельцы; при отказе не меняется ничего.
 */
export function buyTech(world: TechWorld, ledger: Ledger, action: TechBuyAction): ActionResult {
  const state = world.techs;
  if (state === undefined) return refuse('tech.no_techs');

  const enterprise = findEnterprise(world.enterprises, action.enterprise);
  if (enterprise === undefined) return refuse('tech.unknown_enterprise');
  if (findTech(state.techs, action.tech) === undefined) return refuse('tech.unknown_tech');
  if (!isTechBuyable(world, action.tech)) return refuse('tech.not_buyable');
  if (state.owners.get(action.tech)?.has(enterprise.id) === true) {
    return refuse('tech.already_owned');
  }

  const price = techPrice(world, action.tech);
  // Счёта нет — проводка всё равно не прошла бы; баланс читаем без исключения.
  const available = ledger.accounts.has(enterprise.accountId)
    ? balance(ledger, enterprise.accountId)
    : 0;
  if (available < price) return refuse('tech.insufficient_funds');

  if (!post(ledger, enterprise.accountId, MINT_ACCOUNT_ID, price, 'market_pay')) {
    return refuse('tech.post_failed');
  }

  // Счётчик покупок и владельцы меняются вместе и только после проводки.
  state.purchases.set(action.tech, (state.purchases.get(action.tech) ?? 0) + 1);
  let owners = state.owners.get(action.tech);
  if (owners === undefined) {
    owners = new Set<string>();
    state.owners.set(action.tech, owners);
  }
  owners.add(enterprise.id);
  return APPLIED;
}

/**
 * Строка канонического вида технологии: тройка [techId, n, owners] плюс, при
 * наличии лицензионного состояния (spec licences, D7), четвёртый элемент —
 * объект с условными ключами slots, licences, nextLicenceId в фиксированном
 * порядке. Нет ни одного ключа — строка остаётся тройкой, поэтому пины
 * сценариев без лицензий (stage2-techs) не меняются байт в байт.
 */
export type TechCanonicalRow =
  | [string, number, string[]]
  | [string, number, string[], Record<string, unknown>];

/**
 * Канонический вид реестра технологий (D8): тройки [techId, n, owners] по
 * возрастанию id технологии, владельцы — по возрастанию id, плюс условные
 * ключи лицензий (spec licences, D7). Конфигурация (basePrice, priceFloor,
 * openAtReceived, slotPrice) и статус тиров в хеш не входят: они выводятся из
 * планеты и лестницы сценария.
 */
export function techsCanonical(state: TechsState): TechCanonicalRow[] {
  const rows: TechCanonicalRow[] = [];
  const ids = state.techs.map((tech) => tech.id).sort(compareId);
  for (const id of ids) {
    const owners = [...(state.owners.get(id) ?? new Set<string>())].sort(compareId);
    const purchases = state.purchases.get(id) ?? 0;
    const extras = licenceCanonical(state, id);
    if (extras === null) rows.push([id, purchases, owners]);
    else rows.push([id, purchases, owners, extras]);
  }
  return rows;
}
