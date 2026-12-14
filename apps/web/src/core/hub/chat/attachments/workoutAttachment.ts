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
import type { AttachmentCardState } from "./attachmentTypes";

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

function dayLabel(dayKey: string): string {
  const [, m, d] = dayKey.split("-");
  return `${d}.${m}`;
}

/** Текст про дубль або `null`, коли за цю дату схожого тренування немає. */
export function workoutDuplicate(record: AttachmentCardRecord): string | null {
  const w = workoutOf(record);
  if (!w) return null;
  const dup = findAttachmentWorkoutDuplicate(w);
  if (!dup) return null;
  // ADR-0078: день тренування належить годиннику пристрою.
  return COPY.duplicate(dayLabel(deviceDayKey(new Date(dup.startedAt))));
}

export async function writeWorkout(
  record: AttachmentCardRecord,
  mode: AttachmentWriteMode,
): Promise<void> {
  const w = workoutOf(record);
  if (!w) throw new Error("not a workout");
  recordAttachmentWorkout(w, mode);
}
