import { render } from 'preact';

import { Shell } from './shell';
import './styles.css';

const container = document.getElementById('app');
if (!container) {
  throw new Error('Не найден контейнер #app');
}

render(<Shell />, container);
