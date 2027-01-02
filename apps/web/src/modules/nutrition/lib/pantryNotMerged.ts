/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Пояснення, коли долита кількість не злилась з наявною позицією через
 * несумісні одиниці («кава 200 г» поверх «кава 2 уп») і лягла окремим рядком.
 */
export interface NotMergedRow {
  name?: string;
  qty?: number | null;
  unit?: string | null;
  /** Для ліній відкату (`PantryReplenishLine`). */
  itemName?: string;
  addedQty?: number | null;
}

export function pantryNotMergedMessage(items: readonly NotMergedRow[]): string {
  const first = items[0];
  if (!first) return "";
  const name = first.name ?? first.itemName ?? "";
  const qty = first.qty ?? first.addedQty ?? "";
  const what = `${name} ${qty} ${first.unit ?? ""}`.replace(/\s+/g, " ").trim();
  if (items.length === 1) {
    return `«${what}» не злилось з тим, що вже є: одиниці різні. Додав окремим рядком.`;
  }
  return `Деякі кількості (${items.length}) не злились з наявними: одиниці різні. Додав окремими рядками.`;
}

/**
 * Склеює частини зведеного тосту реченнями: «Дім: додано «кава». «кава
 * 200 г» не злилось…». Без розділювача частини зливались в одну фразу.
 */
export function joinToastSentences(
  parts: ReadonlyArray<string | null | undefined>,
): string {
  const nonEmpty = parts.map((p) => (p ?? "").trim()).filter(Boolean);
  return nonEmpty
    .map((p, i) => (i < nonEmpty.length - 1 ? p.replace(/[.!?…]+$/u, "") : p))
    .join(". ");
}
