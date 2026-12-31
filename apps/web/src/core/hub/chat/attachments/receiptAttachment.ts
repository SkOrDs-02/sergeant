/**
 * Status: Active
 *
 * Тип вкладення «чек» для картки чату: що блокує запис і сам запис у
 * Фінік (спека `docs/work/specs/hubchat-attachments.md`, PR-4). Запис
 * живе поруч із чат-інструментами Фініка, у
 * `chatActions/finykActions/attachmentReceipt.ts`.
 */
import type { AttachmentCardRecord } from "@sergeant/shared";
import { hubChatAttachmentsMessages as COPY } from "@shared/i18n/uk.hubChatAttachments";
import { recordAttachmentReceipt } from "../../../lib/chatActions/finykActions/attachmentReceipt";
import type { AttachmentCardState } from "./attachmentTypes";

/** Той самий дефолт, що скан чека у Фініку (`DEFAULT_CATEGORY`). */
export const RECEIPT_DEFAULT_CATEGORY = "other";

/** Як скан чека: чек із фото без суми не зберігається. */
export function receiptWriteBlocked(
  record: AttachmentCardRecord,
): string | null {
  if (record.kind !== "receipt" || !record.data) return null;
  const d = record.data;
  return d.source === "vision" &&
    (d.totalKnown === false || d.totalKopiykas <= 0)
    ? COPY.receiptNoTotal
    : null;
}

export async function writeReceipt(card: AttachmentCardState): Promise<string> {
  const { record } = card;
  if (record.kind !== "receipt" || !record.data) {
    throw new Error("not a receipt");
  }
  const category = card.options?.["category"] || RECEIPT_DEFAULT_CATEGORY;
  const res = await recordAttachmentReceipt(
    record.data,
    category,
    card.writeKey,
  );
  return res.alreadyExists ? COPY.receiptExists : COPY.receiptSaved;
}
