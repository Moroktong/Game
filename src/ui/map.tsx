/**
 * Схематическая карта мира (spec ui-e2, D4).
 * Координат в географии нет: острова расставляются по кругу в порядке
 * возрастания id, маршруты — прямые линии между узлами, планета — отдельный
 * маркер в правом верхнем углу, корабли — точки у своих островов, месторождения —
 * квадраты с id товара. Вёрстка — чистая функция renderMapGeometry
 * (проверяется без DOM), компонент только рисует её результат.
 * Цвета — четыре класса из styles.css: фон, заливка узла, линия, текст.
 */
import type {
  Stage2DepositView,
  Stage2GeographyView,
  Stage2ShipPositionView,
} from './stage2Engine';

export const MAP_WIDTH = 800;
export const MAP_HEIGHT = 600;
export const MAP_CENTER_X = 400;
export const MAP_CENTER_Y = 300;
export const MAP_RADIUS = 240;

export interface MapIslandInput {
  readonly id: string;
  readonly name?: string;
}

export interface MapRouteInput {
  readonly from: string;
  readonly to: string;
}

export interface MapNode {
  readonly id: string;
  readonly x: number;
  readonly y: number;
}

export interface MapEdge {
  readonly from: string;
  readonly to: string;
}

export interface MapGeometry {
  readonly nodes: MapNode[];
  readonly edges: MapEdge[];
}

function compareId(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * Раскладка карты: N островов → N узлов на окружности радиуса MAP_RADIUS
 * с центром в (MAP_CENTER_X, MAP_CENTER_Y), в порядке возрастания id
 * (порядок входа не влияет на результат); M маршрутов → M рёбер.
 * Чистая функция: без случайностей и часов.
 */
export function renderMapGeometry(
  islands: readonly MapIslandInput[],
  routes: readonly MapRouteInput[],
): MapGeometry {
  const ids = islands.map((island) => island.id).sort(compareId);
  const count = ids.length;
  const nodes: MapNode[] = ids.map((id, index) => {
    const angle = -Math.PI / 2 + (2 * Math.PI * index) / count;
    return {
      id,
      x: MAP_CENTER_X + MAP_RADIUS * Math.cos(angle),
      y: MAP_CENTER_Y + MAP_RADIUS * Math.sin(angle),
    };
  });
  const edges: MapEdge[] = routes.map((route) => ({ from: route.from, to: route.to }));
  return { nodes, edges };
}

export interface SchematicMapProps {
  geography: Stage2GeographyView;
  deposits: Stage2DepositView[];
  shipPositions?: Stage2ShipPositionView[];
  hasPlanet: boolean;
}

export function SchematicMap({ geography, deposits, shipPositions, hasPlanet }: SchematicMapProps) {
  const geometry = renderMapGeometry(geography.islands, geography.routes);
  const nodeById = new Map<string, MapNode>();
  for (const node of geometry.nodes) nodeById.set(node.id, node);
  const labelById = new Map<string, string>();
  for (const island of geography.islands) labelById.set(island.id, island.name ?? island.id);

  const depositGoods = new Map<string, string[]>();
  for (const deposit of deposits) {
    const list = depositGoods.get(deposit.island);
    if (list === undefined) depositGoods.set(deposit.island, [deposit.good]);
    else list.push(deposit.good);
  }

  const shipsAt = new Map<string, string[]>();
  for (const position of shipPositions ?? []) {
    const list = shipsAt.get(position.island);
    if (list === undefined) shipsAt.set(position.island, [position.ship]);
    else list.push(position.ship);
  }

  return (
    <svg
      class="map"
      viewBox={`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`}
      role="img"
      aria-label="Схема мира"
      data-testid="world-map"
    >
      <rect class="map__bg" x="0" y="0" width={MAP_WIDTH} height={MAP_HEIGHT} />

      {geometry.edges.map((edge) => {
        const from = nodeById.get(edge.from);
        const to = nodeById.get(edge.to);
        if (from === undefined || to === undefined) return null;
        return (
          <line
            key={`${edge.from}-${edge.to}`}
            class="map__route"
            data-route={`${edge.from}-${edge.to}`}
            x1={from.x}
            y1={from.y}
            x2={to.x}
            y2={to.y}
          />
        );
      })}

      {geometry.nodes.map((node) => (
        <g key={node.id} class="map__node">
          <circle
            class="map__node-circle"
            data-island={node.id}
            cx={node.x}
            cy={node.y}
            r="20"
          />
          <text class="map__label" x={node.x} y={node.y + 38} text-anchor="middle">
            {labelById.get(node.id) ?? node.id}
          </text>

          {(depositGoods.get(node.id) ?? []).map((good, index) => (
            <g key={`deposit-${good}-${index}`}>
              <rect
                class="map__deposit"
                data-deposit={good}
                x={node.x - 58}
                y={node.y - 8 + index * 16}
                width="8"
                height="8"
              />
              <text
                class="map__deposit-label"
                x={node.x - 46}
                y={node.y + index * 16}
                text-anchor="start"
              >
                {good}
              </text>
            </g>
          ))}
        </g>
      ))}

      {geometry.nodes.map((node) => {
        const ships = shipsAt.get(node.id) ?? [];
        return ships.map((ship, index) => {
          const angle = Math.PI / 4 + (2 * Math.PI * index) / Math.max(1, ships.length);
          const x = node.x + 30 * Math.cos(angle);
          const y = node.y + 30 * Math.sin(angle);
          return (
            <circle key={`ship-${ship}`} class="map__ship" data-ship={ship} cx={x} cy={y} r="4" />
          );
        });
      })}

      {hasPlanet && (
        <g class="map__planet" data-testid="planet-marker">
          <rect x="652" y="24" width="124" height="34" rx="8" />
          <text class="map__planet-label" x="714" y="46" text-anchor="middle">
            Планета
          </text>
        </g>
      )}
    </svg>
  );
}
