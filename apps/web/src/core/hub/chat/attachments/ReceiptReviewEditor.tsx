/**
 * Status: Active
 *
 * Аркуш перевірки чека з чату: той самий `ReceiptReviewForm`, що скан чека
 * у Фініку (магазин, дата, сума, позиції, категорія). Правки лягають у
 * `record` картки, категорія в `options.category`. Вантажиться ліниво, щоб
 * код форми Фініка не їхав у чат, поки чек не відкрили.
 */
import type { SetStateAction } from "react";
import type { ReceiptDraft } from "@sergeant/api-client";
import { ReceiptReviewForm } from "../../../../modules/finyk/components/receiptScan/ReceiptReviewForm";
import { warmFinykCache } from "../../../lib/chatActions/finykActions/warmCache";
import { RECEIPT_DEFAULT_CATEGORY } from "./receiptAttachment";
import type { AttachmentReviewEditorProps } from "./attachmentKinds";

export default function ReceiptReviewEditor({
  card,
  onChange,
}: AttachmentReviewEditorProps) {
  const { record } = card;
  if (record.kind !== "receipt" || !record.data) return null;
  const draft = record.data;
  const setDraft = (next: SetStateAction<ReceiptDraft>) => {
    const data = typeof next === "function" ? next(draft) : next;
    onChange({ record: { ...record, data } });
  };
  return (
    <ReceiptReviewForm
      draft={draft}
      setDraft={setDraft}
      category={card.options?.["category"] || RECEIPT_DEFAULT_CATEGORY}
      setCategory={(category) =>
        onChange({ options: { ...card.options, category } })
      }
      customCategories={warmFinykCache()?.customCategories ?? []}
    />
  );
}
