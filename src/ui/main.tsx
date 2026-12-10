import { render } from 'preact';

import scenarioJson from '../../data/scenarios/prototype-market.json';
import type { PrototypeScenario } from '../prototype/market';
import { App } from './app';
import { createEngine } from './engine';
import './styles.css';

const scenario = scenarioJson as PrototypeScenario;

const container = document.getElementById('app');
if (!container) {
  throw new Error('Не найден контейнер #app');
}

const engine = createEngine({ scenario, seed: 42 });

render(<App engine={engine} />, container);
