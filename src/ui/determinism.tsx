/**
 * Панель проверки воспроизводимости (spec ui-e2, D5).
 * Чистое ядро — replayHash: создаёт мир заново из сценария и seed и шагает
 * его чанками ≤ 500 тиков, отдавая прогресс; возвращает stage2StateHash.
 * Панель в «Сводке» показывает seed, тик и полный хеш, а по кнопке
 * «Проверить воспроизводимость» повторяет мир в rAF-чанках и сравнивает хеш
 * с текущим. После действий игрока проверка честно недоступна (журнала
 * действий в этом срезе нет), выше тика 2000 — тоже.
 */
import { useEffect, useRef, useState } from 'preact/hooks';

import {
  createStage2World,
  stage2StateHash,
  stepStage2,
  type Stage2Scenario,
} from '../core/stage2';
import type { Stage2Snapshot } from './stage2Engine';

export const REPLAY_CHUNK_TICKS = 500;
export const REPLAY_MAX_TICK = 2000;

/**
 * Повтор мира с нуля: createStage2World(scenario, seed) и ticks шагов
 * stepStage2 чанками по REPLAY_CHUNK_TICKS; onProgress(done) — после каждого
 * чанка. Возвращает stage2StateHash повторного мира. Чистая функция.
 */
export function replayHash(
  scenario: Stage2Scenario,
  seed: number,
  ticks: number,
  onProgress?: (done: number) => void,
): string {
  const world = createStage2World(scenario, seed);
  const total = Math.max(0, Math.trunc(ticks));
  let done = 0;
  while (done < total) {
    const chunk = Math.min(REPLAY_CHUNK_TICKS, total - done);
    for (let index = 0; index < chunk; index += 1) {
      stepStage2(world);
    }
    done += chunk;
    if (onProgress !== undefined) onProgress(done);
  }
  return stage2StateHash(world);
}

type CheckState =
  | { kind: 'idle' }
  | { kind: 'running'; progress: number }
  | { kind: 'match'; tick: number; hash: string }
  | { kind: 'mismatch'; tick: number; expected: string; actual: string };

export interface DeterminismPanelProps {
  scenario: Stage2Scenario;
  state: Stage2Snapshot;
}

export function DeterminismPanel({ scenario, state }: DeterminismPanelProps) {
  const [check, setCheck] = useState<CheckState>({ kind: 'idle' });
  const frameRef = useRef(0);

  useEffect(() => {
    return () => {
      if (frameRef.current !== 0) {
        cancelAnimationFrame(frameRef.current);
        frameRef.current = 0;
      }
    };
  }, []);

  const blockedByActions = state.playerActed;
  const blockedByTick = state.tick > REPLAY_MAX_TICK;
  const running = check.kind === 'running';
  const disabled = blockedByActions || blockedByTick || running;

  const start = (): void => {
    if (disabled) return;
    if (frameRef.current !== 0) {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = 0;
    }
    const targetTick = state.tick;
    const targetHash = state.hash;
    const replayWorld = createStage2World(scenario, state.seed);
    setCheck({ kind: 'running', progress: 0 });

    const stepFrame = (): void => {
      let done = 0;
      while (done < REPLAY_CHUNK_TICKS && replayWorld.tick < targetTick) {
        stepStage2(replayWorld);
        done += 1;
      }
      if (replayWorld.tick >= targetTick) {
        frameRef.current = 0;
        const actual = stage2StateHash(replayWorld);
        if (actual === targetHash) {
          setCheck({ kind: 'match', tick: targetTick, hash: actual });
        } else {
          setCheck({ kind: 'mismatch', tick: targetTick, expected: targetHash, actual });
        }
        return;
      }
      const progress =
        targetTick === 0 ? 100 : Math.floor((replayWorld.tick / targetTick) * 100);
      setCheck({ kind: 'running', progress });
      frameRef.current = requestAnimationFrame(stepFrame);
    };

    frameRef.current = requestAnimationFrame(stepFrame);
  };

  return (
    <section class="determinism" data-testid="determinism-panel">
      <h3 class="determinism__title">Проверка воспроизводимости</h3>
      <dl class="facts">
        <dt>Seed</dt>
        <dd data-testid="determinism-seed">{state.seed}</dd>
        <dt>Тик</dt>
        <dd data-testid="determinism-tick">{state.tick}</dd>
        <dt>Хеш</dt>
        <dd>
          <code data-testid="determinism-hash">{state.hash}</code>
        </dd>
      </dl>
      <button
        type="button"
        class="button"
        disabled={disabled}
        data-testid="determinism-check"
        onClick={start}
      >
        {running ? `Проверка… ${check.progress}%` : 'Проверить воспроизводимость'}
      </button>
      {blockedByActions && (
        <p class="determinism__hint" data-testid="determinism-hint">
          После ваших действий проверка недоступна — перезапустите сценарий
        </p>
      )}
      {!blockedByActions && blockedByTick && (
        <p class="determinism__hint" data-testid="determinism-hint">
          Доступно до тика 2000
        </p>
      )}
      {check.kind === 'match' && (
        <p class="determinism__result determinism__result--ok" data-testid="determinism-result">
          Совпадает ✓ (тик {check.tick}, хеш {check.hash})
        </p>
      )}
      {check.kind === 'mismatch' && (
        <p class="determinism__result determinism__result--fail" data-testid="determinism-result">
          НЕ совпадает ✗ (ожидался {check.expected}, получен {check.actual})
        </p>
      )}
    </section>
  );
}
