/**
 * Контракты поставки ядра этапа 2.
 *
 * Контракт — обязательство поставщика (from) передавать товар получателю (to)
 * по расписанию. Платёж и передача товара за период — одна атомарная сделка
 * (проводка contract_pay). Если у плательщика нет денег, у поставщика нет товара
 * или на складе получателя нет места — сделка периода не исполняется, счётчик
 * просрочки +1; после K подряд пропусков (по умолчанию 3, настраивается в данных)
 * контракт расторгается. Штрафов нет, ручной отмены нет.
 *
 * Функции чистые и детерминированные, мутируют входы на месте и возвращают их.
 */
import { balance, post, type Ledger } from './ledger';
import { stockOf, storageLimit, type Enterprise } from './enterprise';
import { compareId } from './energy';

/** Максимальное число подряд пропущенных платежей до расторжения (по умолчанию). */
export const DEFAULT_MAX_CONSECUTIVE_MISSES = 3;

/** Бессрочный контракт: paymentCount = -1. */
export const PERPETUAL = -1;

/** Конфигурация для создания контракта. */
export interface ContractConfig {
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
  readonly period: number;
  /** Число платежей; -1 = бессрочный. */
  readonly paymentCount: number;
  /** Максимальное число подряд пропусков до расторжения (по умолчанию 3). */
  readonly maxConsecutiveMisses?: number;
  /** Тик создания (для расчёта первого платежа). */
  readonly createdAtTick: number;
}

/** Состояние контракта. */
export interface Contract {
  readonly from: string;
  readonly to: string;
  readonly good: string;
  readonly quantityPerPeriod: number;
  readonly pricePerUnit: number;
  readonly period: number;
  readonly paymentCount: number; // -1 = бессрочный
  readonly maxConsecutiveMisses: number;
  /** Тик следующего ожидаемого платежа. */
  nextPaymentTick: number;
  /** Сколько платежей уже успешно выполнено. */
  paymentsMade: number;
  /** Сколько периодов подряд платеж не прошёл. */
  consecutiveMisses: number;
  /** Контракт расторгнут (пропуски исчерпаны или платежи кончились). */
  terminated: boolean;
}

function checkPositiveInt(label: string, value: number): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`contract: ${label} должно быть целым > 0, получено ${value}`);
  }
}

function checkNonNegativeInt(label: string, value: number): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`contract: ${label} должно быть целым >= 0, получено ${value}`);
  }
}

function checkPaymentCount(value: number): void {
  if (!Number.isInteger(value)) {
    throw new Error(`contract: paymentCount должно быть целым, получено ${value}`);
  }
  if (value !== PERPETUAL && value <= 0) {
    throw new Error(`contract: paymentCount должно быть > 0 или ${PERPETUAL} (бессрочный), получено ${value}`);
  }
}

/** Создаёт контракт из конфигурации. Проверяет валидность чисел. */
export function createContract(config: ContractConfig): Contract {
  checkPositiveInt('quantityPerPeriod', config.quantityPerPeriod);
  checkPositiveInt('pricePerUnit', config.pricePerUnit);
  checkPositiveInt('period', config.period);
  checkPaymentCount(config.paymentCount);
  checkNonNegativeInt('createdAtTick', config.createdAtTick);

  const maxMisses = config.maxConsecutiveMisses ?? DEFAULT_MAX_CONSECUTIVE_MISSES;
  checkPositiveInt('maxConsecutiveMisses', maxMisses);

  // Первый платёж — через один период после создания.
  const nextPaymentTick = config.createdAtTick + config.period;

  return {
    from: config.from,
    to: config.to,
    good: config.good,
    quantityPerPeriod: config.quantityPerPeriod,
    pricePerUnit: config.pricePerUnit,
    period: config.period,
    paymentCount: config.paymentCount,
    maxConsecutiveMisses: maxMisses,
    nextPaymentTick,
    paymentsMade: 0,
    consecutiveMisses: 0,
    terminated: false,
  };
}

/**
 * Пытается исполнить один период контракта.
 * Возвращает true, если сделка прошла; false, если пропуск (счётчик +1).
 * Не бросает исключений.
 */
function tryExecutePeriod(
  contract: Contract,
  enterprises: Map<string, Enterprise>,
  ledger: Ledger,
): boolean {
  const fromEnt = enterprises.get(contract.from);
  const toEnt = enterprises.get(contract.to);

  // Предприятия должны существовать.
  if (!fromEnt || !toEnt) {
    return false;
  }

  const amount = contract.quantityPerPeriod * contract.pricePerUnit;
  if (!Number.isInteger(amount) || amount <= 0) {
    return false;
  }

  // Проверки ДО изменений (атомарность).
  const fromStock = stockOf(fromEnt, contract.good);
  if (fromStock < contract.quantityPerPeriod) {
    return false;
  }

  const toLimit = storageLimit(toEnt, contract.good);
  const toStock = stockOf(toEnt, contract.good);
  if (toLimit !== Number.POSITIVE_INFINITY && toLimit - toStock < contract.quantityPerPeriod) {
    return false;
  }

  const toBalance = balance(ledger, toEnt.accountId);
  if (toBalance < amount) {
    return false;
  }

  // Все проверки прошли — применяем изменения.
  fromEnt.stock[contract.good] = fromStock - contract.quantityPerPeriod;
  toEnt.stock[contract.good] = toStock + contract.quantityPerPeriod;

  const posted = post(ledger, toEnt.accountId, fromEnt.accountId, amount, 'contract_pay');
  if (!posted) {
    // Не должно случиться: мы уже проверили баланс и причину валидна.
    // Но на случай гонки — откатываем склад.
    fromEnt.stock[contract.good] = fromStock;
    toEnt.stock[contract.good] = toStock;
    return false;
  }

  return true;
}

/**
 * Один шаг всех контрактов на текущий тик.
 * Мутирует контракты, предприятия и книгу проводок. Возвращает тот же массив контрактов.
 */
export function stepContracts(
  contracts: Contract[],
  enterprises: Map<string, Enterprise>,
  ledger: Ledger,
  tick: number,
): Contract[] {
  // Детерминированный порядок: по from, затем to, затем good.
  const ordered = [...contracts].sort((a, b) => {
    const c1 = compareId(a.from, b.from);
    if (c1 !== 0) return c1;
    const c2 = compareId(a.to, b.to);
    if (c2 !== 0) return c2;
    return compareId(a.good, b.good);
  });

  for (const contract of ordered) {
    if (contract.terminated) continue;

    // Платеж не наступил.
    if (tick < contract.nextPaymentTick) continue;

    // Проверка: не исчерпаны ли платежи (для небессрочных).
    if (contract.paymentCount !== PERPETUAL && contract.paymentsMade >= contract.paymentCount) {
      contract.terminated = true;
      continue;
    }

    const executed = tryExecutePeriod(contract, enterprises, ledger);

    if (executed) {
      contract.consecutiveMisses = 0;
      contract.paymentsMade += 1;
    } else {
      contract.consecutiveMisses += 1;
      if (contract.consecutiveMisses >= contract.maxConsecutiveMisses) {
        contract.terminated = true;
      }
    }

    // Следующий платёж — через период, независимо от успеха.
    contract.nextPaymentTick += contract.period;

    // Если это был последний платёж — помечаем завершённым.
    if (contract.paymentCount !== PERPETUAL && contract.paymentsMade >= contract.paymentCount) {
      contract.terminated = true;
    }
  }

  return contracts;
}
