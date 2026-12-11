# Задача 01g1: доводка проверки допустимых файлов

Цель: job `allowed-files` не падает на бот-PR из веток
`lockfile-regen-*`, а в docs/PROCESS.md он становится условием
слияния.

## Читай
docs/PROCESS.md, .github/workflows/allowed-files.yml, docs/queue.md.

## Что сделать
1. В `.github/workflows/allowed-files.yml` добавить условие `if` на
   уровне job: пропускать ветки, имя которых начинается с
   `lockfile-regen-`. Остальное в файле не менять.
2. В docs/PROCESS.md к условиям слияния добавить пятое: job
   `allowed-files` зелёный или пропущен. И правило: в разделе
   «Допустимые файлы» писать только полные пути файлов, без
   каталогов и масок — проверка сравнивает точные пути.
3. В docs/queue.md отметить: 01g «выполнена, PR #10», 01g1
   «текущая», 01i «текущая (параллельно)».

## Допустимые файлы
- .github/workflows/allowed-files.yml
- docs/PROCESS.md
- docs/queue.md
- docs/tasks/01g1-allowed-files-fix.md

## Приёмка
- `grep -n "lockfile-regen-" .github/workflows/allowed-files.yml`
  даёт строку с условием.
- `grep -n "allowed-files" docs/PROCESS.md` даёт строку в условиях
  слияния.
- `npm run build` зелёный.
- job `allowed-files` на PR этой задачи зелёный.

## Мерж
Правится workflow, поэтому PR оставлен открытым, мержит человек.

## Отчёт
Что изменено (строки), раздел «Отклонения».
