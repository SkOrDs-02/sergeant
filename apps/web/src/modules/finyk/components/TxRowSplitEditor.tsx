/**
 * Last validated: 2026-07-20
 * Status: Active
 *
 * Split editor body for TxRow's modal Sheet. Extracted for Hard Rule #18
 * max-lines; keeping the body separate lets the row stay virtualized.
 */
import type { Dispatch, KeyboardEvent, SetStateAction } from "react";
import { formatMoney } from "@sergeant/shared";
import type { TxSplit } from "@sergeant/finyk-domain/domain/types";
import { cn } from "@shared/lib/ui/cn";
import { MAX_AMOUNT_HRYVNIA } from "@shared/lib/format/amount";
import { useDecimalDraft } from "@shared/hooks/useDecimalDraft";
import { Button } from "@shared/components/ui/Button";
import { Icon } from "@shared/components/ui/Icon";
import { Input } from "@shared/components/ui/Input";
import { SPLIT_INPUT_CLASS, stripLeadingEmoji } from "./txRowHelpers";
import { maskAmount, useBalanceHidden } from "../lib/balanceVisibility";

interface SplitCategoryOption {
  id: string;
  label: string;
}

/**
 * Сума однієї частки. Окремий компонент, бо поля живуть у `.map()`, а
 * `useDecimalDraft` — хук: по одному виклику на рядок, не цикл усередині
 * батька.
 *
 * Поле було `type="number"`, тож «250,50» приходило сюди порожнім рядком і
 * частка мовчки ставала 0 — при тому, що сума часток звіряється із загальною сумою
 * транзакції, і розбіжність виглядала б як помилка користувача.
 */
function SplitAmountInput({
  amount,
  onCommit,
}: {
  amount: number;
  onCommit: (amount: number) => void;
}) {
  const draft = useDecimalDraft(
    amount || "",
    MAX_AMOUNT_HRYVNIA,
    (next) => onCommit(next ?? 0),
    { group: true },
  );
  return (
    <span className="w-24 shrink-0">
      <Input
        size="sm"
        type="text"
        inputMode="decimal"
        value={draft.value}
        onChange={draft.onChange}
        className="bg-panel px-2 text-right"
        placeholder="₴"
        aria-label="Сума частки"
      />
    </span>
  );
}

interface TxRowSplitEditorProps {
  totalAmt: number;
  draftSplits: TxSplit[];
  setDraftSplits: Dispatch<SetStateAction<TxSplit[]>>;
  splitCategoryPicker: number | null;
  setSplitCategoryPicker: Dispatch<SetStateAction<number | null>>;
  splitCategoryOptions: readonly SplitCategoryOption[];
  remaining: number;
  existingSplitsCount: number;
  onSave: () => void;
  onDelete: () => void;
  onClose: () => void;
}

export function TxRowSplitEditor({
  totalAmt,
  draftSplits,
  setDraftSplits,
  splitCategoryPicker,
  setSplitCategoryPicker,
  splitCategoryOptions,
  remaining,
  existingSplitsCount,
  onSave,
  onDelete,
  onClose,
}: TxRowSplitEditorProps) {
  // Суми в режимі «Приховувати суми» маскуються й тут (IW3 п.8).
  const hidden = useBalanceHidden();
  // Escape закриває лише відкритий список, а не весь аркуш, чия пастка
  // фокуса слухає `document`.
  const closePickerOnEscape = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || splitCategoryPicker === null) return;
    e.stopPropagation();
    setSplitCategoryPicker(null);
  };
  return (
    <div className="pb-3 px-2 space-y-2">
      <div className="text-style-caption text-subtle">
        Розподіл ·{" "}
        {maskAmount(formatMoney(totalAmt, { minFractionDigits: 2 }), hidden)}{" "}
        всього
      </div>
      {draftSplits.map((sp, i) => (
        <div key={i} className="relative flex items-center gap-2">
          <button
            type="button"
            aria-haspopup="listbox"
            aria-expanded={splitCategoryPicker === i}
            onKeyDown={closePickerOnEscape}
            onClick={() =>
              setSplitCategoryPicker((current) => (current === i ? null : i))
            }
            className={cn(
              SPLIT_INPUT_CLASS,
              "flex items-center gap-2 text-left",
            )}
          >
            <span className="truncate">
              {stripLeadingEmoji(
                splitCategoryOptions.find((c) => c.id === sp.categoryId)
                  ?.label ?? sp.categoryId,
              )}
            </span>
          </button>
          {splitCategoryPicker === i && (
            <div
              role="listbox"
              aria-label="Категорія частини розподілу"
              className="absolute left-0 right-28 top-10 z-20 max-h-56 overflow-y-auto rounded-panel border border-line bg-panel p-1.5 shadow-lg"
            >
              {splitCategoryOptions.map((category) => (
                <button
                  key={category.id}
                  type="button"
                  role="option"
                  aria-selected={category.id === sp.categoryId}
                  onKeyDown={closePickerOnEscape}
                  onClick={() => {
                    setDraftSplits((prev) =>
                      prev.map((part, index) =>
                        index === i
                          ? { ...part, categoryId: category.id }
                          : part,
                      ),
                    );
                    setSplitCategoryPicker(null);
                  }}
                  className={cn(
                    "flex min-h-[44px] w-full items-center gap-2 rounded-lg px-2 text-left text-style-caption",
                    category.id === sp.categoryId
                      ? "bg-line/40 text-text"
                      : "text-text hover:bg-line/40",
                  )}
                >
                  {stripLeadingEmoji(category.label)}
                </button>
              ))}
            </div>
          )}
          <SplitAmountInput
            amount={sp.amount}
            onCommit={(amount) =>
              setDraftSplits((prev) =>
                prev.map((p, j) => (j === i ? { ...p, amount } : p)),
              )
            }
          />
          {draftSplits.length > 2 && (
            <button
              type="button"
              aria-label="Видалити частину розподілу"
              onClick={() =>
                setDraftSplits((prev) => prev.filter((_, j) => j !== i))
              }
              className="text-danger-strong dark:text-danger hover:text-danger shrink-0"
            >
              <Icon name="trash" size="sm" aria-hidden />
            </button>
          )}
        </div>
      ))}
      <div
        className={cn(
          "text-style-caption px-1 tabular-nums",
          Math.abs(remaining) < 0.01
            ? "text-success-strong dark:text-success"
            : "text-warning-strong dark:text-warning",
        )}
      >
        {Math.abs(remaining) < 0.01 ? (
          <span className="inline-flex items-center gap-1">
            Суми збігаються
          </span>
        ) : (
          `Залишок: ${maskAmount(formatMoney(remaining, { minFractionDigits: 2 }), hidden)}`
        )}
      </div>
      <button
        onClick={() =>
          setDraftSplits((prev) => [
            ...prev,
            {
              categoryId: "other",
              amount: Math.max(0, Math.round(remaining * 100) / 100),
            },
          ])
        }
        className="text-style-caption text-text hover:text-text transition-colors"
      >
        + Додати частину
      </button>
      <div className="flex gap-2 pt-1">
        <Button
          variant="solid"

          size="xs"
          onClick={onSave}
          disabled={Math.abs(remaining) >= 0.01}
          className="flex-1"
          tone="ink"
        >
          Зберегти
        </Button>
        {existingSplitsCount > 0 && (
          <button
            onClick={onDelete}
            className="text-style-caption py-2 px-3 rounded-lg border border-danger/30 text-danger-strong dark:text-danger hover:text-danger transition-colors"
          >
            Видалити
          </button>
        )}
        <button
          type="button"
          aria-label="Закрити редактор розподілу"
          onClick={onClose}
          className="py-2 px-3 rounded-lg border border-line text-subtle hover:text-text transition-colors"
        >
          <Icon name="close" size="sm" aria-hidden />
        </button>
      </div>
    </div>
  );
}
