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
import { FizrukData } from "@sergeant/fizruk-domain";
import { formatNumberUk, type AttachmentWorkout } from "@sergeant/shared";
import { Input } from "@shared/components/ui/Input";
import { Select } from "@shared/components/ui/Select";
import { hubChatAttachmentsMessages as COPY } from "@shared/i18n/uk.hubChatAttachments";
import {
  attachmentExercisePool,
  needsExerciseReview,
} from "../../../lib/chatActions/fizrukActions/attachmentWorkout";
import { CREATE_ATTACHMENT_EXERCISE } from "../../../lib/chatActions/fizrukActions/exerciseResolve";
import type { AttachmentReviewEditorProps } from "./attachmentKinds";

type Exercise = AttachmentWorkout["exercises"][number];
type WorkoutSet = Exercise["sets"][number];

const EFFORT_OPTIONS = ["", "warmup", "6", "7", "8", "9", "10"] as const;
const CANDIDATES = 6;

function effortValue(s: WorkoutSet): string {
  if (s.setType === "warmup") return "warmup";
  return s.rpe == null ? "" : String(s.rpe);
}

function effortLabel(v: (typeof EFFORT_OPTIONS)[number]): string {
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

function exerciseName(d: FizrukData.RawExerciseDef): string {
  return d.name?.uk || d.name?.en || d.id;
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
      <div className="grid grid-cols-2 gap-2">
        <label className="block space-y-1 text-style-caption text-muted">
          <span>{COPY.dateLabel}</span>
          <Input
            type="date"
            value={w.date ?? ""}
            onChange={(e) => update({ ...w, date: e.target.value || null })}
          />
        </label>
        <label className="block space-y-1 text-style-caption text-muted">
          <span>{COPY.startLabel}</span>
          <Input
            type="time"
            value={w.startTime ?? ""}
            onChange={(e) =>
              update({ ...w, startTime: e.target.value || null })
            }
          />
        </label>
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
          <Select
            aria-label={COPY.exerciseLabel(ex.nameSource)}
            value={ex.catalogId ?? ""}
            onChange={(e) => {
              const v = e.target.value;
              updateExercise(i, {
                catalogId: v || null,
                matchConfidence: v ? 1 : 0,
              });
            }}
          >
            {exerciseOptions(ex, pool).map((d) => (
              <option key={d.id} value={d.id}>
                {exerciseName(d)}
              </option>
            ))}
            <option value="">{COPY.matchExerciseByName}</option>
            <option value={CREATE_ATTACHMENT_EXERCISE}>
              {COPY.createExercise(ex.nameSource)}
            </option>
          </Select>
          <ol className="space-y-1">
            {ex.sets.map((s, k) => (
              <li key={k} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 text-style-body text-text tabular-nums">
                  {k + 1}. {setText(s)}
                </span>
                <Select
                  className="w-36 shrink-0"
                  aria-label={`${ex.nameSource}: ${COPY.effortLabel(k + 1)}`}
                  value={effortValue(s)}
                  onChange={(e) => updateSet(i, k, e.target.value)}
                >
                  {EFFORT_OPTIONS.map((v) => (
                    <option key={v} value={v}>
                      {effortLabel(v)}
                    </option>
                  ))}
                </Select>
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}

/** Обрана вправа, найближчі за назвою, далі весь каталог. */
function exerciseOptions(
  ex: Exercise,
  pool: FizrukData.RawExerciseDef[],
): FizrukData.RawExerciseDef[] {
  const seen = new Set<string>();
  const out: FizrukData.RawExerciseDef[] = [];
  const push = (d: FizrukData.RawExerciseDef | undefined) => {
    if (!d || seen.has(d.id)) return;
    seen.add(d.id);
    out.push(d);
  };
  push(pool.find((d) => d.id === ex.catalogId));
  FizrukData.searchExercises(ex.nameSource, pool)
    .slice(0, CANDIDATES)
    .forEach(push);
  pool.forEach(push);
  return out;
}
