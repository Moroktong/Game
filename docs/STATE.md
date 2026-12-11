# Состояние проекта (факты из git)

**Этап:** 2 (ядро: предприятия, энергия, рынок, контракты)
**Main tip:** 10dc4d1 (2026-12-11), CI зелёный
**Ориентиры этапа 1 (prototype-market, seed 42, 10000 тиков):**
- stateHash: e330a76c
- Проводок: 11505
- Отклонено: 36004
- Выпущено: 260000000 (в сотых кр)
- Баланс: 0
- Скорость на Actions: медиана 605914 тиков/с

**Сделано в ядре этапа 2 (в main):**
- enterprise.ts: предприятие, модули производства/склада, stepEnterprise
- energy.ts: реактор (топливо), солнечный, drawPower, grantPower
- ledger.ts: причины market_pay, contract_pay, energy_pay добавлены
- data/rules/posting-reasons.json: те же 3 причины добавлены

**Открытые ветки на GitHub:**
- backup-pre-stage2 (тег и ветка от main, 10dc4d1)
- sandbox-1 (f2741a7, от main, отличается от main)
- task-3b-market (пустая)
- task-3c-contracts (пустая)
- task-3d-enterprise-report (пустая)
- task-workflows-sandbox
- lockfile-regen-1

**Активные ТЗ (план):**
- 3p: layers.test.ts — проверка слоёв по каталогу, негативная проверка
- 3b: src/core/market.ts — рынок системы
- 3c: src/core/contracts.ts — контракты поставки
- 3d: src/core/report.ts — отчёт предприятия
- 3h: src/core/action.ts — единый вход действий
- 3e: stage2.json + подключение в мир + порядок тика
- check:invariants
- 3f: боты
- 3g: бенчмарк 50 предприятий

**Блокеры:** нет

**Открытые вопросы:** нет (все ответы в «Решениях архитектора»)