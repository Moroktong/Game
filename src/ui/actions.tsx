/**
 * Панель действий игрока (spec ui-e2, D2).
 * Одна форма на каждое из 8 действий ядра (src/core/action.ts); действие
 * собирается из полей и уходит ТОЛЬКО через engine.act → applyAction.
 * Списки значений берутся из снимка мира (предприятия, товары, технологии,
 * активные лицензии). Клиент проверяет только целочисленность ввода
 * (подсказка под полем); смысловые гарды остаются в ядре и показываются
 * строкой «Отказ: <русское сообщение> (<литерал причины>)».
 */
import { useState } from 'preact/hooks';

import type { Action } from '../core/action';
import { refusalMessage } from './refusal';
import type { Stage2Engine, Stage2Snapshot } from './stage2Engine';

type ActionType = Action['type'];

const ACTION_TYPES: Array<{ value: ActionType; label: string }> = [
  { value: 'placeOrder', label: 'Заявка на рынок' },
  { value: 'createContract', label: 'Договор поставки' },
  { value: 'planet_sell', label: 'Продажа планете' },
  { value: 'planet_buy', label: 'Покупка у планеты' },
  { value: 'tech_buy', label: 'Покупка технологии' },
  { value: 'tech_capacity_buy', label: 'Покупка слотов ёмкости' },
  { value: 'tech_licence_sell', label: 'Продажа лицензии' },
  { value: 'tech_licence_revoke', label: 'Отзыв лицензии' },
];

interface FieldValues {
  enterprise: string;
  from: string;
  to: string;
  good: string;
  side: string;
  quantity: string;
  quantityPerPeriod: string;
  pricePerUnit: string;
  periodTicks: string;
  totalPayments: string;
  tech: string;
  slots: string;
  price: string;
  buyer: string;
  licenceId: string;
}

const INITIAL_FIELDS: FieldValues = {
  enterprise: '',
  from: '',
  to: '',
  good: '',
  side: 'buy',
  quantity: '1',
  quantityPerPeriod: '1',
  pricePerUnit: '1',
  periodTicks: '1',
  totalPayments: '',
  tech: '',
  slots: '1',
  price: '1',
  buyer: '',
  licenceId: '',
};

/** Строгое целое из текста поля; всё остальное — null. */
function parseIntStrict(text: string): number | null {
  const trimmed = text.trim();
  if (!/^-?\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isSafeInteger(value) ? value : null;
}

function pick(value: string, options: readonly string[]): string {
  if (options.includes(value)) return value;
  return options[0] ?? '';
}

interface ResultView {
  ok: boolean;
  reason: string;
}

export interface ActionsPanelProps {
  engine: Stage2Engine;
  state: Stage2Snapshot;
}

export function ActionsPanel({ engine, state }: ActionsPanelProps) {
  const [type, setType] = useState<ActionType>('placeOrder');
  const [fields, setFields] = useState<FieldValues>(INITIAL_FIELDS);
  const [clientError, setClientError] = useState<string | null>(null);
  const [result, setResult] = useState<ResultView | null>(null);

  const enterpriseIds = state.enterprises.map((enterprise) => enterprise.id);
  const goods = state.goods;
  const techs = state.techs?.techs ?? [];
  const techIds = techs.map((tech) => tech.id);

  const setField = (key: keyof FieldValues) => (value: string): void => {
    setFields((previous) => ({ ...previous, [key]: value }));
  };

  const changeType = (next: ActionType): void => {
    setType(next);
    setClientError(null);
    setResult(null);
  };

  const submit = (): void => {
    setClientError(null);
    const errors: string[] = [];
    const int = (raw: string, label: string): number => {
      const parsed = parseIntStrict(raw);
      if (parsed === null) {
        errors.push(label);
        return 0;
      }
      return parsed;
    };

    const enterprise = pick(fields.enterprise, enterpriseIds);
    const good = pick(fields.good, goods);
    const tech = pick(fields.tech, techIds);
    let action: Action | null = null;

    switch (type) {
      case 'placeOrder': {
        const quantity = int(fields.quantity, 'Количество');
        action = {
          type: 'placeOrder',
          enterpriseId: enterprise,
          good,
          side: fields.side === 'sell' ? 'sell' : 'buy',
          quantity,
        };
        break;
      }
      case 'createContract': {
        const quantityPerPeriod = int(fields.quantityPerPeriod, 'Количество за период');
        const pricePerUnit = int(fields.pricePerUnit, 'Цена за единицу');
        const periodTicks = int(fields.periodTicks, 'Период');
        const totalPaymentsRaw = fields.totalPayments.trim();
        const totalPayments =
          totalPaymentsRaw === '' ? undefined : int(totalPaymentsRaw, 'Число платежей');
        action = {
          type: 'createContract',
          from: pick(fields.from, enterpriseIds),
          to: pick(fields.to, enterpriseIds),
          good,
          quantityPerPeriod,
          pricePerUnit,
          periodTicks,
          ...(totalPayments === undefined ? {} : { totalPayments }),
        };
        break;
      }
      case 'planet_sell':
        action = {
          type: 'planet_sell',
          enterpriseId: enterprise,
          goodId: good,
          quantity: int(fields.quantity, 'Количество'),
        };
        break;
      case 'planet_buy':
        action = {
          type: 'planet_buy',
          enterpriseId: enterprise,
          goodId: good,
          quantity: int(fields.quantity, 'Количество'),
        };
        break;
      case 'tech_buy':
        action = {
          type: 'tech_buy',
          enterprise,
          tech,
        };
        break;
      case 'tech_capacity_buy':
        action = {
          type: 'tech_capacity_buy',
          enterprise,
          tech,
          slots: int(fields.slots, 'Слоты'),
        };
        break;
      case 'tech_licence_sell':
        action = {
          type: 'tech_licence_sell',
          seller: enterprise,
          buyer: pick(fields.buyer, enterpriseIds),
          tech,
          price: int(fields.price, 'Цена лицензии'),
        };
        break;
      case 'tech_licence_revoke': {
        const licences = techs.find((item) => item.id === tech)?.licences ?? [];
        const licenceIds = licences.map((licence) => String(licence.id));
        action = {
          type: 'tech_licence_revoke',
          enterprise,
          tech,
          licenceId: int(pick(fields.licenceId, licenceIds), 'Лицензия'),
        };
        break;
      }
    }

    if (errors.length > 0 || action === null) {
      setClientError(`Нужны целые числа: ${errors.join(', ')}`);
      return;
    }

    const outcome = engine.act(action);
    setResult({ ok: outcome.ok, reason: outcome.reason });
  };

  const revokeTech = pick(fields.tech, techIds);
  const revokeLicences = techs.find((item) => item.id === revokeTech)?.licences ?? [];
  const revokeIds = revokeLicences.map((licence) => String(licence.id));

  return (
    <section class="panel">
      <h2 class="panel__title">Действия</h2>
      <p class="panel__note">
        Каждое действие уходит в мир через applyAction — единственный путь изменения состояния.
      </p>
      <div class="action-form">
        <SelectField
          label="Тип действия"
          value={type}
          options={ACTION_TYPES.map((item) => ({ value: item.value, label: item.label }))}
          onChange={(value) => changeType(value as ActionType)}
          testId="action-type"
        />

        {type === 'placeOrder' && (
          <>
            <SelectField
              label="Предприятие"
              value={pick(fields.enterprise, enterpriseIds)}
              options={idOptions(enterpriseIds)}
              onChange={setField('enterprise')}
              testId="action-enterprise"
            />
            <SelectField
              label="Товар"
              value={pick(fields.good, goods)}
              options={idOptions(goods)}
              onChange={setField('good')}
              testId="action-good"
            />
            <SelectField
              label="Сторона"
              value={fields.side === 'sell' ? 'sell' : 'buy'}
              options={[
                { value: 'buy', label: 'покупка' },
                { value: 'sell', label: 'продажа' },
              ]}
              onChange={setField('side')}
              testId="action-side"
            />
            <NumberField
              label="Количество"
              value={fields.quantity}
              onInput={setField('quantity')}
              testId="action-quantity"
            />
          </>
        )}

        {type === 'createContract' && (
          <>
            <SelectField
              label="Поставщик"
              value={pick(fields.from, enterpriseIds)}
              options={idOptions(enterpriseIds)}
              onChange={setField('from')}
              testId="action-from"
            />
            <SelectField
              label="Получатель"
              value={pick(fields.to, enterpriseIds)}
              options={idOptions(enterpriseIds)}
              onChange={setField('to')}
              testId="action-to"
            />
            <SelectField
              label="Товар"
              value={pick(fields.good, goods)}
              options={idOptions(goods)}
              onChange={setField('good')}
              testId="action-good"
            />
            <NumberField
              label="Количество за период"
              value={fields.quantityPerPeriod}
              onInput={setField('quantityPerPeriod')}
              testId="action-quantity-per-period"
            />
            <NumberField
              label="Цена за единицу"
              value={fields.pricePerUnit}
              onInput={setField('pricePerUnit')}
              testId="action-price-per-unit"
              hint="копейки за единицу"
            />
            <NumberField
              label="Период, тиков"
              value={fields.periodTicks}
              onInput={setField('periodTicks')}
              testId="action-period-ticks"
            />
            <NumberField
              label="Число платежей (необязательно)"
              value={fields.totalPayments}
              onInput={setField('totalPayments')}
              testId="action-total-payments"
              optional
            />
          </>
        )}

        {(type === 'planet_sell' || type === 'planet_buy') && (
          <>
            <SelectField
              label="Предприятие"
              value={pick(fields.enterprise, enterpriseIds)}
              options={idOptions(enterpriseIds)}
              onChange={setField('enterprise')}
              testId="action-enterprise"
            />
            <SelectField
              label="Товар"
              value={pick(fields.good, goods)}
              options={idOptions(goods)}
              onChange={setField('good')}
              testId="action-good"
            />
            <NumberField
              label="Количество"
              value={fields.quantity}
              onInput={setField('quantity')}
              testId="action-quantity"
            />
          </>
        )}

        {type === 'tech_buy' && (
          <>
            <SelectField
              label="Предприятие"
              value={pick(fields.enterprise, enterpriseIds)}
              options={idOptions(enterpriseIds)}
              onChange={setField('enterprise')}
              testId="action-enterprise"
            />
            <SelectField
              label="Технология"
              value={pick(fields.tech, techIds)}
              options={idOptions(techIds)}
              onChange={setField('tech')}
              testId="action-tech"
            />
          </>
        )}

        {type === 'tech_capacity_buy' && (
          <>
            <SelectField
              label="Предприятие"
              value={pick(fields.enterprise, enterpriseIds)}
              options={idOptions(enterpriseIds)}
              onChange={setField('enterprise')}
              testId="action-enterprise"
            />
            <SelectField
              label="Технология"
              value={pick(fields.tech, techIds)}
              options={idOptions(techIds)}
              onChange={setField('tech')}
              testId="action-tech"
            />
            <NumberField
              label="Слоты"
              value={fields.slots}
              onInput={setField('slots')}
              testId="action-slots"
            />
          </>
        )}

        {type === 'tech_licence_sell' && (
          <>
            <SelectField
              label="Продавец"
              value={pick(fields.enterprise, enterpriseIds)}
              options={idOptions(enterpriseIds)}
              onChange={setField('enterprise')}
              testId="action-enterprise"
            />
            <SelectField
              label="Покупатель"
              value={pick(fields.buyer, enterpriseIds)}
              options={idOptions(enterpriseIds)}
              onChange={setField('buyer')}
              testId="action-buyer"
            />
            <SelectField
              label="Технология"
              value={pick(fields.tech, techIds)}
              options={idOptions(techIds)}
              onChange={setField('tech')}
              testId="action-tech"
            />
            <NumberField
              label="Цена лицензии (копейки)"
              value={fields.price}
              onInput={setField('price')}
              testId="action-price"
            />
          </>
        )}

        {type === 'tech_licence_revoke' && (
          <>
            <SelectField
              label="Издатель"
              value={pick(fields.enterprise, enterpriseIds)}
              options={idOptions(enterpriseIds)}
              onChange={setField('enterprise')}
              testId="action-enterprise"
            />
            <SelectField
              label="Технология"
              value={revokeTech}
              options={idOptions(techIds)}
              onChange={setField('tech')}
              testId="action-tech"
            />
            <SelectField
              label="Лицензия"
              value={pick(fields.licenceId, revokeIds)}
              options={
                revokeLicences.length === 0
                  ? [{ value: '', label: 'нет активных лицензий' }]
                  : revokeLicences.map((licence) => ({
                      value: String(licence.id),
                      label: `#${licence.id}: ${licence.issuer} → ${licence.holder}`,
                    }))
              }
              onChange={setField('licenceId')}
              testId="action-licence"
            />
          </>
        )}

        <button type="button" class="button" data-testid="action-submit" onClick={submit}>
          Выполнить
        </button>

        {clientError !== null && (
          <p class="action-result action-result--refusal" data-testid="action-error">
            {clientError}
          </p>
        )}
        {result !== null && (
          <p
            class={result.ok ? 'action-result action-result--ok' : 'action-result action-result--refusal'}
            role="status"
            data-testid="action-result"
          >
            {result.ok ? 'Принято' : `Отказ: ${refusalMessage(result.reason)} (${result.reason})`}
          </p>
        )}
      </div>
    </section>
  );
}

function idOptions(ids: readonly string[]): Array<{ value: string; label: string }> {
  if (ids.length === 0) return [{ value: '', label: '—' }];
  return ids.map((id) => ({ value: id, label: id }));
}

interface SelectFieldProps {
  label: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
  testId?: string;
}

function SelectField({ label, value, options, onChange, testId }: SelectFieldProps) {
  return (
    <label class="field">
      <span class="field__label">{label}</span>
      <select
        class="field__input"
        aria-label={label}
        data-testid={testId}
        value={value}
        onChange={(event) => onChange((event.currentTarget as HTMLSelectElement).value)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

interface NumberFieldProps {
  label: string;
  value: string;
  onInput: (value: string) => void;
  testId?: string;
  optional?: boolean;
  hint?: string;
}

function NumberField({ label, value, onInput, testId, optional, hint }: NumberFieldProps) {
  const parsed = parseIntStrict(value);
  let note = '';
  if (parsed === null) {
    if (!(optional === true && value.trim() === '')) note = 'нужно целое число';
  } else if (parsed < 1) {
    note = 'нужно ≥ 1';
  }
  return (
    <label class="field">
      <span class="field__label">{label}</span>
      <input
        class="field__input"
        type="number"
        inputMode="numeric"
        step="1"
        aria-label={label}
        data-testid={testId}
        value={value}
        onInput={(event) => onInput((event.currentTarget as HTMLInputElement).value)}
      />
      {note !== '' && <span class="field__hint">{note}</span>}
      {hint !== undefined && <span class="field__hint">{hint}</span>}
    </label>
  );
}
