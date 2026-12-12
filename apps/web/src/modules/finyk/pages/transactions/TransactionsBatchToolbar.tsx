import { useState } from "react";
import { pluralUa } from "@sergeant/shared";
import type { FinykTxTagsSlice } from "../../hooks/useFinykTxTags";
import type { UseTransactionSelectionResult } from "./useTransactionSelection";
import { Button } from "@shared/components/ui/Button";
import { Sheet } from "@shared/components/ui/Sheet";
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

const NO_TAGS: readonly string[] = [];
const opsCopy = finykOpsMessages.batch;

/** «до 1 / 21 операції», «до 2 / 5 операцій» (родовий відмінок). */
const OPERATIONS_GENITIVE = {
  one: "операції",
  few: "операцій",
  many: "операцій",
} as const;

/**
 * Floating bottom toolbar that appears while the user is in batch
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
  return (
    <>
      {selectMode && selectedSize > 0 && (
        <div className="fixed bottom-0 left-0 right-0 z-60 safe-area-pb">
          {/* Clears the nav: `above-bottom-nav-pb` = 60px track + 0.375rem
              shell top padding (round-3 UI audit — reverted the round-2
              2*env() term together with the shell's env() top mirror) +
              0.5rem breathing room, or the MEASURED nav band when that is
              taller (the track grows with scaled text, so with 60px alone
              the toolbar card would sit on top of the nav at 200% root text);
              the outer
              `safe-area-pb` already covers the nav's bottom inset. */}
          <div className="max-w-4xl mx-auto px-4 above-bottom-nav-pb pt-3">
            <div className="bg-panel border border-line rounded-panel shadow-float px-4 py-3 flex items-center justify-between gap-3">
              <span className="text-style-label text-text">
                {selectedSize} обрано
              </span>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={onOpenCatPicker}
                  className="text-style-label px-4 py-2 rounded-lg bg-primary text-bg min-h-[40px] transition-colors"
                >
                  Категорія
                </button>
                {onApplyTag && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setTagSheet(true)}
                  >
                    {tagCopy.batchAction}
                  </Button>
                )}
                <button
                  type="button"
                  onClick={allSelectedHidden ? onApplyUnhide : onApplyHide}
                  className="text-style-label touch-target px-4 py-2 rounded-lg border border-line bg-panel text-text transition-colors hover:border-muted"
                >
                  {allSelectedHidden ? "Показати" : "Приховати"}
                </button>
                {allSelectedExcluded && onApplyInclude ? (
                  <button
                    type="button"
                    onClick={onApplyInclude}
                    className="text-style-label px-4 py-2 rounded-lg border border-line bg-panel text-text min-h-[40px] transition-colors hover:border-muted"
                  >
                    {opsCopy.includeInStats}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onApplyExclude}
                    aria-label="Не враховувати у статистиці"
                    className="text-style-label px-4 py-2 rounded-lg border border-line bg-panel text-text min-h-[40px] transition-colors hover:border-muted"
                  >
                    Не враховувати
                  </button>
                )}
                {onDuplicate && selectedSize === 1 && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={onDuplicate}
                  >
                    {opsCopy.duplicate}
                  </Button>
                )}
                {manualDelete && manualDelete.count > 0 && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={manualDelete.onRequest}
                  >
                    {opsCopy.deleteManual.replace(
                      "{n} {noun}",
                      manualCountPhrase(manualDelete.count),
                    )}
                  </Button>
                )}
              </div>
            </div>
            <div className="mt-2 rounded-panel border border-line bg-panel px-3 py-2 text-style-body text-muted">
              <p>
                {allSelectedHidden ? (
                  <>
                    <strong className="text-text">Показати</strong>: поверне
                    приховані операції у звичайний список.
                  </>
                ) : (
                  <>
                    <strong className="text-text">Приховати</strong>: прибере
                    операції зі звичайного списку, але їх можна повернути в
                    «Прихованих».
                  </>
                )}
              </p>
              {allSelectedExcluded && onApplyInclude ? (
                <p className="mt-1">{opsCopy.includeHint}</p>
              ) : (
                <p className="mt-1">
                  <strong className="text-text">Не враховувати</strong>:
                  залишить операції у списку, але не включатиме їх у підсумки та
                  графіки.
                </p>
              )}
              {manualDelete && manualDelete.count > 0 && (
                <p className="mt-1">{opsCopy.deleteHint}</p>
              )}
            </div>
          </div>
        </div>
      )}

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
