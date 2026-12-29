/**
 * Status: Active
 *
 * Тип вкладення «тренування» для картки чату: попередження, перевірка дубля
 * і запис у Фізрук (спека `docs/work/specs/hubchat-attachments.md`
 * § Тренування, PR-3). Сам запис живе поруч із `log_workout` у
 * `chatActions/fizrukActions/attachmentWorkout.ts`.
 */
import {
  deviceDayKey,
  type AttachmentCardRecord,
  type AttachmentRecord,
  type AttachmentWorkout,
} from "@sergeant/shared";
import { hubChatAttachmentsMessages as COPY } from "@shared/i18n/uk.hubChatAttachments";
import { withExerciseAliases } from "../../../lib/chatActions/fizrukActions/attachmentExerciseAliases";
import {
  attachmentExercisePool,
  findAttachmentWorkoutDuplicate,
  needsExerciseReview,
  recordAttachmentWorkout,
  type AttachmentWriteMode,
} from "../../../lib/chatActions/fizrukActions/attachmentWorkout";
import type {
  AttachmentCardState,
  AttachmentDuplicateNotice,
} from "./attachmentTypes";

function workoutOf(record: AttachmentCardRecord): AttachmentWorkout | null {
  return record.kind === "workout" ? record.data : null;
}

/** Вправи з памʼяті зіставлень людини замість здогаду моделі. */
export function withWorkoutAliases(record: AttachmentRecord): AttachmentRecord {
  if (record.kind !== "workout" || !record.data) return record;
  const ids = new Set(attachmentExercisePool().map((d) => d.id));
  const data = withExerciseAliases(record.data, ids);
  return data === record.data ? record : { ...record, data };
}

/** Попередження, що блокують «Записати», поки аркуш не відкрито. */
export function workoutWarnings(card: AttachmentCardState): string[] {
  const w = workoutOf(card.record);
  if (!w) return [];
  const out: string[] = [];
  const toCheck = w.exercises.filter(needsExerciseReview).length;
  if (toCheck > 0) out.push(COPY.exercisesToCheck(toCheck));
  if (card.effortUnread) out.push(COPY.effortUnread);
  return out;
}

/** День тренування за годинником пристрою (ADR-0078); чужий рік видно. */
function dayLabel(startedAt: string): string {
  const [y, m, d] = deviceDayKey(new Date(startedAt)).split("-");
  const thisYear = deviceDayKey(Date.now()).slice(0, 4);
  return y === thisYear ? `${d}.${m}` : `${d}.${m}.${y}`;
}

/** Схоже чи те саме тренування у Фізруку або `null`, коли його немає. */
export function workoutDuplicate(
  record: AttachmentCardRecord,
): AttachmentDuplicateNotice | null {
  const w = workoutOf(record);
  const dup = w && findAttachmentWorkoutDuplicate(w);
  if (!dup) return null;
  const day = dayLabel(dup.startedAt);
  let text = COPY.duplicate(day);
  if (dup.otherDay) text = COPY.duplicateOtherDay(day);
  else if (dup.logged) text = COPY.duplicateLogged(day);
  else if (dup.missing === 0) text = COPY.duplicateOtherSets(day);
  return {
    text,
    logged: dup.logged,
    canMerge: !dup.otherDay && dup.missing > 0,
  };
}

export async function writeWorkout(
  record: AttachmentCardRecord,
  mode: AttachmentWriteMode,
): Promise<void> {
  const w = workoutOf(record);
  if (!w) throw new Error("not a workout");
  recordAttachmentWorkout(w, mode);
}
