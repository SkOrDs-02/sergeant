/**
 * Last validated: 2026-12-30
 * Status: Active
 */
import { useId, useState } from "react";
import { Button } from "@shared/components/ui/Button";
import { FIELD_LABEL, Textarea } from "@shared/components/ui/Input";
import { Sheet } from "@shared/components/ui/Sheet";
import { messages } from "@shared/i18n/uk";
import { keepFieldFocusProps } from "@shared/lib/ui/keepFieldFocus";
import { useExerciseNotes } from "../../hooks/useExerciseNotes";
import { EXERCISE_NOTE_MAX_LENGTH } from "../../lib/fizrukDualWriteState";

const t = messages.fizruk.exerciseNote;

/** Текст нотатки під назвою вправи; тап відкриває аркуш. */
export function ExerciseNoteRow({
  note,
  onEdit,
}: {
  note: string;
  onEdit: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onEdit}
      aria-label={`${t.edit}: ${note}`}
      className="focus-ring flex min-h-[44px] w-full items-center rounded-lg text-left text-style-body text-text wrap-anywhere"
    >
      {note}
    </button>
  );
}

export interface ExerciseNoteSheetProps {
  exerciseName: string;
  note: string;
  onSave: (note: string) => void;
  onClose: () => void;
}

export function ExerciseNoteSheet({
  exerciseName,
  note,
  onSave,
  onClose,
}: ExerciseNoteSheetProps) {
  // Порожній рядок може бути свідомим видаленням. Лише null означає відсутність власної правки.
  const [draft, setDraft] = useState<string | null>(null);
  // Інший сеанс уже зберіг такий самий текст. Наступні зміни знову приймаємо.
  if (draft === note) setDraft(null);
  const value = draft ?? note;
  const id = useId();
  const next = value.trim();
  const removes = note !== "" && next === "";

  return (
    <Sheet
      open
      onClose={onClose}
      title={t.title}
      panelClassName="fizruk-sheet"
      footer={
        <Button
          type="button"
          variant="solid"
          className="h-12 min-h-[44px] w-full"
          disabled={next === note}
          {...keepFieldFocusProps}
          onClick={() => {
            onSave(next);
            onClose();
          }}
        >
          {removes ? t.remove : t.save}
        </Button>
      }
    >
      <label htmlFor={id} className={`${FIELD_LABEL} mb-2 block`}>
        {exerciseName}
      </label>
      <Textarea
        id={id}
        rows={3}
        maxLength={EXERCISE_NOTE_MAX_LENGTH}
        placeholder={t.placeholder}
        value={value}
        onChange={(e) =>
          setDraft(e.target.value === note ? null : e.target.value)
        }
        aria-describedby={`${id}-hint`}
        data-autofocus
      />
      <p id={`${id}-hint`} className="mt-2 text-style-caption text-muted">
        {t.hint}
      </p>
    </Sheet>
  );
}

/** Нотатка на сторінці вправи: рядок або тиха дія «Додати нотатку». */
export function ExerciseNoteBlock({
  exerciseId,
  exerciseName,
}: {
  exerciseId: string;
  exerciseName: string;
}) {
  const { notes, saveNote } = useExerciseNotes();
  const [open, setOpen] = useState(false);
  const note = notes[exerciseId] ?? "";
  const edit = () => setOpen(true);
  return (
    <div className="mt-2">
      {note ? (
        <ExerciseNoteRow note={note} onEdit={edit} />
      ) : (
        <Button type="button" variant="text" className="-ml-2" onClick={edit}>
          {t.add}
        </Button>
      )}
      {open ? (
        <ExerciseNoteSheet
          exerciseName={exerciseName}
          note={note}
          onSave={(text) => saveNote(exerciseId, text)}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </div>
  );
}
