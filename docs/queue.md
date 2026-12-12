# Queue — Этап 2

| id | задача | статус | допустимые файлы | приёмка |
|----|--------|--------|------------------|---------|
| 3p | layers.test.ts: проверка по каталогу + негативная проверка | готово к запуску | docs/tasks/3p-layers.md, tests/layers.test.ts | npm test, build, sim e330a76c, grep пусто |
| 3b | src/core/market.ts — рынок системы | сделано (PR #21 → sandbox-1) | docs/tasks/3b-market.md, src/core/market.ts, tests/market.test.ts | npm test, build, sim e330a76c, grep пусто |
| 3c | src/core/contracts.ts — контракты поставки | сделано (PR #20 → sandbox-1) | docs/tasks/3c-contracts.md, src/core/contracts.ts, tests/contracts.test.ts | npm test, build, sim e330a76c, grep пусто |
| 3d | src/core/report.ts — отчёт предприятия | сделано (PR #22 → sandbox-1) | docs/tasks/3d-enterprise-report.md, src/core/report.ts, tests/report.test.ts | npm test, build, sim e330a76c, grep пусто |
| 3h | src/core/action.ts — единый вход действий | в работе | docs/tasks/3h-action-entry.md, src/core/action.ts, tests/action.test.ts, tests/layers.test.ts | npm test, build, sim e330a76c, grep пусто |
| 3e | src/core/stage2.ts — сборка тика | готово к запуску | docs/tasks/3e-stage2.md, src/core/stage2.ts, tests/stage2.test.ts | npm test, build, sim e330a76c, grep пусто |
| check:invariants | тест инвариантов | нужно ТЗ | docs/tasks/check-invariants.md, tests/invariants.test.ts | npm test, build, sim e330a76c |
| 3f | data/stage2.json — сценарий ore→metal→parts 10k тиков | нужно ТЗ | docs/tasks/3f-stage2-json.md, data/stage2.json | sim 10k тиков устойчиво, stateHash воспроизводим |
| 3g | bench 50 предприятий | нужно ТЗ | docs/tasks/3g-bench.md, src/sim/bench.ts, reports/bench.md | ориентир тиков/с зафиксирован |
| vite+vitest | обновление инструментов | отложено | .github/workflows/*, package.json, vite.config.ts | build зелёный, тесты проходят |

## Правила очереди
- Замок = ветка `task-<id>-*`, один прогон не мержит свой PR
- «Сделано» = коммит с id в main (в конце этапа)
- «Строки «нужно ТЗ» автоматика не трогает»
- Состав меняет архитектор коммитом в docs/queue.md

---
*Обновлено: 2026-12-12 (архитектор: 3b/3c/3d смержены в sandbox-1, 3h в работе)*
