# ТЗ 3g. Бенчмарк: 50 предприятий этапа 2

Первая строка тела PR: «Задача: docs/tasks/3g-bench.md».

Цель: `src/sim/bench.ts` — детерминированный бенчмарк, который моделирует ~50 предприятий этапа 2 на `N` тиков при seed 42, меряет тактовую производительность (тиков/с, мс/тик) и пиковое число предприятий и пишет markdown-отчёт в `reports/bench.md`. Существующий `src/sim/bench.ts` (прототип рынка) расширяется флагом `--enterprises`, ветка stage2 и метриками; готовый ориентир тиков/с фиксируется в отчёте.

Читай: docs/mechanics/stage2-core.md, docs/ARCHITECTURE.md, docs/PROCESS.md, src/sim/bench.ts (существующий), src/sim/cli.ts (loadScenario, createSimulation), src/core/world.ts, src/core/rng.ts, src/core/ledger.ts, src/core/enterprise.ts, src/core/energy.ts, src/core/market.ts, src/core/contracts.ts, docs/tasks/3f-stage2-json.md (эталон чисел и рёбер рецепта).

## Зависимости и порядок

- **3e (`src/core/stage2.ts`) и 3f (`data/scenarios/stage2.json`) должны быть слиты.** Без сборки мира stage2 (`createStage2World`), шага (`stepStage2`) и хеша (`stage2StateHash`) из 3e бенчмарк 50 предприятий не запустить; числа и рёбра рецепта берутся из 3f.
- Без 3e бенчмарк всё ещё работает в старом режиме `--scenario prototype-market` (пиковое число предприятий = 0). Но целевая приёмка «50 предприятий» — только после 3e/3f. Если 3e нет — **остановиться** и записать в `docs/QUESTIONS.md` строку `3g: нет сборки stage2 из 3e`.
- `package.json` не меняется: команда `npm run bench` уже существует (`npm run build:sim --silent && node dist-sim/sim/bench.js`). `tsconfig.sim.json` уже включает `src/core`, `src/prototype`, `src/sim`.

## Что сделать

1. CLI `src/sim/bench.ts`. Расширить `parseArgs` и `BenchArgs`:
   - `interface BenchArgs { seed: number; ticks: number; scenario: string; enterprises: number }`.
   - Новый флаг `--enterprises <n>`: целое > 0, иначе ошибка `--enterprises должен быть целым положительным числом, получено "..."`.
   - Новые умолчания: `{ seed: 42, ticks: 1000, scenario: 'stage2', enterprises: 50 }`.
   - Целевая команда: `npm run bench -- --seed 42 --ticks 1000 --enterprises 50`.
   - Сохранить совместимость: `npm run bench -- --scenario prototype-market --ticks 10000` работает как раньше (ветка прототипа в `createSimulation` не удаляется).

2. Выбор мира в `createSimulation(scenario, seed, enterprises)`. Порядок распознавания:
   - объект с массивом `enterprises` → мир stage2: `createStage2World(scenario as Stage2Scenario, seed)` из `src/core/stage2.ts`; шаг — `stepStage2(world)`; хеш — `stage2StateHash(world)`; пиковые предприятия — `world.enterprises.length` (мир статичен, это и есть `peakEnterprises`);
   - объект с массивом `markets` → прототип (как сейчас), `peakEnterprises = 0`;
   - иначе — ядро `createWorld` (как сейчас), `peakEnterprises = 0`.
   - Новые импорты только из `src/core/*`, `src/prototype/*`, `node:fs`, `node:path`, `node:process`.

3. Генератор мирового сценария для бенчмарка: `buildBenchScenario(seed: number, enterprises: number): Stage2Scenario` в `src/sim/bench.ts`.
   - Генерирует `enterprises` предприятий стабильной цепочки, повторяя «ячейку» из 4 предприятий: две шахты, плавильня, завод (целиком как в `docs/tasks/3f-stage2-json.md`, п. 3). Числа, стартовые запасы, балансы, лимиты и контракты — те же, что в эталоне 3f; товары `market.goods` — те же.
   - `cells = Math.floor(enterprises / 4)`; полные ячейки дают `4 * cells` предприятий. Остаток `enterprises - 4*cells` добивается предприятиями-складами без производства и без контрактов (`kind: 'storage'` + солнечный источник мощности 0, `openingBalance` маленький, `stock: {}`, лимиты на товары), чтобы число предприятий точно равнялось `--enterprises`. Предприятие-склад не участвует в потоках и не банкротится.
   - `id` детерминированные и сортируемые лексикографически: `mine-0001`, `mine-0002`, `smelter-0001`, `factory-0001`, `store-0001`, … (номер ячейки — 4 цифры с ведущими нулями); `accountId = "acc-" + id`. Предприятия одной ячейки связаны контрактами только внутри ячейки (`mine-*-a → smelter`, `mine-*-b → smelter`, `smelter → factory`, `factory → mine-*-a`, `factory → mine-*-b`).
   - Генерация детерминированная: один `seed` и одно `enterprises` дают один и тот же сценарий. Случайное сведение допустимо только через `createRng(seed)` / `nextFloat` / `nextInt` из `src/core/rng.ts`; `Math.random` запрещён. Если случайность не нужна — не использовать её вовсе.
   - `id` сценария — `stage2-bench`, `name` — `Бенчмарк этапа 2`, `startEpochDay: 83966`, `hoursPerDay: 24`; `bot: { mode: 'contracts-only' }`.

4. Метрики одного прогона (замер только вокруг цикла тиков, как сейчас):
   - `elapsedMs` — `performance.now()` (глобальный таймер Node). Это единственный допустимый источник времени в файле; `Date.now` запрещён.
   - `postings = world.ledger.postings`, `rejected = world.ledger.rejectedPostings`, `hash = hash()`, `peakEnterprises`.
   - `ticksPerSec = ticks / (elapsedMs / 1000)`, `msPerTick = elapsedMs / ticks`; статистика по 5 замерам после 1 прогрева — медиана/мин/макс (`statsOf` оставить).
   - Самопроверка детерминизма: все 5 замеров (и прогрев) с одним `seed` и одним `enterprises` должны дать одинаковый `stateHash`; если хеши разошлись — `throw new Error('bench: stateHash не воспроизводим при одном seed')`, процесс завершается с `process.exitCode = 1`.

5. Отчёт `reports/bench.md`. Сохранить существующий формат и добавить строку с предприятиями:

```markdown
# Бенчмарк симуляции

- Сценарий `stage2-bench`, seed `42`, тиков `1000`, предприятий `50`; прогрев: 1 прогон, замеров: 5
- Пиковое число предприятий (peakEnterprises): 50
- Тиков/с: медиана <m>, минимум <min>, максимум <max>
- мс/тик: медиана <m>, минимум <min>, максимум <max>
- Проводок: <n>, отклонено: <m>
- stateHash: `<hash>`

- Время меряется вокруг цикла тиков; результат не входит ни в тесты, ни в stateHash.
```

   - Файл пишется через `mkdirSync(resolve('reports'), { recursive: true })` + `writeFileSync` (как сейчас).
   - `reports/*.md` в `.gitignore`; снимок отчёта коммитится принудительно: `git add -f reports/bench.md`. Локальные перезапуски его перезаписывают.

6. Чистота и детерминизм. `src/sim/bench.ts` не использует DOM, `window`, `document`, `localStorage`, `Date.now`, `Math.random`. Тайминг — только `performance.now()`; любая случайность — только из `src/core/rng.ts`. Состояние мира и `stateHash` не зависят от времени: хеш одинаков при повторных прогонах.

Не трогай: src/core/*, src/prototype/*, src/ui/*, data/*, package.json, package-lock.json, tsconfig.sim.json, .github/*, docs/queue.md, остальные файлы. Не добавляй сущностей, не названных в ТЗ.

## Допустимые файлы

docs/tasks/3g-bench.md
src/sim/bench.ts
reports/bench.md

## Приёмка

- `npm test`: зелёный.
- `npm run build`: зелёный.
- `npm run bench -- --seed 42 --ticks 1000 --enterprises 50`: прогон без ошибок; в `reports/bench.md` есть `peakEnterprises: 50` (или `Пиковое число предприятий ...: 50`), тиков/с и `stateHash`; два прогона с теми же флагами дают одинаковый `stateHash`.
- `npm run bench -- --seed 42 --ticks 1000 --scenario prototype-market`: старый режим работает, `peakEnterprises = 0`.
- `grep -nE "Date\.now|Math\.random" src/sim/bench.ts`: пусто.
- `grep -rnE "document|window|localStorage" src/sim/bench.ts`: пусто.
- `npm run sim -- --seed 42 --ticks 10000 --scenario prototype-market`: `stateHash` `e330a76c` (бенчмарк не сломал симулятор); `npm test` и `npm run build` зелёные.
- Файлы PR: подмножество допустимых; `reports/bench.md` добавлен через `git add -f` и попал в дифф.
- Отчёт: CLI и метрики, замеренный ориентир тиков/с, результаты приёмки, «Отклонения».
