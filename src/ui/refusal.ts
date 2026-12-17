/**
 * Карта отказов ядра в короткие русские сообщения (spec ui-e2, D3).
 * Ключи — все литералы причин из src/core/{action,planet,tech,licence}.ts:
 * база 14 ('ok' + 13 причин), planet.* 9, tech.* 7, licence.* 13.
 * Неизвестный литерал возвращается как есть: интерфейс не прячет причину.
 */
export const REFUSAL_MESSAGES: Record<string, string> = {
  // База (src/core/action.ts, ActionReason).
  ok: 'Действие принято',
  unknown_action: 'Неизвестное действие',
  bad_action: 'Некорректное действие',
  unknown_enterprise: 'Предприятие не найдено',
  unknown_account: 'Счёт не найден',
  unknown_good: 'Товар не найден',
  bad_quantity: 'Количество должно быть целым числом больше нуля',
  bad_side: 'Сторона заявки должна быть покупкой или продажей',
  bad_contract: 'Некорректные условия договора',
  same_party: 'Поставщик и получатель должны быть разными предприятиями',
  self_trade: 'Нельзя торговать с самим собой',
  no_money: 'Недостаточно денег на счёте',
  no_goods: 'Недостаточно товара на складе',
  no_space: 'Не хватает места на складе',

  // Планета (src/core/planet.ts, PlanetReason).
  'planet.no_planet': 'В этом мире нет планеты',
  'planet.unknown_enterprise': 'Предприятие не найдено',
  'planet.unknown_good': 'Планета не торгует этим товаром',
  'planet.bad_quantity': 'Количество должно быть целым числом больше нуля',
  'planet.no_stock': 'У предприятия не хватает товара',
  'planet.zero_amount': 'Сумма сделки получилась нулевой',
  'planet.no_money': 'Недостаточно денег на счёте',
  'planet.no_room': 'Не хватает места на складе',
  'planet.post_failed': 'Проводка не прошла',

  // Технологии (src/core/tech.ts, TechReason).
  'tech.no_techs': 'В этом мире нет технологий',
  'tech.unknown_enterprise': 'Предприятие не найдено',
  'tech.unknown_tech': 'Технология не найдена',
  'tech.not_buyable': 'Технология ещё не открыта для покупки',
  'tech.already_owned': 'Технология уже принадлежит предприятию',
  'tech.insufficient_funds': 'Недостаточно денег на счёте',
  'tech.post_failed': 'Проводка не прошла',

  // Лицензии (src/core/licence.ts, LicenceReason).
  'licence.no_techs': 'В этом мире нет технологий',
  'licence.unknown_enterprise': 'Предприятие не найдено',
  'licence.unknown_tech': 'Технология не найдена',
  'licence.capacity_disabled': 'Ёмкость по этой технологии отключена',
  'licence.invalid_slots': 'Число слотов должно быть целым больше нуля',
  'licence.insufficient_funds': 'Недостаточно денег на счёте',
  'licence.seller_no_right': 'У продавца нет права выдавать лицензию',
  'licence.no_free_grant': 'Цена лицензии должна быть целой больше нуля',
  'licence.self_deal': 'Нельзя продать лицензию самому себе',
  'licence.capacity_full': 'Все слоты мощности уже заняты',
  'licence.unknown_licence': 'Лицензия не найдена',
  'licence.not_issuer': 'Отозвать лицензию может только её издатель',
  'licence.post_failed': 'Проводка не прошла',
};

/** Русское сообщение по литералу причины; неизвестный литерал — он сам. */
export function refusalMessage(reason: string): string {
  if (Object.prototype.hasOwnProperty.call(REFUSAL_MESSAGES, reason)) {
    const message = REFUSAL_MESSAGES[reason];
    if (message !== undefined) return message;
  }
  return reason;
}
