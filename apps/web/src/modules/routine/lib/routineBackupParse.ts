/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Чиста фаза «validate all» імпорту резервної копії Рутини. Винесено з
 * `routineStorage.ts` (Hard Rule #18, ≤600 рядків): нічого не читає зі сховища
 * й не пише.
 */
import {
  isValidDateKey,
  normalizeRoutineState,
  type RoutineState,
} from "@sergeant/routine-domain";

/** Елемент списку Рутини має бути обʼєктом з непорожнім рядковим `id`. */
function hasStringId(v: unknown): boolean {
  return (
    v !== null &&
    typeof v === "object" &&
    typeof (v as { id?: unknown }).id === "string" &&
    (v as { id: string }).id !== ""
  );
}

/**
 * Чиста фаза «validate all» імпорту (аудит 2026-10-01, data-34): нічого не
 * читає зі сховища й не пише, повертає нормалізований стан із файлу.
 *
 * Звичка, категорія чи тег без `id` (зокрема `null`) не потрапляє в стан:
 * `normalizeHabit(null)` повертає `null`, а `ensureHabitOrder` далі кидав
 * сирий `TypeError`, уже ПІСЛЯ того як Hub записав Фінік.
 */
export function parseRoutineBackupPayload(parsed: unknown): RoutineState {
  const data = (parsed as { data?: unknown } | null | undefined)?.data;
  if (
    !parsed ||
    typeof parsed !== "object" ||
    (parsed as { kind?: unknown }).kind !== "hub-routine-backup" ||
    !data ||
    typeof data !== "object" ||
    Array.isArray(data)
  ) {
    throw new Error("Некоректний файл резервної копії Рутини.");
  }
  const d = data as Record<string, unknown>;
  for (const [field, label] of [
    ["habits", "звичку"],
    ["categories", "категорію"],
    ["tags", "тег"],
  ] as const) {
    const list = d[field];
    if (list === undefined) continue;
    if (!Array.isArray(list)) {
      throw new Error(
        `Пошкоджений файл: розділ Рутини містить ${label} поза списком. Експортуй копію ще раз.`,
      );
    }
    if (!list.every(hasStringId)) {
      throw new Error(
        `Пошкоджений файл: розділ Рутини містить ${label} без ідентифікатора. Експортуй копію ще раз.`,
      );
    }
  }
  const completions = d["completions"];
  if (
    completions !== undefined &&
    (!completions ||
      typeof completions !== "object" ||
      Array.isArray(completions) ||
      !Object.values(completions).every(
        (dates: unknown) => Array.isArray(dates) && dates.every(isValidDateKey),
      ))
  ) {
    throw new Error(
      "Пошкоджений файл: розділ Рутини містить некоректний журнал відміток. Експортуй копію ще раз.",
    );
  }
  const notes = d["completionNotes"];
  if (
    notes != null &&
    (typeof notes !== "object" ||
      Array.isArray(notes) ||
      !Object.values(notes).every((v) => typeof v === "string"))
  ) {
    throw new Error(
      "Пошкоджений файл: розділ Рутини містить нотатку не рядком. Експортуй копію ще раз.",
    );
  }
  return normalizeRoutineState(d);
}

/** Фаза «validate all» Hub-імпорту: кидає на битому файлі, нічого не пишучи. */
export function validateRoutineBackupPayload(parsed: unknown): void {
  parseRoutineBackupPayload(parsed);
}
