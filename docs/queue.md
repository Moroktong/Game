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
| 01i | — | уязвимости npm | текущая (параллельно) |
| 2a | `docs/tasks/2a-stage2-core-description.md` | описание ядра этапа 2 в `docs/mechanics/stage2-core.md` | текущая |
| 3a | `docs/tasks/3a-enterprise-energy.md` | ядро этапа 2: предприятие (`enterprise.ts`) и энергия (`energy.ts`) | сделано, PR #14 |
| 3z | `docs/tasks/3z-posting-reasons.md` | причины проводок для рынка, контракта и энергии; PR мержит человек (`data/rules/*`) | сделано, PR #13 |
| 3p | `docs/tasks/3p-layers.md` | layers.test.ts: проверка слоёв по каталогу, негативная проверка | план |
| 3b | `docs/tasks/3b-market.md` | рынок системы (`market.ts`) | план |
| 3c | `docs/tasks/3c-contracts.md` | контракты поставки (`contracts.ts`) | план |
| 3d | `docs/tasks/3d-enterprise-report.md` | отчёт предприятия (`report.ts`) | план |
| 3h | `docs/tasks/3h-action-entry.md` | единый вход действий (`action.ts`) | план |
| 3e | — | сценарий stage2.json, подключение в мир, порядок тика, сводка | нужно ТЗ |
| 3f | — | боты: политика в данных, решения через единый вход | нужно ТЗ |
| 3g | — | бенчмарк 50 предприятий, ориентир скорости | нужно ТЗ |
| vite+vitest | — | обновить vite и vitest вместе: отложено до слияния ядра | отложено |

Состав меняет архитектор коммитом. Строки со статусом «нужно ТЗ» автоматика не трогает.