# ТЗ 3d. Отчёт предприятия

Первая строка тела PR: «Задача: docs/tasks/3d-enterprise-report.md».

Цель: отчёт предприятия в ядре этапа 2.

Читай: docs/mechanics/stage2-core.md, docs/DECISIONS.md (§16, §17, §17a), docs/ARCHITECTURE.md, docs/PROCESS.md, src/core/enterprise.ts, src/core/energy.ts, src/core/ledger.ts, tests/layers.test.ts.

Что сделать:
1. src/core/report.ts: чистая функция, строящая отчёт предприятия (баланс, склад, мощность и простои) по описанию механики. Ничего не меняет в предприятии и книге. Без Math.random и Date.now.
2. tests/report.test.ts: отчёт по предприятию с простоем, без простоя, пустому складу; отчёт не меняет входные данные.
Если описание не определяет состав отчёта, не придумывай: остановись и опиши вопрос в отчёте.

Допустимые файлы (ровно эти):
docs/tasks/3d-enterprise-report.md
src/core/report.ts
tests/report.test.ts

Не трогай: всё остальное, включая docs/queue.md.
Не добавляй сущностей, не названных в ТЗ.

Приёмка:
- npm test, npm run build: зелёные.
- npm run sim -- --seed 42 --ticks 10000 --scenario prototype-market: stateHash e330a76c, баланс 0.
- grep -rnE "document|window|localStorage|Date\.now|Math\.random" src/core: пусто.
- Файлы PR: подмножество допустимых.
- Если tests/layers.test.ts требует регистрации report.ts, остановись и опиши в отчёте.
- Мерж по PROCESS.md, squash.

Отчёт: экспорты report.ts (имена и сигнатуры); результаты приёмки; расход; «Отклонения».