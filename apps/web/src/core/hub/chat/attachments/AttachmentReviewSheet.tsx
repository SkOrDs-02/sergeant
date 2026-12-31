/**
 * Status: Active
 *
 * Аркуш перевірки розпізнаного запису. Показує підсумки, що не зійшлись,
 * попередження типу і далі або редактор типу (`ReviewEditor`, тренування),
 * або рядки з реєстру.
 */
import { Suspense } from "react";
import { Sheet } from "@shared/components/ui/Sheet";
import { Button } from "@shared/components/ui/Button";
import {
  formatMoneyFromKopecks,
  formatNumberUk,
  type AttachmentCheck,
} from "@sergeant/shared";
import { coreMessages } from "@shared/i18n/uk.core";
import { hubChatAttachmentsMessages as COPY } from "@shared/i18n/uk.hubChatAttachments";
import type { AttachmentKindSpec } from "./attachmentKinds";
import type {
  AttachmentCardPatch,
  AttachmentCardState,
} from "./attachmentTypes";

const CHECK_LABELS: Record<
  Exclude<AttachmentCheck["code"], "receipt_items_sum">,
  string
> = {
  exercise_tonnage: "Тоннаж вправи",
  exercise_reps: "Повтори вправи",
  exercise_sets: "Підходи вправи",
  total_tonnage: "Загальний тоннаж",
  total_reps: "Усього повторів",
  total_sets: "Усього підходів",
};

const receiptSum = (kopecks: number) =>
  formatMoneyFromKopecks(kopecks, {
    minFractionDigits: kopecks % 100 === 0 ? 0 : 2,
  });

function checkLine(c: AttachmentCheck, names: readonly string[]): string {
  if (c.code === "receipt_items_sum") {
    return `Сума чека ${receiptSum(c.expected)}, за позиціями ${receiptSum(c.actual)}`;
  }
  const where =
    c.exerciseIndex != null ? ` (${names[c.exerciseIndex] ?? ""})` : "";
  return `${CHECK_LABELS[c.code]}${where}: на екрані ${formatNumberUk(c.expected)}, з даних ${formatNumberUk(c.actual)}`;
}

interface AttachmentReviewSheetProps {
  open: boolean;
  onClose: () => void;
  card: AttachmentCardState;
  spec: AttachmentKindSpec;
  onChange: (patch: AttachmentCardPatch) => void;
}

export function AttachmentReviewSheet({
  open,
  onClose,
  card,
  spec,
  onChange,
}: AttachmentReviewSheetProps) {
  const sections = spec.review(card.record);
  const warnings = spec.warnings?.(card) ?? [];
  const Editor = spec.ReviewEditor;
  // Новий редактор звіряє суми під позиціями з урахуванням ручних правок.
  // Для давніх чернеток лишаємо підказку сервера.
  const liveReceipt =
    Editor &&
    card.record.kind === "receipt" &&
    card.record.data?.itemsComplete !== undefined;
  const failed = card.record.checks.filter(
    (c) => !c.ok && !(liveReceipt && c.code === "receipt_items_sum"),
  );
  const names = sections.map((s) => s.title);
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={COPY.reviewTitle}
      description={`${spec.title}${card.record.sourceApp ? `, ${card.record.sourceApp}` : ""}`}
      footer={
        <Button variant="outline" className="w-full" onClick={onClose}>
          {COPY.close}
        </Button>
      }
    >
      {failed.length > 0 && (
        <ul className="mb-3 rounded-panel border border-warning/30 bg-warning/10 px-3 py-2 text-style-caption text-text">
          {failed.map((c, i) => (
            <li key={`${c.code}-${i}`}>{checkLine(c, names)}</li>
          ))}
        </ul>
      )}
      {warnings.length > 0 && (
        <ul className="mb-3 rounded-panel border border-warning/30 bg-warning/10 px-3 py-2 text-style-caption text-text">
          {warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      {Editor && (
        <Suspense
          fallback={
            <p className="text-style-body text-muted" role="status">
              {coreMessages.status.loading}
            </p>
          }
        >
          <Editor card={card} onChange={onChange} />
        </Suspense>
      )}
      {!Editor &&
        sections.map((s, i) => (
          <section key={`${s.title}-${i}`} className="mb-3">
            <h3 className="text-style-label font-semibold text-text">
              {s.title}
            </h3>
            <ul className="mt-1 text-style-body text-muted">
              {s.lines.map((line, j) => (
                <li key={j} className="wrap-break-word">
                  {line}
                </li>
              ))}
            </ul>
          </section>
        ))}
    </Sheet>
  );
}
