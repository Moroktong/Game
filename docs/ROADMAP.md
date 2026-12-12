# ROADMAP — Этап 2

## Порядок задач

| # | id | статус |
|---|----|--------|
| 1 | 3p layers.test.ts | сделано (PR #17) |
| 2 | 3b market, 3c contracts, 3d report | сделано (PR #21, #20, #22) |
| 3 | 3h action | сделано (PR #23) |
| 4 | 3e stage2 | сделано (PR #24) |
| 5 | check:invariants | сделано (PR #26) |
| 6 | 3f стартовый мир stage2.json | сделано (PR #27) |
| 7 | 3g bench 50 предприятий | в работе (PR #33) |
| 8 | дежурная проверка sandbox-1 (DUTY.md, LAST.md) | не начата |
| 9 | 3f-bots: 5-10 предприятий, политика в данных | нужно ТЗ |
| 10 | prototype-out: вывод src/prototype (ВОРОТА, новый эталон stage2) | нужно ТЗ |
| 11 | map: npm run map → docs/MAP.md | нужно ТЗ |
| 12 | vite/vitest обновление | отложено |
| 13 | покрытие тестами границ | нужно ТЗ |
| 14 | черновики механик: кредиты, затем акции (docs/mechanics/drafts/, статус draft) | не начато |

## Перенос в main
Условия: CI зелёный, дежурная проверка этой головы без КРИТ, нет открытых issues «КРИТ:». Перенос одним squash-PR из sandbox-1, затем sandbox-2 от свежего main.

## Критерии готовности этапа
- npm test, npm run build зелёные
- prototype-market: stateHash e330a76c, баланс 0
- stage2.json: ore→metal→parts устойчиво на 10000 тиков
- bench 50 предприятий: зафиксирован ориентир тиков/с, два прогона — один stateHash
- grep DOM/Date.now/Math.random в src/core — пусто

---
*Обновлено: 2026-12-12*
