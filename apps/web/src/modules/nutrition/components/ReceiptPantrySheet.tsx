/**
 * Last validated: 2026-12-04
 * Status: Active
 *
 * «Додати з чека в комору»: аркуш підтвердження для чека Фініка (фото або
 * QR). Позиції з чекбоксами тим самим рядком, що й чеки Сільпо
 * (`ReceiptReplenishRows`), їстівне ввімкнено; у тому ж аркуші видно, які
 * пункти списку покупок збіглися. Нічого не пишеться, доки людина не
 * підтвердить: «Додати» кладе позначене в комору й закреслює збіги.
 * Логіка запису спільна з інструментом чату (`lib/receiptPantry.ts`).
 */
import { useId, useMemo, useState } from "react";
import { Sheet } from "@shared/components/ui/Sheet";
import { Button } from "@shared/components/ui/Button";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import { messages } from "@shared/i18n/uk";
import { useToast } from "@shared/hooks/useToast";
import { ReceiptRows } from "./ReceiptReplenishRows";
import { reportReceiptPantryApplied } from "../lib/receiptPantryServerMark";
import {
  applyReceiptToPantry,
  buildReceiptPantryRows,
  findShoppingMatches,
  type FinykReceiptLike,
} from "../lib/receiptPantry";
import { loadPantries } from "../lib/nutritionStorage";

const COPY = messages.nutrition.receiptPantry;

export interface ReceiptPantrySheetProps {
  open: boolean;
  onClose: () => void;
  receipt: FinykReceiptLike | null;
}

export function ReceiptPantrySheet({
  open,
  onClose,
  receipt,
}: ReceiptPantrySheetProps) {
  const toast = useToast();
  const headingId = useId();
  const [checkedState, setCheckedState] = useState<Record<number, boolean>>({});
  const [keepFullState, setKeepFullState] = useState<Record<number, boolean>>(
    {},
  );
  const [busy, setBusy] = useState(false);
  // Знімок комори на момент відкриття: рядки не мають стрибати від кожного
  // чужого запису, поки людина вибирає.
  const receiptId = receipt?.id ?? null;
  const pantries = useMemo(
    () => (open && receiptId != null ? loadPantries() : []),
    [open, receiptId],
  );
  const rows = useMemo(
    () =>
      receipt
        ? buildReceiptPantryRows({
            items: receipt.items,
            pantries,
            checkedState,
            keepFullState,
          })
        : [],
    [receipt, pantries, checkedState, keepFullState],
  );
  const checkedRows = rows.filter((r) => r.checked);
  const matches = useMemo(
    () => (open ? findShoppingMatches(checkedRows) : []),
    // `checkedRows` перераховується з `rows`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [open, rows],
  );

  function toggleItem(itemId: number) {
    setCheckedState((cur) => {
      const row = rows.find((r) => r.item.id === itemId);
      if (!row || row.locked) return cur;
      return { ...cur, [itemId]: !(cur[itemId] ?? row.checked) };
    });
  }

  function toggleKeepFull(itemId: number) {
    setKeepFullState((cur) => ({ ...cur, [itemId]: !cur[itemId] }));
  }

  function handleConfirm() {
    if (!receipt || busy) return;
    setBusy(true);
    try {
      const out = applyReceiptToPantry({
        receiptId: receipt.id,
        purchasedAt: receipt.purchasedAt,
        rows: checkedRows,
        crossOut: matches,
        source: "manual",
      });
      if (!out.ok) {
        toast.error(
          out.reason === "stillLoading" ? COPY.stillLoading : COPY.itemsEmpty,
          undefined,
          { label: COPY.retryCta, onClick: handleConfirm },
        );
        return;
      }
      reportReceiptPantryApplied(receipt.id);
      toast.success(
        [
          COPY.addedToast.replace("{n}", String(out.added.length)),
          out.crossedOut.length > 0
            ? COPY.crossedToast.replace("{n}", String(out.crossedOut.length))
            : "",
        ]
          .filter(Boolean)
          .join(" "),
      );
      onClose();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={COPY.sheetTitle}
      description={COPY.sheetDescription}
      panelClassName="nutrition-sheet"
      zIndex={100}
      footer={
        <div className="flex gap-2 p-4">
          <Button
            type="button"
            variant="outline"
            className="flex-1 h-12"
            onClick={onClose}
            disabled={busy}
          >
            {COPY.cancelCta}
          </Button>
          <Button
            type="button"
            variant="solid"
            className="flex-1 h-12"
            disabled={busy || checkedRows.length === 0}
            onClick={handleConfirm}
          >
            {COPY.confirmCta.replace("{n}", String(checkedRows.length))}
          </Button>
        </div>
      }
    >
      <div className="grid min-w-0 gap-5">
        <section className="min-w-0">
          <SectionHeading as="h3" size="md" id={headingId} className="mb-2">
            {COPY.itemsHeading}
          </SectionHeading>
          {rows.length === 0 ? (
            <p className="text-style-caption text-subtle">{COPY.itemsEmpty}</p>
          ) : (
            <ReceiptRows
              rows={rows}
              labelledBy={headingId}
              onToggle={toggleItem}
              onToggleKeepFull={toggleKeepFull}
            />
          )}
        </section>
        {matches.length > 0 && (
          <section className="min-w-0">
            <SectionHeading as="h3" size="md" className="mb-1">
              {COPY.shoppingHeading}
            </SectionHeading>
            <p className="mb-2 text-style-caption text-subtle">
              {COPY.shoppingHint}
            </p>
            <ul className="grid gap-1">
              {matches.map((m) => (
                <li
                  key={m.itemId}
                  className="min-w-0 truncate text-style-body text-text line-through decoration-subtle"
                >
                  {m.name}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </Sheet>
  );
}

export default ReceiptPantrySheet;
