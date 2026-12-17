/**
 * T3 (spec ui-e2, §7): схематическая карта.
 * renderMapGeometry — N островов → N узлов на окружности в порядке
 * возрастания id, M маршрутов → M рёбер; компонент рисует узлы, линии,
 * маркер планеты, корабли и месторождения; без географии вкладки «Карта» нет.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';

import type { Stage2Scenario } from '../../src/core/stage2';
import { loadScenarios } from '../../src/ui/loader';
import {
  MAP_CENTER_X,
  MAP_CENTER_Y,
  MAP_RADIUS,
  renderMapGeometry,
  SchematicMap,
} from '../../src/ui/map';
import { Stage2App } from '../../src/ui/stage2App';
import { createStage2Engine } from '../../src/ui/stage2Engine';

afterEach(() => {
  cleanup();
});

function scenarioByFile(file: string): Stage2Scenario {
  const entry = loadScenarios().find((item) => item.file === file);
  if (entry === undefined) throw new Error(`${file} не найден в data/scenarios`);
  return entry.data as Stage2Scenario;
}

describe('renderMapGeometry (spec ui-e2, T3)', () => {
  it('N островов → N узлов на окружности в порядке id, M маршрутов → M рёбер', () => {
    const islands = [
      { id: 'gamma', name: 'Гамма' },
      { id: 'alpha', name: 'Альфа' },
      { id: 'beta', name: 'Бета' },
    ];
    const routes = [
      { from: 'alpha', to: 'beta' },
      { from: 'beta', to: 'gamma' },
    ];

    const geometry = renderMapGeometry(islands, routes);

    expect(geometry.nodes.map((node) => node.id)).toEqual(['alpha', 'beta', 'gamma']);
    expect(geometry.edges).toEqual([
      { from: 'alpha', to: 'beta' },
      { from: 'beta', to: 'gamma' },
    ]);
    for (const node of geometry.nodes) {
      const distance = Math.hypot(node.x - MAP_CENTER_X, node.y - MAP_CENTER_Y);
      expect(distance).toBeCloseTo(MAP_RADIUS, 6);
    }
  });

  it('порядок входа не влияет на раскладку; повторный вызов даёт тот же результат', () => {
    const routes = [{ from: 'a', to: 'b' }];
    const first = renderMapGeometry([{ id: 'b' }, { id: 'a' }], routes);
    const second = renderMapGeometry([{ id: 'a' }, { id: 'b' }], routes);
    expect(second).toEqual(first);
    expect(renderMapGeometry([{ id: 'b' }, { id: 'a' }], routes)).toEqual(first);
  });

  it('один остров — один узел на окружности; пустой список — пустая раскладка', () => {
    const single = renderMapGeometry([{ id: 'only' }], []);
    expect(single.nodes).toHaveLength(1);
    expect(single.nodes[0]?.id).toBe('only');
    expect(Math.hypot(single.nodes[0]!.x - MAP_CENTER_X, single.nodes[0]!.y - MAP_CENTER_Y)).toBeCloseTo(
      MAP_RADIUS,
      6,
    );
    expect(single.edges).toEqual([]);

    const empty = renderMapGeometry([], []);
    expect(empty.nodes).toEqual([]);
    expect(empty.edges).toEqual([]);
  });
});

describe('SchematicMap (spec ui-e2, D4)', () => {
  it('рисует узлы, линии, маркер планеты, корабли и месторождения', () => {
    const view = render(
      <SchematicMap
        geography={{
          islands: [
            { id: 'alpha', name: 'Альфа', kind: 'core' },
            { id: 'beta', name: 'Бета', kind: 'frontier' },
          ],
          routes: [{ from: 'alpha', to: 'beta', ticks: 5 }],
        }}
        deposits={[{ island: 'alpha', good: 'ore' }]}
        shipPositions={[{ ship: 'ship-1', island: 'alpha' }]}
        hasPlanet
      />,
    );

    const svg = view.getByTestId('world-map');
    expect(svg.querySelectorAll('circle.map__node-circle')).toHaveLength(2);
    expect(svg.querySelectorAll('line.map__route')).toHaveLength(1);
    expect(svg.querySelectorAll('rect.map__deposit')).toHaveLength(1);
    expect(svg.querySelector('[data-deposit="ore"]')).not.toBeNull();
    expect(svg.querySelectorAll('circle.map__ship')).toHaveLength(1);
    expect(svg.querySelector('[data-ship="ship-1"]')).not.toBeNull();
    expect(view.getByTestId('planet-marker')).toBeTruthy();
    expect(view.getByText('Альфа')).toBeTruthy();
    expect(view.getByText('Бета')).toBeTruthy();
    expect(view.getByText('Планета')).toBeTruthy();
  });

  it('без планеты маркера нет', () => {
    const view = render(
      <SchematicMap
        geography={{
          islands: [{ id: 'only', name: 'Один' }],
          routes: [],
        }}
        deposits={[]}
        hasPlanet={false}
      />,
    );
    expect(view.queryByTestId('planet-marker')).toBeNull();
    expect(view.container.querySelectorAll('circle.map__node-circle')).toHaveLength(1);
  });
});

describe('вкладка «Карта» в экране мира (spec ui-e2, T3/D10)', () => {
  it('островной мир показывает вкладку «Карта» и схему', () => {
    const scenario = scenarioByFile('stage2-islands.json');
    const engine = createStage2Engine({ scenario, seed: 42 });
    try {
      engine.setSpeed(0);
      render(<Stage2App engine={engine} scenarioName={scenario.name} />);

      const mapTab = screen.getByRole('tab', { name: 'Карта' });
      fireEvent.click(mapTab);

      const svg = screen.getByTestId('world-map');
      expect(svg.querySelectorAll('circle.map__node-circle')).toHaveLength(2);
      expect(svg.querySelectorAll('line.map__route')).toHaveLength(1);
      expect(screen.getByText('Гавань')).toBeTruthy();
      expect(screen.getByText('Аванпост')).toBeTruthy();
      expect(screen.queryByTestId('planet-marker')).toBeNull();
    } finally {
      engine.stop();
    }
  });

  it('мир без географии не показывает вкладку «Карта», но показывает «Действия»', () => {
    const scenario = scenarioByFile('stage2-planet.json');
    const engine = createStage2Engine({ scenario, seed: 42 });
    try {
      engine.setSpeed(0);
      render(<Stage2App engine={engine} scenarioName={scenario.name} />);

      expect(screen.queryByRole('tab', { name: 'Карта' })).toBeNull();
      expect(screen.getByRole('tab', { name: 'Действия' })).toBeTruthy();
      expect(screen.getByRole('tab', { name: 'Сводка' })).toBeTruthy();
    } finally {
      engine.stop();
    }
  });
});
