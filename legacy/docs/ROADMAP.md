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
| 7 | 3g bench 50 предприятий | сделано (PR #33, `01882a0b`) |
| 8 | дежурная проверка sandbox-1 (DUTY.md, LAST.md) | сделано (КРИТ 0, ВАЖНО 5, МЕЛКО 10) |
| 9 | 3f-bots: 5-10 предприятий, политика в данных | в работе (исполнитель запущен) |
| 10 | prototype-out: вывод src/prototype (ВОРОТА, новый эталон stage2) | нужно ТЗ |
| 11 | map: npm run map → docs/MAP.md | нужно ТЗ |
| 12 | vite/vitest обновление | отложено |
| 13 | покрытие тестами границ | нужно ТЗ |
| 14 | черновики механик: кредиты, затем акции (docs/mechanics/drafts/, статус draft) | не начато |
| 15 | fix-report-aggregates: агрегаты по счёту×причине×направлению (вне canonicalState) для отчёта за любой период | нужно ТЗ, блокер кредитов |
| 16 | fix-validation: floor>0, переполнение сумм, пустые goods/enterprises, русское сообщение сценария | нужно ТЗ |
| 17 | fix-contract-lifecycle: удаление terminated, единый порядок сделки, maxMisses в данных | нужно ТЗ |
| 18 | invariants-stage2: те же проверки на каждом тике для мира stage2 | нужно ТЗ |
| 19 | perf-buffers: буферы вместо аллокаций в step (перед ориентиром 500) | нужно ТЗ |
| 20 | fuel-params: FUEL_GOOD/FUEL_PER_TICK в данные сценария | нужно ТЗ |
| 21 | enterprise-interval: настраиваемый интервал обновления данными | нужно ТЗ |
| 22 | check:invariants: нет ветвлений по kind === 'player' вне ledger.ts и загрузчика сценария | нужно ТЗ |
| 23 | player→enterprise: переименование вида счёта по правилу алиасов (DECISIONS §19) | приоритет низкий |
| 24 | bench: добавить долю простоев модулей при свободной мощности (grantPower под наблюдением) | нужно ТЗ |

## Перенос в main
Условия: CI зелёный, дежурная проверка головы без КРИТ, нет открытых issues «КРИТ:» и docs/BLOCKERS.md. Мержит проектировщик сам (PROCESS.md). Перенос одним squash-PR из sandbox-1, затем sandbox-2 от свежего main. Смена эталонного хеша — с объяснением в PR и пометкой ВОРОТА.

## Критерии готовности этапа
- npm test, npm run build зелёные
- prototype-market: stateHash e330a76c, баланс 0
- stage2.json: ore→metal→parts устойчиво на 10000 тиков
- bench 50 предприятий: зафиксирован ориентир тиков/с, два прогона — один stateHash
- grep DOM/Date.now/Math.random в src/core — пусто

---
*Обновлено: 2026-12-12*
