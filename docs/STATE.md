# STATE — Этап 2

## Ветки (источник правды — git)
- main: 10dc4d1 (не менялся с 2026-12-11)
- backup-pre-stage2: ветка от main (существует)
- sandbox-1: head меняется, см. git; проверенная голова — `82705b4c`, поверх неё только docs-коммиты (DUTY.md, LAST.md, AUTO-DECISIONS, journal, STATE)

## Слито в sandbox-1 (squash)
- 3p layers, 3b market (#21), 3c contracts (#20), 3d report (#22), 3h action (#23), 3e stage2 (#24)
- check:invariants (#26): tests/invariants.test.ts, инварианты после каждого тика, миры a/b параллельно
- 3f (#27): data/scenarios/stage2.json под реальный Stage2Scenario (goods, accounts[], enterprises[]; контракты только через actions)
- 3g (#33): bench 50 предприятий, --enterprises 50, buildBenchScenario, reports/bench.md; два прогона → `01882a0b`, скорость 21913–26271 тиков/с (ориентир 5629)

## Факты ядра
- Тик этапа 2: stepEnterprise → stepContracts → stepMarket (src/core/stage2.ts)
- Единый вход действий: src/core/action.ts (applyAction: placeOrder, createContract)
- Деньги: целые в сотых долях, только проводки книги, сумма балансов 0; причины — POSTING_REASONS
- Детерминизм: по seed + id + тик; в src/core нет document/window/localStorage/Date.now/Math.random
- Эталон прототипа: sim --seed 42 --ticks 10000 --scenario prototype-market → stateHash e330a76c, балансы 0
- Эталон stage2 (после 3f): createStage2World от data/scenarios/stage2.json, seed 42, тик 0 → stateHash 7f18f2ed
- Тестов на sandbox-1: 149 (12 файлов)
- Проводка проверки: tsc --noEmit — PASS, npm run build — PASS
- Ворота инвариантов: `npx vitest run tests/invariants.test.ts` (входит в npm test); псевдоним check:invariants — в задаче vite/vitest (А-5)

## Дежурная проверка
- Голова `82705b4c`, 2026-12-12: **КРИТ 0, ВАЖНО 5, МЕЛКО 10**
- Документы: `docs/review/DUTY.md`, `docs/review/LAST.md`
- К переносу в main препятствий нет

## В работе
- Решение о переносе sandbox-1 → main (ждёт пользователя)
- 3f-bots: боты 5–10 предприятий, политика в данных (reserve/buyUpTo/sellAbove), заявки через единый вход, без случайности
- prototype-out: вынос src/prototype с воротами (хеш `e330a76c` уходит осознанно)
- map: `npm run map` → `docs/MAP.md`
- vite/vitest: обновление + псевдоним check:invariants (А-5)

## Долг (из дежурной проверки)
- ВАЖНО 1: инварианты на каждом тике не покрывают мир stage2 (tests/invariants.test.ts)
- ВАЖНО 2: несуществующий --scenario даёт ENOENT вместо русского сообщения (src/sim/bench.ts, src/sim/cli.ts, loadScenario)
- ВАЖНО 3: пустые goods[]/enterprises[] проходят валидацию (src/core/stage2.ts:78-81)
- ВАЖНО 4: линейный enterprises.find() в tryExecuteTrade (src/core/market.ts:168-169)
- ВАЖНО 5: массив world.contracts растёт без удаления terminated (src/core/action.ts:185)
- МЕЛКО 10 — см. docs/review/DUTY.md
- Покрытие тестами границ, черновики механик (кредиты → акции) в docs/mechanics/drafts/ — не начаты

---
*Обновлено: 2026-12-12*
