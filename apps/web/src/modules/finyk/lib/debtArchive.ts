/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Архів погашених боргів і дебіторок (IW3 п.2). Прапор живе в самому записі
 * як необовʼязкове поле `archivedAt` (день `YYYY-MM-DD`): старі записи без
 * нього активні, а запис їде синком і бекапом як є (`finyk_debts` /
 * `finyk_receivables` зберігають повний JSON запису).
 *
 * Архівний запис у пасиви не входить: він погашений, залишок нуль, тож
 * арифметика капіталу не міняється (перевіряє `debtArchive.test.ts`).
 */

export function isArchived(item: object): boolean {
  const at = (item as { archivedAt?: unknown }).archivedAt;
  return typeof at === "string" && at !== "";
}

export function withArchived<T extends object>(item: T, dayKey: string): T {
  return { ...item, archivedAt: dayKey };
}

export function withoutArchived<T extends object>(item: T): T {
  const { archivedAt: _drop, ...rest } = item as T & { archivedAt?: unknown };
  return rest as T;
}
