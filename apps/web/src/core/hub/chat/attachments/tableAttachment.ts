/**
 * Status: Active
 *
 * Картка таблиці тренувань (крок 5c спеки
 * `docs/work/specs/hubchat-attachments.md`): відповідь
 * `POST /api/chat/attachments/table` → чернетка Strong-адаптера → один
 * запис `workout_table` з усіма тренуваннями файлу. Вправи зіставляються
 * тим самим `matchStrongExerciseName`, що в імпорті Strong, а памʼять
 * назв людини важить більше за здогад.
 */
import {
  ATTACHMENT_TABLE_MAX_WORKOUTS,
  deviceDayKey,
  type AttachmentCardRecord,
  type AttachmentTableRecord,
  type AttachmentTableResponse,
  type AttachmentWorkout,
  type AttachmentWorkoutTable,
} from "@sergeant/shared";
import { hubChatAttachmentsMessages as COPY } from "@shared/i18n/uk.hubChatAttachments";
import {
  matchStrongExerciseName,
  type StrongImportWorkout,
} from "../../../../modules/fizruk/lib/strongImport";
import { tableToStrongDraft } from "../../../../modules/fizruk/lib/strongTableRows";
import { withExerciseAliases } from "../../../lib/chatActions/fizrukActions/attachmentExerciseAliases";
import {
  EXERCISE_MATCH_OK,
  attachmentExercisePool,
  needsExerciseReview,
} from "../../../lib/chatActions/fizrukActions/attachmentWorkout";
import {
  countTableDuplicates,
  recordAttachmentWorkoutTable,
} from "../../../lib/chatActions/fizrukActions/attachmentWorkoutTable";
import { AttachmentPrepError } from "./attachmentFiles";
import type { AttachmentCardState } from "./attachmentTypes";

type Exercise = AttachmentWorkout["exercises"][number];

const LB_TO_KG = 0.45359237;
const pad = (n: number) => String(n).padStart(2, "0");

export function tableOf(
  record: AttachmentCardRecord,
): AttachmentWorkoutTable | null {
  return record.kind === "workout_table" ? record.data : null;
}

function rpeOf(v: number | null): number | null {
  return v != null && v >= 1 && v <= 10 ? v : null;
}

function toAttachmentWorkout(
  w: StrongImportWorkout,
  match: (name: string) => Pick<Exercise, "catalogId" | "matchConfidence">,
): AttachmentWorkout {
  const start = new Date(w.startedAt);
  const durationSec = Math.round(
    (new Date(w.endedAt).getTime() - start.getTime()) / 1000,
  );
  return {
    date: deviceDayKey(start),
    // eslint-disable-next-line sergeant-design/prefer-kyiv-time -- ADR-0078: день і час тренування належать пристрою
    startTime: `${pad(start.getHours())}:${pad(start.getMinutes())}`,
    durationSec: durationSec > 0 && durationSec <= 86_400 ? durationSec : null,
    exercises: w.items.map((item) => ({
      nameSource: item.strongName.slice(0, 200),
      ...match(item.strongName),
      sets: item.sets.map((s) => ({
        weight: s.weightKg > 0 ? s.weightKg : null,
        reps: s.reps > 0 ? s.reps : null,
        durationSec: s.seconds > 0 ? Math.round(s.seconds) : null,
        distanceM: s.distanceM > 0 ? s.distanceM : null,
        setType: s.setType ?? null,
        rpe: rpeOf(s.rpe),
        file: null,
      })),
      shownTotals: null,
    })),
    shownTotals: null,
  };
}

/**
 * Запис картки з відповіді сервера. Кидає `AttachmentPrepError`, коли
 * підходів немає або тренувань більше, ніж влазить в історію чату.
 */
export function buildTableRecord(
  table: AttachmentTableResponse,
  fileIndex: number,
): AttachmentTableRecord {
  const { draft, skippedRows } = tableToStrongDraft(table);
  if (draft.workouts.length === 0) {
    throw new AttachmentPrepError(COPY.tableEmpty);
  }
  if (draft.workouts.length > ATTACHMENT_TABLE_MAX_WORKOUTS) {
    throw new AttachmentPrepError(
      COPY.tableTooManyWorkouts(draft.workouts.length),
    );
  }
  const pool = attachmentExercisePool();
  const ids = new Set(pool.map((d) => d.id));
  const matches = new Map<
    string,
    Pick<Exercise, "catalogId" | "matchConfidence">
  >();
  const match = (name: string) => {
    const hit = matches.get(name);
    if (hit) return hit;
    const m = matchStrongExerciseName(name, pool);
    // Непевний збіг (кілька схожих) лишається порожнім: аркуш попросить
    // обрати, а без вибору буде створено власну вправу.
    const out = m.autoExerciseId
      ? { catalogId: m.autoExerciseId, matchConfidence: m.confidence }
      : {
          catalogId: m.candidates[0]?.id ?? null,
          matchConfidence: Math.min(m.confidence, EXERCISE_MATCH_OK / 2),
        };
    matches.set(name, out);
    return out;
  };
  const workouts = draft.workouts.map((w) =>
    withExerciseAliases(toAttachmentWorkout(w, match), ids),
  );
  return {
    id: `t${fileIndex}`,
    kind: "workout_table",
    sourceApp: table.source === "strong" ? "Strong" : null,
    files: [fileIndex],
    confidence: 1,
    status: "ok",
    checks: [],
    data: { workouts, skippedRows },
  };
}

/** Унікальні назви вправ таблиці в порядку першої появи. */
export function tableExerciseNames(table: AttachmentWorkoutTable): Array<{
  name: string;
  exercise: Exercise;
  uses: number;
}> {
  const byName = new Map<string, { exercise: Exercise; uses: number }>();
  for (const w of table.workouts) {
    for (const e of w.exercises) {
      const slot = byName.get(e.nameSource);
      if (slot) slot.uses += 1;
      else byName.set(e.nameSource, { exercise: e, uses: 1 });
    }
  }
  return [...byName].map(([name, v]) => ({ name, ...v }));
}

/** Ту саму назву вправи змінює в усіх тренуваннях таблиці. */
export function setTableExercise(
  table: AttachmentWorkoutTable,
  name: string,
  catalogId: string | null,
): AttachmentWorkoutTable {
  return {
    ...table,
    workouts: table.workouts.map((w) => ({
      ...w,
      exercises: w.exercises.map((e) =>
        e.nameSource === name
          ? { ...e, catalogId, matchConfidence: catalogId ? 1 : 0 }
          : e,
      ),
    })),
  };
}

function mapTableWeights(
  table: AttachmentWorkoutTable,
  toWeight: (weight: number) => number,
): AttachmentWorkoutTable {
  return {
    ...table,
    workouts: table.workouts.map((w) => ({
      ...w,
      exercises: w.exercises.map((e) => ({
        ...e,
        sets: e.sets.map((s) =>
          s.weight == null ? s : { ...s, weight: toWeight(s.weight) },
        ),
      })),
    })),
  };
}

/** Зміна одиниці в чернетці зі збереженням точності до запису. */
export function rescaleTableWeights(
  table: AttachmentWorkoutTable,
  factor: number,
): AttachmentWorkoutTable {
  return mapTableWeights(table, (weight) => weight * factor);
}

export const TABLE_LB_FACTOR = LB_TO_KG;

function setCount(t: AttachmentWorkoutTable): number {
  return t.workouts.reduce(
    (n, w) => n + w.exercises.reduce((k, e) => k + e.sets.length, 0),
    0,
  );
}

export function tableSummary(record: AttachmentCardRecord): string {
  const t = tableOf(record);
  return t ? COPY.tableSummary(t.workouts.length, setCount(t)) : "";
}

export function tableWarnings(card: AttachmentCardState): string[] {
  const t = tableOf(card.record);
  if (!t) return [];
  const toCheck = tableExerciseNames(t).filter((x) =>
    needsExerciseReview(x.exercise),
  ).length;
  return toCheck > 0 ? [COPY.exercisesToCheck(toCheck)] : [];
}

export function tableNotice(record: AttachmentCardRecord): string | null {
  const t = tableOf(record);
  if (!t) return null;
  const n = countTableDuplicates(t);
  const parts = [
    n > 0 ? COPY.tableDuplicates(n) : "",
    t.skippedRows > 0 ? COPY.tableSkippedRows(t.skippedRows) : "",
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" ") : null;
}

export async function writeWorkoutTable(
  card: AttachmentCardState,
): Promise<string> {
  const t = tableOf(card.record);
  if (!t) throw new Error("not a workout table");
  const weightsForWrite = mapTableWeights(
    t,
    (weight) => Math.round(weight * 100) / 100,
  );
  const r = recordAttachmentWorkoutTable(weightsForWrite);
  return COPY.tableSaved(r.written, r.duplicates);
}
