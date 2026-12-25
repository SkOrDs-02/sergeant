/** @status Active */

/** Валюта у формі ручної витрати: вибір, перерахунок і свій курс. */
export const finykManualFxMessages = {
  pickerLabel: "Валюта",
  currencies: {
    UAH: "Гривня, ₴",
    USD: "Долар США, $",
    EUR: "Євро, €",
    PLN: "Злотий, zł",
    GBP: "Фунт, £",
    CHF: "Франк, CHF",
    CZK: "Чеська крона, Kč",
  },
  rate: "{rate} ₴ за 1 {symbol}",
  nbu: "НБУ на {day}",
  own: "твій курс",
  loading: "Дізнаюсь курс НБУ…",
  change: "Змінити",
  changeAria: "Змінити курс",
  ownLabel: "Гривень за 1 {symbol}",
  useNbu: "Курс НБУ",
  unavailable: "Курсу НБУ зараз немає. Впиши свій.",
  signedOut: "Курс НБУ приходить після входу. Поки впиши свій.",
  rateError: "Вкажи курс, більший за 0",
  tooSmall: "У гривні це менше копійки",
  tooBig: "У гривні виходить завелика сума",
} as const;
