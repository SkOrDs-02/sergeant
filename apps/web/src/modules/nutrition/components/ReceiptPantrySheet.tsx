/**
 * Last validated: 2026-12-26
 * Status: Active
 *
 * «Додати з чека в комору»: аркуш підтвердження для чека Фініка (фото або
 * QR). Позиції з чекбоксами тим самим рядком, що й чеки Сільпо
 * (`ReceiptReplenishRows`), їстівне ввімкнено; у тому ж аркуші видно, які
 * пункти списку покупок збіглися. Нічого не пишеться, доки людина не
 * підтвердить: «Додати» кладе позначене в комору й закреслює збіги, з яких
 * людина не зняла галочку. Поруч стоять кількість зі списку й куплена.
 * Логіка запису спільна з інструментом чату (`lib/receiptPantry.ts`).
 */
import { useId, useMemo, useState } from "react";
import { ReceiptBasket } from "./ReceiptBasket";
import { Icon } from "@shared/components/ui/Icon";
import { Sheet } from "@shared/components/ui/Sheet";
import { Button } from "@shared/components/ui/Button";
import { ChoiceCheckbox } from "@shared/components/ui/Choice";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import { messages } from "@shared/i18n/uk";
import { useToast } from "@shared/hooks/useToast";
import { cn } from "@shared/lib/ui/cn";
import { ReceiptRows } from "./ReceiptReplenishRows";
import {
  getReceiptDraft,
  saveReceiptDraft,
  getReceiptResult,
} from "../lib/receiptPantryHistory";
import { reportReceiptPantryApplied } from "../lib/receiptPantryServerMark";
import {
  applyReceiptToPantry,
  isReceiptPantryApplied,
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
  const shoppingHeadingId = useId();
  const [draft, setDraft] = useState(() =>
    receipt
      ? getReceiptDraft(receipt.id, receipt.purchasedAt)
      : { checked: {}, full: {}, keepOpen: [] },
  );
  const { checked: checkedState, full: keepFullState } = draft;
  function update(next: typeof draft) {
    setDraft(next);
    if (receipt) saveReceiptDraft(receipt.id, receipt.purchasedAt, next);
  }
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
    const row = rows.find((r) => r.item.id === itemId);
    if (!row || row.locked) return;
    update({ ...draft, checked: { ...checkedState, [itemId]: !row.checked } });
  }

  function toggleCrossOut(shoppingItemId: string) {
    const { keepOpen } = draft;
    update({
      ...draft,
      keepOpen: keepOpen.includes(shoppingItemId)
        ? keepOpen.filter((id) => id !== shoppingItemId)
        : [...keepOpen, shoppingItemId],
    });
  }

  function toggleKeepFull(itemId: number) {
    update({
      ...draft,
      full: { ...keepFullState, [itemId]: !keepFullState[itemId] },
    });
  }

  function handleConfirm() {
    if (!receipt || busy) return;
    setBusy(true);
    try {
      const out = applyReceiptToPantry({
        receiptId: receipt.id,
        purchasedAt: receipt.purchasedAt,
        rows: checkedRows,
        crossOut: matches.filter((m) => !draft.keepOpen.includes(m.itemId)),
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

  const result = receipt
    ? getReceiptResult(receipt.id, receipt.purchasedAt)
    : null;
  if (
    receipt &&
    (receipt.pantryAppliedAt || isReceiptPantryApplied(receipt.id) || result)
  ) {
    const copy = messages.nutrition.receiptResult;
    return (
      <Sheet
        open={open}
        onClose={onClose}
        title={copy.heading}
        panelClassName="nutrition-sheet"
        zIndex={100}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 flex-1 basis-36 [overflow-wrap:anywhere] text-style-body">
            {receipt.store} · {copy.total} {receipt.items.length}
          </p>
          {result && result.added.length > 0 && <ReceiptBasket />}
        </div>
        {result ? (
          <>
            <div className="mt-3 flex items-start gap-2">
              <span className="mt-1 shrink-0">
                <Icon name="plus" size="md" aria-hidden />
              </span>
              <div className="min-w-0 [overflow-wrap:anywhere]">
                <h3 className="text-style-body font-bold">
                  {copy.added} {result.added.length}
                </h3>
                <p>{result.added.join(", ")}</p>
              </div>
            </div>
            <div className="mt-3 flex items-start gap-2">
              <span className="mt-1 shrink-0">
                <Icon name="check" size="md" aria-hidden />
              </span>
              <div className="min-w-0 [overflow-wrap:anywhere]">
                <h3 className="text-style-body font-bold">
                  {copy.crossed} {result.crossedOut.length}
                </h3>
                <p>{result.crossedOut.join(", ")}</p>
              </div>
            </div>
            {result.shoppingFailed && <p role="alert">{copy.failed}</p>}
          </>
        ) : (
          <p>{copy.unavailable}</p>
        )}
      </Sheet>
    );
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
            <SectionHeading
              as="h3"
              size="md"
              id={shoppingHeadingId}
              className="mb-1"
            >
              {COPY.shoppingHeading}
            </SectionHeading>
            <p className="mb-2 text-style-caption text-subtle">
              {COPY.shoppingHint}
            </p>
            <ul
              role="group"
              aria-labelledby={shoppingHeadingId}
              className="divide-y divide-line"
            >
              {matches.map((m) => {
                const crossed = !draft.keepOpen.includes(m.itemId);
                return (
                  <li key={m.itemId}>
                    <ChoiceCheckbox
                      checked={crossed}
                      onChange={() => toggleCrossOut(m.itemId)}
                      label={
                        <span
                          className={cn(
                            "block min-w-0 truncate text-style-body text-text",
                            crossed && "line-through decoration-subtle",
                          )}
                        >
                          {m.name}
                        </span>
                      }
                      description={
                        m.needed
                          ? COPY.shoppingQty
                              .replace("{needed}", m.needed)
                              .replace("{bought}", m.bought)
                          : undefined
                      }
                    />
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
    </Sheet>
  );
}

export default ReceiptPantrySheet;
