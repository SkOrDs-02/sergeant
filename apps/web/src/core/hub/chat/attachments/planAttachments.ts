/**
 * Status: Active
 *
 * Типи вкладень «план тренувань» і «раціон» для картки чату (спека
 * `docs/work/specs/hubchat-attachments.md`, PR-5). Запис живе в
 * `chatActions/fizrukActions/attachmentTrainingPlan.ts` і
 * `chatActions/nutritionAttachmentMealPlan.ts`.
 */
import type { AttachmentCardRecord } from "@sergeant/shared";
import type { AttachmentGateFeature } from "./AttachmentGatedSave";
import { hubChatAttachmentsMessages as COPY } from "@shared/i18n/uk.hubChatAttachments";
import { recordAttachmentTrainingPlan } from "../../../lib/chatActions/fizrukActions/attachmentTrainingPlan";
import { EXERCISE_MATCH_OK } from "../../../lib/chatActions/fizrukActions/attachmentWorkout";
import {
  isWeekMealPlan,
  mealPlanWouldReplace,
  recordAttachmentMealPlan,
} from "../../../lib/chatActions/nutritionAttachmentMealPlan";
import type { AttachmentCardState } from "./attachmentTypes";

export function trainingPlanWriteBlocked(
  record: AttachmentCardRecord,
): string | null {
  if (record.kind !== "training_plan" || !record.data) return null;
  return record.data.days.some((d) => d.exercises.length > 0)
    ? null
    : COPY.planEmpty;
}

export function trainingPlanWarnings(card: AttachmentCardState): string[] {
  const { record } = card;
  if (record.kind !== "training_plan" || !record.data) return [];
  const n = record.data.days
    .flatMap((d) => d.exercises)
    .filter((e) => e.matchConfidence < EXERCISE_MATCH_OK).length;
  return n > 0 ? [COPY.exercisesToCheck(n)] : [];
}

export async function writeTrainingPlan(
  card: AttachmentCardState,
): Promise<string> {
  const { record } = card;
  if (record.kind !== "training_plan" || !record.data) {
    throw new Error("not a training plan");
  }
  return COPY.trainingPlanSaved(
    recordAttachmentTrainingPlan(record.data).templates,
  );
}

export function mealPlanWriteBlocked(
  record: AttachmentCardRecord,
): string | null {
  if (record.kind !== "meal_plan" || !record.data) return null;
  return record.data.days.some((d) => d.meals.length > 0)
    ? null
    : COPY.planEmpty;
}

export function mealPlanGate(
  record: AttachmentCardRecord,
): AttachmentGateFeature | null {
  if (record.kind !== "meal_plan" || !record.data) return null;
  return isWeekMealPlan(record.data) ? "nutrition.weekPlan" : null;
}

export function mealPlanNotice(record: AttachmentCardRecord): string | null {
  if (record.kind !== "meal_plan" || !record.data) return null;
  if (!mealPlanWouldReplace(record.data)) return null;
  return isWeekMealPlan(record.data)
    ? COPY.replacesWeekPlan
    : COPY.replacesDayPlan;
}

export async function writeMealPlan(
  card: AttachmentCardState,
): Promise<string> {
  const { record } = card;
  if (record.kind !== "meal_plan" || !record.data) {
    throw new Error("not a meal plan");
  }
  const res = recordAttachmentMealPlan(record.data);
  return res.kind === "week" ? COPY.weekPlanSaved : COPY.dayPlanSaved;
}
