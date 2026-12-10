import { render } from 'preact';

import scenarioJson from '../../data/scenarios/base.json';
import type { Scenario } from '../core/types';
import { App } from './app';
import { createEngine } from './engine';
import './styles.css';

const scenario = scenarioJson as Scenario;

const container = document.getElementById('app');
if (!container) {
  throw new Error('Не найден контейнер #app');
}

const engine = createEngine({ scenario, seed: 42 });

render(<App engine={engine} />, container);
