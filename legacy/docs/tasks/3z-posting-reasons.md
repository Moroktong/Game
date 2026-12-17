# ТЗ 3z. Причины проводок для рынка, контракта и энергии

Первая строка тела PR: «Задача: docs/tasks/3z-posting-reasons.md».

Цель: добавить причины проводок для рынка, контракта и энергии так, чтобы `npm test` остался зелёным.

Читай: `docs/PROCESS.md`, `docs/DECISIONS.md` (§13, §16), `src/core/ledger.ts`, `tests/ledger.test.ts`,
`data/rules/posting-reasons.json`.

## Что сделать

1. Посмотри, как названы существующие причины и как устроен `data/rules/posting-reasons.json`.
2. Добавь ровно три причины в том же стиле: оплата сделки на рынке, платёж по контракту, оплата
   энергии. Добавь их и в `POSTING_REASONS` в `src/core/ledger.ts`, и в
   `data/rules/posting-reasons.json`, в одном и том же порядке и формате.
3. Больше ничего не меняй. `tests/ledger.test.ts` не правь: если он падает не из-за расхождения
   списков, остановись и опиши в отчёте.

Не трогай: всё остальное, включая `docs/queue.md` и `docs/DECISIONS.md` (их правит 3a).

## Допустимые файлы

docs/tasks/3z-posting-reasons.md
src/core/ledger.ts
data/rules/posting-reasons.json

Не добавляй сущностей, не названных в ТЗ.

## Приёмка

- `npm test`: зелёный.
- `npm run build`: зелёный.
- `npm run sim -- --seed 42 --ticks 10000 --scenario prototype-market`: `stateHash` e330a76c,
  сумма балансов 0.
- Список файлов PR совпадает с допустимыми.
- PR с `data/rules/*` мержит человек: исполнитель не мержит, пишет об этом в отчёте.

## Отчёт

Точные имена трёх новых причин; результаты приёмки; расход; раздел «Отклонения».
