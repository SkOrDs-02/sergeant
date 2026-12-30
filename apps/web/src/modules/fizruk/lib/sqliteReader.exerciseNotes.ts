/**
 * Рядки `fizruk_exercise_notes` → мапа «id вправи → нотатка» (міграція 192 /
 * клієнтська 014, спека `fizruk-warmup-notes-program-weeks.md`, § 2).
 */

export interface ExerciseNoteRow {
  id: string;
  note: string | null;
  [key: string]: unknown;
}

export const EXERCISE_NOTES_SELECT_SQL = `SELECT id, note
         FROM fizruk_exercise_notes
        WHERE user_id = ? AND deleted_at IS NULL`;

export function rowsToExerciseNotes(
  rows: readonly ExerciseNoteRow[],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const row of rows) {
    if (row.id && row.note) out[row.id] = row.note;
  }
  return out;
}
