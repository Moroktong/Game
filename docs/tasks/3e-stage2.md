# ТЗ 3e. Сборка тика stage2

Первая строка тела PR: «Задача: docs/tasks/3e-stage2.md».

Цель: `src/core/stage2.ts` — сборщик мира этапа 2 и одного тика в порядке
`stepEnterprise → stepContracts → stepMarket`, строго по `docs/mechanics/stage2-core.md`
(«Решения архитектора», п. 3).

Читай: `docs/mechanics/stage2-core.md` (включая «Решения архитектора»), `docs/DECISIONS.md`
(§13, §16, §17, §17a), `docs/ARCHITECTURE.md`, `docs/PROCESS.md`, `src/core/world.ts`,
`src/core/enterprise.ts`, `src/core/energy.ts`, `src/core/ledger.ts`, `src/core/market.ts`,
`src/core/contracts.ts`, `src/core/action.ts`, `tests/layers.test.ts`.

## Что сделать

1. `src/core/stage2.ts`: сборка мира этапа 2 и один тик.
   - `Stage2Scenario` — данные сценария: `CoreScenario` плюс `goods` (товары рынка), `accounts`
     (счета с начальным балансом — эмиссией из mint) и `enterprises` (описание `EnterpriseConfig`
     плюс `sources` — источники энергии на тик).
   - `Stage2World` — мир этапа 2: `World` плюс `market`, `enterprises`, `contracts`, `sources`
     (по id предприятия). Совместим с `ActionWorld` из `action.ts`: изменения состояния снаружи
     шага идут только через `applyAction`.
   - `createStage2World(scenario, seed)` — открывает mint и счета сценария (эмиссией), создаёт
     рынок и предприятия; `tick = 0`. Заявки и контракты сценарий не создаёт — их вносят действия.
   - `stepStage2(world)` — один тик: `step(world)` (tick + 1, синхронизация `ledger.tick`),
     затем `stepEnterprise` для каждого предприятия (по возрастанию id), затем `stepContracts`,
     затем `stepMarket`. Контракты идут по своей цене из договора и получают товар раньше
     открытой торговли; рынок пересчитывает цену в конце по заявкам этого тика, и она действует
     со следующего тика.
   - `runStage2(world, ticks)` — прогон N тиков.
   - `stage2CanonicalState(world)` / `stage2StateHash(world)` — канонический вид динамического
     состояния (тик, seed, rng, балансы, проводки, отклонённые проводки, цены, склады, заявки,
     контракты) и FNV-1a от него. Сценарий и источники энергии — неизменяемый вход, в хеш не входят.
   - Никаких обратных импортов: stage2 читает enterprise, energy, market, contracts, action,
     ledger, world, hash; его не импортирует ни один механизм ядра.
2. `tests/stage2.test.ts`: тесты на порядок тика (производство раньше контрактов раньше рынка),
   договорную цену контракта и приоритет контракта над открытой торговлей, цену рынка,
   которая действует со следующего тика, действия через `applyAction`, сумму балансов 0,
   детерминизм (одинаковый seed и действия → одинаковый `stage2StateHash`) и чувствительность
   хеша к состоянию.

Не трогай: `src/prototype/*`, `src/sim/*`, `src/ui/*`, `package.json`, `package-lock.json`,
`.github/*`, `data/rules/*`, `docs/queue.md`, остальные файлы. Не добавляй сущностей, не
названных в ТЗ; логики ботов и сценария ore→metal→parts в 3e нет (это 3f). Если описание не
определяет правило, меняющее исход игры — остановись и опиши вопрос в отчёте.

## Допустимые файлы

docs/tasks/3e-stage2.md
src/core/stage2.ts
tests/stage2.test.ts

## Приёмка

- `npm test`: зелёный.
- `npm run build`: зелёный.
- `npm run sim -- --seed 42 --ticks 10000 --scenario prototype-market`: `stateHash` e330a76c,
  сумма балансов 0.
- `grep -rnE "document|window|localStorage|Date\.now|Math\.random" src/core`: пусто.
- Файлы PR: подмножество допустимых.
- Отчёт: экспорты модуля (имена и сигнатуры), результаты приёмки, «Отклонения».
