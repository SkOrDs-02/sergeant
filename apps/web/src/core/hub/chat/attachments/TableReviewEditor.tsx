/**
 * Status: Active
 *
 * Аркуш перевірки таблиці тренувань (крок 5c спеки
 * `docs/work/specs/hubchat-attachments.md`): одиниця ваги файлу й одна
 * вправа на кожну назву з таблиці, спільна для всіх тренувань. Підходи
 * по одному тут не правляться: для сотень тренувань це не аркуш, а
 * таблиця, і її простіше поправити у файлі.
 */
import { useMemo } from "react";
import { FizrukData } from "@sergeant/fizruk-domain";
import { Select } from "@shared/components/ui/Select";
import { hubChatAttachmentsMessages as COPY } from "@shared/i18n/uk.hubChatAttachments";
import {
  attachmentExercisePool,
  needsExerciseReview,
} from "../../../lib/chatActions/fizrukActions/attachmentWorkout";
import { CREATE_ATTACHMENT_EXERCISE } from "../../../lib/chatActions/fizrukActions/exerciseResolve";
import type { AttachmentReviewEditorProps } from "./attachmentKinds";
import {
  TABLE_LB_FACTOR,
  rescaleTableWeights,
  setTableExercise,
  tableExerciseNames,
} from "./tableAttachment";

const CANDIDATES = 6;

function exerciseName(d: FizrukData.RawExerciseDef): string {
  return d.name?.uk || d.name?.en || d.id;
}

/** Обрана вправа, найближчі за назвою, далі весь каталог. */
function exerciseOptions(
  name: string,
  catalogId: string | null,
  pool: FizrukData.RawExerciseDef[],
): FizrukData.RawExerciseDef[] {
  const seen = new Set<string>();
  const out: FizrukData.RawExerciseDef[] = [];
  const push = (d: FizrukData.RawExerciseDef | undefined) => {
    if (!d || seen.has(d.id)) return;
    seen.add(d.id);
    out.push(d);
  };
  push(pool.find((d) => d.id === catalogId));
  FizrukData.searchExercises(name, pool).slice(0, CANDIDATES).forEach(push);
  pool.forEach(push);
  return out;
}

export default function TableReviewEditor({
  card,
  onChange,
}: AttachmentReviewEditorProps) {
  const pool = useMemo(() => attachmentExercisePool(), []);
  const record = card.record;
  if (record.kind !== "workout_table" || !record.data) return null;
  const table = record.data;
  const unit = card.options?.["weightUnit"] === "lb" ? "lb" : "kg";

  const changeUnit = (next: string) => {
    if (next === unit) return;
    const factor = next === "lb" ? TABLE_LB_FACTOR : 1 / TABLE_LB_FACTOR;
    onChange({
      record: { ...record, data: rescaleTableWeights(table, factor) },
      options: { ...card.options, weightUnit: next },
    });
  };

  return (
    <div className="space-y-4">
      <label className="block space-y-1 text-style-caption text-muted">
        <span>{COPY.weightUnitLabel}</span>
        <Select value={unit} onChange={(e) => changeUnit(e.target.value)}>
          <option value="kg">{COPY.weightKg}</option>
          <option value="lb">{COPY.weightLb}</option>
        </Select>
      </label>
      <h3 className="text-style-label font-semibold text-text">
        {COPY.tableExercisesTitle}
      </h3>
      {tableExerciseNames(table).map(({ name, exercise, uses }) => (
        <section key={name} className="space-y-1">
          <p className="text-style-label text-text wrap-break-word">
            {name}{" "}
            <span className="text-style-caption text-muted">
              {COPY.tableExerciseUses(uses)}
            </span>
          </p>
          {needsExerciseReview(exercise) && (
            <p className="text-style-caption text-warning-strong dark:text-warning">
              {COPY.checkExercise}
            </p>
          )}
          <Select
            aria-label={COPY.exerciseLabel(name)}
            value={exercise.catalogId ?? ""}
            onChange={(e) => {
              const v = e.target.value;
              onChange({
                record: {
                  ...record,
                  data: setTableExercise(table, name, v || null),
                },
              });
            }}
          >
            {exerciseOptions(name, exercise.catalogId, pool).map((d) => (
              <option key={d.id} value={d.id}>
                {exerciseName(d)}
              </option>
            ))}
            <option value="">{COPY.matchExerciseByName}</option>
            <option value={CREATE_ATTACHMENT_EXERCISE}>
              {COPY.createExercise(name)}
            </option>
          </Select>
        </section>
      ))}
    </div>
  );
}
