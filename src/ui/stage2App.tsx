/**
 * Экран мира этапа 2 (spec ui-e1, D5/D6/D7; spec ui-e2, D2/D4/D5/D6/D10;
 * spec ui-e2b, D1/D3 — смена зерна и отчёт о баге).
 * Снимок Stage2Snapshot и команды движку: скорость 0..1000 ползунком и
 * пресетами, шаг, ускорение до тика; вкладки «Карта» (только при географии)
 * и «Действия»; в «Сводке» — панель проверки воспроизводимости.
 * Мир меняется только через engine.act → applyAction. Смена зерна
 * перезапускает мир: старый движок останавливается, новый создаётся с тем же
 * сценарием и новым зерном (тик 0, скорость x1). Отчёт о баге — только текст
 * и скачивание файла через Blob, без сети и localStorage.
 */
import { useEffect, useRef, useState } from 'preact/hooks';

import { ActionsPanel } from './actions';
import { DeterminismPanel } from './determinism';
import { formatMoney } from './format';
import { SchematicMap } from './map';
import {
  createStage2Engine,
  FAST_FORWARD_LIMIT_TICKS,
  type Stage2Engine,
  type Stage2Snapshot,
  type Stage2Speed,
} from './stage2Engine';

const SPEEDS: Array<{ value: Stage2Speed; label: string }> = [
  { value: 0, label: 'Пауза' },
  { value: 1, label: 'x1' },
  { value: 10, label: 'x10' },
  { value: 100, label: 'x100' },
];

type TabId =
  | 'summary'
  | 'enterprises'
  | 'markets'
  | 'contracts'
  | 'postings'
  | 'planet'
  | 'map'
  | 'actions';

const TABS: Array<{ id: TabId; label: string }> = [
  { id: 'summary', label: 'Сводка' },
  { id: 'enterprises', label: 'Предприятия' },
  { id: 'markets', label: 'Рынки' },
  { id: 'contracts', label: 'Договоры' },
  { id: 'postings', label: 'Проводки' },
  { id: 'planet', label: 'Планета и техи' },
  { id: 'map', label: 'Карта' },
  { id: 'actions', label: 'Действия' },
];

const integer = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });

export interface Stage2AppProps {
  engine: Stage2Engine;
  scenarioName: string;
}

/** Строгое целое зерно из текста поля; всё остальное — null (spec ui-e2b, D1). */
function parseSeed(text: string): number | null {
  const trimmed = text.trim();
  if (!/^-?\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isSafeInteger(value) ? value : null;
}

/** Имя файла отчёта о баге (spec ui-e2b, D3). */
export function bugReportFileName(snapshot: Stage2Snapshot): string {
  return `bugreport-${snapshot.scenarioId}-seed${snapshot.seed}-tick${snapshot.tick}.txt`;
}

/** Текст отчёта о баге: поля снимка и заметка игрока дословно (spec ui-e2b, D3). */
export function bugReportText(snapshot: Stage2Snapshot, note: string): string {
  return [
    `scenario: ${snapshot.scenarioId}`,
    `seed: ${snapshot.seed}`,
    `tick: ${snapshot.tick}`,
    `date: ${snapshot.dateText}`,
    `hash: ${snapshot.hash}`,
    `totalMoney: ${snapshot.totalMoney}`,
    `speed: ${snapshot.speed}`,
    'note:',
    note,
    '',
  ].join('\n');
}

export function Stage2App({ engine: initialEngine, scenarioName }: Stage2AppProps) {
  const [engine, setEngine] = useState<Stage2Engine>(initialEngine);
  const [state, setState] = useState<Stage2Snapshot>(() => initialEngine.getSnapshot());
  const engineRef = useRef<Stage2Engine>(initialEngine);
  const [tab, setTab] = useState<TabId>('summary');
  const [seedInput, setSeedInput] = useState(() => String(initialEngine.getSnapshot().seed));
  const [seedHint, setSeedHint] = useState('');
  const [bugOpen, setBugOpen] = useState(false);
  const [bugNote, setBugNote] = useState('');

  useEffect(() => engine.subscribe(setState), [engine]);
  useEffect(() => {
    engineRef.current = engine;
  }, [engine]);
  // Уход с экрана: текущий цикл rAF останавливается.
  useEffect(() => () => engineRef.current.stop(), []);

  const scenario = engine.getScenario();
  const tabs = TABS.filter((item) => {
    if (item.id === 'planet') return state.planet !== null || state.techs !== undefined;
    if (item.id === 'map') return state.geography !== null;
    return true;
  });

  const applySeed = (): void => {
    const seed = parseSeed(seedInput);
    if (seed === null) {
      setSeedHint('Некорректное зерно: нужно целое число');
      return;
    }
    engine.stop();
    const next = createStage2Engine({ scenario, seed });
    setSeedHint('');
    setSeedInput(String(seed));
    setEngine(next);
    setState(next.getSnapshot());
  };

  const saveBugReport = (): void => {
    const snapshot = engine.getSnapshot();
    const blob = new Blob([bugReportText(snapshot, bugNote)], {
      type: 'text/plain;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    try {
      const link = document.createElement('a');
      link.href = url;
      link.download = bugReportFileName(snapshot);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } finally {
      URL.revokeObjectURL(url);
    }
    setBugOpen(false);
    setBugNote('');
  };

  return (
    <main class="app">
      <header class="header">
        <div class="header__top">
          <div class="header__date">
            <span class="header__label">Сценарий</span>
            <strong class="header__value" data-testid="scenario-name">
              {scenarioName}
            </strong>
          </div>
          <button
            type="button"
            class="button header__bug"
            data-testid="bug-open"
            onClick={() => {
              setBugNote('');
              setBugOpen(true);
            }}
          >
            Баг
          </button>
        </div>
        <div class="header__meta">
          <span>seed {state.seed}</span>
          <span data-testid="tick">тик {integer.format(state.tick)}</span>
          <span data-testid="date-text">{state.dateText}</span>
          <span>сумма балансов {formatMoney(state.totalMoney)}</span>
          <span>
            hash <code data-testid="state-hash">{state.hash.slice(0, 8)}</code>
          </span>
        </div>
        <div class="header__seed">
          <label class="field header__seed-field">
            <span class="field__label">Зерно</span>
            <input
              class="field__input"
              type="text"
              inputMode="numeric"
              value={seedInput}
              aria-label="Зерно"
              data-testid="seed-input"
              onInput={(event) => {
                setSeedInput((event.currentTarget as HTMLInputElement).value);
                if (seedHint !== '') setSeedHint('');
              }}
            />
          </label>
          <button
            type="button"
            class="button button--primary"
            data-testid="seed-apply"
            onClick={applySeed}
          >
            Применить
          </button>
          {seedHint !== '' && (
            <span class="field__hint field__hint--error" role="alert" data-testid="seed-hint">
              {seedHint}
            </span>
          )}
        </div>
      </header>

      {bugOpen && (
        <section class="panel bug-report" data-testid="bug-panel">
          <h2 class="panel__title">Отчёт о баге</h2>
          <label class="field">
            <span class="field__label">Что не так</span>
            <textarea
              class="field__input bug-report__note"
              rows={4}
              placeholder="Что не так"
              data-testid="bug-note"
              value={bugNote}
              onInput={(event) => setBugNote((event.currentTarget as HTMLTextAreaElement).value)}
            />
          </label>
          <div class="bug-report__actions">
            <button
              type="button"
              class="button button--primary"
              data-testid="bug-save"
              onClick={saveBugReport}
            >
              Сохранить отчёт
            </button>
            <button
              type="button"
              class="button"
              data-testid="bug-cancel"
              onClick={() => {
                setBugOpen(false);
                setBugNote('');
              }}
            >
              Отмена
            </button>
          </div>
        </section>
      )}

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
        <label class="field controls__slider">
          <span class="field__label">Скорость: {integer.format(state.speed)}</span>
          <input
            type="range"
            class="slider"
            min="0"
            max="1000"
            step="1"
            value={state.speed}
            aria-label="Скорость 0..1000"
            data-testid="speed-slider"
            onInput={(event) =>
              engine.setSpeed(Number((event.currentTarget as HTMLInputElement).value))
            }
          />
        </label>
        <div class="controls__row">
          <button type="button" class="button" onClick={() => engine.step()}>
            шаг
          </button>
          <FastForwardControl engine={engine} state={state} />
        </div>
      </section>

      <nav class="tabs" role="tablist">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={item.id === tab}
            class={item.id === tab ? 'tab tab--active' : 'tab'}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </nav>

      {tab === 'summary' && <Summary scenario={scenario} state={state} />}
      {tab === 'enterprises' && <Enterprises state={state} />}
      {tab === 'markets' && <Markets state={state} />}
      {tab === 'contracts' && <Contracts state={state} />}
      {tab === 'postings' && <Postings state={state} />}
      {tab === 'planet' && <PlanetAndTechs state={state} />}
      {tab === 'map' && state.geography !== null && (
        <section class="panel">
          <h2 class="panel__title">Карта</h2>
          <SchematicMap
            geography={state.geography}
            deposits={state.deposits}
            shipPositions={state.shipPositions}
            hasPlanet={state.planet !== null}
          />
          <p class="panel__note">
            Схема без координат: острова по кругу в порядке id, линии — маршруты.
          </p>
        </section>
      )}
      {tab === 'actions' && <ActionsPanel engine={engine} state={state} />}
    </main>
  );
}

function FastForwardControl({ engine, state }: { engine: Stage2Engine; state: Stage2Snapshot }) {
  const [value, setValue] = useState('');
  const trimmed = value.trim();
  const target = /^\d+$/.test(trimmed) ? Number(trimmed) : null;
  const running = state.fastForwardTarget !== null;
  let hint = '';
  if (target !== null) {
    if (target <= state.tick) hint = 'цель должна быть больше текущего тика';
    else if (target > state.tick + FAST_FORWARD_LIMIT_TICKS) hint = 'не дальше 100000 тиков';
  }
  const valid = target !== null && hint === '';

  return (
    <div class="controls__ff">
      <label class="field">
        <span class="field__label">До тика</span>
        <input
          class="field__input"
          type="number"
          inputMode="numeric"
          step="1"
          value={value}
          aria-label="До тика"
          data-testid="fast-forward-target"
          onInput={(event) => setValue((event.currentTarget as HTMLInputElement).value)}
        />
      </label>
      <button
        type="button"
        class="button"
        disabled={!valid || running}
        data-testid="fast-forward-start"
        onClick={() => {
          if (target !== null && valid) engine.fastForwardTo(target);
        }}
      >
        ускорить до тика
      </button>
      {running && (
        <span class="field__hint" data-testid="fast-forward-progress">
          ускорение до тика {state.fastForwardTarget}…
        </span>
      )}
      {hint !== '' && <span class="field__hint">{hint}</span>}
    </div>
  );
}

function Summary({
  scenario,
  state,
}: {
  scenario: ReturnType<Stage2Engine['getScenario']>;
  state: Stage2Snapshot;
}) {
  const planetTotal =
    state.planet === null ? 0 : state.planet.goods.reduce((sum, good) => sum + good.received, 0);
  const techList = state.techs?.techs ?? [];
  const ownersTotal = techList.reduce((sum, tech) => sum + tech.owners.length, 0);
  const licencesTotal = techList.reduce((sum, tech) => sum + tech.licences.length, 0);
  const openedTotal = techList.filter((tech) => tech.opened).length;

  return (
    <section class="panel">
      <h2 class="panel__title">Сводка</h2>
      <div class="stats">
        <div class="stat">
          <span class="stat__label">Товаров</span>
          <strong class="stat__value">{integer.format(state.goods.length)}</strong>
        </div>
        <div class="stat">
          <span class="stat__label">Счетов</span>
          <strong class="stat__value">{integer.format(state.accountsCount)}</strong>
        </div>
        <div class="stat">
          <span class="stat__label">Предприятий</span>
          <strong class="stat__value">{integer.format(state.enterprises.length)}</strong>
        </div>
        <div class="stat">
          <span class="stat__label">Договоров</span>
          <strong class="stat__value">{integer.format(state.contracts.length)}</strong>
        </div>
        <div class="stat">
          <span class="stat__label">Островов</span>
          <strong class="stat__value">
            {integer.format(state.geography === null ? 0 : state.geography.islands.length)}
          </strong>
        </div>
        <div class="stat">
          <span class="stat__label">Месторождений</span>
          <strong class="stat__value">{integer.format(state.depositsCount)}</strong>
        </div>
        <div class="stat">
          <span class="stat__label">Принято планетой</span>
          <strong class="stat__value">
            {state.planet === null ? '—' : integer.format(planetTotal)}
          </strong>
        </div>
        <div class="stat">
          <span class="stat__label">Долей</span>
          <strong class="stat__value">{integer.format(state.ownershipRows.length)}</strong>
        </div>
      </div>

      <dl class="facts">
        <dt>Планета</dt>
        <dd>
          {state.planet === null
            ? 'нет'
            : `премия ${state.planet.premiumBp} bp, товаров ${state.planet.goods.length}`}
        </dd>
        <dt>Технологии</dt>
        <dd>
          {state.techs === undefined
            ? 'нет'
            : `тиров ${techList.length}, открыто ${openedTotal}, владельцев ${ownersTotal}, лицензий ${licencesTotal}`}
        </dd>
        {state.techs !== undefined && (
          <>
            <dt>Принято планетой (техи)</dt>
            <dd>{integer.format(state.techs.totalReceived)}</dd>
          </>
        )}
        {state.freightContracts !== undefined && (
          <>
            <dt>Контрактов доставки</dt>
            <dd>{integer.format(state.freightContracts.length)}</dd>
          </>
        )}
        {state.shipPositions !== undefined && (
          <>
            <dt>Позиций кораблей</dt>
            <dd>{integer.format(state.shipPositions.length)}</dd>
          </>
        )}
      </dl>

      <DeterminismPanel scenario={scenario} state={state} />
    </section>
  );
}

function Enterprises({ state }: { state: Stage2Snapshot }) {
  const hasGeography = state.geography !== null;
  return (
    <section class="panel">
      <h2 class="panel__title">Предприятия</h2>
      <div class="table-wrap">
        <table class="table">
          <thead>
            <tr>
              <th>id</th>
              <th>имя</th>
              {hasGeography && <th>остров</th>}
              <th>баланс</th>
              {state.goods.map((good) => (
                <th key={good}>{good}</th>
              ))}
              <th>управление</th>
            </tr>
          </thead>
          <tbody>
            {state.enterprises.map((enterprise) => (
              <tr key={enterprise.id}>
                <td>{enterprise.id}</td>
                <td>{enterprise.name}</td>
                {hasGeography && <td>{enterprise.island ?? '—'}</td>}
                <td class="numeric">{formatMoney(enterprise.balanceCents)}</td>
                {state.goods.map((good) => (
                  <td key={good} class="numeric">
                    {integer.format(enterprise.stock[good] ?? 0)}
                  </td>
                ))}
                <td>{enterprise.isBot ? 'бот' : 'ручной'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {state.enterprises.length === 0 && <p class="posting posting--empty">Предприятий нет</p>}
    </section>
  );
}

function Markets({ state }: { state: Stage2Snapshot }) {
  const hasGeography = state.geography !== null;
  return (
    <section class="panel">
      <h2 class="panel__title">Рынки</h2>
      <div class="table-wrap">
        <table class="table">
          <thead>
            <tr>
              {hasGeography && <th>остров</th>}
              <th>товар</th>
              <th>цена</th>
              <th>база</th>
              <th>пол</th>
              <th>потолок</th>
              <th>заявки покупки</th>
              <th>заявки продажи</th>
            </tr>
          </thead>
          <tbody>
            {state.markets.map((market) => (
              <tr key={`${market.island ?? ''}-${market.good}`}>
                {hasGeography && <td>{market.island ?? '—'}</td>}
                <td>{market.good}</td>
                <td class="numeric">{formatMoney(market.priceCents)}</td>
                <td class="numeric">{formatMoney(market.basePriceCents)}</td>
                <td class="numeric">{formatMoney(market.floorCents)}</td>
                <td class="numeric">{formatMoney(market.capCents)}</td>
                <td class="numeric">
                  {integer.format(market.buyOrders)} / {integer.format(market.buyQuantity)}
                </td>
                <td class="numeric">
                  {integer.format(market.sellOrders)} / {integer.format(market.sellQuantity)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {state.markets.length === 0 && <p class="posting posting--empty">Рынков нет</p>}
    </section>
  );
}

function Contracts({ state }: { state: Stage2Snapshot }) {
  return (
    <section class="panel">
      <h2 class="panel__title">Договоры</h2>
      {state.contracts.length === 0 ? (
        <p class="posting posting--empty">Договоров нет</p>
      ) : (
        <div class="table-wrap">
          <table class="table">
            <thead>
              <tr>
                <th>from</th>
                <th>to</th>
                <th>товар</th>
                <th>кол-во за период</th>
                <th>цена за единицу</th>
                <th>период, тиков</th>
                <th>осталось платежей</th>
                <th>статус</th>
              </tr>
            </thead>
            <tbody>
              {state.contracts.map((contract, index) => (
                <tr key={`${contract.from}-${contract.to}-${contract.good}-${index}`}>
                  <td>{contract.from}</td>
                  <td>{contract.to}</td>
                  <td>{contract.good}</td>
                  <td class="numeric">{integer.format(contract.quantityPerPeriod)}</td>
                  <td class="numeric">{formatMoney(contract.pricePerUnitCents)}</td>
                  <td class="numeric">{integer.format(contract.periodTicks)}</td>
                  <td class="numeric">
                    {contract.remainingPayments === null
                      ? 'бессрочный'
                      : integer.format(contract.remainingPayments)}
                  </td>
                  <td>{contract.terminated ? 'расторгнут' : 'активен'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Postings({ state }: { state: Stage2Snapshot }) {
  const [reason, setReason] = useState('');
  const [account, setAccount] = useState('');

  const newestFirst = state.postings.slice().reverse();
  const reasons = [...new Set(newestFirst.map((posting) => posting.reason))].sort();
  const accounts = [
    ...new Set(newestFirst.flatMap((posting) => [posting.fromName, posting.toName])),
  ].sort();
  const filtered = newestFirst.filter((posting) => {
    if (reason !== '' && posting.reason !== reason) return false;
    if (account !== '' && posting.fromName !== account && posting.toName !== account) return false;
    return true;
  });

  return (
    <section class="panel">
      <h2 class="panel__title">Проводки</h2>
      <div class="filters">
        <label class="field">
          <span class="field__label">Причина</span>
          <select
            class="field__input"
            aria-label="Причина"
            value={reason}
            onChange={(event) => setReason((event.currentTarget as HTMLSelectElement).value)}
          >
            <option value="">все</option>
            {reasons.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
        <label class="field">
          <span class="field__label">Счёт</span>
          <select
            class="field__input"
            aria-label="Счёт"
            value={account}
            onChange={(event) => setAccount((event.currentTarget as HTMLSelectElement).value)}
          >
            <option value="">все</option>
            {accounts.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
        <span class="filters__count" data-testid="postings-count">
          {filtered.length} из {state.postings.length}
        </span>
      </div>

      {state.postings.length === 0 ? (
        <p class="posting posting--empty">Проводок пока нет</p>
      ) : filtered.length === 0 ? (
        <p class="posting posting--empty">Нет проводок по фильтру</p>
      ) : (
        <ul class="list">
          {filtered.map((posting, index) => (
            <li
              key={`${posting.tick}-${posting.reason}-${posting.fromName}-${posting.toName}-${index}`}
              class="posting"
            >
              <div class="posting__head">
                <span class="posting__route">
                  {posting.fromName} → {posting.toName}
                </span>
                <span class="posting__amount">{formatMoney(posting.amountCents)}</span>
              </div>
              <div class="posting__body">
                <span>тик {integer.format(posting.tick)}</span>
                <span>{posting.reason}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function PlanetAndTechs({ state }: { state: Stage2Snapshot }) {
  const techs = state.techs?.techs ?? [];
  const hasSlotPrice = techs.some((tech) => tech.slotPrice !== undefined);

  return (
    <>
      <section class="panel">
        <h2 class="panel__title">Планета</h2>
        {state.planet === null ? (
          <p class="posting posting--empty">Планеты нет</p>
        ) : (
          <>
            <dl class="facts">
              <dt>Премия</dt>
              <dd>{state.planet.premiumBp} bp</dd>
            </dl>
            <div class="table-wrap">
              <table class="table">
                <thead>
                  <tr>
                    <th>товар</th>
                    <th>принято</th>
                    <th>bidStart</th>
                    <th>risePerUnit</th>
                  </tr>
                </thead>
                <tbody>
                  {state.planet.goods.map((good) => (
                    <tr key={good.good}>
                      <td>{good.good}</td>
                      <td class="numeric">{integer.format(good.received)}</td>
                      <td class="numeric">{formatMoney(good.bidStart)}</td>
                      <td class="numeric">{formatMoney(good.risePerUnit)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <section class="panel">
        <h2 class="panel__title">Технологии</h2>
        {state.techs === undefined ? (
          <p class="posting posting--empty">Технологий нет</p>
        ) : (
          <>
            <dl class="facts">
              <dt>Принято планетой</dt>
              <dd>{integer.format(state.techs.totalReceived)}</dd>
            </dl>
            <div class="table-wrap">
              <table class="table">
                <thead>
                  <tr>
                    <th>тир</th>
                    <th>basePrice</th>
                    <th>priceFloor</th>
                    <th>openAtReceived</th>
                    <th>открыт</th>
                    <th>покупок</th>
                    <th>владельцы</th>
                    {hasSlotPrice && <th>slotPrice</th>}
                  </tr>
                </thead>
                <tbody>
                  {techs.map((tech) => (
                    <tr key={tech.id}>
                      <td>{tech.id}</td>
                      <td class="numeric">{formatMoney(tech.basePrice)}</td>
                      <td class="numeric">{formatMoney(tech.priceFloor)}</td>
                      <td class="numeric">{integer.format(tech.openAtReceived)}</td>
                      <td>{tech.opened ? 'да' : 'нет'}</td>
                      <td class="numeric">{integer.format(tech.purchases)}</td>
                      <td>{tech.owners.length === 0 ? '—' : tech.owners.join(', ')}</td>
                      {hasSlotPrice && (
                        <td class="numeric">
                          {tech.slotPrice === undefined ? '—' : formatMoney(tech.slotPrice)}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {techs.map((tech) =>
              tech.slots.length === 0 && tech.licences.length === 0 ? null : (
                <div key={tech.id} class="licences">
                  <h3 class="licences__title">{tech.id}</h3>
                  {tech.slots.length > 0 && (
                    <div class="table-wrap">
                      <table class="table">
                        <thead>
                          <tr>
                            <th>предприятие</th>
                            <th>слоты</th>
                          </tr>
                        </thead>
                        <tbody>
                          {tech.slots.map((slot) => (
                            <tr key={slot.enterprise}>
                              <td>{slot.enterprise}</td>
                              <td class="numeric">{integer.format(slot.slots)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {tech.licences.length > 0 && (
                    <div class="table-wrap">
                      <table class="table">
                        <thead>
                          <tr>
                            <th>id</th>
                            <th>issuer</th>
                            <th>holder</th>
                            <th>parent</th>
                          </tr>
                        </thead>
                        <tbody>
                          {tech.licences.map((licence) => (
                            <tr key={licence.id}>
                              <td class="numeric">{integer.format(licence.id)}</td>
                              <td>{licence.issuer}</td>
                              <td>{licence.holder}</td>
                              <td>{licence.parent === 'own' ? 'own' : integer.format(licence.parent)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              ),
            )}
          </>
        )}
      </section>
    </>
  );
}
