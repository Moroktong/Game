# ТЗ fix-report-aggregates. Агрегаты проводок: отчёт за любой период

Первая строка тела PR: «Задача: docs/tasks/fix-report-aggregates.md».

Цель: отчёт предприятия перестаёт зависеть от кольцевого журнала. Проводки сворачиваются в агрегаты «тик × счёт × причина × направление» в самой книге; отчёт за любой период считается по агрегатам и совпадает с истиной (изменением баланса счёта) при любой длине периода.

Причина: `src/core/report.ts` берёт проводки из `recentPostings(ledger, ledger.postings)`, но журнал ограничен `JOURNAL_LIMIT = 200` записями. На сценарии stage2-bots за 10000 тиков было 15007 проводок, в журнале осталось 200. Отчёт по шахте mine-1 за `[0, 10000)` показывает убыток `−40000` при истинном `−25052`. Кредиты опираются на отчёт, поэтому задача — блокер. Решение зафиксировано в docs/DECISIONS.md §16 п. 8: «Журнал проводок ограничен. Полный журнал сворачивается в агрегаты».

Читай: docs/DECISIONS.md (§13, §16 п. 8, §16 п. 4), docs/PROCESS.md, docs/mechanics/stage2-core.md (инварианты денег), src/core/ledger.ts, src/core/report.ts, src/core/world.ts, tests/ledger.test.ts, tests/report.test.ts, tests/layers.test.ts.

## Что сделать

1. Новый `src/core/aggregates.ts` — свёртка проводок как отдельный модуль базового слоя.
   - Слой: это файл **базы** (как `ledger.ts`). Он **не импортирует ничего** из `src/` — ни `energy`, ни `ledger`, ни `world`. Никаких импортов вообще (только, при необходимости, типов из `./types`, если появится причина; по умолчанию — ни одного).
   - `tests/layers.test.ts` держит явный список файлов базы (`BASE_FILES`). В него нужно добавить `'core/aggregates.ts'` — иначе тест слоёв увидит импорт `ledger.ts → aggregates.ts` как «импорт вверх». Это единственная правка в `tests/layers.test.ts`; остальные проверки файла не трогать.
   - Экспорты ровно такие:
     ```ts
     export type AggregateDirection = 'in' | 'out';

     export interface PostingAggregate {
       readonly tick: number;
       readonly accountId: string;
       readonly reason: string;
       readonly direction: AggregateDirection;
       readonly amount: number; // сумма, целая, > 0
       readonly count: number;  // число свёрнутых проводок, целое, > 0
     }

     export function aggregateKey(
       tick: number,
       accountId: string,
       reason: string,
       direction: AggregateDirection,
     ): string;

     export function recordAggregate(
       aggregates: Map<string, PostingAggregate>,
       tick: number,
       accountId: string,
       reason: string,
       direction: AggregateDirection,
       amount: number,
     ): boolean;

     export function aggregateTotals<R extends string>(
       aggregates: ReadonlyMap<string, PostingAggregate>,
       accountId: string,
       fromTick: number,
       toTick: number,
       reasons: readonly R[],
     ): { readonly incomeByReason: Record<R, number>; readonly expenseByReason: Record<R, number> };

     export function postingAggregates(
       aggregates: ReadonlyMap<string, PostingAggregate>,
       reasonOrder: readonly string[],
     ): PostingAggregate[];
     ```
   - `aggregateKey`: однозначная строка `тик|счёт|причина|направление`, разделитель `|`, например `120|acc-mine-1|market_pay|out`. Валидирует: `tick` целый `>= 0`, `accountId` непустой, `reason` непустой, направление `'in'` или `'out'`; иначе `Error` с текстом, начинающимся с `aggregates:`. Символ `|` в частях ключа запрещён (бросать `Error`).
   - `recordAggregate`: `amount` — целое `> 0`. Кладёт/складывает запись по ключу: `amount` суммируется, `count` растёт на 1. Возвращает `false`, если сумма или счётчик перестали быть безопасными целыми (`Number.isSafeInteger`), и **в этом случае ничего не меняет** (никакой частичной записи). При некорректных аргументах (не целик, `amount <= 0`) — `Error` с префиксом `aggregates:`.
   - `aggregateTotals`: суммирует `amount` по записям данного счёта за период `[fromTick, toTick)` в два `Record` по списку `reasons`; все причины инициализированы нулями. `fromTick >= toTick` даёт нули. Отдельно: отрицательный `fromTick` или нецелые границы — `Error` с префиксом `aggregates:`.
   - `postingAggregates`: все агрегаты копиями (мутация результата не меняет книгу) в каноническом порядке: `tick` по возрастанию, затем `accountId` (обычное сравнение строк `<`/`>`), затем причина по индексу в `reasonOrder` (причина вне списка — в конец, между собой по строке), затем `'in'` перед `'out'`.
2. `src/core/ledger.ts` — свёртка на записи.
   - `Ledger` получает поле `aggregates: Map<string, PostingAggregate>`; `createLedger` создаёт пустой `Map`. Импорт: `import { recordAggregate, type PostingAggregate } from './aggregates';` — допустим, оба файла в базе.
   - В `post()` после всех существующих проверок и **до** изменения балансов вызвать `recordAggregate` дважды: для счёта `from` направление `'out'`, для счёта `to` направление `'in'`. Если хоть один вернул `false` — вернуть `reject(ledger)` и не менять ни балансы, ни счётчики, ни журнал, ни агрегаты (запись двух агрегатов атомарна: либо оба, либо ни одного).
   - `canonicalState` (world.ts) и `stage2CanonicalState` (stage2.ts) не трогать; агрегаты в них не входят. Эталонные хеши `e330a76c` (prototype-market), `01882a0b` (bench), `ba69e527` (stage2-bots) обязаны остаться прежними.
   - `JOURNAL_LIMIT`, `journal`, `recentPostings`, `byReason`, `postings`, `rejectedPostings` — поведение не меняется. `byReason` по-прежнему считает число проводок, а не суммы.
3. `src/core/report.ts` — источник финансов.
   - `computeFinancials` берёт суммы из `aggregateTotals(ledger.aggregates, accountId, fromTick, toTick, POSTING_REASONS)` вместо перебора `recentPostings`. Остальная логика (`profit`, `byReason['прочие']`, раздельные причины `SEPARATE_REASONS`) и форма результата не меняются.
   - Сигнатура `generateEnterpriseReport(enterprise, ledger, fromTick, toTick, sources)` не меняется; импорт `recentPostings` убрать, если он больше не нужен (`noUnusedLocals`).
   - Гарантия, которую обязан давать отчёт: период `[fromTick, toTick)` покрывает проводки с тиками `fromTick … toTick−1`, поэтому `financials.profit === balance_после_тика(toTick−1) − balance_после_тика(fromTick−1)`, где `balance_после_тика(−1) = 0` (счёт ещё не открыт). Снимок баланса надо брать на той же границе, что и период: баланс, снятый после тика `toTick`, уже содержит проводки тика `toTick` и для сверки не годится. Проверяется тестами.
4. Тесты — двумя новыми файлами (существующие `tests/report.test.ts` и `tests/ledger.test.ts` не трогать: они уже большие).
   - `tests/aggregates.test.ts`: свёртка двух проводок одного счёта/причины/тика даёт `count = 2` и сумму; направления разделены; тики разделены; `aggregateTotals` уважает `[from, to)` и нулевой период; `postingAggregates` даёт канонический порядок и копии; некорректные аргументы бросают `aggregates:`; `recordAggregate` возвращает `false` на переполнении, не меняя запись; `aggregateKey` однозначен (разные входы — разные ключи).
   - `tests/report-aggregates.test.ts`: честность на длинном прогоне. Прогнать мир `stage2-bots` (сценарий из `data/scenarios/stage2-bots.json`, `createStage2World` + `stepBots` + `stepStage2`, как в `tests/policy.test.ts`) на `JOURNAL_LIMIT + 50` тиков; убедиться, что проводок больше `JOURNAL_LIMIT`; проверить инвариант из п. 3 на этом прогоне. Снимок баланса брать ровно на тике `toTick−1` (после последней итерации мир уже на тике `toTick`, и его баланс содержит лишние проводки). Второй тест: период целиком в прошлом (заведомо раньше последних 200 проводок) даёт ненулевой и точный результат. Третий: раздельные причины и `byReason['прочие']` считаются по-прежнему (сверка с ручной суммой по журналу на коротком прогоне).
   - Новые тесты должны падать без кода задачи; заглушкой проверить и указать в отчёте, что именно падает.
   - Шапку импортов `tests/policy.test.ts` не менять; новые файлы читают сценарий через `readFileSync` + `resolve`, как принято в проекте.

## Ограничения

- Никаких новых сущностей, полей и модулей, кроме перечисленных. У агрегатов нет кэпа: свёртка точная, суммы не теряются.
- Рост памяти ограничен числом различных четвёрок «тик × счёт × причина × направление»; это допустимо и обсуждается отдельно, если станет проблемой.
- Не менять `stage2CanonicalState`, `canonicalState`, `hash.ts`, `world.ts`, `market.ts`, `contracts.ts`, `enterprise.ts`, `energy.ts`, `action.ts`, `policy.ts`, `stage2.ts`.
- `src/core` без `document`, `window`, `localStorage`, `Date.now`, `Math.random`. Деньги — целые в сотых, без плавающей арифметики.
- `post()` продолжает никогда не бросать исключение: при переполнении агрегата — `false` и `rejectedPostings += 1`.
- Лимит размера: новые файлы ≤200 строк и ≤8 КБ. `ledger.ts` и `report.ts` вырастут незначительно (не больше ~25 строк каждый) — это допустимое отклонение, отметить в отчёте.
- **Отступление по размеру тестов (решение архитектора):** два новых тестовых файла выходят за лимит 200 строк / 8 КБ, потому что ТЗ требует ровно два файла и покрывает много границ. Это принятое отклонение: тесты не исполняются в горячем цикле, а дробление на четыре файла ухудшило бы читаемость. Отметить в «Отклонениях».

Не трогай: src/ui/*, src/prototype/*, src/sim/*, src/core/stage2.ts, package.json, package-lock.json, tsconfig*.json, vite.config.ts, .github/*, data/*, docs/* (кроме собственного ТЗ), tests/report.test.ts, tests/ledger.test.ts, tests/policy.test.ts. В `tests/layers.test.ts` разрешена ровно одна правка — добавление `'core/aggregates.ts'` в `BASE_FILES`.

## Допустимые файлы

docs/tasks/fix-report-aggregates.md
src/core/aggregates.ts
src/core/ledger.ts
src/core/report.ts
tests/aggregates.test.ts
tests/report-aggregates.test.ts
tests/layers.test.ts

## Приёмка

- `npm test`: зелёный (было 169 тестов; станет больше).
- `npm run build`: зелёный.
- `npm run sim -- --seed 42 --ticks 10000 --scenario stage2-bots`: два прогона дают `stateHash` `ba69e527`; сумма балансов 0.
- `npm run sim -- --seed 42 --ticks 10000 --scenario prototype-market`: `stateHash` `e330a76c`.
- `npm run bench -- --seed 42 --ticks 1000 --enterprises 50`: `stateHash` `01882a0b`; скорость не ниже ориентира из `reports/bench.md` минус 20%.
- Отчёт по stage2-bots, seed 42, период `[0, 10000)`, предприятие `mine-1`: `profit` = `9934948`, из них `incomeByReason.emission` = `10000000`; результат без эмиссии `−65052` равен `balance_после_тика(9999) − balance_после_тика(0)` = `9934948 − 10000000`. Вывести оба числа в отчёте.
- `grep -rnE "document|window|localStorage|Date\.now|Math\.random" src/core`: пусто.
- `npx vitest run tests/layers.test.ts`: зелёный (новый файл не ломает слои).
- Новые тесты падают без кода задачи.
- Файлы PR: подмножество допустимых.
- Отчёт: новые экспорты, как считается `profit`, результаты приёмки, «Отклонения».

## Заметки архитектора

- Задача меняет `src/core/ledger.ts` — файл из списка «сливает только человек». PR остаётся открытым: мерж делает заказчик, не агент.
- Скорость: агрегаты добавляют до двух записей в `Map` на проводку и убирают перебор журнала в отчёте. Отчёт вызывается редко, `post()` — на каждой сделке. Падение bench больше чем на 20% — стоп и запись в `docs/BLOCKERS.md` (по PROCESS.md), без самовольной оптимизации.
- Следующая задача после этой: кредиты (docs/mechanics/credits.md), где отчёт за период — входной контракт.
