# ТЗ 3f-bots. Боты-предприятия: политика в данных

Первая строка тела PR: «Задача: docs/tasks/3f-bots.md».

Цель: предприятия-боты (5–10) торгуют сами. Политика задана данными (`reserve` / `buyUpTo` / `sellAbove`). Каждый тик драйвер считает заявки и подаёт их только через единый вход `applyAction`. Бот — то же предприятие, что и игрок: особого пути изменения состояния у ботов нет. Случайности нет.

Читай: docs/mechanics/stage2-core.md (инварианты 2, 3, 4, 8, 9; решения архитектора 4 и 8), docs/DECISIONS.md (§17, §17a), docs/PROCESS.md, src/core/action.ts, src/core/stage2.ts, src/core/market.ts, src/core/enterprise.ts, src/core/energy.ts, src/core/ledger.ts, src/sim/cli.ts, src/sim/bench.ts, tests/layers.test.ts, tests/purity.test.ts, data/scenarios/stage2.json.

При расхождении этого ТЗ с кодом: имена и формат — по коду (поправить формулировку ТЗ и указать в «Отклонения»), поведение игры — по docs/mechanics (чинить код).

## Что сделать

1. Новый `src/core/policy.ts` (слой core; импорты только из core и базы).
   - `BotPolicyGood`: `good`; `buyUpTo?` (роль «покупать»); `sellAbove?` (роль «продавать»); `reserve?` (неснижаемый остаток при продаже, по умолчанию 0).
   - `BotPolicy`: `goods: readonly BotPolicyGood[]` — правила одного предприятия.
   - `BotWorld extends ActionWorld`: `policies: ReadonlyMap<string, BotPolicy>` (id предприятия → политика).
   - `validatePolicy(owner, policy, goodIds)`: бросает `Error`, текст начинается с `policy:`, если товар не из `goodIds`; товар повторяется в политике; нет ни `buyUpTo`, ни `sellAbove`; заданы обе роли; `reserve` задан без `sellAbove`; число не целое или отрицательное; `reserve > sellAbove`.
   - `decideBotActions(world, enterprise, policy): PlaceOrderAction[]` — чистая функция: ничего не меняет, случайности нет, товары перебирает по возрастанию id (`compareId`). Возвращает только выполнимые заявки:
     - «покупать»: если `stock < buyUpTo`, количество `buyUpTo − stock`; урезается пределом склада (`storageLimit − stock`, если лимит конечен) и остатком денег (`floor(остаток денег / цена рынка)`). Остаток денег уменьшается на `количество × цена` по каждой заявке покупки этого бота. Если цена `<= 0` или после урезания получилось 0 — заявки нет.
     - «продавать»: если `stock > sellAbove`, количество `stock − (reserve ?? 0)`; если 0 — заявки нет.
   - `stepBots(world: BotWorld): number` — предприятия по возрастанию id; у кого есть политика, для того вызывает `decideBotActions` и применяет каждое действие через `applyAction`. Возвращает число применённых действий. Исключений не бросает.
2. `src/core/stage2.ts`:
   - `Stage2EnterpriseConfig` получает `policy?: BotPolicy`.
   - `Stage2World extends BotWorld` (поле `sources` остаётся).
   - `createStage2World` собирает `policies` из предприятий с `policy`, валидирует каждую через `validatePolicy` (товары сценария) и кладёт в мир.
   - `stepStage2`, `stage2CanonicalState`, `stage2StateHash` не менять: политика — неизменяемый вход, в хеш не входит.
3. `src/sim/cli.ts`: распознавать сценарий stage2 (поле `enterprises` — массив), как в `src/sim/bench.ts`: `createStage2World`; шаг — `stepBots(world)`, затем `stepStage2(world)`; хеш — `stage2StateHash`. Ветки прототипа и пустого ядра не менять.
4. `src/sim/bench.ts`: в ветке stage2 шаг — `stepBots(world)`, затем `stepStage2(world)`. В сценарии бенчмарка политик нет, `stepBots` там ничего не делает, хеш `01882a0b` не меняется.
5. Новый `data/scenarios/stage2-bots.json`: 6 предприятий-ботов, замкнутая цепочка ore → metal → parts. Стартовая точка (числа можно подбирать, рёбра рецептов — нет):
   - 2 шахты: `parts 2 → ore 10`, мощность 2; 2 плавильни: `ore 10 → metal 5`, мощность 3; 2 завода: `metal 5 → parts 2`, мощность 3. Поток замкнут: 20 руды → 10 металла → 4 детали.
   - Товары, счета (по `10000000` на предприятие), стартовые запасы и склады — по образцу `data/scenarios/stage2.json`.
   - Политика: шахта — покупать `parts` до 20, продавать `ore` выше 30 с остатком 10; плавильня — покупать `ore` до 40, продавать `metal` выше 20 с остатком 10; завод — покупать `metal` до 30, продавать `parts` выше 20 с остатком 10.
   - Подбор: менять только числа (балансы, запасы, склады, числа политики, границы цены). Желательно, чтобы цены не прилипали к `floor`/`cap` надолго.
6. Новый `tests/policy.test.ts`: каждое правило `validatePolicy`; урезание покупки по деньгам и по месту; продажа по порогу и остатку; `decideBotActions` не меняет мир; два прогона seed 42 дают одинаковый `stage2StateHash`; сумма балансов 0 на каждом тике; живость сценария `stage2-bots` на 10000 тиков.

Не трогай: src/prototype/*, src/ui/*, package.json, package-lock.json, tsconfig*.json, .github/*, data/rules/*, data/scenarios/stage2.json, data/scenarios/prototype-market.json, data/scenarios/base.json, tests/* (кроме tests/policy.test.ts), docs/queue.md, docs/ROADMAP.md, docs/STATE.md, docs/journal.md, docs/DECISIONS.md, docs/mechanics/*. Не добавляй сущностей и полей, не названных в ТЗ.

## Допустимые файлы

docs/tasks/3f-bots.md
src/core/policy.ts
src/core/stage2.ts
src/sim/cli.ts
src/sim/bench.ts
data/scenarios/stage2-bots.json
tests/policy.test.ts

## Приёмка

- `npm test`: зелёный.
- `npm run build`: зелёный.
- `npm run sim -- --seed 42 --ticks 10000 --scenario stage2-bots`: два прогона дают одинаковый `stateHash`; сумма балансов 0; на тике 10000 у каждого предприятия баланс больше 0; за последние 100 тиков были проводки `market_pay`.
- `npm run bench -- --seed 42 --ticks 1000 --enterprises 50`: `stateHash` начинается с `01882a0b`; скорость не ниже ориентира из `reports/bench.md` минус 20%.
- `npm run sim -- --seed 42 --ticks 10000 --scenario prototype-market`: `stateHash` начинается с `e330a76c`.
- `grep -rnE "document|window|localStorage|Date\.now|Math\.random" src/core`: пусто.
- Новые тесты падают без кода задачи.
- Файлы PR: подмножество допустимых.
- Отчёт: экспорты `src/core/policy.ts`; итоговые числа сценария и как подбирались; итоговые балансы, склады и цены на тике 10000; результаты приёмки; «Отклонения».
