# ТЗ 3c. Контракты

Первая строка тела PR: «Задача: docs/tasks/3c-contracts.md».

Цель: контракты в ядре этапа 2.

Читай: docs/mechanics/stage2-core.md, docs/DECISIONS.md (§13, §16, §17, §17a), docs/ARCHITECTURE.md, docs/PROCESS.md, src/core/enterprise.ts, src/core/ledger.ts, tests/layers.test.ts.

Что сделать:
1. src/core/contracts.ts: контракт = обязательство оплаты по расписанию за поставку внутри системы, без перевозки. Платёж одной проводкой с причиной contract_pay. Просрочка и нехватка денег обрабатываются по описанию механики. Порядок обхода по id, без Math.random и Date.now. Существующие экспорты enterprise.ts не меняй.
2. tests/contracts.test.ts: платёж по расписанию, нехватка денег, поставка, детерминизм, сумма балансов не меняется.
Если описание не определяет правило, не придумывай: остановись и опиши вопрос в отчёте.

Допустимые файлы (ровно эти):
docs/tasks/3c-contracts.md
src/core/contracts.ts
tests/contracts.test.ts

Не трогай: всё остальное, включая docs/queue.md, src/core/ledger.ts, data/rules/*.
Не добавляй сущностей, не названных в ТЗ.

Приёмка:
- npm test, npm run build: зелёные.
- npm run sim -- --seed 42 --ticks 10000 --scenario prototype-market: stateHash e330a76c, баланс 0.
- grep -rnE "document|window|localStorage|Date\.now|Math\.random" src/core: пусто.
- Файлы PR: подмножество допустимых.
- Если tests/layers.test.ts требует регистрации contracts.ts, остановись и опиши в отчёте.
- Мерж по PROCESS.md, squash.

Отчёт: экспорты contracts.ts (имена и сигнатуры); результаты приёмки; расход; «Отклонения».