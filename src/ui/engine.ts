/**
 * Адаптер между прототипом и интерфейсом.
 * Ядро живёт здесь, UI получает только снимки (EngineSnapshot) и команды.
 * Деньги в снимке — из книги проводок: балансы player/treasury, выпуск и журнал.
 */
import { formatGameDate, gameDate } from '../core/calendar';
import { balance, MINT_ACCOUNT_ID, recentPostings } from '../core/ledger';
import {
  createPrototypeWorld,
  PLAYER_ACCOUNT_ID,
  prototypeStateHash,
  TREASURY_ACCOUNT_ID,
  stepPrototype,
  type PrototypeScenario,
  type PrototypeWorld,
} from '../prototype/market';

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
  profit: number;
  trades: number;
}

/** Проводка в снимке: суммы в сотых долях кредита. */
export interface PostingView {
  tick: number;
  from: string;
  to: string;
  amountCents: number;
  reason: string;
}

export interface EngineSnapshot {
  seed: number;
  speed: Speed;
  tick: number;
  date: string;
  day: number;
  hour: number;
  /** Балансы книги в сотых долях кредита. */
  playerCents: number;
  treasuryCents: number;
  /** @deprecated временный алиас treasuryCents, удаляется в коммите 6 */
  stateCents: number;
  emittedCents: number;
  postings: number;
  rejectedPostings: number;
  trades: number;
  hash: string;
  markets: MarketView[];
  ships: ShipView[];
  /** Последние 20 проводок, старые первыми. */
  recent: PostingView[];
}

export interface Engine {
  getSnapshot(): EngineSnapshot;
  subscribe(listener: (snapshot: EngineSnapshot) => void): () => void;
  setSpeed(speed: Speed): void;
  newGame(seed: number): void;
  dispose(): void;
}

export interface EngineOptions {
  scenario: PrototypeScenario;
  seed: number;
  /** Сколько игровых часов проходит за реальную секунду при скорости x1. */
  hoursPerSecond?: number;
}

const MAX_TICKS_PER_FRAME = 600;
const RECENT_POSTINGS = 20;

export function createEngine(options: EngineOptions): Engine {
  const scenario = options.scenario;
  const hoursPerSecond = options.hoursPerSecond ?? 1;

  let world: PrototypeWorld = createPrototypeWorld(scenario, options.seed);
  let speed: Speed = 1;
  let accumulator = 0;
  let lastTimestamp: number | null = null;
  let frame = 0;
  let disposed = false;
  const listeners = new Set<(snapshot: EngineSnapshot) => void>();

  const snapshot = (): EngineSnapshot => {
    const date = gameDate(world.startEpochDay, world.tick, world.hoursPerDay);
    const ledger = world.ledger;
    const accountName = (id: string): string => ledger.accounts.get(id)?.name ?? id;

    return {
      seed: world.seed,
      speed,
      tick: world.tick,
      date: formatGameDate(date),
      day: Math.floor(world.tick / world.hoursPerDay),
      hour: date.hour,
      playerCents: balance(ledger, PLAYER_ACCOUNT_ID),
      treasuryCents: balance(ledger, TREASURY_ACCOUNT_ID),
      stateCents: balance(ledger, TREASURY_ACCOUNT_ID),
      emittedCents: -balance(ledger, MINT_ACCOUNT_ID),
      postings: ledger.postings,
      rejectedPostings: ledger.rejectedPostings,
      trades: world.ships.reduce((sum, ship) => sum + ship.trades, 0),
      hash: prototypeStateHash(world),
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
          // Прибыль корабля — расчётная величина в сотых, показываем в кредитах.
          profit: ship.profit / 100,
          trades: ship.trades,
        };
      }),
      recent: recentPostings(ledger, RECENT_POSTINGS).map((posting) => ({
        tick: posting.tick,
        from: accountName(posting.from),
        to: accountName(posting.to),
        amountCents: posting.amount,
        reason: posting.reason,
      })),
    };
  };

  const notify = (): void => {
    const current = snapshot();
    listeners.forEach((listener) => listener(current));
  };

  const tickWorld = (count: number): void => {
    const ticks = Math.min(count, MAX_TICKS_PER_FRAME);
    for (let index = 0; index < ticks; index += 1) {
      stepPrototype(world);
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
      world = createPrototypeWorld(scenario, seed);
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
