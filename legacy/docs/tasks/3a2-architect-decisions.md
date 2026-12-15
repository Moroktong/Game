# ТЗ 3a2. Архитекторские решения этапа 2

Первая строка тела PR: «Задача: docs/tasks/3a2-architect-decisions.md».

Цель: зафиксировать решения архитектора по этапу 2 в docs/mechanics/stage2-core.md и создать процессные документы этапа 2.

Читай: docs/mechanics/stage2-core.md, docs/DECISIONS.md, docs/ARCHITECTURE.md, docs/PROCESS.md, docs/queue.md.

## Что сделать

1. В `docs/mechanics/stage2-core.md` добавить раздел «Решения архитектора» с 8 пунктами (ответы на вопросы).
2. Создать `docs/ROADMAP.md` — порядок задач этапа 2 с зависимостями.
3. Создать `docs/QUESTIONS.md` — вопросы архитектору (закрыты).
4. Создать `docs/BLOCKERS.md` — блокеры (нет).
5. Создать `docs/journal.md` — хронология этапа.
6. Создать `docs/STATE.md` — текущее состояние фазы.
7. Обновить `docs/queue.md` — строки задач этапа 2.

Не трогай: src/*, tests/*, package.json, package-lock.json, .github/*, data/*, остальные файлы.

## Допустимые файлы

docs/tasks/3a2-architect-decisions.md
docs/mechanics/stage2-core.md
docs/ROADMAP.md
docs/QUESTIONS.md
docs/BLOCKERS.md
docs/journal.md
docs/STATE.md
docs/queue.md

## Приёмка

- `npm test`: зелёный.
- `npm run build`: зелёный.
- `npm run sim -- --seed 42 --ticks 10000 --scenario prototype-market`: `stateHash` e330a76c, сумма балансов 0.
- `grep -rnE "document|window|localStorage|Date\.now|Math\.random" src/core`: пусто.
- Файлы PR: подмножество допустимых.
- В stage2-core.md есть 8 решений архитектора.
- ROADMAP.md содержит порядок: 3p → 3b+3c+3d → 3h → 3e → check:invariants → 3f → 3g.
- queue.md обновлён под этап 2.

## Отчёт

Что изменено; команды и результаты приёмки; расход; раздел «Отклонения».