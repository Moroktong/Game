# ТЗ transfer-sandbox1-main. Перенос sandbox-1 → main

Первая строка тела PR: «Задача: docs/tasks/transfer-sandbox1-main.md».

Цель: перенести накопленное в ветке `sandbox-1` в `main` одним squash-коммитом. Это организационная задача переноса, а не изменение кода: содержимое `sandbox-1` уже прошло CI, проверку `allowed-files` каждого отдельного PR и дежурную проверку головы `82705b4c` (`docs/review/DUTY.md`, КРИТ 0, ВАЖНО 5, МЕЛКО 10). Настоящий файл задаёт полный список файлов переноса для проверки `allowed-files` на PR в `main`.

Правило процесса (`docs/PROCESS.md`): в `main` сливает только человек, squash; условия — CI зелёный, дежурная проверка без КРИТ, нет блокеров в `docs/BLOCKERS.md`. Все три условия выполнены.

## Состав переноса

Перечень ниже — ровно все файлы, которыми `sandbox-1` отличается от `main` (`10dc4d1`) на момент переноса, плюс сам этот файл ТЗ. Ничего вне перечня перенос не меняет.

## Допустимые файлы

data/scenarios/stage2.json
docs/AUTO-DECISIONS.md
docs/BLOCKERS.md
docs/CONCEPT.md
docs/PROCESS.md
docs/QUESTIONS.md
docs/ROADMAP.md
docs/STATE.md
docs/journal.md
docs/mechanics/stage2-core.md
docs/queue.md
docs/review/DUTY.md
docs/review/LAST.md
docs/tasks/3a2-architect-decisions.md
docs/tasks/3b-market.md
docs/tasks/3c-contracts.md
docs/tasks/3d-enterprise-report.md
docs/tasks/3e-stage2.md
docs/tasks/3f-stage2-json.md
docs/tasks/3g-bench.md
docs/tasks/3h-action-entry.md
docs/tasks/3p-layers.md
docs/tasks/check-invariants.md
docs/tasks/transfer-sandbox1-main.md
reports/bench.md
src/core/action.ts
src/core/contracts.ts
src/core/market.ts
src/core/report.ts
src/core/stage2.ts
src/sim/bench.ts
tests/action.test.ts
tests/contracts.test.ts
tests/invariants.test.ts
tests/layers.test.ts
tests/market.test.ts
tests/report.test.ts
tests/stage2.test.ts

## Приёмка

- `allowed-files` на PR в `main`: зелёный (изменённые файлы = перечень выше).
- CI (`build`, `test`): зелёный.
- Дежурная проверка головы `82705b4c`: КРИТ 0 (`docs/review/DUTY.md`).
- После squash в `main`: `npm test`, `npm run build` зелёные; `prototype-market` seed 42 → `e330a76c`; `bench` 50 предприятий → `01882a0b`.
- Следующий шаг: ветка `sandbox-2` от свежего `main`.
