# STATE — Этап 2

## Ветки (источник правды — git)
- main: `36e8af970d10e35bcdcff047df7d92a20b46d754` (PR #34, перенос sandbox-1 → main, 2026-12-12)
- backup-pre-stage2: ветка от main (существует, не трогать)
- sandbox-2: от main; голова — docs-коммиты (CONCEPT.md канон, файлы архитектора, DECISIONS/ARCHITECTURE/PROCESS/AUTO-DECISIONS/stage2-core/ROADMAP/STATE, ТЗ 3f-bots)

## Слито (squash)
- В main (PR #34): sandbox-1 целиком — 3p, 3b, 3c, 3d, 3h, 3e, check:invariants, 3f, 3g, дежурная проверка
- 3g (#33): bench 50 предприятий, `01882a0b`, скорость 21913–26271 тиков/с (ориентир 5629)
- Дежурная проверка головы 82705b4c: КРИТ 0, ВАЖНО 5, МЕЛКО 10 (docs/review/DUTY.md, LAST.md)

## Факты ядра
- Тик этапа 2: stepEnterprise → stepContracts → stepMarket (src/core/stage2.ts)
- Единый вход действий: src/core/action.ts (applyAction: placeOrder, createContract)
- Деньги: целые в сотых долях, только проводки книги, сумма балансов 0
- Детерминизм: по seed + id + тик; в src/core нет document/window/localStorage/Date.now/Math.random
- Эталон прототипа: sim --seed 42 --ticks 10000 --scenario prototype-market → stateHash e330a76c
- Эталон stage2: bench --seed 42 --ticks 1000 --enterprises 50 → `01882a0b`
- Ворота инвариантов: `npx vitest run tests/invariants.test.ts` (входит в npm test)

## Архитектор (бриф №1, 2026-12-12)
- Канон CONCEPT.md синхронизирован; инварианты денег/слоёв/единого входа/игрок=предприятие/профессий нет — соблюдены
- Дрейф найден, исправимый: отчёт из кольцевого журнала занижает показатели (блокер кредитов), §17a и docs устарели — исправлены
- СТОП только на реализацию кредитов (до полного описания и fix-report-aggregates); остальная работа продолжается
- AUTO-DECISIONS А-1…А-5 подтверждены
- Вызов учтён в docs/ARCHITECT-NOTES.md; модель qwen4-max

## В работе
- 3f-bots: политика в данных (reserve/buyUpTo/sellAbove), заявки через единый вход, без случайности (исполнитель запущен)
- prototype-out, map, vite/vitest (+псевдоним check:invariants)
- Кредиты (credits.md): только черновик описания, не реализовывать до «утверждено»

## Долг (задачи, ROADMAP 15–24)
- fix-report-aggregates (блокер кредитов), fix-validation, fix-contract-lifecycle, invariants-stage2, perf-buffers, fuel-params, enterprise-interval, check:invariants (kind player), player→enterprise, bench простои
- Покрытие тестами границ, черновики механик — не начаты

---
*Обновлено: 2026-12-12*
