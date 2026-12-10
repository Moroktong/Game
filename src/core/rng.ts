/**
 * Единственный источник случайности в ядре.
 * mulberry32: 32-битное состояние, переносимое и хешируемое.
 */

export interface Rng {
  /** Состояние хранится в мире и попадает в stateHash. */
  state: number;
}

export function createRng(seed: number): Rng {
  return { state: seed >>> 0 };
}

/** Следующее число в [0, 1). Мутирует состояние. */
export function nextFloat(rng: Rng): number {
  rng.state = (rng.state + 0x6d2b79f5) | 0;
  let t = rng.state;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Классический генератор-замыкание поверх того же алгоритма. */
export function mulberry32(seed: number): () => number {
  const rng = createRng(seed);
  return () => nextFloat(rng);
}

export function nextRange(rng: Rng, min: number, max: number): number {
  return min + (max - min) * nextFloat(rng);
}

/** Целое в [min, maxInclusive]. */
export function nextInt(rng: Rng, min: number, maxInclusive: number): number {
  const span = maxInclusive - min + 1;
  return min + Math.floor(nextFloat(rng) * span);
}

export function pick<T>(rng: Rng, items: readonly T[]): T {
  if (items.length === 0) {
    throw new Error('pick: пустой список');
  }
  return items[nextInt(rng, 0, items.length - 1)] as T;
}
