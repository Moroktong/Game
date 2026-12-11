# ТЗ 2a. Описание ядра этапа 2

## Цель

Закоммитить описание механики ядра этапа 2 и собрать сведения для разбиения ядра этапа 2.

## Что сделать

1. `docs/mechanics/stage2-core.md` — текст описания дословно, без правок.
2. `docs/queue.md` — строка задачи 2a по формату существующих строк.
3. `docs/tasks/2a-stage2-core-description.md` — это ТЗ в компактном виде; в теле PR первой строкой `Задача: docs/tasks/2a-stage2-core-description.md`.

## Читай

`docs/PROCESS.md`; `docs/DECISIONS.md` (§17 полностью и разделы о слоях); `docs/queue.md`; `package.json`.

## Допустимые файлы

`docs/mechanics/stage2-core.md`, `docs/queue.md`, `docs/tasks/2a-stage2-core-description.md`

## Приёмка

- `grep -c "^[1-9]\. " docs/mechanics/stage2-core.md` → 9
- `grep -c "e330a76c" docs/mechanics/stage2-core.md` → 1
- `grep -c "Не делать" docs/mechanics/stage2-core.md` → 1
- список файлов PR ровно из трёх путей выше
- мерж по `docs/PROCESS.md`, squash
