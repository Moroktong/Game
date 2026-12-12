# ТЗ check:invariants. Тест глобальных инвариантов

Первая строка тела PR: «Задача: docs/tasks/check-invariants.md».

Цель: `tests/invariants.test.ts` — набор проверок Vitest, который прогоняет сценарий `prototype-market` и после каждого тика утверждает, что глобальные инварианты проекта выполнены. Ядро не мутируется.

Читай: docs/mechanics/stage2-core.md (включая «Решения архитектора» и блок «Инварианты»), docs/ARCHITECTURE.md, docs/PROCESS.md, src/core/ledger.ts, src/core/world.ts, src/prototype/market.ts, tests/determinism.test.ts, tests/purity.test.ts, data/scenarios/prototype-market.json.

## Что сделать

1. `tests/invariants.test.ts`: набор `describe('инварианты: prototype-market')` с проверками после каждого тика.
   - Источник сценария — файл `data/scenarios/prototype-market.json`, читается через `readFileSync`/`resolve` так же, как в `tests/determinism.test.ts`, и приводится к `PrototypeScenario`.
   - Два мира одной серии: `const a = createPrototypeWorld(scenario, 42); const b = createPrototypeWorld(scenario, 42); const other = createPrototypeWorld(scenario, 43);`. Все три шагают синхронно в одном цикле.
   - Число тиков: `const TICKS = 1000;` (константа в файле). После каждого тика (`stepPrototype(a)`, `stepPrototype(b)`, `stepPrototype(other)`) утверждаются инварианты для `a` (и `b` параллельно).
   - Используются экспорты: `createPrototypeWorld`, `stepPrototype`, `prototypeStateHash`, `prototypeCanonicalState` из `src/prototype/market`; `totalMoney`, `recentPostings`, `POSTING_REASONS`, `MINT_ACCOUNT_ID` из `src/core/ledger`.
2. Утверждения (каждое — отдельный именованный `it`):
   - **Баланс книги всегда 0**: после каждого тика `expect(totalMoney(a.ledger)).toBe(0)`. Это инвариант книги проводок (см. `src/core/ledger.ts`): сумма балансов всех счетов, включая `mint`, всегда равна 0.
   - **Нет NaN/Infinity в числовом состоянии**: `Number.isFinite` проверяется для каждого значения `a.ledger.balances`, каждой цены и остатка рынка (`market.stock`, `market.price`, `market.producedLastTick`, `market.deliveredLastTick`, `market.soldLastTick`, `market.unmetLastTick`, `market.totalSold`, `market.totalUnmet`, `market.capacity`), каждого поля корабля (`ship.cargo`, `ship.cargoCost`, `ship.profit`, `ship.eta`, `ship.trades`) и `a.rng.state`. Ни одно значение не NaN и не ±Infinity.
   - **Детерминизм**: после каждого тика `expect(prototypeStateHash(a)).toBe(prototypeStateHash(b))`; на финальном тике дополнительно `expect(prototypeCanonicalState(a)).toBe(prototypeCanonicalState(b))` (байт-идентичная каноническая форма) и `expect(prototypeStateHash(other)).not.toBe(prototypeStateHash(a))`.
   - **Нет отрицательных остатков**: после каждого тика для каждого рынка `expect(market.stock).toBeGreaterThanOrEqual(0)` и `expect(market.capacity).toBeGreaterThanOrEqual(market.stock)`; для каждого корабля `expect(ship.cargo).toBeGreaterThanOrEqual(0)`.
   - **Причины проводок из справочника**: собрать `recentPostings(a.ledger)` и для каждой проводки `expect(POSTING_REASONS).toContain(posting.reason)`. Проверка после каждого тика по журналу текущего состояния.
3. На этой ветке (`sandbox-1`) мир предприятий (задача 3e, `src/core/stage2.ts`) ещё не собран, поэтому инварианты прогоняются по сценарию `prototype-market` (рынки и корабли). Поля «баланс предприятия» и «склад предприятия» из общей формулировки здесь отображаются на балансы счетов книги и остатки рынков/кораблей. Когда 3e будет слит, набор расширяется предприятиями отдельной задачей; сейчас `src/core` не трогается.

Не трогай: src/core/*, src/prototype/*, src/sim/*, src/ui/*, package.json, package-lock.json, .github/*, data/*, docs/queue.md, остальные файлы. Не добавляй сущностей, не названных в ТЗ. Если описание не определяет правило, меняющее исход игры — остановись и опиши вопрос в отчёте.

## Допустимые файлы

docs/tasks/check-invariants.md
tests/invariants.test.ts

## Приёмка

- `npm test`: зелёный.
- `npm run build`: зелёный.
- `npm run sim -- --seed 42 --ticks 10000 --scenario prototype-market`: `stateHash` `e330a76c`, сумма балансов 0.
- `grep -rnE "document|window|localStorage|Date\.now|Math\.random" src/core`: пусто.
- Файлы PR: подмножество допустимых.
- Отчёт: список именованных проверок, результаты приёмки, «Отклонения».
