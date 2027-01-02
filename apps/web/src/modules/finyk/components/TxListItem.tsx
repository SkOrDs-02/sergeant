import { memo } from "react";
import { IconButton } from "@shared/components/ui/IconButton";
import { Icon } from "@shared/components/ui/Icon";
import { finykOpsMessages as copy } from "@shared/i18n/uk.finykOps";
import { cn } from "@shared/lib/ui/cn";
import { NARROW_NBSP, splitMoneyParts } from "@sergeant/shared";
import { useInertWhileCollapsed } from "@shared/hooks/useInertWhileCollapsed";
import { SwipeToAction } from "@shared/components/ui/SwipeToAction";

import { TxRow, type TxRowTx } from "./TxRow";
import type { MonoAccount } from "@sergeant/finyk-domain/lib/accounts";
import type { TxSplitsMap } from "@sergeant/finyk-domain/domain/types";
import type { MerchantRuleIndex } from "@sergeant/finyk-domain/lib/merchantRules";
import type { CustomCategoryInput } from "@sergeant/finyk-domain/constants";

/**
 * Сума для доступної назви: ті самі частини, що малює `Money` у видимому
 * рядку (справжній мінус U+2212, вузький нерозривний пробіл перед валютою).
 * `formatMoneyFromKopecks` давав дефіс, і назва розходилась із видимим текстом.
 */
function spokenAmount(kopecks: number): string {
  const parts = splitMoneyParts(Math.round(kopecks) / 100, {
    signed: true,
    minFractionDigits: Math.round(kopecks) % 100 === 0 ? 0 : 2,
  });
  return `${parts.sign}${parts.integer}${parts.decimalSeparator}${parts.fraction}${NARROW_NBSP}${parts.symbol}`;
}

/** Назва операції для доступної назви кнопки вибору (як у видимому рядку). */
function selectionName(tx: TxRowTx): string {
  const description = tx.description?.trim();
  if (description) return description;
  if (!tx._manual) return "Операція";
  return tx.amount > 0 ? "Ручне надходження" : "Ручна витрата";
}

interface TxListItemProps {
  tx: TxRowTx;
  rowIndex: number;
  selectMode: boolean;
  selected: boolean;
  hidden: boolean;
  /** «Не враховувати у статистиці» (PR-F4) — threaded straight to `TxRow`. */
  isExcludedFromStats?: boolean | undefined;
  /** Нога скасованого платежу — threaded straight to `TxRow`. */
  isCancelled?: boolean | undefined;
  overrideCatId?: string | null | undefined;
  /** Правила мерчантів — threaded straight to `TxRow`. */
  merchantRules?: MerchantRuleIndex | undefined;
  txSplits: TxSplitsMap;
  /** User's own free-text annotation for this transaction. */
  note?: string | undefined;
  accounts: readonly MonoAccount[];
  hideAmount: boolean;
  customCategories?: readonly CustomCategoryInput[] | undefined;
  /** Threaded straight to `TxRow` — see its docstring. */
  hasReceipt?: boolean | undefined;
  onToggleSelect: (id: string) => void;
  onRepeatExpense?: ((manualId: string) => void) | undefined;
  onSwipeHideTx?: ((id: string) => void) | undefined;
  onSwipeDeleteManual?: ((tx: TxRowTx) => void) | undefined;
  /** Canonical entry point for both manual and imported transaction details. */
  onOpenDetails?: ((tx: TxRowTx) => void) | undefined;
}

function TxListItemImpl({
  tx,
  rowIndex,
  selectMode,
  selected,
  hidden,
  isExcludedFromStats = false,
  isCancelled = false,
  overrideCatId,
  merchantRules,
  txSplits,
  note,
  accounts,
  hideAmount,
  customCategories,
  hasReceipt = false,
  onToggleSelect,
  onSwipeHideTx,
  onSwipeDeleteManual,
  onRepeatExpense,
  onOpenDetails,
}: TxListItemProps) {
  const isManual = !!tx._manual;
  const repeatId =
    isManual && tx.amount < 0 && !selectMode && !isCancelled
      ? tx._manualId
      : undefined;
  // У режимі вибору рядок під оверлеєм-кнопкою не повинен ловити Tab/Enter:
  // Enter мусить вибирати операцію, а не відкривати деталі.
  const rowInertRef = useInertWhileCollapsed(!selectMode);
  const selectLabel = hideAmount
    ? `Вибрати: ${selectionName(tx)}`
    : `Вибрати: ${selectionName(tx)}, ${spokenAmount(tx.amount)}`;
  const canSwipeLeft = isManual
    ? typeof onSwipeDeleteManual === "function"
    : !hidden && typeof onSwipeHideTx === "function";

  return (
    <div className={cn("relative", selectMode && selected && "bg-line/40")}>
      {selectMode && (
        <button
          type="button"
          aria-label={selectLabel}
          aria-pressed={selected}
          onClick={() => onToggleSelect(tx.id)}
          className="absolute inset-0 z-10 w-full h-full cursor-pointer"
        />
      )}
      {selectMode && (
        <span
          className={cn(
            "absolute left-0 top-1/2 -translate-y-1/2 z-20 w-[22px] h-[22px] rounded-[5px] border-2 flex items-center justify-center transition-colors",
            selected ? "bg-primary border-primary" : "border-muted bg-panel",
          )}
          aria-hidden
        >
          {selected && <Icon name="check" size="sm" className="text-bg" />}
        </span>
      )}
      <div ref={rowInertRef} className={cn(selectMode && "pl-8", "relative")}>
        <SwipeToAction
          disabled={selectMode}
          onSwipeLeft={
            canSwipeLeft
              ? isManual
                ? () => onSwipeDeleteManual?.(tx)
                : () => onSwipeHideTx?.(tx.id)
              : undefined
          }
          // Keep one directional destructive quick action only. Editing is
          // canonical on row tap and cannot compete with the page swipe.
          onSwipeRight={undefined}
          rightLabel={isManual ? "Видалити" : "Приховати"}
          rightColor={isManual ? "bg-danger-strong" : "bg-warning-strong"}
          // Surface the swipe-affordance peek on the first row of the list
          // for first-time users only — `SwipeToAction` reads/writes a
          // single localStorage flag (`sergeant:swipe_hint_shown`) so the
          // hint is dismissed for good after the first successful swipe
          // anywhere in the app.
          showHint={canSwipeLeft && rowIndex === 0 && !selectMode}
          hintText={
            isManual
              ? "Проведи вліво, щоб видалити"
              : "Проведи вліво, щоб приховати"
          }
        >
          <div
            className={cn(
              "flex items-center",
              repeatId &&
                onRepeatExpense &&
                canSwipeLeft &&
                "pointer-fine:pr-12",
            )}
          >
            <div className="min-w-0 flex-1">
              <TxRow
                tx={tx}
                onClick={
                  selectMode
                    ? () => onToggleSelect(tx.id)
                    : onOpenDetails
                      ? () => onOpenDetails(tx)
                      : undefined
                }
                hidden={hidden}
                isExcludedFromStats={isExcludedFromStats}
                isCancelled={isCancelled}
                overrideCatId={overrideCatId}
                merchantRules={merchantRules}
                accounts={accounts}
                hideAmount={hideAmount}
                txSplits={txSplits}
                note={isManual ? undefined : note}
                customCategories={customCategories}
                hasReceipt={hasReceipt}
                divider={false}
              />
            </div>
            {repeatId && onRepeatExpense && (
              <IconButton
                variant="ghost"
                className="shrink-0"
                aria-label={copy.repeatExpense + " " + selectionName(tx)}
                title={copy.repeatExpense}
                onClick={() => onRepeatExpense(repeatId)}
              >
                <Icon name="repeat" size="sm" aria-hidden />
              </IconButton>
            )}
          </div>
        </SwipeToAction>
      </div>
    </div>
  );
}

export const TxListItem = memo(TxListItemImpl);
