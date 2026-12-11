# ТЗ 3b. Рынок системы

Первая строка тела PR: «Задача: docs/tasks/3b-market.md».

Цель: рынок системы в ядре этапа 2.

Читай: docs/mechanics/stage2-core.md, docs/DECISIONS.md (§13, §16, §17, §17a), docs/ARCHITECTURE.md, docs/PROCESS.md, src/core/enterprise.ts, src/core/energy.ts, src/core/ledger.ts, src/core/rng.ts, tests/layers.test.ts.

Что сделать:
1. src/core/market.ts: рынок строго по описанию механики и §17. Сделка = одна проводка с причиной market_pay между счетами предприятий, товар переходит между складами, количества целые. Порядок обхода по id, без Math.random и Date.now. Используй существующие экспорты enterprise.ts, их не меняй.
2. tests/market.test.ts: сделка, нехватка денег, нехватка товара, нехватка места на складе, детерминизм, сумма балансов не меняется.
3. docs/queue.md: строки 3a и 3z пометь «слито» по формату соседних; добавь строки 3b, 3c, 3d.
Если описание не определяет правило рынка, не придумывай: остановись и опиши вопрос в отчёте.

Допустимые файлы (ровно эти):
docs/tasks/3b-market.md
docs/queue.md
src/core/market.ts
tests/market.test.ts

Не трогай: всё остальное, включая src/core/ledger.ts и data/rules/*.
Не добавляй сущностей, не названных в ТЗ.

Приёмка:
- npm test, npm run build: зелёные.
- npm run sim -- --seed 42 --ticks 10000 --scenario prototype-market: stateHash e330a76c, баланс 0.
- grep -rnE "document|window|localStorage|Date\.now|Math\.random" src/core: пусто.
- Файлы PR: подмножество допустимых.
- Если tests/layers.test.ts требует регистрации market.ts, остановись и опиши в отчёте.
- Мерж по PROCESS.md, squash.

Отчёт: экспорты market.ts (имена и сигнатуры); результаты приёмки; расход; «Отклонения».