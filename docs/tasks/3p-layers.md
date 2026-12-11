# ТЗ 3p. Проверка слоёв: по содержимому каталога + негативная проверка

Первая строка тела PR: «Задача: docs/tasks/3p-layers.md».

Цель: tests/layers.test.ts проверяет порядок слоёв внутри core из решений архитектора (пункт 8 stage2-core.md) и не требует правки при появлении новых файлов в src/core (проверка по содержимому каталога).

Читай: docs/mechanics/stage2-core.md (включая «Решения архитектора»), docs/DECISIONS.md (§13, §16, §17, §17a), docs/ARCHITECTURE.md, docs/PROCESS.md, src/core/enterprise.ts, src/core/energy.ts, src/core/ledger.ts, tests/layers.test.ts.

## Что сделать

1. В `tests/layers.test.ts` убрать жёсткий список `CORE_FILES`. Вместо этого: читать `src/core/` через `readdirSync`, отбирать `.ts` файлы, исключая базу (`rng.ts`, `hash.ts`, `calendar.ts`, `ledger.ts`, `types.ts`) и `world.ts` (он в слое core, но база в него не импортирует). Остальные файлы в `src/core/` — это механики ядра (enterprise, energy, market, contracts, report, stage2, action и будущие). Правило: база не импортирует core/*, core/* не импортирует prototype/*, prototype/* не импортирует sim/* и ui/*, sim и ui не импортируют друг друга.
2. Добавить негативную проверку: в тесте временно добавить `import { createMarket } from '../core/market'` в `enterprise.ts` (или симулировать импорт вверх) и проверить, что тест падает. В репозиторий этот импорт не коммитить — проверка только в процессе теста.
3. Тест должен падать без кода задачи (проверить и указать в отчёте): временно добавить нарушение, запустить тест, убедиться что падает, убрать нарушение.

Не трогай: src/prototype/*, src/sim/*, src/ui/*, package.json, package-lock.json, .github/*, остальные файлы. Не добавляй сущностей, не названных в ТЗ.

## Допустимые файлы

docs/tasks/3p-layers.md
tests/layers.test.ts

## Приёмка

- `npm test`: зелёный.
- `npm run build`: зелёный.
- `npm run sim -- --seed 42 --ticks 10000 --scenario prototype-market`: `stateHash` e330a76c, сумма балансов 0.
- `grep -rnE "document|window|localStorage|Date\.now|Math\.random" src/core`: пусто.
- Список файлов PR совпадает с допустимыми (подмножество).
- В отчёте: подтверждение, что негативная проверка работала (тест падал на намеренном нарушении).

## Отчёт

Что изменено; команды и результаты приёмки; расход; раздел «Отклонения».