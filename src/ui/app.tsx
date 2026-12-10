import { useEffect, useState } from 'preact/hooks';

import type { Engine, EngineSnapshot, Speed } from './engine';

const SPEEDS: Array<{ value: Speed; label: string }> = [
  { value: 0, label: 'Пауза' },
  { value: 1, label: 'x1' },
  { value: 10, label: 'x10' },
  { value: 100, label: 'x100' },
];

const integer = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });
const money = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function App({ engine }: { engine: Engine }) {
  const [state, setState] = useState<EngineSnapshot>(() => engine.getSnapshot());
  const [seedInput, setSeedInput] = useState<string>(() => String(engine.getSnapshot().seed));

  useEffect(() => engine.subscribe(setState), [engine]);

  const startNewGame = (): void => {
    const parsed = Number.parseInt(seedInput, 10);
    if (!Number.isFinite(parsed)) return;
    engine.newGame(parsed);
    setSeedInput(String(parsed));
  };

  return (
    <main class="app">
      <header class="header">
        <div class="header__date">
          <span class="header__label">Игровая дата</span>
          <strong class="header__value">{state.date}</strong>
        </div>
        <div class="header__meta">
          <span>тик {integer.format(state.tick)}</span>
          <span>день {integer.format(state.day)}</span>
          <span>seed {state.seed}</span>
        </div>
      </header>

      <section class="controls">
        <div class="controls__speeds" role="group" aria-label="Скорость">
          {SPEEDS.map((item) => (
            <button
              key={item.value}
              type="button"
              class={item.value === state.speed ? 'button button--active' : 'button'}
              onClick={() => engine.setSpeed(item.value)}
            >
              {item.label}
            </button>
          ))}
        </div>

        <form
          class="controls__new"
          onSubmit={(event) => {
            event.preventDefault();
            startNewGame();
          }}
        >
          <label class="field">
            <span class="field__label">Seed</span>
            <input
              class="field__input"
              inputMode="numeric"
              value={seedInput}
              onInput={(event) => setSeedInput((event.currentTarget as HTMLInputElement).value)}
            />
          </label>
          <button class="button button--primary" type="submit">
            Новая игра
          </button>
        </form>
      </section>

      <section class="stats">
        <div class="stat">
          <span class="stat__label">Касса игрока</span>
          <strong class="stat__value">{money.format(state.playerCents / 100)}</strong>
        </div>
        <div class="stat">
          <span class="stat__label">Государство</span>
          <strong class="stat__value">{money.format(state.stateCents / 100)}</strong>
        </div>
        <div class="stat">
          <span class="stat__label">Выпущено</span>
          <strong class="stat__value">{money.format(state.emittedCents / 100)}</strong>
        </div>
        <div class="stat">
          <span class="stat__label">Сделок</span>
          <strong class="stat__value">{integer.format(state.trades)}</strong>
        </div>
      </section>

      <section class="panel">
        <h2 class="panel__title">Последние проводки</h2>
        <ul class="list">
          {state.recent.length === 0 ? (
            <li class="posting posting--empty">Проводок пока нет</li>
          ) : (
            state.recent
              .slice()
              .reverse()
              .map((posting) => (
                <li key={`${posting.tick}-${posting.reason}-${posting.from}-${posting.to}`} class="posting">
                  <div class="posting__head">
                    <span class="posting__route">
                      {posting.from} → {posting.to}
                    </span>
                    <span class="posting__amount">{money.format(posting.amountCents / 100)}</span>
                  </div>
                  <div class="posting__body">
                    <span>тик {integer.format(posting.tick)}</span>
                    <span>{posting.reason}</span>
                  </div>
                </li>
              ))
          )}
        </ul>
      </section>

      <section class="panel">
        <h2 class="panel__title">Рынки</h2>
        <ul class="list">
          {state.markets.map((market) => {
            const delta = market.price / market.basePrice - 1;
            return (
              <li key={market.id} class="market">
                <div class="market__head">
                  <span class="market__name">{market.name}</span>
                  <span class={delta >= 0 ? 'market__price market__price--up' : 'market__price market__price--down'}>
                    {money.format(market.price)}
                    <small>
                      {delta >= 0 ? '+' : ''}
                      {(delta * 100).toFixed(1)}%
                    </small>
                  </span>
                </div>
                <div class="market__body">
                  <span>запас {integer.format(market.stock)}</span>
                  <span>цена базы {money.format(market.basePrice)}</span>
                  <span>дефицит {integer.format(market.unmet)}</span>
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <section class="panel">
        <h2 class="panel__title">Флот</h2>
        <ul class="list">
          {state.ships.map((ship) => (
            <li key={ship.id} class="ship">
              <div class="ship__head">
                <span class="ship__name">{ship.name}</span>
                <span class="ship__status">{ship.status}</span>
              </div>
              <div class="ship__body">
                <span>
                  груз {integer.format(ship.cargo)}/{integer.format(ship.capacity)}
                </span>
                <span>прибыль {integer.format(ship.profit)}</span>
                <span>сделок {ship.trades}</span>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <footer class="footer">
        <span>stateHash</span>
        <code>{state.hash}</code>
      </footer>
    </main>
  );
}
