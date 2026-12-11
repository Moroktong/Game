# 01bfc: счёт state → treasury, workflow lockfile

## Процесс
- Ветка `task-01bfc-treasury-lockfile` от `main`. Только PR.
- Мерж делает архитектор: `merge_pull_request` не вызывать.
- Коммиты по одному файлу, каждый собирается: `npm test`, `npm run build`.
- Если PR не создаётся — остановиться и сообщить.
- Два провала подряд на одном тесте — остановиться и сообщить.
- В долговременную память не писать. Новых сущностей, типов, счетов не добавлять.
- Скиллы: «Правила проекта» (блоки «Границы задачи», «Процесс»), «Разбиение задач».

## Цель
Счёт `state` переименовать в `treasury`; подготовить workflow перегенерации lockfile.

Фактически в PR #7 — 11 коммитов: переименование в UI и прототипе потребовало временных алиасов и отдельных коммитов на их удаление.

## Коммиты (один файл на коммит, порядок обязателен)
1. `src/core/ledger.ts`: в `AccountKind` значение `'state'` → `'treasury'`; временно оставить `'state'` в union с комментарием «временный член union, удаляется в коммите 8». Остальное не менять. — `01617d5`
2. `src/prototype/market.ts`: `STATE_ACCOUNT_ID` → `TREASURY_ACCOUNT_ID = 'treasury'`, временно алиас `STATE_ACCOUNT_ID = TREASURY_ACCOUNT_ID` (удаляется в коммите 7); `kind: 'state'` → `'treasury'`; имя счёта `'Государство'` → `'Казна'`; все использования константы (`trade_fee`, `tax`, `upkeep`); комментарий в шапке файла. — `a06c2f7`
3. `src/sim/cli.ts` — подписи и имена счёта в выводе. — `9d5137a`
4. `src/ui/engine.ts` — `stateCents` → `treasuryCents` с временным алиасом `stateCents` (удаляется в коммите 6). — `06be23f`
5. `src/ui/app.tsx` — то же (подпись «Казна», `treasuryCents`). — `77da23c`
6. `src/ui/engine.ts` — убрать временный алиас `stateCents`. — `3d2daa7`
7. `src/prototype/market.ts` — убрать временный алиас `STATE_ACCOUNT_ID`. — `9c8edbe`
8. `src/core/ledger.ts` — убрать временный `'state'` из union. — `0710541`
9. `docs/ARCHITECTURE.md` — вхождения имени счёта: union kind, список счетов, примеры проводок `player → state`. Содержание не переписывать. — `fd51b2c`
10. `docs/DECISIONS.md` — §17 пункт 9: «Запланировано» → «Сделано (01bfc): счёт state переименован в treasury; stateHash 5837027e → e330a76c». Больше ничего в файле не менять. — `d0c661a`
11. `.github/workflows/lockfile.yml` — новый (см. часть Б). — `e66b1a8`

## Правила переименования
- Переименовывать только счёт: константа, `AccountKind`, строковый id, отображаемое имя, подписи в CLI/UI, поле денег счёта.
- Не трогать: `stateHash`, `prototypeStateHash`, `canonicalState`, `state` как состояние мира или предприятия, `scenario`.
- Историю не переписывать: `docs/tasks/01-*.md`, `docs/tasks/01a-*`, `docs/tasks/01e-*`, `docs/drafts/*` остаются как есть, даже если там есть `state`. Перечислить в отчёте.
- Сомнительное — не править, писать в «Отклонения».

## Проверки после коммита 8 (убран `'state'` из union), до 9–11
`npm test`; `npm run build`; `npm run sim -- --seed 42 --ticks 10000 --scenario prototype-market`.
Ожидается: проводок 11505, отклонено 36004, выпущено 2 600 000,00 кр (260000000), сумма балансов 0, инвариант ok. stateHash ожидается `e330a76c` (было `5837027e`); в отчёт — фактическое значение. Числа не совпали: остановиться, тесты под результат не править.

## Часть Б: `.github/workflows/lockfile.yml`
- Триггер только `workflow_dispatch`; `permissions: contents: write`.
- Шаги: checkout, setup-node (версия node как в `ci.yml`), затем:
  1. сохранить список «имя пакета: версия» из `package-lock.json`;
  2. `npm install --package-lock-only`;
  3. сравнить список: версии не изменились, иначе `exit 1`; `package.json` не изменился, иначе `exit 1`;
  4. у всех пакетов с полем `resolved` есть `integrity`, иначе `exit 1` с числом пакетов без него;
  5. `npm ci`, `npm test`, `npm run build`;
  6. если `package-lock.json` изменился — ветка `lockfile-regen-<run_number>`, коммит только `package-lock.json` от `github-actions[bot]`, пуш этой ветки (не в `main`); не изменился — вывести и закончить без пуша;
  7. в `$GITHUB_STEP_SUMMARY`: сколько пакетов, сколько получили integrity, имя ветки.
- Внешние actions только checkout и setup-node. Сам `package-lock.json` в этой задаче не менять.

## Допустимые файлы
Ровно девять путей из списка коммитов. Этот файл ТЗ уже в `main` — не переписывать.

## Не трогай
`package.json`, `package-lock.json`, `ci.yml`, `bench.yml`, `sim.yml`, `deploy-*`, `data/*`, `tests/*` (если grep не покажет счёт), `docs/tasks/*`, `docs/drafts/*`.

## Приёмка
- PR создан; коммиты по одному файлу, файлов вне списка нет.
- `grep -rn "STATE_ACCOUNT_ID" src` — пусто; `grep -rn "kind: 'state'" src` — пусто.
- `npm test` и `npm run build` зелёные на каждом коммите.
- Прогон sim: 11505 / 36004 / 260000000 / 0 / ok; stateHash до `5837027e`, после — фактический.
- `lockfile.yml`: YAML валиден, единственный триггер `workflow_dispatch`.
- build на PR зелёный.

## Отчёт
PR (номер, ссылка); таблица коммитов: sha, файл, зелёный/красный; числа прогона и stateHash до/после; проверки; «Отклонения» обязательны, включая: что осталось `state` в исторических документах, любые сомнительные места.
