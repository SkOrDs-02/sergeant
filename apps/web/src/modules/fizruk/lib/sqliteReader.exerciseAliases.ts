/**
 * Рядки `fizruk_exercise_aliases` → памʼять зіставлень назв вправ (міграція
 * 185 / клієнтська 013, спека `hubchat-attachments.md`, PR-3). Ключ —
 * нормалізована назва зі скріна, значення — id вправи, яку людина
 * підтвердила записом.
 */

export interface ExerciseAliasRow {
  id: string;
  exercise_id: string | null;
  [key: string]: unknown;
}

export const EXERCISE_ALIASES_SELECT_SQL = `SELECT id, exercise_id
         FROM fizruk_exercise_aliases
        WHERE user_id = ? AND deleted_at IS NULL`;

export function rowsToExerciseAliases(
  rows: readonly ExerciseAliasRow[],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const row of rows) {
    if (row.id && row.exercise_id) out[row.id] = row.exercise_id;
  }
  return out;
}
