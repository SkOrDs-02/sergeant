/**
 * Status: Active
 *
 * Тип вкладення «їжа» для картки чату: що блокує запис, попередження і
 * запис у журнал Харчування (спека `docs/work/specs/hubchat-attachments.md`,
 * PR-4). Запис живе в `chatActions/nutritionAttachmentMeal.ts`.
 */
import type { AttachmentCardRecord } from "@sergeant/shared";
import { labelForMealType } from "@sergeant/nutrition-domain";
import { hubChatAttachmentsMessages as COPY } from "@shared/i18n/uk.hubChatAttachments";
import {
  attachmentMealRows,
  recordAttachmentMeal,
} from "../../../lib/chatActions/nutritionAttachmentMeal";
import type { AttachmentCardState } from "./attachmentTypes";

/** Поріг непевної позиції, як у списку позицій фото Харчування. */
const LOW_CONFIDENCE = 0.5;

export function mealWriteBlocked(record: AttachmentCardRecord): string | null {
  if (record.kind !== "meal" || !record.data) return null;
  if (!record.data.isFood) return COPY.notFood;
  return attachmentMealRows(record.data, undefined) ? null : COPY.mealEmpty;
}

export function mealWarnings(card: AttachmentCardState): string[] {
  const { record } = card;
  if (record.kind !== "meal" || !record.data?.isFood) return [];
  const n = record.data.items.filter(
    (i) => i.confidence < LOW_CONFIDENCE,
  ).length;
  return n > 0 ? [COPY.itemsToCheck(n)] : [];
}

export async function writeMeal(card: AttachmentCardState): Promise<string> {
  const { record } = card;
  if (record.kind !== "meal" || !record.data) throw new Error("not a meal");
  const mealType = card.options?.["mealType"];
  const res = recordAttachmentMeal(record.data, mealType);
  const type = res.mealType;
  return COPY.mealSaved(
    `${labelForMealType(type).toLowerCase()}, ${res.title}`,
  );
}
