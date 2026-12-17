/**
 * T1/T3/T4 (spec ui-e2b, §7): смена зерна в работающем приложении,
 * отчёт о баге и русская подсказка на некорректное зерно.
 * T1 — новое зерно перезапускает мир (тот же сценарий, тик 0, скорость x1,
 * старый движок остановлен); повторное применение того же зерна даёт мир,
 * совпадающий со свежим запуском (guard детерминизма).
 * T3 — текст и имя файла отчёта, скачивание через Blob + <a download>.
 * T4 — «abc» и «» не перезапускают мир и показывают русскую подсказку.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';

import {
  createStage2World,
  runStage2,
  stage2StateHash,
  type Stage2Scenario,
} from '../../src/core/stage2';
import { loadScenarios } from '../../src/ui/loader';
import { bugReportFileName, bugReportText, Stage2App } from '../../src/ui/stage2App';
import { createStage2Engine } from '../../src/ui/stage2Engine';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function scenarioByFile(file: string): Stage2Scenario {
  const entry = loadScenarios().find((item) => item.file === file);
  if (entry === undefined) throw new Error(`${file} не найден в data/scenarios`);
  return entry.data as Stage2Scenario;
}

/** Хеш свежего мира из того же сценария и зерна после ticks шагов. */
function freshHash(scenario: Stage2Scenario, seed: number, ticks = 0): string {
  const world = createStage2World(scenario, seed);
  if (ticks > 0) runStage2(world, ticks);
  return stage2StateHash(world);
}

function applySeed(value: string): void {
  const input = screen.getByTestId('seed-input');
  fireEvent.input(input, { target: { value } });
  fireEvent.click(screen.getByTestId('seed-apply'));
}

describe('смена зерна в работающем мире (spec ui-e2b, T1)', () => {
  it('новое зерно: свежий движок — тот же сценарий, тик 0, скорость x1; хеши на тике 0 различаются; старый движок остановлен', async () => {
    const scenario = scenarioByFile('stage2-planet.json');
    const engine = createStage2Engine({ scenario, seed: 42 });
    engine.setSpeed(100);
    const stopSpy = vi.spyOn(engine, 'stop');
    render(<Stage2App engine={engine} scenarioName={scenario.name} />);

    const hash42 = freshHash(scenario, 42);
    const hash7 = freshHash(scenario, 7);
    expect(hash7).not.toBe(hash42);
    expect(screen.getByTestId('state-hash').textContent).toBe(hash42.slice(0, 8));

    applySeed('7');

    expect(stopSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('state-hash').textContent).toBe(hash7.slice(0, 8));
    expect(screen.getByTestId('tick').textContent).toBe('тик 0');
    expect(screen.getByTestId('scenario-name').textContent).toBe(scenario.name);
    expect(screen.getByTestId('determinism-seed').textContent).toBe('7');
    expect(screen.getByRole('button', { name: 'x1' }).className).toContain('button--active');

    // Старый движок остановлен: его цикл rAF не двигает тик, хотя скорость была x100.
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(engine.getSnapshot().tick).toBe(0);
  });

  it('повторное применение того же зерна даёт мир, совпадающий со свежим запуском (guard детерминизма)', () => {
    const scenario = scenarioByFile('stage2-planet.json');
    const engine = createStage2Engine({ scenario, seed: 42 });
    engine.setSpeed(0);
    render(<Stage2App engine={engine} scenarioName={scenario.name} />);

    for (let index = 0; index < 3; index += 1) {
      fireEvent.click(screen.getByRole('button', { name: 'шаг' }));
    }
    expect(screen.getByTestId('tick').textContent).toBe('тик 3');

    applySeed('42');
    expect(screen.getByTestId('tick').textContent).toBe('тик 0');

    fireEvent.click(screen.getByRole('button', { name: 'Пауза' }));
    for (let index = 0; index < 5; index += 1) {
      fireEvent.click(screen.getByRole('button', { name: 'шаг' }));
    }

    expect(screen.getByTestId('tick').textContent).toBe('тик 5');
    expect(screen.getByTestId('state-hash').textContent).toBe(
      freshHash(scenario, 42, 5).slice(0, 8),
    );
  });
});

describe('отчёт о баге (spec ui-e2b, T3)', () => {
  it('текст содержит строки scenario/seed/tick/hash и заметку дословно; имя файла по шаблону', () => {
    const scenario = scenarioByFile('stage2-planet.json');
    const engine = createStage2Engine({ scenario, seed: 42 });
    try {
      engine.setSpeed(0);
      engine.step();
      const snapshot = engine.getSnapshot();
      const text = bugReportText(snapshot, 'деньги утекли');

      expect(snapshot.scenarioId).toBe('stage2-planet');
      expect(snapshot.seed).toBe(42);
      expect(snapshot.tick).toBe(1);
      expect(text).toContain('scenario: stage2-planet');
      expect(text).toContain('seed: 42');
      expect(text).toContain('tick: 1');
      expect(text).toContain(`date: ${snapshot.dateText}`);
      expect(text).toContain(`hash: ${snapshot.hash}`);
      expect(text).toContain(`totalMoney: ${snapshot.totalMoney}`);
      expect(text).toContain('speed: 0');
      expect(text).toContain('note:\nденьги утекли');
      expect(bugReportText(snapshot, 'первая\nвторая')).toContain('note:\nпервая\nвторая');
      expect(bugReportFileName(snapshot)).toBe('bugreport-stage2-planet-seed42-tick1.txt');
    } finally {
      engine.stop();
    }
  });

  it('кнопка «Баг» открывает панель; сохранение отдаёт Blob через <a download> и освобождает URL', () => {
    const scenario = scenarioByFile('stage2-planet.json');
    const engine = createStage2Engine({ scenario, seed: 42 });
    engine.setSpeed(0);
    render(<Stage2App engine={engine} scenarioName={scenario.name} />);

    fireEvent.click(screen.getByRole('button', { name: 'Баг' }));
    expect(screen.getByTestId('bug-panel')).toBeTruthy();
    const textarea = screen.getByLabelText('Что не так') as HTMLTextAreaElement;
    expect(textarea.placeholder).toBe('Что не так');
    expect(screen.getByRole('button', { name: 'Сохранить отчёт' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Отмена' })).toBeTruthy();

    const created: Blob[] = [];
    const revoked: string[] = [];
    const downloads: string[] = [];
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    const originalClick = HTMLAnchorElement.prototype.click;
    URL.createObjectURL = vi.fn((blob: Blob | MediaSource): string => {
      created.push(blob as Blob);
      return `blob:ui-e2b-${created.length}`;
    });
    URL.revokeObjectURL = vi.fn((url: string): void => {
      revoked.push(url);
    });
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement): void {
      downloads.push(this.download);
    };
    try {
      fireEvent.input(textarea, { target: { value: 'деньги утекли' } });
      fireEvent.click(screen.getByRole('button', { name: 'Сохранить отчёт' }));
    } finally {
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
      HTMLAnchorElement.prototype.click = originalClick;
    }

    expect(created).toHaveLength(1);
    expect(created[0] instanceof Blob).toBe(true);
    expect(revoked).toEqual(['blob:ui-e2b-1']);
    expect(downloads).toEqual(['bugreport-stage2-planet-seed42-tick0.txt']);
    expect(screen.queryByTestId('bug-panel')).toBeNull();
  });

  it('«Отмена» закрывает панель без скачивания', () => {
    const scenario = scenarioByFile('stage2-planet.json');
    const engine = createStage2Engine({ scenario, seed: 42 });
    engine.setSpeed(0);
    render(<Stage2App engine={engine} scenarioName={scenario.name} />);

    fireEvent.click(screen.getByRole('button', { name: 'Баг' }));
    fireEvent.input(screen.getByLabelText('Что не так'), { target: { value: 'черновик' } });
    fireEvent.click(screen.getByRole('button', { name: 'Отмена' }));

    expect(screen.queryByTestId('bug-panel')).toBeNull();
    expect(screen.queryByTestId('bug-note')).toBeNull();
  });
});

describe('некорректное зерно (spec ui-e2b, T4)', () => {
  it('«abc» и «» не перезапускают мир и показывают русскую подсказку', () => {
    const scenario = scenarioByFile('stage2-planet.json');
    const engine = createStage2Engine({ scenario, seed: 42 });
    engine.setSpeed(0);
    const stopSpy = vi.spyOn(engine, 'stop');
    render(<Stage2App engine={engine} scenarioName={scenario.name} />);

    const hash42 = freshHash(scenario, 42).slice(0, 8);
    for (const bad of ['abc', '']) {
      applySeed(bad);
      expect(stopSpy).not.toHaveBeenCalled();
      const hint = screen.getByTestId('seed-hint');
      expect(hint.textContent ?? '').toMatch(/[А-Яа-яЁё]/);
      expect(screen.getByTestId('state-hash').textContent).toBe(hash42);
      expect(screen.getByTestId('tick').textContent).toBe('тик 0');
      expect(screen.getByTestId('determinism-seed').textContent).toBe('42');
    }
  });
});
