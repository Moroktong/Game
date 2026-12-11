# Очередь задач

Процесс работы и правила очереди: docs/PROCESS.md.

| id | файл ТЗ | что | готовность |
|---|---|---|---|
| 01bfc | `docs/tasks/01bfc-treasury-lockfile.md` | счёт state → treasury, workflow lockfile | сделано, слияние `f96de6e` |
| 01c | `docs/tasks/01c-layers-fix.md` | правило слоёв: импорты внутри слоя, негативная проверка | сделано, слияние `cbd557c` |
| 01d | `docs/tasks/01d-workflow-sim.md` | workflow `sim` — ручной прогон симуляции | сделано, слияние `dffebef` |
| 01e | `docs/tasks/01e-decisions-mechanics.md` | решения по предприятиям, энергии и масштабу в DECISIONS | сделано, слияние `a015ef5` |
| 01f | `docs/tasks/01f-docs-cleanup.md` | порядок в документах, единый файл процесса | выполнена, слияние `8cc38eb` |
| 01g | `docs/tasks/01g-allowed-files.md` | CI проверяет, что PR меняет только допустимые файлы из ТЗ | выполнена, PR #10 |
| 01g1 | `docs/tasks/01g1-allowed-files-fix.md` | пропуск job для `lockfile-regen-*`, job как условие слияния | текущая |
| 01i | — | — | текущая (параллельно) |
| 02 | — | ТЗ этапа 2: предприятия, цепочка руда–металл–детали, рынок, 5–10 ботов, энергия лимитом мощности | нужно ТЗ |
| 2a | `docs/tasks/2a-stage2-core-description.md` | описание ядра этапа 2 в `docs/mechanics/stage2-core.md` | текущая |
| 3a | `docs/tasks/3a-enterprise-energy.md` | ядро этапа 2: предприятие (`enterprise.ts`) и энергия (`energy.ts`) | текущая |
| 3z | — | причины проводок для рынка, контракта и энергии; PR мержит человек (`data/rules/*`) | нужно ТЗ |
| vite+vitest | — | обновить vite и vitest вместе: отложено до слияния ядра; приёмка: `npm test`, `npm run build`, `npm audit` без записей, stateHash e330a76c, бенчмарк без регресса; `npm audit fix --force` не запускать | отложено |

Состав меняет архитектор коммитом. Строки со статусом «нужно ТЗ» автоматика не трогает.
