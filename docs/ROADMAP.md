# ROADMAP — Этап 2

## Порядок задач

1. **3p** — layers.test.ts: проверка слоёв по каталогу + негативная проверка
2. **3b + 3c + 3d** (параллельно):
   - 3b: src/core/market.ts — рынок системы
   - 3c: src/core/contracts.ts — контракты поставки
   - 3d: src/core/report.ts — отчёт предприятия
3. **3h** — src/core/action.ts — единый вход действий (placeOrder, createContract)
4. **3e** — stage2.ts: сборка тика (stepEnterprise → contracts → market)
5. **check:invariants** — тест инвариантов (баланс 0, детерминизм, stateHash)
6. **3f** — scenario stage2.json: данные для ore→metal→parts, 10k тиков
7. **3g** — bench: расширение до 50 предприятий, новый ориентир тиков/с
8. **vite/vitest** — отложено

## Зависимости
- 3p должен быть первым (тест слоёв ловит нарушения в 3b-3h)
- 3b, 3c, 3d независимы между собой, но все читают enterprise/energy
- 3h после 3b-3d (нужен market, contracts)
- 3e после 3h (собирает тик через action)
- check:invariants после 3e
- 3f после check:invariants (сценарий на рабочем ядре)
- 3g после 3f (бенчмарк на сценарии)

## Критерии готовности этапа
- npm test, npm run build зелёные
- prototype-market: stateHash e330a76c, баланс 0
- stage2.json: ore→metal→parts 10k тиков устойчиво
- bench 50 предприятий: зафиксирован ориентир тиков/с
- grep DOM/Date.now/Math.random в src/core — пусто
- job allowed-files зелёен на всех PR

## Риски
- Числа в stage2.json могут потребовать нескольких итераций подбора
- Порядок тика (enterprise → contracts → market) критичен для воспроизводимости
- Атомарность сделки (проверка ДО изменений) — источник багов

---
*Обновлено: 2026-12-12*