/**
 * Постійні нотатки людини до вправ (спека
 * `docs/work/specs/fizruk-warmup-notes-program-weeks.md`, § 2).
 *
 * Персист — SQLite-dual-write у `fizruk_exercise_notes` (міграція 192 /
 * клієнтська 014), рядок на вправу. Порожній текст прибирає рядок.
 * Чат і звіт тижня нотаток не читають.
 */
import { useCallback } from "react";
import { useSqliteTickOverlay } from "@shared/hooks/useSqliteTickOverlay";
import { triggerFizrukDualWrite } from "../lib/sqliteWriter/index";
import { extractExerciseNoteSnapshots } from "../lib/fizrukDualWriteState";
import {
  fizrukDualWriteTransition,
  useFizrukIntendedSlice,
} from "../lib/fizrukDualWriteIntent";
import { getCachedFizrukSqliteState } from "../lib/sqliteReader";
import { useFizrukSqliteReadTick } from "../lib/sqliteReadGate";

export type ExerciseNoteMap = Readonly<Record<string, string>>;

export function useExerciseNotes() {
  const sqliteCacheTick = useFizrukSqliteReadTick();
  const [notes, setNotes] = useSqliteTickOverlay<ExerciseNoteMap>(
    sqliteCacheTick,
    () => {
      const cache = getCachedFizrukSqliteState();
      return cache.refreshedAt === null
        ? undefined
        : (cache.exerciseNotes ?? {});
    },
    () => {
      const cache = getCachedFizrukSqliteState();
      return cache.refreshedAt === null ? {} : (cache.exerciseNotes ?? {});
    },
  );
  const intended = useFizrukIntendedSlice<"exerciseNotes">(sqliteCacheTick);

  const saveNote = useCallback(
    (exerciseId: string, text: string) => {
      const note = text.trim();
      if (!exerciseId || (notes[exerciseId] ?? "") === note) return;
      const next: Record<string, string> = { ...notes };
      if (note) next[exerciseId] = note;
      else delete next[exerciseId];
      setNotes(next);
      const transition = fizrukDualWriteTransition(
        "exerciseNotes",
        intended,
        extractExerciseNoteSnapshots(next),
      );
      try {
        triggerFizrukDualWrite(transition.prev, transition.next);
      } catch {
        /* trigger is fire-and-forget - never propagate */
      }
    },
    [notes, intended, setNotes],
  );

  return { notes, saveNote };
}
