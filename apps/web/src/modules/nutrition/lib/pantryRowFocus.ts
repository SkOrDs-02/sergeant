/**
 * Status: Active
 *
 * Фокус у списку комори, коли рядок, з якого відкрили аркуш, зник або
 * повернувся. Список і аркуш живуть у різних гілках, тож спільна адреса
 * рядка це `data-pantry-row`.
 */
interface RowItem {
  id?: string | null | undefined;
  name?: string | undefined;
}

export const pantryRowKey = (item: RowItem | null | undefined): string =>
  item?.id || item?.name || "";

const visibleRows = () =>
  Array.from(document.querySelectorAll<HTMLElement>("[data-pantry-row]"));

/** Сусід, який лишиться на екрані: наступний, інакше попередній. */
export function neighborPantryRowKey(key: string): string | null {
  const rows = visibleRows();
  const at = rows.findIndex((row) => row.dataset["pantryRow"] === key);
  if (at < 0) return null;
  return (rows[at + 1] ?? rows[at - 1])?.dataset["pantryRow"] ?? null;
}

/** Кнопка рядка; `null`, якщо його немає або сховав фільтр. */
export function pantryRowButton(key: string | null): HTMLElement | null {
  const row = visibleRows().find((el) => el.dataset["pantryRow"] === key);
  return row?.querySelector<HTMLElement>("button") ?? null;
}

/** Рядків не лишилось: поле пошуку, без нього кнопка «Продукт». */
export const pantryListFallback = (): HTMLElement | null =>
  document.querySelector<HTMLElement>("[data-pantry-search]") ??
  document.querySelector<HTMLElement>("[data-pantry-add]");
