# Состояние проекта

Дата: 2026-12-12

## Этап
Этап 2 (ядро): задачи 3b (рынок), 3c (контракты), 3d (отчёт) в работе параллельно.

## Ориентиры (prototype-market, seed 42, 10000 тиков)
- stateHash: e330a76c
- тики/с (Actions): ~605914
- проводок: 11505
- отклонено: 36004
- выпущено: 260000000 сотых (2 600 000.00 кр)
- сумма балансов: 0

## Открытые PR и ветки
- PR #11 (01g1) — смержен в main
- PR #12 (2a) — смержен в main
- PR #13 (3z) — смержен в main (10dc4d1)
- PR #14 (3a) — смержен в main (bb4eea8b)
- Ветка `task-workflows-sandbox` — обновление workflows для sandbox-*
- Ветка `sandbox-1` — пачка ядра этапа 2 (цель слияния 3b/3c/3d)
- Ветка `backup-pre-stage2` — бэкап main до этапа 2
- Ветки задач: `task-3b-market`, `task-3c-contracts`, `task-3d-enterprise-report` (ТЗ созданы)

## Активные ТЗ
- 3b: docs/tasks/3b-market.md (ветка task-3b-market → PR в sandbox-1)
- 3c: docs/tasks/3c-contracts.md (ветка task-3c-contracts → PR в sandbox-1)
- 3d: docs/tasks/3d-enterprise-report.md (ветка task-3d-enterprise-report → PR в sandbox-1)

## Блокеры
- Нет

## Документы
- docs/mechanics/stage2-core.md — описание ядра этапа 2
- docs/DECISIONS.md — решения (§13, §16, §17, §17a)
- docs/PROCESS.md — процесс работы
- docs/queue.md — очередь задач