import { useId, useState } from "react";
import { pluralUa } from "@sergeant/shared";
import type { FinykTxTagsSlice } from "../../hooks/useFinykTxTags";
import type { UseTransactionSelectionResult } from "./useTransactionSelection";
import { Button } from "@shared/components/ui/Button";
import { Sheet } from "@shared/components/ui/Sheet";
import { cn } from "@shared/lib/ui/cn";
import { messages } from "@shared/i18n/uk";
import { finykOpsMessages } from "@shared/i18n/uk.finykOps";
import { manualCountPhrase } from "./useBatchManualActions";
import { TxTagsField } from "../../components/TxTagsField";
import { mergeExpenseCategoryDefinitions } from "../../constants";
import { stripLeadingEmoji } from "../../components/txRowHelpers";

export interface TransactionsBatchToolbarProps {
  selectMode: boolean;
  selectedSize: number;
  onOpenCatPicker: () => void;
  onApplyHide: () => void;
  /** Усі вибрані операції вже приховані: «Приховати» стає «Показати». */
  allSelectedHidden?: boolean;
  onApplyUnhide?: () => void;
  onApplyExclude: () => void;
  /** Усі вибрані вже виключені явно: «Не враховувати» стає «Повернути у статистику». */
  allSelectedExcluded?: boolean;
  onApplyInclude?: (() => void) | undefined;
  /** «Видалити N ручні»: лише ручні записи вибору; без колбека кнопки немає. */
  manualDelete?: { count: number; onRequest: () => void } | undefined;
  /** «Дублювати» для одного вибраного ручного запису; без колбека кнопки немає. */
  onDuplicate?: (() => void) | undefined;
  batchCatPicker: boolean;
  onCloseCatPicker: () => void;
  onApplyCategory: (catId: string) => void;
  customCategories: Parameters<typeof mergeExpenseCategoryDefinitions>[0];
  /** Пакетне додавання тегу (Р6.2); без `addTagToTxs` кнопки «Тег» немає. */
  tagBatch?:
    | {
        tagsApi: FinykTxTagsSlice;
        selection: Pick<
          UseTransactionSelectionResult,
          "selectedIds" | "exitSelectMode"
        >;
      }
    | undefined;
}

/** Рядок аркуша «Ще»: дія і, де треба, пояснення наслідку. */
interface MoreAction {
  label: string;
  hint?: string;
  run: () => void;
  danger?: boolean;
}

const NO_TAGS: readonly string[] = [];
const opsCopy = finykOpsMessages.batch;

/** «до 1 / 21 операції», «до 2 / 5 операцій» (родовий відмінок). */
const OPERATIONS_GENITIVE = {
  one: "операції",
  few: "операцій",
  many: "операцій",
} as const;

/**
 * In-flow bottom toolbar that appears while the user is in batch
 * select-mode, plus the bottom-sheet category picker that opens from
 * its "Категорія" action. Both pieces share the same enter / exit
 * lifecycle, so they live together.
 *
 * Visibility:
 *   - the toolbar renders only once at least one row is selected — the
 *     empty-selection "обери транзакції" hint moved inline into
 *     `TransactionsHeader` (A6/B4) so it no longer floats over content
 *     with nothing to act on;
 *   - the sheet is independently mounted because its open-state
 *     overlaps with select-mode but is not the same.
 */
export function TransactionsBatchToolbar({
  selectMode,
  selectedSize,
  onOpenCatPicker,
  onApplyHide,
  allSelectedHidden = false,
  onApplyUnhide,
  onApplyExclude,
  allSelectedExcluded = false,
  onApplyInclude,
  manualDelete,
  onDuplicate,
  batchCatPicker,
  onCloseCatPicker,
  onApplyCategory,
  customCategories,
  tagBatch,
}: TransactionsBatchToolbarProps) {
  const moreId = useId();
  const [moreOpen, setMoreOpen] = useState(false);
  const [tagSheet, setTagSheet] = useState(false);
  const tagCopy = messages.finyk.tags;
  const tagsApi = tagBatch?.tagsApi;
  const selection = tagBatch?.selection;
  const addTagToTxs = tagsApi?.addTagToTxs;
  const onApplyTag =
    addTagToTxs && selection
      ? (tag: string) => {
          addTagToTxs([...selection.selectedIds], tag);
          selection.exitSelectMode();
        }
      : undefined;
  const moreActions: MoreAction[] = [];
  if (onApplyTag) {
    moreActions.push({
      label: tagCopy.batchAction,
      run: () => setTagSheet(true),
    });
  }
  if (allSelectedExcluded && onApplyInclude) {
    moreActions.push({
      label: opsCopy.includeInStats,
      hint: opsCopy.includeHint,
      run: onApplyInclude,
    });
  } else {
    moreActions.push({
      label: opsCopy.exclude,
      hint: opsCopy.excludeHint,
      run: onApplyExclude,
    });
  }
  if (onDuplicate && selectedSize === 1) {
    moreActions.push({ label: opsCopy.duplicate, run: onDuplicate });
  }
  if (manualDelete && manualDelete.count > 0) {
    moreActions.push({
      label: opsCopy.deleteManual.replace(
        "{n} {noun}",
        manualCountPhrase(manualDelete.count),
      ),
      hint: opsCopy.deleteHint,
      run: manualDelete.onRequest,
      danger: true,
    });
  }
  return (
    <>
      {selectMode && selectedSize > 0 && (
        <div
          role="region"
          aria-label="Дії з вибраними операціями"
          className="shrink-0"
        >
          {/* Сусід списку у flex-колонці, тож останній рядок доступний. */}
          <div className="mx-auto max-w-4xl px-4 py-3">
            <div className="grid grid-cols-3 gap-2 rounded-panel border border-line bg-panel p-2 shadow-float">
              <Button
                className="px-2"
                variant="solid"
                tone="ink"
                onClick={onOpenCatPicker}
              >
                Категорія
              </Button>
              <Button
                className="px-2"
                variant="outline"
                onClick={allSelectedHidden ? onApplyUnhide : onApplyHide}
              >
                {allSelectedHidden ? "Показати" : "Приховати"}
              </Button>
              <Button
                className="px-2"
                variant="outline"
                onClick={() => setMoreOpen(true)}
              >
                {opsCopy.more}
              </Button>
            </div>
          </div>
        </div>
      )}

      <Sheet
        open={moreOpen && selectMode && selectedSize > 0}
        onClose={() => setMoreOpen(false)}
        title={opsCopy.moreTitle}
        panelClassName="finyk-sheet"
        zIndex={70}
        bodyClassName="px-5 pb-6"
      >
        <ul className="divide-y divide-line">
          {moreActions.map((action, i) => (
            <li key={action.label}>
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  action.run();
                }}
                aria-labelledby={`${moreId}-${i}`}
                aria-describedby={
                  action.hint ? `${moreId}-${i}-hint` : undefined
                }
                className="focus-ring block min-h-[52px] w-full py-3 text-left"
              >
                <span
                  id={`${moreId}-${i}`}
                  className={cn(
                    "block text-style-label",
                    action.danger
                      ? "text-danger-strong dark:text-danger"
                      : "text-text",
                  )}
                >
                  {action.label}
                </span>
                {action.hint && (
                  <span
                    id={`${moreId}-${i}-hint`}
                    className="mt-0.5 block text-style-caption text-muted"
                  >
                    {action.hint}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      </Sheet>

      {onApplyTag && (
        <Sheet
          open={tagSheet}
          onClose={() => setTagSheet(false)}
          title={tagCopy.batchTitle}
          description={tagCopy.batchHint}
          panelClassName="finyk-sheet"
          zIndex={70}
          bodyClassName="px-4 pb-6"
        >
          <TxTagsField
            tags={NO_TAGS}
            known={tagsApi?.tagList ?? []}
            onChange={(next) => {
              const tag = next[0];
              if (tag) onApplyTag(tag);
              setTagSheet(false);
            }}
          />
        </Sheet>
      )}

      <Sheet
        open={batchCatPicker}
        onClose={onCloseCatPicker}
        title="Вибрати категорію"
        description={`Застосується до ${selectedSize} ${pluralUa(selectedSize, OPERATIONS_GENITIVE)}`}
        panelClassName="finyk-sheet"
        zIndex={70}
        bodyClassName="px-4 pb-6 flex flex-col gap-1"
      >
        {mergeExpenseCategoryDefinitions(customCategories)
          .filter((c) => c.id !== "income")
          .map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => onApplyCategory(cat.id)}
              className="w-full text-left flex items-center gap-3 px-4 py-3 rounded-lg hover:bg-line/40 transition-colors min-h-[48px]"
            >
              {/*
                Тут стояв слот під емодзі категорії — `<span className="text-style-title">`
                із `(cat as { emoji?: string }).emoji`. Він не міг нічого
                показати: `mergeExpenseCategoryDefinitions` збирає результат
                із власних літералів `{ id, label, mccs, keywords }`
                (finyk-domain/constants.ts), тож поле `emoji` втрачається на
                мерджі, а каст приховував це від типів. Тобто рендерився
                порожній flex-елемент, який через `gap-3` давав кожному рядку
                12px відступу зліва ні за що. З 2026-08-21 слот заповнює
                той самий чип, що й у рядку операції.
              */}

              <span className="text-style-label text-text">
                {stripLeadingEmoji(cat.label)}
              </span>
            </button>
          ))}
      </Sheet>
    </>
  );
}
