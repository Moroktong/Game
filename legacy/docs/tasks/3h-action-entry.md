# ТЗ 3h. Единый вход действий

Первая строка тела PR: «Задача: docs/tasks/3h-action-entry.md».

Цель: src/core/action.ts — единый вход для изменений состояния снаружи шага (сценарий, боты, игрок).

Читай: docs/mechanics/stage2-core.md (включая «Решения архитектора»), docs/DECISIONS.md (§13, §16, §17, §17a), docs/ARCHITECTURE.md, docs/PROCESS.md, src/core/enterprise.ts, src/core/energy.ts, src/core/ledger.ts, src/core/market.ts, src/core/contracts.ts, tests/layers.test.ts.

## Что сделать

1. `src/core/action.ts`: единый вход действий.
   - `applyAction(world, action)`: принимает мир и действие, возвращает `{ok: boolean, reason: string}`. Отклонённое действие считается, не бросает исключение.
   - Действия как простые сериализуемые данные (JSON):
     - `placeOrder`: { type: 'placeOrder', enterpriseId, good, side: 'buy'|'sell', quantity }
     - `createContract`: { type: 'createContract', from, to, good, quantityPerPeriod, pricePerUnit, periodTicks, totalPayments? }
   - Слой: action читает market, contracts, enterprise; никто из них не импортирует action. Порядок слоёв: base → core (enterprise, energy, market, contracts, report, action, stage2) → prototype → top.
   - Любое изменение состояния снаружи шага идёт только через applyAction: сценарий, боты и игрок.
2. `tests/action.test.ts`: тесты на placeOrder (успех, нехватка денег/товара/места, покупка у себя), createContract (успех, невалидные параметры), отклонённые действия не меняют мир, детерминизм.
3. `tests/layers.test.ts`: добавить `action.ts` в слой core (проверка по каталогу должна подхватить автоматически после 3p; если нет — зарегистрировать).

Не трогай: src/prototype/*, src/sim/*, src/ui/*, package.json, package-lock.json, .github/*, data/rules/*, docs/queue.md, остальные файлы. Не добавляй сущностей, не названных в ТЗ.

## Допустимые файлы

docs/tasks/3h-action-entry.md
src/core/action.ts
tests/action.test.ts
tests/layers.test.ts

## Приёмка

- `npm test`: зелёный.
- `npm run build`: зелёный.
- `npm run sim -- --seed 42 --ticks 10000 --scenario prototype-market`: `stateHash` e330a76c, сумма балансов 0.
- `grep -rnE "document|window|localStorage|Date\.now|Math\.random" src/core`: пусто.
- Файлы PR: подмножество допустимых.
- Отчёт: экспорты модуля (имена и сигнатуры), результаты приёмки, «Отклонения».