/**
 * Адаптер между ядром и интерфейсом.
 * Ядро живёт здесь, UI получает только снимки (EngineSnapshot) и команды.
 */
import { formatGameDate, gameDate } from '../core/calendar';
import type { Scenario } from '../core/types';
import { createWorld, stateHash, step, type World } from '../core/world';

export type Speed = 0 | 1 | 10 | 100;

export interface MarketView {
  id: string;
  name: string;
  resource: string;
  price: number;
  basePrice: number;
  stock: number;
  capacity: number;
  sold: number;
  unmet: number;
}

export interface ShipView {
  id: string;
  name: string;
  status: string;
  cargo: number;
  capacity: number;
  credits: number;
  profit: number;
  trades: number;
}

export interface EngineSnapshot {
  seed: number;
  speed: Speed;
  tick: number;
  date: string;
  day: number;
  hour: number;
  credits: number;
  hash: string;
  revenue: number;
  upkeep: number;
  trades: number;
  markets: MarketView[];
  ships: ShipView[];
}

export interface Engine {
  getSnapshot(): EngineSnapshot;
  subscribe(listener: (snapshot: EngineSnapshot) => void): () => void;
  setSpeed(speed: Speed): void;
  newGame(seed: number): void;
  dispose(): void;
}

export interface EngineOptions {
  scenario: Scenario;
  seed: number;
  /** Сколько игровых часов проходит за реальную секунду при скорости x1. */
  hoursPerSecond?: number;
}

const MAX_TICKS_PER_FRAME = 600;

export function createEngine(options: EngineOptions): Engine {
  const scenario = options.scenario;
  const hoursPerSecond = options.hoursPerSecond ?? 1;

  let world: World = createWorld(scenario, options.seed);
  let speed: Speed = 1;
  let accumulator = 0;
  let lastTimestamp: number | null = null;
  let frame = 0;
  let disposed = false;
  const listeners = new Set<(snapshot: EngineSnapshot) => void>();

  const snapshot = (): EngineSnapshot => {
    const date = gameDate(world.startEpochDay, world.tick, world.hoursPerDay);
    return {
      seed: world.seed,
      speed,
      tick: world.tick,
      date: formatGameDate(date),
      day: Math.floor(world.tick / world.hoursPerDay),
      hour: date.hour,
      credits: world.credits,
      hash: stateHash(world),
      revenue: world.ledger.revenue,
      upkeep: world.ledger.upkeep,
      trades: world.ledger.trades,
      markets: world.markets.map((market) => ({
        id: market.id,
        name: market.name,
        resource: market.resource,
        price: market.price,
        basePrice: market.basePrice,
        stock: market.stock,
        capacity: market.capacity,
        sold: market.totalSold,
        unmet: market.totalUnmet,
      })),
      ships: world.ships.map((ship) => {
        const location = world.markets[ship.location]?.name ?? '—';
        const destination = world.markets[ship.destination]?.name ?? '—';
        return {
          id: ship.id,
          name: ship.name,
          status: ship.mode === 'travel' ? `${location} → ${destination} (${ship.eta} ч)` : `в порту: ${location}`,
          cargo: ship.cargo,
          capacity: ship.capacity,
          credits: ship.credits,
          profit: ship.profit,
          trades: ship.trades,
        };
      }),
    };
  };

  const notify = (): void => {
    const current = snapshot();
    listeners.forEach((listener) => listener(current));
  };

  const tickWorld = (count: number): void => {
    const ticks = Math.min(count, MAX_TICKS_PER_FRAME);
    for (let index = 0; index < ticks; index += 1) {
      step(world);
    }
  };

  const loop = (timestamp: number): void => {
    if (disposed) return;

    if (lastTimestamp === null) {
      lastTimestamp = timestamp;
    }
    const elapsedMs = Math.min(timestamp - lastTimestamp, 250);
    lastTimestamp = timestamp;

    if (speed > 0) {
      accumulator += (elapsedMs / 1000) * speed * hoursPerSecond;
      const ticks = Math.floor(accumulator);
      if (ticks > 0) {
        accumulator -= ticks;
        tickWorld(ticks);
        notify();
      }
    }

    frame = requestAnimationFrame(loop);
  };

  frame = requestAnimationFrame(loop);

  return {
    getSnapshot: snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setSpeed(next) {
      speed = next;
      lastTimestamp = null;
      notify();
    },
    newGame(seed) {
      world = createWorld(scenario, seed);
      accumulator = 0;
      lastTimestamp = null;
      notify();
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(frame);
      listeners.clear();
    },
  };
}
