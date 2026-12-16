/**
 * Предприятие ядра этапа 2: счёт в книге, склад и модули.
 *
 * Модулей только два вида:
 * - «производство»: за тик берёт входы, отдаёт выходы и требует мощность;
 * - «склад»: задаёт лимит количества на товар.
 *
 * Тик предприятия. Источники дают мощность (топливо реакторов уходит со
 * склада), мощность раздаётся модулям производства по возрастанию id. Каждый
 * модуль, получивший мощность, производит партию, если на складе есть входы и
 * место под выходы. Модуль без мощности, без входов или без места простаивает:
 * перераспределения мощности и второго прохода нет.
 *
 * Файл не знает про деньги: счёт предприятия — только id, проводки делают
 * рынок и контракты. Случайности в шаге нет, шаг детерминирован состоянием.
 */
import {
  compareId,
  drawPower,
  grantPower,
  type EnergySource,
  type PowerRequest,
  type Stock,
} from './energy';
import { DEFAULT_ISLAND } from './islands';

/** Модуль производства: входы и выходы за один тик, потребность в мощности. */
export interface ProductionModule {
  readonly kind: 'production';
  readonly id: string;
  /** Товар → целое количество, уходящее со склада за тик. */
  readonly inputs: Readonly<Stock>;
  /** Товар → целое количество, приходящее на склад за тик. */
  readonly outputs: Readonly<Stock>;
  /** Потребность в мощности на тик, целое. */
  readonly powerPerTick: number;
}

/** Модуль склада: товар → лимит количества. */
export interface StorageModule {
  readonly kind: 'storage';
  readonly id: string;
  /** Товар → наибольшее количество, которое разрешено держать. */
  readonly limits: Readonly<Stock>;
}

export type EnterpriseModule = ProductionModule | StorageModule;

export interface Enterprise {
  readonly id: string;
  /** id счёта предприятия в книге проводок. */
  readonly accountId: string;
  /**
   * Остров предприятия: рынок своего острова (src/core/geography.ts).
   * Не задан в описании — DEFAULT_ISLAND (''), один общий рынок.
   */
  readonly island: string;
  /** Товар → целое количество. Нет ключа — ноль. */
  stock: Stock;
  /** Модули; порядок хранения свободный, шаг сортирует их по id. */
  readonly modules: readonly EnterpriseModule[];
}

export interface EnterpriseConfig {
  readonly id: string;
  readonly accountId: string;
  /** Остров предприятия; не задан — DEFAULT_ISLAND. */
  readonly island?: string;
  readonly stock?: Readonly<Stock>;
  readonly modules?: readonly EnterpriseModule[];
}

function checkQuantity(owner: string, good: string, value: number): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(
      `enterprise: "${owner}" задаёт для товара "${good}" не целое неотрицательное количество: ${value}`,
    );
  }
}

function checkGoods(owner: string, goods: Readonly<Stock>): void {
  for (const good of Object.keys(goods)) {
    checkQuantity(owner, good, goods[good] as number);
  }
}

function checkPower(owner: string, value: number): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(
      `enterprise: "${owner}" задаёт потребность в мощности не целым неотрицательным числом: ${value}`,
    );
  }
}

/** Предприятие из описания: проверяет количества и уникальность id модулей. */
export function createEnterprise(config: EnterpriseConfig): Enterprise {
  const initial = config.stock ?? {};
  const stock: Stock = {};
  for (const good of Object.keys(initial)) {
    const value = initial[good] as number;
    checkQuantity(config.id, good, value);
    stock[good] = value;
  }

  const seen = new Set<string>();
  for (const module of config.modules ?? []) {
    if (seen.has(module.id)) {
      throw new Error(`enterprise: модуль "${module.id}" объявлен у "${config.id}" дважды`);
    }
    seen.add(module.id);
    const moduleId: string = module.id;

    if (module.kind === 'production') {
      checkGoods(moduleId, module.inputs);
      checkGoods(moduleId, module.outputs);
      checkPower(moduleId, module.powerPerTick);
    } else if (module.kind === 'storage') {
      checkGoods(moduleId, module.limits);
    } else {
      // Сюда попадает только значение вида из неститипизированных данных:
      // в TS эта ветка недостижима.
      const unknownKind = (module as { kind: unknown }).kind;
      throw new Error(`enterprise: у модуля "${moduleId}" неизвестный вид: ${String(unknownKind)}`);
    }
  }

  return {
    id: config.id,
    accountId: config.accountId,
    island: config.island ?? DEFAULT_ISLAND,
    stock,
    modules: (config.modules ?? []).slice(),
  };
}

export function stockOf(enterprise: Enterprise, good: string): number {
  return enterprise.stock[good] ?? 0;
}

/**
 * Лимит количества товара: сумма лимитов всех модулей склада. Товар, который
 * не упомянут ни одним складом, лимита не имеет.
 */
export function storageLimit(enterprise: Enterprise, good: string): number {
  let limit = 0;
  let found = false;
  for (const module of enterprise.modules) {
    if (module.kind !== 'storage') continue;
    const value = module.limits[good];
    if (value === undefined) continue;
    limit += value;
    found = true;
  }
  return found ? limit : Number.POSITIVE_INFINITY;
}

function hasInputs(enterprise: Enterprise, module: ProductionModule): boolean {
  for (const good of Object.keys(module.inputs)) {
    if (stockOf(enterprise, good) < (module.inputs[good] as number)) return false;
  }
  return true;
}

function hasRoom(enterprise: Enterprise, module: ProductionModule): boolean {
  for (const good of Object.keys(module.outputs)) {
    const room = storageLimit(enterprise, good) - stockOf(enterprise, good);
    if (room < (module.outputs[good] as number)) return false;
  }
  return true;
}

function produce(enterprise: Enterprise, module: ProductionModule): void {
  for (const good of Object.keys(module.inputs)) {
    enterprise.stock[good] = stockOf(enterprise, good) - (module.inputs[good] as number);
  }
  for (const good of Object.keys(module.outputs)) {
    enterprise.stock[good] = stockOf(enterprise, good) + (module.outputs[good] as number);
  }
}

/**
 * Один тик предприятия. Мутирует предприятие и возвращает его же.
 *
 * 1. Источники дают мощность, топливо реакторов уходит со склада.
 * 2. Мощность раздаётся модулям производства по возрастанию id.
 * 3. Модуль с мощностью производит партию, если есть входы и место.
 */
export function stepEnterprise(
  enterprise: Enterprise,
  sources: readonly EnergySource[],
): Enterprise {
  const draw = drawPower(enterprise.stock, sources);

  const requests: PowerRequest[] = [];
  for (const module of enterprise.modules) {
    if (module.kind !== 'production') continue;
    requests.push({ id: module.id, power: module.powerPerTick });
  }
  const granted = new Set(grantPower(requests, draw.power));

  const ordered = enterprise.modules
    .filter((module): module is ProductionModule => module.kind === 'production')
    .sort((a, b) => compareId(a.id, b.id));

  for (const module of ordered) {
    if (!granted.has(module.id)) continue;
    if (!hasInputs(enterprise, module)) continue;
    if (!hasRoom(enterprise, module)) continue;
    produce(enterprise, module);
  }

  return enterprise;
}
