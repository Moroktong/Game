# Дорожная карта этапа 2

Таблица задач. Нумерация: этап.номер. Статусы: «план», «ждёт ответа», «в работе», «ревью», «сделано», «блокер».

| id | что | зависит от | статус |
|---|---|---|---|
| 3p | layers.test.ts: проверка порядка слоёв по содержимому каталога, негативная проверка | — | план |
| 3b | src/core/market.ts: рынок системы по решениям архитектора | 3p | план |
| 3c | src/core/contracts.ts: контракты поставки по решениям архитектора | 3p | план |
| 3d | src/core/report.ts: отчёт предприятия по решениям архитектора | 3p | план |
| 3h | src/core/action.ts: единый вход действий (applyAction, placeOrder, createContract) | 3b, 3c, 3d | план |
| 3e | data/scenarios/stage2.json + подключение в мир, порядок тика, сводка в консоли | 3h | план |
| check:invariants | npm run check:invariants (нет Math.random/Date.now/document/window/localStorage в core, деньги только через книгу, порядок слоёв) | 3e | план |
| 3f | Боты: политика предприятия в данных (reserve, buyUpTo, sellAbove, интервал), решения через единый вход | check:invariants | план |
| 3g | Бенчмарк 50 предприятий, ориентир скорости, prototype-market и e330a76c не трогать | 3f | план |
| vite+vitest | Обновить vite и vitest вместе после слияния ядра | 3g | отложено |

---

## Статусы из queue.md (по git)

| id | файл ТЗ | что | готовность |
|---|---|---|---|
| 01bfc | docs/tasks/01bfc-treasury-lockfile.md | счёт state → treasury, workflow lockfile | сделано, слияние f96de6e |
| 01c | docs/tasks/01c-layers-fix.md | правило слоёв: импорты внутри слоя, негативная проверка | сделано, слияние cbd557c |
| 01d | docs/tasks/01d-workflow-sim.md | workflow sim — ручной прогон симуляции | сделано, слияние dffebef |
| 01e | docs/tasks/01e-decisions-mechanics.md | решения по предприятиям, энергии и масштабу в DECISIONS | сделано, слияние a015ef5 |
| 01f | docs/tasks/01f-docs-cleanup.md | порядок в документах, единый файл процесса | выполнена, слияние 8cc38eb |
| 01g | docs/tasks/01g-allowed-files.md | CI проверяет, что PR меняет только допустимые файлы из ТЗ | выполнена, PR #10 |
| 01g1 | docs/tasks/01g1-allowed-files-fix.md | пропуск job для lockfile-regen-*, job как условие слияния | текущая |
| 01i | — | уязвимости npm | текущая (параллельно) |
| 2a | docs/tasks/2a-stage2-core-description.md | описание ядра этапа 2 в docs/mechanics/stage2-core.md | текущая |
| 3a | docs/tasks/3a-enterprise-energy.md | ядро этапа 2: предприятие (enterprise.ts) и энергия (energy.ts) | текущая |
| 3z | docs/tasks/3z-posting-reasons.md | причины проводок для рынка, контракта и энергии; PR мержит человек (data/rules/*) | нужно ТЗ |

**Примечание:** 3a и 3z уже смержены в main (PR #13, #14, tip 10dc4d1). Локальная копия устарела.