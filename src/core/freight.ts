/**
 * Грузоперевозки (GEO-18): корабли как обычные предприятия, груз в пути и
 * оплата по прибытии.
 *
 * Корабль — не новая сущность верхнего уровня, а предприятие с модулем
 * `ShipModule` (src/core/enterprise.ts). Остров предприятия остаётся домашним
 * (GEO-04 не трогается), фактическое положение корабля живёт отдельно —
 * `world.shipPositions` (id корабля → id острова).
 *
 * Контракт доставки — запись груза в пути (инвариант CONCEPT §14): при отправке
 * количество уходит со склада поставщика и существует ТОЛЬКО в записи контракта;
 * при прибытии оно поступает на склад получателя. Корабль груз на своём складе
 * не держит (модель перевозчика).
 *
 * Деньги за товар и за фрахт проводятся ТОЛЬКО при прибытии (оплата по факту
 * доставки, без предоплаты и без эскроу): получатель → поставщику
 * quantity × pricePerUnit и получатель → кораблю quantity × feePerUnit, обе
 * проводки с причиной `contract_pay`. Новых причин проводок нет.
 *
 * Шаг системы «ships» (R2): (a) отправки, (b) прибытия, (c) ИИ-создание рейсов.
 * ИИ — постоянный приказ «делать прибыль»: каждый свободный корабль детерминированно
 * ищет самый выгодный рейс текущего тика. Случайности нет: шаг зависит только от
 * состояния мира, поэтому одинаковый seed даёт одинаковый stateHash.
 *
 * Ограничение среза: прибытие, заблокированное местом на складе получателя или
 * его балансом, ждёт следующего тика и повторяется — таймаута нет.
 */
import { compareId } from './energy';
import { stockOf, storageLimit, type Enterprise, type ShipModule } from './enterprise';
import { islandDistance, type Geography } from './geography';
import { balance, post } from './ledger';
import type { GoodConfig } from './market';
import type { Stage2World } from './stage2';
import type { LegacySystem } from './systems';

/** Состояние контракта доставки. */
export type FreightState = 'scheduled' | 'in_transit' | 'delivered' | 'failed';

/** Контракт доставки: груз в пути между островами. */
export interface FreightContract {
  /** id контракта: засеянный — явный; созданный ИИ — `auto-${tick}-${shipId}`. */
  readonly id: string;
  /** id предприятия-корабля. */
  readonly ship: string;
  /** id предприятия-поставщика (откуда груз). */
  readonly from: string;
  /** id предприятия-получателя (куда груз и кто платит). */
  readonly to: string;
  /** id товара. */
  readonly good: string;
  /** Количество, целое ≥ 1. */
  readonly quantity: number;
  /** Цена единицы для получателя, целое ≥ 1. */
  readonly pricePerUnit: number;
  /** Фрахт за единицу, целое ≥ 0. */
  readonly feePerUnit: number;
  /** Тик отправки. */
  readonly departTick: number;
  /** Тик прибытия: departTick + islandDistance(from.island, to.island). */
  readonly arrivalTick: number;
  /** Текущее состояние; меняется шагом системы «ships». */
  state: FreightState;
}

/** Засеянный контракт доставки из сценария: тик прибытия считается при создании мира. */
export interface FreightSeed {
  readonly id: string;
  readonly ship: string;
  readonly from: string;
  readonly to: string;
  readonly good: string;
  readonly quantity: number;
  readonly pricePerUnit: number;
  readonly feePerUnit: number;
  readonly departTick: number;
}

/** Секция freight сценария: ставка фрахта и засеянные контракты. */
export interface FreightConfig {
  /** Фрахт за единицу за тик пути, целое ≥ 0. */
  readonly feePerUnitPerTick: number;
  /** Засеянные контракты; не задано — рейсов нет, ИИ работает с пустым реестром. */
  readonly contracts?: readonly FreightSeed[];
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

function isWhole(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/** Первый модуль корабля предприятия; нет — undefined. */
function shipModuleOf(enterprise: Enterprise): ShipModule | undefined {
  for (const module of enterprise.modules) {
    if (module.kind === 'ship') return module;
  }
  return undefined;
}

/**
 * Проверяет секцию freight сценария и собирает засеянные контракты.
 * Бросает Error с сообщением `freight: сценарий "…" …` при нарушении любого
 * условия R1 спеки geo-freight:
 * - feePerUnitPerTick — целое ≥ 0; секция требует географии с маршрутами;
 * - по контракту: id непустой, уникальный и не начинается с 'auto-';
 *   ship/from/to — объявленные предприятия; у корабля есть модуль ship;
 *   from.island ≠ to.island; домашний остров корабля = from.island; товар
 *   объявлен; quantity ≥ 1; pricePerUnit ≥ 1; feePerUnit ≥ 0; departTick ≥ 0;
 *   между островами from и to есть маршрут; не больше одного контракта на корабль.
 * Возвращает свежий массив контрактов в порядке сценария.
 */
export function validateFreight(
  scenarioId: string,
  config: FreightConfig,
  enterprises: readonly Enterprise[],
  goodIds: ReadonlySet<string>,
  geography: Geography | null,
): FreightContract[] {
  const prefix = `freight: сценарий "${scenarioId}"`;

  if (!isWhole(config.feePerUnitPerTick)) {
    throw new Error(
      `${prefix}: feePerUnitPerTick должно быть целым неотрицательным, получено ${String(config.feePerUnitPerTick)}`,
    );
  }
  if (geography === null) {
    throw new Error(`${prefix}: секция freight требует секции islands с маршрутами`);
  }

  const byId = new Map<string, Enterprise>();
  for (const enterprise of enterprises) {
    byId.set(enterprise.id, enterprise);
  }

  const seeds = config.contracts ?? [];
  const contracts: FreightContract[] = [];
  const seenIds = new Set<string>();
  const seenShips = new Set<string>();

  for (let index = 0; index < seeds.length; index += 1) {
    const seed = seeds[index];
    const label = `contracts[${index}]`;

    if (typeof seed.id !== 'string' || seed.id === '') {
      throw new Error(`${prefix} ${label}: id должен быть непустой строкой`);
    }
    if (seed.id.startsWith('auto-')) {
      throw new Error(`${prefix} ${label}: id "${seed.id}" не должен начинаться с "auto-"`);
    }
    if (seenIds.has(seed.id)) {
      throw new Error(`${prefix} ${label}: id "${seed.id}" объявлен дважды`);
    }
    seenIds.add(seed.id);

    const ship = byId.get(seed.ship);
    if (ship === undefined) {
      throw new Error(`${prefix} ${label}: корабль "${seed.ship}" не объявлен среди предприятий`);
    }
    const from = byId.get(seed.from);
    if (from === undefined) {
      throw new Error(`${prefix} ${label}: поставщик "${seed.from}" не объявлен среди предприятий`);
    }
    const to = byId.get(seed.to);
    if (to === undefined) {
      throw new Error(`${prefix} ${label}: получатель "${seed.to}" не объявлен среди предприятий`);
    }
    if (shipModuleOf(ship) === undefined) {
      throw new Error(`${prefix} ${label}: у предприятия "${seed.ship}" нет модуля ship`);
    }
    if (from.island === to.island) {
      throw new Error(
        `${prefix} ${label}: поставщик и получатель на одном острове "${from.island}"`,
      );
    }
    if (ship.island !== from.island) {
      throw new Error(
        `${prefix} ${label}: домашний остров корабля "${seed.ship}" ("${ship.island}") не совпадает с островом поставщика ("${from.island}")`,
      );
    }
    if (!goodIds.has(seed.good)) {
      throw new Error(`${prefix} ${label}: неизвестный товар "${seed.good}"`);
    }
    if (!isPositiveInt(seed.quantity)) {
      throw new Error(`${prefix} ${label}: quantity должно быть целым ≥ 1`);
    }
    if (!isPositiveInt(seed.pricePerUnit)) {
      throw new Error(`${prefix} ${label}: pricePerUnit должно быть целым ≥ 1`);
    }
    if (!isWhole(seed.feePerUnit)) {
      throw new Error(`${prefix} ${label}: feePerUnit должно быть целым неотрицательным`);
    }
    if (!isWhole(seed.departTick)) {
      throw new Error(`${prefix} ${label}: departTick должно быть целым неотрицательным`);
    }
    const distance = islandDistance(geography, from.island, to.island);
    if (distance === null) {
      throw new Error(
        `${prefix} ${label}: между островами "${from.island}" и "${to.island}" нет маршрута`,
      );
    }
    if (seenShips.has(seed.ship)) {
      throw new Error(`${prefix} ${label}: у корабля "${seed.ship}" уже есть контракт`);
    }
    seenShips.add(seed.ship);

    contracts.push({
      id: seed.id,
      ship: seed.ship,
      from: seed.from,
      to: seed.to,
      good: seed.good,
      quantity: seed.quantity,
      pricePerUnit: seed.pricePerUnit,
      feePerUnit: seed.feePerUnit,
      departTick: seed.departTick,
      arrivalTick: seed.departTick + distance,
      state: 'scheduled',
    });
  }

  return contracts;
}

/** Корабль занят: у него есть контракт в состоянии 'scheduled' или 'in_transit'. */
function isBusy(contracts: readonly FreightContract[], shipId: string): boolean {
  for (const contract of contracts) {
    if (contract.ship !== shipId) continue;
    if (contract.state === 'scheduled' || contract.state === 'in_transit') return true;
  }
  return false;
}

/**
 * (a) Отправки: 'scheduled' с departTick ≤ tick уходит в путь на первом таком
 * тике. Не хватает товара у поставщика — контракт навсегда 'failed' (груз не
 * двигается, проводок нет). Иначе количество уходит со склада поставщика и
 * живёт только в записи контракта.
 */
function depart(world: Stage2World, contracts: readonly FreightContract[]): void {
  const byId = new Map<string, Enterprise>();
  for (const enterprise of world.enterprises) {
    byId.set(enterprise.id, enterprise);
  }

  for (const contract of contracts) {
    if (contract.state !== 'scheduled') continue;
    if (contract.departTick > world.tick) continue;

    const supplier = byId.get(contract.from);
    if (supplier === undefined) {
      contract.state = 'failed';
      continue;
    }
    const stock = stockOf(supplier, contract.good);
    if (stock < contract.quantity) {
      contract.state = 'failed';
      continue;
    }
    supplier.stock[contract.good] = stock - contract.quantity;
    contract.state = 'in_transit';
  }
}

/**
 * (b) Прибытия: 'in_transit' с arrivalTick ≤ tick. Нет места на складе
 * получателя или не хватает его баланса — ждём следующего тика (без таймаута).
 * Иначе груз поступает на склад получателя, деньги проводятся получатель →
 * поставщик (quantity × pricePerUnit) и получатель → корабль (quantity ×
 * feePerUnit) с причиной 'contract_pay', контракт 'delivered', корабль встаёт
 * на остров получателя. Нулевая сумма не проводится: post отклоняет неположительные.
 */
function arrive(world: Stage2World, contracts: readonly FreightContract[]): void {
  const positions = world.shipPositions;
  if (positions === undefined) return;

  const byId = new Map<string, Enterprise>();
  for (const enterprise of world.enterprises) {
    byId.set(enterprise.id, enterprise);
  }

  for (const contract of contracts) {
    if (contract.state !== 'in_transit') continue;
    if (contract.arrivalTick > world.tick) continue;

    const supplier = byId.get(contract.from);
    const receiver = byId.get(contract.to);
    const ship = byId.get(contract.ship);
    if (supplier === undefined || receiver === undefined || ship === undefined) continue;

    const room = storageLimit(receiver, contract.good) - stockOf(receiver, contract.good);
    if (room < contract.quantity) continue;

    const goodsAmount = contract.quantity * contract.pricePerUnit;
    const feeAmount = contract.quantity * contract.feePerUnit;
    if (balance(world.ledger, receiver.accountId) < goodsAmount + feeAmount) continue;

    receiver.stock[contract.good] = stockOf(receiver, contract.good) + contract.quantity;
    if (goodsAmount > 0) {
      post(world.ledger, receiver.accountId, supplier.accountId, goodsAmount, 'contract_pay');
    }
    if (feeAmount > 0) {
      post(world.ledger, receiver.accountId, ship.accountId, feeAmount, 'contract_pay');
    }
    contract.state = 'delivered';
    positions.set(contract.ship, receiver.island);
  }
}

/** Лучший рейс корабля: кандидат с наибольшим фрахтом (при равенстве — первый по обходу). */
interface HaulCandidate {
  readonly supplier: Enterprise;
  readonly receiver: Enterprise;
  readonly good: string;
  readonly quantity: number;
  readonly pricePerUnit: number;
  readonly feePerUnit: number;
  readonly distance: number;
  readonly fee: number;
}

/**
 * (c) ИИ-создание рейсов: постоянный приказ «делать прибыль». Корабли по
 * возрастанию id; занятый корабль пропускается. Кандидаты перебираются в точном
 * порядке: товары в порядке объявления, поставщики острова корабля по id,
 * получатели других островов по id. Рейс выгоден, если цена получателя не ниже
 * цены поставщика плюс фрахт; количество ограничено складом поставщика, местом
 * получателя, грузоподъёмностью корабля и деньгами получателя. Побеждает строго
 * наибольший фрахт. Груз уходит со склада поставщика сразу: контракт рождается
 * в пути (departTick = tick).
 */
function createHauls(world: Stage2World, contracts: FreightContract[]): void {
  const geography = world.geography;
  const positions = world.shipPositions;
  if (geography === null || positions === undefined) return;

  const ships = world.enterprises
    .filter((enterprise) => shipModuleOf(enterprise) !== undefined)
    .sort((a, b) => compareId(a.id, b.id));

  for (const ship of ships) {
    const module = shipModuleOf(ship);
    if (module === undefined) continue;
    if (isBusy(contracts, ship.id)) continue;

    const currentIsland = positions.get(ship.id);
    if (currentIsland === undefined) continue;
    const market = world.markets.get(currentIsland);
    if (market === undefined) continue;

    const suppliers = world.enterprises
      .filter((enterprise) => enterprise.island === currentIsland && enterprise.id !== ship.id)
      .sort((a, b) => compareId(a.id, b.id));
    const receivers = world.enterprises
      .filter((enterprise) => enterprise.island !== currentIsland && enterprise.id !== ship.id)
      .sort((a, b) => compareId(a.id, b.id));

    let best: HaulCandidate | undefined;

    for (const good of market.goods.keys()) {
      const config: GoodConfig | undefined = market.goods.get(good);
      if (config === undefined) continue;
      const supplierPrice = market.prices.get(good) ?? 0;
      if (supplierPrice <= 0) continue;

      const capacityWeight = Math.floor(module.capacityWeight / (config.weightPerUnit ?? 1));
      const capacityVolume = Math.floor(module.capacityVolume / (config.volumePerUnit ?? 1));

      for (const supplier of suppliers) {
        for (const receiver of receivers) {
          const distance = islandDistance(geography, currentIsland, receiver.island);
          if (distance === null || distance < 1) continue;

          const feePerUnit = (world.freightConfig?.feePerUnitPerTick ?? 0) * distance;
          const receiverPrice = world.markets.get(receiver.island)?.prices.get(good);
          if (receiverPrice === undefined) continue;
          if (receiverPrice < supplierPrice + feePerUnit) continue;

          const room = storageLimit(receiver, good) - stockOf(receiver, good);
          if (room < 1) continue;

          const unitCost = supplierPrice + feePerUnit;
          const afford = Math.floor(balance(world.ledger, receiver.accountId) / unitCost);
          const quantity = Math.min(
            stockOf(supplier, good),
            room,
            capacityWeight,
            capacityVolume,
            afford,
          );
          if (quantity < 1) continue;

          const fee = quantity * feePerUnit;
          if (best === undefined || fee > best.fee) {
            best = {
              supplier,
              receiver,
              good,
              quantity,
              pricePerUnit: supplierPrice,
              feePerUnit,
              distance,
              fee,
            };
          }
        }
      }
    }

    if (best === undefined) continue;

    best.supplier.stock[best.good] = stockOf(best.supplier, best.good) - best.quantity;
    contracts.push({
      id: `auto-${world.tick}-${ship.id}`,
      ship: ship.id,
      from: best.supplier.id,
      to: best.receiver.id,
      good: best.good,
      quantity: best.quantity,
      pricePerUnit: best.pricePerUnit,
      feePerUnit: best.feePerUnit,
      departTick: world.tick,
      arrivalTick: world.tick + best.distance,
      state: 'in_transit',
    });
  }
}

/** Один шаг системы «ships»: отправки, прибытия, ИИ-создание рейсов (R2). */
export function stepShips(world: Stage2World): void {
  const contracts = world.freight;
  if (contracts === undefined) return;
  depart(world, contracts);
  arrive(world, contracts);
  createHauls(world, contracts);
}

/** Система «ships»: грузоперевозки в конце тика (после реестра по умолчанию). */
export const shipsSystem: LegacySystem = {
  id: 'ships',
  step: (world) => {
    stepShips(world);
  },
};
