/** @status Active */

/**
 * Фізрук, імпорт Strong: вибір одиниці колонки `Distance`
 * (FULL-20261129-FIZRUK-15). Strong не пише одиницю у файл, тож її обирає
 * людина (`StrongDistanceUnitPicker`).
 *
 * AI-CONTEXT: окремий файл каталогу, бо `uk.fizruk.ts` стоїть під
 * `max-lines: 600` (Hard Rule #18). Імпортується напряму, як
 * `uk.finykTxFilters.ts`.
 */
export const fizrukStrongDistanceMessages = {
  legend: "Одиниця дистанції у файлі тренувань",
  hint: "Strong не пише її у файл. Обери ту, що стоїть у налаштуваннях Strong, і звір приклад нижче.",
  units: { km: "км", mi: "милі", m: "метри" },
} as const;
