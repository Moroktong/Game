# STATE — Этап 2

## Ветки (источник правды — git)
- main: 10dc4d1 (не менялся с 2026-12-11)
- backup-pre-stage2: ветка от main (существует)
- sandbox-1: head меняется, см. git; после PR #27 — 0628e1d + коммиты docs

## Слито в sandbox-1 (squash)
- 3p layers, 3b market (#21), 3c contracts (#20), 3d report (#22), 3h action (#23), 3e stage2 (#24)
- check:invariants (#26): tests/invariants.test.ts, инварианты после каждого тика, миры a/b параллельно
- 3f (#27): data/scenarios/stage2.json под реальный Stage2Scenario (goods, accounts[], enterprises[]; контракты только через actions)

## Факты ядра
- Тик этапа 2: stepEnterprise → stepContracts → stepMarket (src/core/stage2.ts)
- Единый вход действий: src/core/action.ts (applyAction: placeOrder, createContract)
- Деньги: целые в сотых долях, только проводки книги, сумма балансов 0; причины — POSTING_REASONS
- Детерминизм: по seed + id + тик; в src/core нет document/window/localStorage/Date.now/Math.random
- Эталон прототипа: sim --seed 42 --ticks 10000 --scenario prototype-market → stateHash e330a76c, балансы 0
- Эталон stage2 (после 3f): createStage2World от data/scenarios/stage2.json, seed 42, тик 0 → stateHash 7f18f2ed
- Тестов на sandbox-1: 149 (после #26), 12 файлов

## В работе
- 3g bench (PR #33): --enterprises 50, buildBenchScenario, reports/bench.md; ожидаются перегенерация отчёта и двое проверяющих

## Долг
- Дежурная проверка головы sandbox-1 ещё не проводилась (нужна до переноса в main)
- docs/MAP.md, обновление vite/vitest, покрытие границ, черновики механик (кредиты → акции) — не начаты
- Вывод src/prototype — отдельной задачей с пометкой ВОРОТА

---
*Обновлено: 2026-12-12*
