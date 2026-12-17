# ТЗ 3d. Отчёт предприятия

Первая строка тела PR: «Задача: docs/tasks/3d-enterprise-report.md».

Цель: src/core/report.ts по решениям архитектора в docs/mechanics/stage2-core.md.

Читай: docs/mechanics/stage2-core.md (включая «Решения архитектора»), docs/DECISIONS.md (§13, §16, §17, §17a), docs/ARCHITECTURE.md, docs/PROCESS.md, src/core/enterprise.ts, src/core/energy.ts, src/core/ledger.ts, tests/layers.test.ts.

## Что сделать

1. `src/core/report.ts`: отчёт предприятия за период.
   - `generateEnterpriseReport(enterprise, ledger, fromTick, toTick, sources)`: доходы и расходы по причинам проводок за [fromTick, toTick), прибыль = доходы минус расходы; причины market_pay, contract_pay, energy_pay отдельным списком в данных, остальные в «прочие»; баланс счёта из книги; склад (количества, лимиты), мощность и простои: снимок на текущий тик из состояния.
   - Простои: диагноз считает report.ts по текущему состоянию на копии: получает дополнительно источники энергии и считает в том же порядке, что stepEnterprise (мощность, затем входы, затем место): works, no_power, no_inputs, no_space. Поля причин простоя в Enterprise не добавлять, enterprise.ts не менять.
   - Обязательный тест согласованности: на фикстурах выполнить stepEnterprise над копией и сравнить с диагнозом отчёта.
   - Если причин простоя в состоянии нет, их в отчёте нет. Нового хранилища не добавлять. Отчёт не меняет входные данные.
   - Экспорты: `generateEnterpriseReport(...)`, `EnterpriseReport` (тип результата). Функции чистые и детерминированные, сигнатуры в стиле enterprise.ts и energy.ts.
2. `tests/report.test.ts`: тесты на предприятие с простоем, без простоя, пустой склад, период по проводкам, отчёт не меняет входные данные, тест согласованности с stepEnterprise.

Не трогай: src/prototype/*, src/sim/*, src/ui/*, package.json, package-lock.json, .github/*, data/rules/*, docs/queue.md, остальные файлы. Не добавляй сущностей, не названных в ТЗ. Если описание не определяет правило, меняющее исход игры — остановись и опиши вопрос в отчёте.

## Допустимые файлы

docs/tasks/3d-enterprise-report.md
src/core/report.ts
tests/report.test.ts

## Приёмка

- `npm test`: зелёный.
- `npm run build`: зелёный.
- `npm run sim -- --seed 42 --ticks 10000 --scenario prototype-market`: `stateHash` e330a76c, сумма балансов 0.
- `grep -rnE "document|window|localStorage|Date\.now|Math\.random" src/core`: пусто.
- Файлы PR: подмножество допустимых.
- Отчёт: экспорты модуля (имена и сигнатуры), результаты приёмки, «Отклонения».