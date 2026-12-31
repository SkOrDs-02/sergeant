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
import { receiptComparison } from "../../../../modules/finyk/components/receiptDraftEdit";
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
    // В картці після закриття не має залишатися застаріле попередження.
    const checks = record.checks.filter((c) => c.code !== "receipt_items_sum");
    const comparison = receiptComparison(data);
    if (comparison?.differenceKopiykas != null) {
      checks.push({
        code: "receipt_items_sum",
        ok: Math.abs(comparison.differenceKopiykas) <= 1,
        expected: data.totalKopiykas,
        actual: comparison.sumKopiykas,
        exerciseIndex: null,
      });
    }
    onChange({
      record: {
        ...record,
        data,
        checks: data.itemsComplete === undefined ? record.checks : checks,
      },
    });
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
