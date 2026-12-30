/**
 * Last validated: 2026-08-17
 * Status: Active
 *
 * Review-екран чек-скану v1 (спека § Web UI / § Флоу v1): редаговані
 * магазин/дата/сума/позиції + категорія-дропдаун (founder D3,
 * 2026-07-24: категорії — дропдаун, не чипи) + бейдж "з фото" для
 * vision-джерела. Save/Cancel живуть у `Sheet.footer` викликача
 * (`ReceiptScanSheet`) — цей компонент лише редагує поля.
 */
import { useId } from "react";
import type { Dispatch, SetStateAction } from "react";
import { Badge } from "@shared/components/ui/Badge";
import { Card } from "@shared/components/ui/Card";
import { Button } from "@shared/components/ui/Button";
import { DateField } from "@shared/components/ui/DateField";
import { Input } from "@shared/components/ui/Input";
import { Money } from "@shared/components/ui/Money";
import { Label } from "@shared/components/ui/FormField";
import { Select } from "@shared/components/ui/Select";
import { messages } from "@shared/i18n/uk";
import type { ReceiptDraft } from "@sergeant/api-client";
import type { CustomCategoryInput } from "@sergeant/finyk-domain";
import {
  CATEGORY_DISPLAY,
  CATEGORY_SLUGS,
  upgradeCategoryAllowingCustom,
  type CategoryDisplay,
} from "../manualExpenseCategories";
import { expenseCustomCategories } from "../manualIncomeCategories";
import {
  addBlankDraftItem,
  draftDateKey,
  draftLooksUnrecognized,
  receiptTotalMissing,
  receiptComparison,
  removeDraftItem,
  updateDraftDate,
  updateDraftItem,
  updateDraftStore,
  updateDraftTotalKopiykas,
} from "../receiptDraftEdit";
import { ReceiptMoneyInput } from "./receiptMoneyInput";
import {
  ReceiptReviewItemRow,
  type EditableItemPatch,
} from "./ReceiptReviewItemRow";

export interface ReceiptReviewFormProps {
  draft: ReceiptDraft;
  setDraft: Dispatch<SetStateAction<ReceiptDraft>>;
  category: string;
  setCategory: (category: string) => void;
  customCategories?: readonly CustomCategoryInput[] | undefined;
  /** Locks every field while a save is in flight. */
  disabled?: boolean;
}

export function ReceiptReviewForm({
  draft,
  setDraft,
  category,
  setCategory,
  customCategories = [],
  disabled = false,
}: ReceiptReviewFormProps) {
  // Unique per mounted form instance (React.useId) — a hardcoded literal id
  // ("receipt-store" etc.) collides if this form is ever mounted twice at
  // once, silently breaking `<Label htmlFor>` pairing for one of the two
  // (CodeRabbit round 5, PR #818).
  const formId = useId();
  const storeId = `${formId}-store`;
  const dateId = `${formId}-date`;
  const totalId = `${formId}-total`;
  const categoryId = `${formId}-category`;

  const expenseCategories = expenseCustomCategories(customCategories);
  const customIds = new Set(expenseCategories.map((c) => c.id));
  const customDisplay: Readonly<Record<string, CategoryDisplay>> =
    Object.fromEntries(
      expenseCategories
        .filter((c) => c?.id && c.label)
        .map((c) => [c.id, { iconName: "tag" as const, label: c.label ?? "" }]),
    );
  const categoryDisplay: Readonly<Record<string, CategoryDisplay>> = {
    ...CATEGORY_DISPLAY,
    ...customDisplay,
  };
  const categorySlug = upgradeCategoryAllowingCustom(category, customIds);
  const categorySlugs: string[] = [
    ...CATEGORY_SLUGS,
    ...expenseCategories.map((c) => c.id),
  ];

  // Підсумку на фото не видно (рішення власника 2026-11-19): поле «Сума»
  // підсвічене з підказкою. Порожня чернетка («не чек») має власний банер
  // у викликача, тож тут мовчимо, щоб не було двох попереджень.
  const labels = messages.finyk.receiptTotal;
  const totalHint =
    receiptTotalMissing(draft) && !draftLooksUnrecognized(draft)
      ? draft.totalKnown
        ? labels.positiveTotal
        : labels.hint
      : undefined;
  const comparison = receiptComparison(draft);
  const difference = comparison?.differenceKopiykas;

  const handleEditItem = (index: number, patch: EditableItemPatch) =>
    setDraft((d) => updateDraftItem(d, index, patch));
  const handleRemoveItem = (index: number) =>
    setDraft((d) => removeDraftItem(d, index));
  const handleAddItem = () => setDraft((d) => addBlankDraftItem(d));

  return (
    <Card prominence="receipt" className="space-y-4">
      {draft.source === "vision" && (
        <Badge
          variant="warning"
          tone="soft"
          size="sm"
          className="inline-flex h-auto min-h-6 max-w-full items-center gap-1.5 whitespace-normal py-1"
        >
          розпізнано з фото, перевір суми
        </Badge>
      )}

      <div>
        <Label htmlFor={storeId}>Магазин</Label>
        <Input
          id={storeId}
          value={draft.store}
          onChange={(e) =>
            setDraft((d) => updateDraftStore(d, e.target.value.slice(0, 300)))
          }
          disabled={disabled}
          placeholder="Назва магазину"
        />
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="min-w-0">
          <Label htmlFor={dateId}>Дата</Label>
          {/* Спільний примітив замість сирого `Input type="date"` з
              саморобними `appearance-none min-w-0`. Нативний date-інпут iOS
              має intrinsic-ширину від UA-стилів і не стискається під вузьку
              grid-колонку — він налазив на сусіднє поле «Сума» (бета-фідбек
              №2, 2026-08-18). `DateField` несе той самий контракт повністю
              (`min-w-0` + `max-w-full` + явний `inline-size: 100%`), тож
              локальна копія більше не розходитиметься з оригіналом.
              Рецепт: docs/start/instructions/fix-mobile-horizontal-overflow.md */}
          <DateField
            id={dateId}
            // Мітка секції — окремий `<Label>`, а `DateField` інакше назвав
            // би поле службовим «Обери дату» (він завжди ставить собі
            // доступне імʼя).
            aria-label="Дата"
            value={draftDateKey(draft)}
            onChange={(e) => {
              if (e.target.value)
                setDraft((d) => updateDraftDate(d, e.target.value));
            }}
            disabled={disabled}
          />
        </div>
        <div className="min-w-0">
          <Label htmlFor={categoryId}>Категорія</Label>
          <Select
            id={categoryId}
            value={categorySlug}
            disabled={disabled}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="" disabled>
              Обери категорію
            </option>
            {categorySlugs.map((slug) => (
              <option key={slug} value={slug}>
                {categoryDisplay[slug]?.label ?? slug}
              </option>
            ))}
          </Select>
        </div>
      </div>

      <div>
        <div className="flex flex-wrap items-center justify-between gap-x-2">
          <span className="text-style-label text-text">
            Позиції ({draft.items.length})
          </span>
          <Button
            type="button"
            variant="text"
            size="xs"
            onClick={handleAddItem}
            disabled={disabled}
          >
            Додати позицію
          </Button>
        </div>
        {draft.items.length > 0 ? (
          <ul className="border-y border-line">
            {draft.items.map((item, index) => (
              <ReceiptReviewItemRow
                key={`${item.position}-${index}`}
                item={item}
                index={index}
                disabled={disabled}
                onEditItem={handleEditItem}
                onRemove={handleRemoveItem}
              />
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-style-caption text-muted">
            Позиції не розпізнано, лише сума й магазин.
          </p>
        )}
      </div>
      <div className="space-y-2">
        <div>
          <Label htmlFor={totalId}>{labels.total}</Label>
          <ReceiptMoneyInput
            id={totalId}
            kopiykas={draft.totalKopiykas}
            known={draft.totalKnown}
            onCommitKopiykas={(k, known) =>
              setDraft((d) => updateDraftTotalKopiykas(d, k, known))
            }
            ariaLabel={labels.total}
            disabled={disabled}
            size="md"
            error={totalHint !== undefined}
            helperText={totalHint}
          />
        </div>
        <div role="status" className="space-y-1 empty:hidden">
          {comparison && (
            <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-style-body text-muted">
              <span>{labels.itemsSum}</span>
              <Money
                amount={comparison.sumKopiykas / 100}
                kopecks
                tone="inherit"
              />
            </div>
          )}
          {difference != null && difference !== 0 && (
            <>
              <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-style-body font-medium text-text">
                <span>{difference > 0 ? labels.over : labels.under}</span>
                <Money
                  amount={Math.abs(difference) / 100}
                  kopecks
                  tone="inherit"
                />
              </div>
              {/* Показуємо точну різницю, допуск попередження як у чаті. */}
              {Math.abs(difference) > 1 && (
                <p className="text-style-caption text-muted">
                  {labels.checkItems}
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </Card>
  );
}
