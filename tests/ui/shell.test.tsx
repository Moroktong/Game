import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/preact';

import {
  createStage2World,
  stage2StateHash,
  type Stage2Scenario,
} from '../../src/core/stage2';
import { loadScenarios } from '../../src/ui/loader';
import { Shell } from '../../src/ui/shell';

afterEach(() => {
  cleanup();
});

describe('оболочка сценариев (spec ui-e1, T4)', () => {
  it('показывает список всех сценариев из data/scenarios', () => {
    render(<Shell />);
    const entries = loadScenarios();
    expect(entries.length).toBeGreaterThan(0);
    for (const entry of entries) {
      expect(screen.getByText(entry.file)).toBeTruthy();
    }
    expect(screen.getByText('base.json')).toBeTruthy();
    expect(screen.getByText('prototype-market.json')).toBeTruthy();
    expect(screen.getByText('stage2-planet.json')).toBeTruthy();
  });

  it('выбор stage2-сценария показывает заголовок: тик 0 и префикс хеша', () => {
    const entry = loadScenarios().find((item) => item.file === 'stage2-planet.json');
    if (entry === undefined) throw new Error('stage2-planet.json не найден');
    const scenario = entry.data as Stage2Scenario;
    const expectedHash = stage2StateHash(createStage2World(scenario, 42));

    render(<Shell />);
    fireEvent.click(screen.getByRole('button', { name: /stage2-planet\.json/ }));

    expect(screen.getByTestId('scenario-name').textContent).toBe(entry.name);
    expect(screen.getByTestId('tick').textContent).toBe('тик 0');
    const hash = screen.getByTestId('state-hash').textContent ?? '';
    expect(hash).toHaveLength(8);
    expect(hash).toBe(expectedHash.slice(0, 8));
    expect(screen.getByRole('tab', { name: 'Сводка' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Проводки' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Планета и техи' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'сменить сценарий' })).toBeTruthy();
  });

  it('выбор unknown-сценария рисует карточку ошибки с именем файла', () => {
    render(<Shell />);
    fireEvent.click(screen.getByRole('button', { name: /base\.json/ }));

    const card = screen.getByRole('alert');
    expect(within(card).getByText('Неизвестный формат сценария')).toBeTruthy();
    expect(within(card).getByText('base.json')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'сменить сценарий' }));
    expect(screen.getByText('stage2-planet.json')).toBeTruthy();
  });

  it('прототип запускается legacy-экраном внутри оболочки', () => {
    render(<Shell />);
    fireEvent.click(screen.getByRole('button', { name: /prototype-market\.json/ }));

    expect(screen.getByText('Игровая дата')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'сменить сценарий' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'сменить сценарий' }));
    expect(screen.getByText('prototype-market.json')).toBeTruthy();
  });
});
