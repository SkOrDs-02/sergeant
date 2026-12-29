/**
 * Status: Active
 *
 * Правки розпізнаного тренування в аркуші перевірки: дата й початок,
 * вправа з каталогу або нова, важкість кожного підходу (спека
 * `docs/work/specs/hubchat-attachments.md` § Тренування). Правки лягають
 * у `record` картки, тож переживають перезавантаження, а записувач бере
 * вже виправлене.
 */
import { useMemo } from "react";
import { formatNumberUk, type AttachmentWorkout } from "@sergeant/shared";
import { DateField } from "@shared/components/ui/DateField";
import { Select } from "@shared/components/ui/Select";
import { TimeField } from "@shared/components/ui/TimeField";
import { hubChatAttachmentsMessages as COPY } from "@shared/i18n/uk.hubChatAttachments";
import {
  attachmentExercisePool,
  needsExerciseReview,
} from "../../../lib/chatActions/fizrukActions/attachmentWorkout";
import type { AttachmentReviewEditorProps } from "./attachmentKinds";
import { ExerciseMatchField } from "./ExerciseMatchField";

type Exercise = AttachmentWorkout["exercises"][number];
type WorkoutSet = Exercise["sets"][number];

const EFFORT_OPTIONS = ["", "warmup", "6", "7", "8", "9", "10"];

function effortValue(s: WorkoutSet): string {
  if (s.setType === "warmup") return "warmup";
  return s.rpe == null ? "" : String(s.rpe);
}

/** Оцінка з екрана поза набором (7,5 чи 5) теж має бути видна в списку. */
function effortOptions(s: WorkoutSet): string[] {
  const current = effortValue(s);
  if (EFFORT_OPTIONS.includes(current)) return EFFORT_OPTIONS;
  const [none = "", warmup = "warmup", ...rpe] = EFFORT_OPTIONS;
  return [none, warmup, ...[...rpe, current].sort((a, b) => +a - +b)];
}

function effortLabel(v: string): string {
  if (v === "") return COPY.effortNone;
  if (v === "warmup") return COPY.effortWarmup;
  return COPY.rpe(Number(v));
}

function setText(s: WorkoutSet): string {
  const parts: string[] = [];
  if (s.weight != null || s.reps != null) {
    parts.push(`${formatNumberUk(s.weight ?? 0)} кг × ${s.reps ?? 0}`);
  }
  if (s.durationSec) parts.push(`${formatNumberUk(s.durationSec)} с`);
  if (s.distanceM) parts.push(`${formatNumberUk(s.distanceM)} м`);
  return parts.join(", ");
}

export function WorkoutReviewEditor({
  card,
  onChange,
}: AttachmentReviewEditorProps) {
  const record = card.record;
  const pool = useMemo(() => attachmentExercisePool(), []);
  if (record.kind !== "workout" || !record.data) return null;
  const w = record.data;

  const update = (next: AttachmentWorkout) =>
    onChange({ record: { ...record, data: next } });
  const updateExercise = (i: number, patch: Partial<Exercise>) =>
    update({
      ...w,
      exercises: w.exercises.map((e, j) => (j === i ? { ...e, ...patch } : e)),
    });
  const updateSet = (i: number, k: number, value: string) => {
    const ex = w.exercises[i];
    if (!ex) return;
    const sets = ex.sets.map((s, j) =>
      j !== k
        ? s
        : value === "warmup"
          ? { ...s, setType: "warmup" as const, rpe: null }
          : {
              ...s,
              setType: s.setType === "warmup" ? null : s.setType,
              rpe: value === "" ? null : Number(value),
            },
    );
    updateExercise(i, { sets });
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-2 min-[360px]:grid-cols-2">
        <DateField
          label={COPY.dateLabel}
          value={w.date ?? ""}
          onChange={(e) => update({ ...w, date: e.target.value || null })}
        />
        <TimeField
          label={COPY.startLabel}
          value={w.startTime ?? ""}
          onChange={(e) => update({ ...w, startTime: e.target.value || null })}
        />
      </div>
      {w.exercises.map((ex, i) => (
        <section key={i} className="space-y-2">
          <h3 className="text-style-label font-semibold text-text wrap-break-word">
            {ex.nameSource}
          </h3>
          {needsExerciseReview(ex) && (
            <p className="text-style-caption text-warning-strong dark:text-warning">
              {COPY.checkExercise}
            </p>
          )}
          <ExerciseMatchField
            nameSource={ex.nameSource}
            catalogId={ex.catalogId}
            pool={pool}
            onChange={(catalogId) =>
              updateExercise(i, { catalogId, matchConfidence: 1 })
            }
          />
          <ol className="space-y-1">
            {ex.sets.map((s, k) => (
              <li key={k} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 text-style-body text-text tabular-nums">
                  {k + 1}. {setText(s)}
                </span>
                <div className="w-52 shrink-0">
                  <Select
                    className="pl-3 pr-9"
                    aria-label={`${ex.nameSource}: ${COPY.effortLabel(k + 1)}`}
                    value={effortValue(s)}
                    onChange={(e) => updateSet(i, k, e.target.value)}
                  >
                    {effortOptions(s).map((v) => (
                      <option key={v} value={v}>
                        {effortLabel(v)}
                      </option>
                    ))}
                  </Select>
                </div>
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}
