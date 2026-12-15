# ТЗ 3f. Сценарий stage2.json — цепочка ore → metal → parts

Первая строка тела PR: «Задача: docs/tasks/3f-stage2-json.md».

Цель: `data/scenarios/stage2.json` — файл данных, описывающий устойчивую производственную цепочку ore → metal → parts на ~10000 тиков для нескольких предприятий (две шахты, плавильня, завод): предприятие с производственными модулями, складами, источниками энергии; товары рынка с basePrice/adjustRateBp/floor/cap; стартовые запасы, стартовые балансы. Числа подбираются так, чтобы цены сходились, а ни одно предприятие не обанкротилось (балансы не уходят в крайность, сумма балансов 0). Данные правятся без кода.

Читай: docs/mechanics/stage2-core.md (включая «Решения архитектора», п. 2 «Сценарий stage2.json»), docs/DECISIONS.md (§13, §16, §17, §17a), docs/ARCHITECTURE.md, docs/PROCESS.md, src/core/types.ts, src/core/enterprise.ts, src/core/energy.ts, src/core/market.ts, src/core/contracts.ts, src/core/action.ts, src/core/ledger.ts, src/sim/cli.ts (loadScenario, createSimulation), data/scenarios/prototype-market.json (пример структуры и пути).

## Зависимости и порядок

- **3e (`src/core/stage2.ts`) должна быть слита.** На ветке `sandbox-1` файла `src/core/stage2.ts` ещё нет, а `createSimulation` в `src/sim/cli.ts` и `src/sim/bench.ts` различает только прототип (поле `markets`) и пустое ядро (`createWorld`). Сценарий stage2 с полем `enterprises` без правки загрузчика попадёт в пустую ветку `createWorld` и ничего не смоделирует. Распознавание stage2-сценария, сборка мира (`createStage2World`), шаг (`stepStage2`) и хеш (`stage2StateHash`) — это работа 3e, не 3f.
- Если `src/core/stage2.ts` отсутствует или `npm run sim -- --scenario stage2` запускает пустое ядро (не создаёт предприятий) — **остановиться** и записать в `docs/QUESTIONS.md` строку `3f: нет сборки stage2 из 3e`, не выдумывать обходов и не править `src/sim/*` (он не в допустимых файлах).
- Структура данных (ниже) — контракт между 3f и 3e: 3e читает эти поля, 3f их заполняет. При расхождении с кодом 3e остановиться и описать расхождение в отчёте.

## Путь файла

Загрузчик `loadScenario(name)` в `src/sim/cli.ts` и `src/sim/bench.ts` разрешает путь `data/scenarios/${name}.json`. Поэтому файл кладётся в `data/scenarios/stage2.json`, а не в `data/stage2.json`: иначе потребовалась бы правка загрузчика, что вне допустимых файлов. Строка очереди `data/stage2.json` — сокращение; канонический путь — `data/scenarios/stage2.json`.

## Что сделать

1. `data/scenarios/stage2.json`: валидный JSON UTF-8. Схема (имена полей обязательны) — **соответствует реальному коду `src/core/stage2.ts` (`Stage2Scenario`)**:

```json
{
  "id": "stage2",
  "name": "Этап 2: руда → металл → детали",
  "startEpochDay": 83966,
  "hoursPerDay": 24,
  "goods": [
    { "id": "ore", "basePrice": 1000, "adjustRateBp": 200, "floor": 500, "cap": 2000 },
    { "id": "metal", "basePrice": 2000, "adjustRateBp": 200, "floor": 1000, "cap": 4000 },
    { "id": "parts", "basePrice": 5000, "adjustRateBp": 200, "floor": 2500, "cap": 10000 }
  ],
  "accounts": [
    { "id": "acc-mine-1", "name": "Счёт шахты-1", "kind": "player", "balance": 10000000 },
    { "id": "acc-mine-2", "name": "Счёт шахты-2", "kind": "player", "balance": 10000000 },
    { "id": "acc-smelter-1", "name": "Счёт плавильни-1", "kind": "player", "balance": 10000000 },
    { "id": "acc-factory-1", "name": "Счёт завода-1", "kind": "player", "balance": 10000000 }
  ],
  "enterprises": [
    {
      "id": "mine-1",
      "accountId": "acc-mine-1",
      "stock": { "ore": 0, "parts": 2 },
      "sources": [ { "kind": "solar", "id": "sol-mine-1", "power": 2 } ],
      "modules": [
        { "kind": "production", "id": "mine-1-prod", "inputs": { "parts": 2 }, "outputs": { "ore": 10 }, "powerPerTick": 2 },
        { "kind": "storage", "id": "mine-1-store", "limits": { "ore": 60, "parts": 20 } }
      ]
    },
    { "id": "mine-2", "accountId": "acc-mine-2", "stock": { "ore": 0, "parts": 2 }, "sources": [ { "kind": "solar", "id": "sol-mine-2", "power": 2 } ], "modules": [ { "kind": "production", "id": "mine-2-prod", "inputs": { "parts": 2 }, "outputs": { "ore": 10 }, "powerPerTick": 2 }, { "kind": "storage", "id": "mine-2-store", "limits": { "ore": 60, "parts": 20 } } ] },
    { "id": "smelter-1", "accountId": "acc-smelter-1", "stock": { "ore": 20 }, "sources": [ { "kind": "solar", "id": "sol-smelter-1", "power": 3 } ], "modules": [ { "kind": "production", "id": "smelter-1-prod", "inputs": { "ore": 20 }, "outputs": { "metal": 10 }, "powerPerTick": 3 }, { "kind": "storage", "id": "smelter-1-store", "limits": { "ore": 80, "metal": 60 } } ] },
    { "id": "factory-1", "accountId": "acc-factory-1", "stock": { "metal": 10 }, "sources": [ { "kind": "solar", "id": "sol-factory-1", "power": 3 } ], "modules": [ { "kind": "production", "id": "factory-1-prod", "inputs": { "metal": 10 }, "outputs": { "parts": 4 }, "powerPerTick": 3 }, { "kind": "storage", "id": "factory-1-store", "limits": { "metal": 60, "parts": 40 } } ] }
  ]
}
```

**Важно:** Контракты (`contracts[]`) и настройки ботов (`bot`) **НЕ входят в сценарий** — реальный `createStage2World` их не читает. Контракты создаются только через действия (`applyAction` с `createContract`). Поле `market` из старой версии спеки заменено на `goods` (прямой массив `GoodConfig[]`). Поле `openingBalance` у предприятий заменено на отдельные записи в `accounts[]` с `kind: "player"` и `balance`.

2. Смысл и правила полей (по коду `src/core/stage2.ts`, `src/core/enterprise.ts`, `src/core/market.ts`, `src/core/energy.ts`):
   - `goods` — `GoodConfig[]` из `src/core/market.ts`: `id`, `basePrice`, `adjustRateBp`, `floor`, `cap` — целые, `floor ≤ basePrice ≤ cap`, `floor ≤ cap`. Товары: `ore`, `metal`, `parts`.
   - `accounts[]` — `Stage2AccountConfig[]` из `src/core/stage2.ts`: `id`, `name`, `kind` (только `'player'` для предприятий), `balance` — целое ≥ 0, сотые доли кредита. Счёт открывается эмиссией `mint → счёт` (см. `openAccount`). `id` уникален, не пересекается с `mint`/`treasury`/`market`.
   - `enterprises[]` — `Stage2EnterpriseConfig[]` из `src/core/stage2.ts` (расширяет `EnterpriseConfig` из `src/core/enterprise.ts` полем `sources`):
     - `id` — уникальный, сортируется лексикографически (детерминизм шага); `accountId` — существующий `accounts[].id`.
     - `stock` — стартовый склад, целые ≥ 0, только известные товары (из `goods`).
     - `sources` — `EnergySource[]` из `src/core/energy.ts`: `{ kind: 'solar'|'reactor', id, power }`; `id` уникален в пределах предприятия. Сумма `power` источников ≥ суммы `powerPerTick` производственных модулей предприятия.
     - `modules[]` — `ProductionModule` (`kind: 'production'`, `inputs`, `outputs`, `powerPerTick`) и `StorageModule` (`kind: 'storage'`, `limits`); `id` уникален в пределах предприятия. Входы/выходы — только известные товары; `powerPerTick` — целое ≥ 0; `limits` — целые ≥ 0.

3. Цепочка (рёбра рецепта) и баланс материалов — расчётная точка равновесия:
   - `mine-1`, `mine-2`: `parts 2 → ore 10` за тик, мощность 2, солнечные источники.
   - `smelter-1`: `ore 20 → metal 10`, мощность 3.
   - `factory-1`: `metal 10 → parts 4`, мощность 3.
   - Потоки: 2 шахты дают 20 руды → плавильня даёт 10 металла → завод даёт 4 детали → по 2 детали каждой шахте. Материальный цикл замкнут, излишков нет.
   - Стартовые запасы разрывают «курицу и яйцо» первого тика: шахты начинают с 2 деталями (один период), плавильня с 20 руды, завод с 10 металла.
   - Стартовые балансы 10 000 000 сотых (100 000.00 кр) — сотни тиков брутто-потока, запас на рассинхрон оплаты внутри тика.

4. Подбор чисел (обязательная часть задачи, решение архитектора №2):
   - Эталон выше — стартовая точка, а не гарантия. Исполнитель запускает `npm run sim -- --seed 42 --ticks 10000 --scenario stage2` (после слияния 3e), читает отчёт `reports/latest.md` и итоговые балансы/склады/цены, правит **только JSON**, пока не выполнится всё:
     - ни один `player`-счёт предприятия не упёрся в 0 (иначе `post` отклоняет платёж и контракт начинает считать пропуски);
     - ни один контракт не расторгнут (нет трёх подряд пропусков) — иначе цепочка рвётся;
     - ни один склад не переполняется на весь прогон (нет постоянного простоя `no_space`);
     - цены `ore`/`metal`/`parts` не прилипают к `floor`/`cap` надолго и не растут бесконечно;
     - сумма балансов 0, ошибок времени выполнения нет, `stateHash` воспроизводим.
   - Правила правки: менять `balance` в `accounts` (запас), `quantityPerPeriod`/`pricePerUnit` в контрактах (поток и стоимость — контракты создаются действиями, не в JSON), `limits` (место), `stock` (стартовый буфер), `basePrice`/`floor`/`cap` (границы цены); не менять состав товаров и рёбра рецепта без остановки. Предпочтение — минимальное отклонение от равновесной точки выше.
   - В отчёте задачи описать: что менялось, почему, и итоговые числа.

5. Структурная самопроверка (выполняется сразу, без 3e):
   - JSON парсится: `node -e "JSON.parse(require('fs').readFileSync('data/scenarios/stage2.json','utf8'))"`.
   - Уникальность `id` предприятий и `accountId`; уникальность `id` модулей и источников внутри предприятия; все `enterprises[].accountId` есть в `accounts[]`; все товары в `inputs`/`outputs`/`limits`/`stock`/`goods` — из `goods`; `floor ≤ basePrice ≤ cap`; все числа целые.
   - Если проверки не проходят — остановиться, не коммитить.

Не трогай: src/*, tests/*, package.json, package-lock.json, .github/*, data/scenarios/prototype-market.json, data/scenarios/base.json, docs/queue.md, остальные файлы. Правится только JSON и формулировка этого ТЗ. Если для устойчивости нужно изменить поведение ботов, порядок тика или формулы — это зона 3e, не 3f; остановиться и описать вопрос в отчёте.

## Допустимые файлы

docs/tasks/3f-stage2-json.md
data/scenarios/stage2.json

## Приёмка

- `npm test`: зелёный.
- `npm run build`: зелёный.
- Структурная самопроверка (п. 5): все проверки проходят.
- После слияния 3e: `npm run sim -- --seed 42 --ticks 10000 --scenario stage2` — прогон до конца без ошибок времени выполнения; два прогона `--seed 42` дают одинаковый `stateHash`; сумма балансов 0; ни одно предприятие не обанкротилось (итоговые балансы не 0 и в пределах ±5% от стартовых); ни один контракт не расторгнут; `rejectedPostings` не растёт после первых ~10 тиков.
- `npm run sim -- --seed 42 --ticks 10000 --scenario prototype-market`: `stateHash` `e330a76c` (сценарий стадии 2 не ломает прототип).
- `grep -rnE "document|window|localStorage|Date\.now|Math\.random" src/core`: пусто.
- Файлы PR: ровно `docs/tasks/3f-stage2-json.md` и `data/scenarios/stage2.json`.
- Отчёт: итоговые числа (товары, модули, контракты, балансы, склады), как подбирались, результаты приёмки, «Отклонения».