# ТЗ 3a. Предприятие и энергия

Первая строка тела PR: «Задача: docs/tasks/3a-enterprise-energy.md».

Цель: основа ядра этапа 2: предприятие и энергия, без рынка и контрактов.

Читай: docs/mechanics/stage2-core.md, docs/DECISIONS.md (§13, §16, §17), docs/ARCHITECTURE.md,
docs/PROCESS.md, src/core/ledger.ts, src/core/rng.ts, src/core/types.ts, tests/layers.test.ts.

## Что сделать

1. `src/core/enterprise.ts`: предприятие = id, счёт в книге, склад (товар → целое количество),
   список модулей. Модули только два: «производство» (входы, выходы, потребность в мощности на
   тик) и «склад» (лимит количества на товар). Функция шага предприятия на один тик. Чистая,
   детерминированная, без `Math.random` и `Date.now`; случайность только через `src/core/rng.ts`.
2. `src/core/energy.ts`: два источника фиксированной мощности: «реактор» (расходует 1 единицу
   товара «топливо» за тик, без топлива мощность 0) и «солнечный» (без расхода). Если суммарная
   мощность меньше потребности, производство работает по порядку id модулей, пока мощности
   хватает; остальные простаивают.
3. ~~`src/core/ledger.ts`: причины проводок для рынка, контракта и энергии~~ — пункт отменён
   правкой автора: причины проводок добавляет отдельное ТЗ 3z (`data/rules/*` мержит человек).
   `src/core/ledger.ts` в этой задаче не трогать.
4. `tests/enterprise.test.ts`: тесты на производство, нехватку мощности, лимит склада, реактор
   без топлива, детерминизм (два прогона дают одинаковый результат).
5. Если `tests/layers.test.ts` требует регистрации новых файлов ядра, зарегистрируй
   `src/core/enterprise.ts`, `src/core/energy.ts`, а также будущие `src/core/market.ts`,
   `src/core/contracts.ts`, `src/core/report.ts`, `src/core/stage2.ts` в слое core. Если не
   требует, не трогай этот файл.
6. `docs/mechanics/stage2-core.md`: замени «доллар» на «кредит (кр), сотые доли» по DECISIONS
   §13. Остальной текст не меняй.
7. `docs/DECISIONS.md`: добавь раздел «§17a. Ядро этапа 2, решено автором, архитектор
   подтвердит»: в ядре только модули «производство» и «склад»; корабли, двигатель, оружие,
   станционный корпус, различие станция/флот, акции, должности, импорт энергии лазером,
   перевозки между станциями отложены; контракт = обязательство оплаты по расписанию, одной
   проводкой, без перевозки; валюта кр.
8. `docs/queue.md`: строка 3a по формату соседних; строка 3z «причины проводок для рынка,
   контракта и энергии; PR мержит человек (`data/rules/*`)»; строка «обновить vite и vitest
   вместе: отложено до слияния ядра» (приёмка: `npm test`, `npm run build`, `npm audit` без
   записей, `stateHash e330a76c`, бенчмарк без регресса; `npm audit fix --force` не
   запускать).

Допустимые файлы (ровно эти):

docs/tasks/3a-enterprise-energy.md
docs/queue.md
docs/DECISIONS.md
docs/mechanics/stage2-core.md
src/core/enterprise.ts
src/core/energy.ts
tests/enterprise.test.ts
tests/layers.test.ts

Не трогай: src/prototype/*, src/sim/*, src/ui/*, package.json, package-lock.json, .github/*,
остальные файлы. Не добавляй сущностей, не названных в ТЗ.

## Приёмка

- `npm test`: зелёный.
- `npm run build`: зелёный.
- `npm run sim -- --seed 42 --ticks 10000 --scenario prototype-market`: `stateHash` e330a76c,
  сумма балансов 0.
- `grep -rnE "document|window|localStorage|Date\.now|Math\.random" src/core`: пусто.
- `grep -c "доллар" docs/mechanics/stage2-core.md`: 0.
- Список файлов PR совпадает с допустимыми (подмножество).
- Мерж по PROCESS.md, squash.

## Отчёт

Что сделано по пунктам 1-8; нужна ли была правка `layers.test.ts` и почему; экспорты
`enterprise.ts` и `energy.ts` (имена и сигнатуры); команды и результаты приёмки; расход;
раздел «Отклонения».
