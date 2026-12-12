# Queue — Этап 2

| id | задача | статус | допустимые файлы | приёмка |
|----|--------|--------|------------------|---------|
| 3p | layers.test.ts: проверка по каталогу + негативная проверка | сделано (PR #17) | docs/tasks/3p-layers.md, tests/layers.test.ts | npm test, build, sim e330a76c, grep пусто |
| 3b | src/core/market.ts — рынок системы | сделано (PR #21) | docs/tasks/3b-market.md, src/core/market.ts, tests/market.test.ts | npm test, build, sim e330a76c, grep пусто |
| 3c | src/core/contracts.ts — контракты поставки | сделано (PR #20) | docs/tasks/3c-contracts.md, src/core/contracts.ts, tests/contracts.test.ts | npm test, build, sim e330a76c, grep пусто |
| 3d | src/core/report.ts — отчёт предприятия | сделано (PR #22) | docs/tasks/3d-enterprise-report.md, src/core/report.ts, tests/report.test.ts | npm test, build, sim e330a76c, grep пусто |
| 3h | src/core/action.ts — единый вход действий | сделано (PR #23) | docs/tasks/3h-action-entry.md, src/core/action.ts, tests/action.test.ts, tests/layers.test.ts | npm test, build, sim e330a76c, grep пусто |
| 3e | src/core/stage2.ts — сборка тика | сделано (PR #24) | docs/tasks/3e-stage2.md, src/core/stage2.ts, tests/stage2.test.ts | npm test, build, sim e330a76c, grep пусто |
| check:invariants | тест инвариантов (после каждого тика) | сделано (PR #26) | docs/tasks/check-invariants.md, tests/invariants.test.ts | npm test, build, sim e330a76c |
| 3f | data/scenarios/stage2.json — стартовый мир ore→metal→parts | сделано (PR #27) | docs/tasks/3f-stage2-json.md, data/scenarios/stage2.json | createStage2World загружает сценарий, sim e330a76c |
| 3g | bench 50 предприятий | в работе (PR #33) | docs/tasks/3g-bench.md, src/sim/bench.ts, reports/bench.md | ориентир тиков/с зафиксирован, два прогона — один stateHash |
| 3f-bots | боты: 5-10 предприятий, политика в данных (reserve/buyUpTo/sellAbove), заявки через единый вход | нужно ТЗ | docs/tasks/3f-bots.md | npm test, build, живость на 10000 тиках |
| prototype-out | вывод src/prototype (хеш e330a76c уходит осознанно) | нужно ТЗ (ВОРОТА) | docs/tasks/prototype-out.md | npm test, build, новый эталон stage2 |
| map | npm run map → docs/MAP.md | нужно ТЗ | docs/tasks/map.md, scripts/map.ts, docs/MAP.md | npm run map, build |
| vite+vitest | обновление инструментов | отложено | .github/workflows/*, package.json, vite.config.ts | build зелёный, тесты проходят, npm audit без --force |

## Правила очереди
- Замок = ветка `task-<id>-*`, один прогон не мержит свой PR
- «Сделано» = squash-коммит с id в sandbox-1
- Строки «нужно ТЗ» автоматика не трогает
- Состав меняет архитектор коммитом в docs/queue.md

---
*Обновлено: 2026-12-12 (архитектор: 3p–3e, check:invariants, 3f слиты в sandbox-1; 3g в работе)*
