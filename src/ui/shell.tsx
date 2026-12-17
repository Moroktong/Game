/**
 * Оболочка этапа 3 (spec ui-e1, D4): выбор сценария из data/scenarios/,
 * запуск нужного движка и возврат к выбору («сменить сценарий»).
 * Прототип остаётся legacy-режимом: тот же <App engine/> без изменений.
 * Ошибки создания мира и неизвестный формат показываются карточкой, а не
 * пустым экраном.
 */
import { useEffect, useState } from 'preact/hooks';

import type { Stage2Scenario } from '../core/stage2';
import type { PrototypeScenario } from '../prototype/market';
import { App } from './app';
import { createEngine, type Engine } from './engine';
import { loadScenarios, type ScenarioEntry } from './loader';
import { Stage2App } from './stage2App';
import { createStage2Engine, type Stage2Engine } from './stage2Engine';

type Selection =
  | { kind: 'list' }
  | { kind: 'stage2'; engine: Stage2Engine; scenarioName: string; file: string }
  | { kind: 'prototype'; engine: Engine; scenarioName: string; file: string }
  | { kind: 'error'; title: string; message: string; file: string };

export function Shell() {
  const [scenarios] = useState<ScenarioEntry[]>(() => loadScenarios());
  const [seedInput, setSeedInput] = useState('42');
  const [selection, setSelection] = useState<Selection>({ kind: 'list' });

  useEffect(() => {
    if (selection.kind === 'stage2') return () => selection.engine.stop();
    if (selection.kind === 'prototype') return () => selection.engine.dispose();
    return undefined;
  }, [selection]);

  const choose = (entry: ScenarioEntry): void => {
    if (entry.kind === 'unknown') {
      setSelection({
        kind: 'error',
        title: 'Неизвестный формат сценария',
        message: '',
        file: entry.file,
      });
      return;
    }

    const seed = Number.parseInt(seedInput, 10);
    if (!Number.isFinite(seed)) {
      setSelection({
        kind: 'error',
        title: 'Ошибка сценария',
        message: `Некорректный seed: ${seedInput}`,
        file: entry.file,
      });
      return;
    }

    try {
      if (entry.kind === 'stage2') {
        const engine = createStage2Engine({ scenario: entry.data as Stage2Scenario, seed });
        setSelection({ kind: 'stage2', engine, scenarioName: entry.name, file: entry.file });
      } else {
        const engine = createEngine({ scenario: entry.data as PrototypeScenario, seed });
        setSelection({ kind: 'prototype', engine, scenarioName: entry.name, file: entry.file });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setSelection({ kind: 'error', title: 'Ошибка сценария', message, file: entry.file });
    }
  };

  return (
    <div class="shell">
      {selection.kind !== 'list' && (
        <div class="shell__bar">
          <button
            type="button"
            class="button"
            onClick={() => setSelection({ kind: 'list' })}
          >
            сменить сценарий
          </button>
          <span class="shell__current">{selection.file}</span>
        </div>
      )}

      {selection.kind === 'list' && (
        <ScenarioSelector
          scenarios={scenarios}
          seedInput={seedInput}
          onSeedInput={setSeedInput}
          onChoose={choose}
        />
      )}
      {selection.kind === 'stage2' && (
        <Stage2App
          key={selection.file}
          engine={selection.engine}
          scenarioName={selection.scenarioName}
        />
      )}
      {selection.kind === 'prototype' && <App key={selection.file} engine={selection.engine} />}
      {selection.kind === 'error' && (
        <main class="app">
          <section class="panel error-card" role="alert">
            <h2 class="panel__title">{selection.title}</h2>
            {selection.message !== '' && <p class="error-card__message">{selection.message}</p>}
            <p class="error-card__file">{selection.file}</p>
          </section>
        </main>
      )}
    </div>
  );
}

interface ScenarioSelectorProps {
  scenarios: ScenarioEntry[];
  seedInput: string;
  onSeedInput: (value: string) => void;
  onChoose: (entry: ScenarioEntry) => void;
}

function ScenarioSelector({ scenarios, seedInput, onSeedInput, onChoose }: ScenarioSelectorProps) {
  return (
    <main class="app">
      <header class="header">
        <span class="header__label">Сценарии</span>
        <strong class="header__value">Выбор сценария</strong>
        <label class="field">
          <span class="field__label">Seed</span>
          <input
            class="field__input"
            type="number"
            inputMode="numeric"
            aria-label="Seed"
            value={seedInput}
            onInput={(event) => onSeedInput((event.currentTarget as HTMLInputElement).value)}
          />
        </label>
      </header>

      <section class="panel">
        <h2 class="panel__title">Сценарии ({scenarios.length})</h2>
        <ul class="scenario-list">
          {scenarios.map((entry) => (
            <li key={entry.file}>
              <button type="button" class="scenario" onClick={() => onChoose(entry)}>
                <span class="scenario__file">{entry.file}</span>
                <span class="scenario__id">{entry.id}</span>
                <span class="scenario__name">{entry.name}</span>
                <span class={`kind kind--${entry.kind}`}>{entry.kind}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
