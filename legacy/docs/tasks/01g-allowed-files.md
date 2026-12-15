# Задача 01g: CI проверяет допустимые файлы PR

Цель: PR падает в CI, если меняет файлы вне списка «Допустимые файлы»
своей задачи.

## Процесс
Ветка task-01g-allowed-files, PR в main, один файл на коммит.
Слияние: сам, если выполнены четыре условия из docs/PROCESS.md.

## Читай
docs/PROCESS.md, docs/tasks/01f-docs-cleanup.md (формат раздела
«Допустимые файлы»), .github/workflows/ (как оформлены существующие).

## Что сделать
1. `scripts/check-allowed-files.sh <allowed.txt> <changed.txt>`.
   Оба файла: один путь на строку. Разрешено всё, что есть в
   allowed.txt. Путь вне списка: вывести его и выйти с кодом 1.
   Иначе код 0. Без обращения к git и сети.
2. `.github/workflows/allowed-files.yml`, запуск на pull_request.
   Шаги: взять из тела PR строку «Задача: docs/tasks/<файл>.md»;
   из этого файла вытащить пути из раздела «Допустимые файлы»;
   получить изменённые файлы PR через `gh pr diff --name-only`;
   добавить в разрешённые сам файл задачи; запустить скрипт.
3. Нет строки «Задача:» в теле PR или нет файла: job падает с
   понятным сообщением.

## Допустимые файлы
- scripts/check-allowed-files.sh
- .github/workflows/allowed-files.yml
- docs/tasks/01g-allowed-files.md
- docs/queue.md

## Не трогай
Остальное, включая существующие workflow.

## Приёмка
- `bash scripts/check-allowed-files.sh` на двух файлах в /tmp:
  все пути разрешены → код 0; один лишний → код 1 и этот путь в
  выводе.
- `npm run build` зелёный.
- job `allowed-files` на этом PR зелёный.

## Отчёт
Что сделано, раздел «Отклонения».
