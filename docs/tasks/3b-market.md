# ТЗ 3b. Рынок системы

Первая строка тела PR: «Задача: docs/tasks/3b-market.md».

Цель: src/core/market.ts строго по «Решениям архитектора» в docs/mechanics/stage2-core.md.

Читай: docs/mechanics/stage2-core.md (включая «Решения архитектора»), docs/DECISIONS.md (§13, §16, §17, §17a), docs/ARCHITECTURE.md, docs/PROCESS.md, src/core/enterprise.ts, src/core/energy.ts, src/core/ledger.ts, tests/layers.test.ts.

## Что сделать

1. `src/core/market.ts`: рынок системы с локальными ценами.
   - Товары задаются данными (JSON): ore, metal, parts. У товара: basePrice, adjustRateBp, floor, cap — целые.
   - Цена: одна целая текущая цена на товар. Каждый тик: спрос = сумма заявок покупки (в количестве товара), предложение = сумма заявок продажи (в количестве товара). Новая цена = старая + старая * (спрос - предложение) / max(спрос, предложение, 1) * adjustRateBp / 10000, зажатая между floor и cap. Только целочисленная арифметика, округление единое и описанное.
   - Рынок создаёт сценарий, по одному на систему. Из предприятий рынок не рождается.
   - Заявки живут один тик. Сделка по цене рынка на начало тика. Покупатели обслуживаются по возрастанию id предприятия, пока хватает предложения; продавцы так же по id.
   - Комиссии нет. Покупка у себя запрещена. Сделка = одна проводка market_pay + передача товара между складами одной функцией.
   - Экспорты: `createMarket(config)`, `stepMarket(market, enterprises, ledger, tick)`, `submitOrder(market, order)`, `Market` (тип состояния). Функции чистые и детерминированные, сигнатуры в стиле enterprise.ts и energy.ts.
2. `tests/market.test.ts`: тесты на сделку, нехватку денег, нехватку товара, нехватку места на складе, порядок обслуживания по id, пересчёт цены (в границах floor и cap), детерминизм, сумма балансов не меняется, покупка у себя отклоняется.

Не трогай: src/prototype/*, src/sim/*, src/ui/*, package.json, package-lock.json, .github/*, data/rules/*, docs/queue.md, остальные файлы. Не добавляй сущностей, не названных в ТЗ. Если описание не определяет правило, меняющее исход игры — остановись и опиши вопрос в отчёте.

## Допустимые файлы

docs/tasks/3b-market.md
src/core/market.ts
tests/market.test.ts

## Приёмка

- `npm test`: зелёный.
- `npm run build`: зелёный.
- `npm run sim -- --seed 42 --ticks 10000 --scenario prototype-market`: `stateHash` e330a76c, сумма балансов 0.
- `grep -rnE "document|window|localStorage|Date\.now|Math\.random" src/core`: пусто.
- Файлы PR: подмножество допустимых.
- Отчёт: экспорты модуля (имена и сигнатуры), результаты приёмки, «Отклонения».