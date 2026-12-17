/**
 * Месторождения и добыча с убывающей отдачей (spec geo-frontier, GEO-11).
 *
 * Месторождение — бесконечный источник товара на острове (owner Q38): ресурс
 * не исчерпывается, но отдача за тик падает на единицу за каждые
 * decayStepUnits добытых единиц и упирается в пол floorYield:
 *
 *   depositYield = max(floorYield, initialYield - floor(cumulative / decayStepUnits))
 *
 * cumulative — сколько единиц уже добыто; его двигает только consumeYield.
 * Модуль чистый: только целые числа, ни случайностей, ни часов, ни книги.
 */
export interface DepositConfig {
  /** id объявленного острова, на котором лежит месторождение. */
  readonly island: string;
  /** id объявленного товара, который даёт месторождение. */
  readonly good: string;
  /** Отдача за тик в начале, целое > 0. */
  readonly initialYield: number;
  /** Минимальная отдача за тик, целое >= 0 и <= initialYield. */
  readonly floorYield: number;
  /** Сколько единиц добывается за одну единицу падения отдачи, целое >= 1. */
  readonly decayStepUnits: number;
}

/** Месторождение: описание плюс счётчик добытого. */
export interface Deposit extends DepositConfig {
  /** Сколько единиц уже добыто. */
  cumulative: number;
}

function checkInteger(field: string, value: number, min: number): void {
  if (!Number.isInteger(value) || value < min) {
    throw new Error(`deposits: ${field} должно быть целым >= ${min}, получено ${value}`);
  }
}

/** Месторождение из описания: проверяет поля и обнуляет счётчик добытого. */
export function createDeposit(config: DepositConfig): Deposit {
  if (typeof config.island !== 'string' || config.island === '') {
    throw new Error('deposits: месторождение должно задавать непустой id острова');
  }
  if (typeof config.good !== 'string' || config.good === '') {
    throw new Error('deposits: месторождение должно задавать непустой id товара');
  }
  checkInteger('initialYield', config.initialYield, 1);
  checkInteger('floorYield', config.floorYield, 0);
  checkInteger('decayStepUnits', config.decayStepUnits, 1);
  if (config.floorYield > config.initialYield) {
    throw new Error(
      `deposits: у месторождения "${config.island}:${config.good}" floorYield (${config.floorYield}) больше initialYield (${config.initialYield})`,
    );
  }
  return {
    island: config.island,
    good: config.good,
    initialYield: config.initialYield,
    floorYield: config.floorYield,
    decayStepUnits: config.decayStepUnits,
    cumulative: 0,
  };
}

/** Остаточная отдача месторождения за тик: целое >= floorYield. */
export function depositYield(deposit: Deposit): number {
  const decayed = deposit.initialYield - Math.floor(deposit.cumulative / deposit.decayStepUnits);
  return Math.max(deposit.floorYield, decayed);
}

/**
 * Списывает у месторождения не больше wanted единиц: выдаёт
 * min(wanted, depositYield) и увеличивает cumulative ровно на выданное.
 */
export function consumeYield(deposit: Deposit, wanted: number): number {
  if (!Number.isInteger(wanted) || wanted < 0) {
    throw new Error(`deposits: запрос добычи должен быть целым >= 0, получено ${wanted}`);
  }
  const granted = Math.min(wanted, depositYield(deposit));
  deposit.cumulative += granted;
  return granted;
}
