# ТЗ 3c. Контракты поставки

Первая строка тела PR: «Задача: docs/tasks/3c-contracts.md».

Цель: src/core/contracts.ts по решениям архитектора в docs/mechanics/stage2-core.md.

Читай: docs/mechanics/stage2-core.md (включая «Решения архитектора»), docs/DECISIONS.md (§13, §16, §17, §17a), docs/ARCHITECTURE.md, docs/PROCESS.md, src/core/enterprise.ts, src/core/energy.ts, src/core/ledger.ts, tests/layers.test.ts.

## Что сделать

1. `src/core/contracts.ts`: контракты поставки по расписанию.
   - Контракт: два предприятия (from, to), товар, количество за период, цена за единицу, период N тиков, число платежей (или бессрочный).
   - Поставка мгновенная на склад получателя; платёж и передача товара за период одной сделкой (проводка contract_pay).
   - Нет денег у плательщика, нет товара у поставщика или нет места на складе: сделка периода не исполняется, счётчик просрочки +1; после K подряд пропусков (по умолчанию 3, в данных) контракт расторгается. Штрафов нет, ручной отмены нет.
   - Контракты создаются действием через единый вход (задача 3h); сценарий при старте создаёт их тем же действием. Логики ботов в 3c нет.
   - Экспорты: `createContract(config)`, `stepContracts(contracts, enterprises, ledger, tick)`, `Contract` (тип состояния). Функции чистые и детерминированные, сигнатуры в стиле enterprise.ts и energy.ts.
2. `tests/contracts.test.ts`: тесты на платёж и поставку по расписанию, нехватку денег, нехватку товара, нехватку места, счётчик просрочки и расторжение после K пропусков, детерминизм, сумма балансов не меняется.

Не трогай: src/prototype/*, src/sim/*, src/ui/*, package.json, package-lock.json, .github/*, data/rules/*, docs/queue.md, остальные файлы. Не добавляй сущностей, не названных в ТЗ. Если описание не определяет правило, меняющее исход игры — остановись и опиши вопрос в отчёте.

## Допустимые файлы

docs/tasks/3c-contracts.md
src/core/contracts.ts
tests/contracts.test.ts

## Приёмка

- `npm test`: зелёный.
- `npm run build`: зелёный.
- `npm run sim -- --seed 42 --ticks 10000 --scenario prototype-market`: `stateHash` e330a76c, сумма балансов 0.
- `grep -rnE "document|window|localStorage|Date\.now|Math\.random" src/core`: пусто.
- Файлы PR: подмножество допустимых.
- Отчёт: экспорты модуля (имена и сигнатуры), результаты приёмки, «Отклонения».