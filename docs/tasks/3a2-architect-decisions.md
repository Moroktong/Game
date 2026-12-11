# ТЗ 3a2. Решения архитектора + доки этапа 2

Первая строка тела PR: «Задача: docs/tasks/3a2-architect-decisions.md».

Цель: закоммитить решения архитектора в stage2-core.md и создать недостающие документы этапа 2.

Читай: docs/mechanics/stage2-core.md, docs/DECISIONS.md, docs/ARCHITECTURE.md, docs/PROCESS.md.

## Что сделать

1. `docs/mechanics/stage2-core.md`: добавить раздел «Решения архитектора» с 8 решениями (из ответа архитектора 2026-12-12).
2. Создать недостающие документы:
   - `docs/ROADMAP.md` — таблица задач этапа 2 с зависимостями и статусами
   - `docs/QUESTIONS.md` — вопросы архитектору (пока пусто)
   - `docs/BLOCKERS.md` — блокеры (пока пусто)
   - `docs/journal.md` — журнал задач (история из git)
   - `docs/STATE.md` — состояние проекта (факты из git)
3. `docs/queue.md`: обновить с задачами этапа 2 (3p, 3b, 3c, 3d, 3h, 3e, 3f, 3g).
4. Создать ТЗ для задач пачки:
   - `docs/tasks/3p-layers.md`
   - `docs/tasks/3b-market.md`
   - `docs/tasks/3c-contracts.md`
   - `docs/tasks/3d-enterprise-report.md`
   - `docs/tasks/3h-action-entry.md`

Не трогай: src/*, package.json, package-lock.json, .github/*, data/rules/*, остальные файлы.

## Допустимые файлы

docs/tasks/3a2-architect-decisions.md
docs/mechanics/stage2-core.md
docs/ROADMAP.md
docs/QUESTIONS.md
docs/BLOCKERS.md
docs/journal.md
docs/STATE.md
docs/queue.md
docs/tasks/3p-layers.md
docs/tasks/3b-market.md
docs/tasks/3c-contracts.md
docs/tasks/3d-enterprise-report.md
docs/tasks/3h-action-entry.md

## Приёмка

- `npm test`: зелёный.
- `npm run build`: зелёный.
- `npm run sim -- --seed 42 --ticks 10000 --scenario prototype-market`: `stateHash` e330a76c, сумма балансов 0.
- `grep -rnE "document|window|localStorage|Date\.now|Math\.random" src/core`: пусто.
- Список файлов PR совпадает с допустимыми.
- Job allowed-files зелёен.

## Отчёт

Что изменено; команды и результаты приёмки; расход; раздел «Отклонения».