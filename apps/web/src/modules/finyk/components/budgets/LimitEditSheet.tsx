/**
 * Last validated: 2026-12-22
 * Status: Active
 *
 * Редагування ліміту в аркуші: форма не розсуває список лімітів, а рядок, з
 * якого її відкрили, лишається на місці.
 */
import { useId, useMemo, useState, type ReactNode } from "react";
import { finykPagesMessages } from "@shared/i18n/uk.finykPages";
import { Button } from "@shared/components/ui/Button";
import { Label } from "@shared/components/ui/FormField";
import { MoneyInput } from "@shared/components/ui/MoneyInput";
import { Select } from "@shared/components/ui/Select";
import { Sheet } from "@shared/components/ui/Sheet";
import type { Budget } from "@sergeant/finyk-domain/domain/types";
import { isSameLimitCategorySet } from "@sergeant/finyk-domain/domain/budget";
import { stripLeadingEmoji } from "../txRowHelpers";
import {
  LimitCategoryPicker,
  type LimitCategoryOption,
} from "./LimitCategoryPicker";
import { isExactLimitDuplicate } from "./limitDuplicate";
import { WHOLE_HRYVNIA_MESSAGE, hasKopiyky } from "./wholeHryvnia";

const t = finykPagesMessages.plan;

type LimitPeriodValue = "month" | "week" | "one_time";

/** Результат редагування ліміту: у сховище йде лише по «Зберегти». */
export interface LimitEditDraft {
  limit: number;
  period: LimitPeriodValue;
  categoryIds: string[];
}

/** Внутрішня чернетка: порожнє поле суми лишається `null`, а не нулем. */
interface LimitDraftState {
  limit: number | null;
  period: LimitPeriodValue;
  categoryIds: string[];
}

export interface LimitBudgetInput {
  id: string;
  type?: "limit" | "goal";
  categoryId?: string;
  /** Повний набір категорій мульти-категорійного ліміту (1+). */
  categoryIds?: string[];
  limit: number;
  period?: "month" | "week" | "one_time";
  createdAt?: string;
  [extra: string]: unknown;
}

interface LimitEditSheetProps {
  budget: LimitBudgetInput;
  /** Назва категорії або набору: вона ж заголовок аркуша. */
  title: string;
  /** Залишок від ліміту під заголовком; без нього, коли суми приховано. */
  status?: ReactNode | undefined;
  expenseCategoryList: readonly LimitCategoryOption[];
  existingBudgets: readonly Budget[];
  onSave: (draft: LimitEditDraft) => void;
  onClose: () => void;
  onDelete: () => void;
}

export function LimitEditSheet({
  budget,
  title,
  status,
  expenseCategoryList,
  existingBudgets,
  onSave,
  onClose,
  onDelete,
}: LimitEditSheetProps) {
  const fieldId = useId();
  const limitId = `${fieldId}-limit`;
  const periodId = `${fieldId}-period`;
  // Редагування йде в ЛОКАЛЬНІЙ чернетці: у сховище (а отже і в sync) запис
  // летить один раз, на «Зберегти». Раніше кожен символ суми писався наживо:
  // стерте поле зберігало ліміт 0, а «5000» проходило через 5, 50, 500.
  // Аркуш монтується лише на час редагування, тож чернетка щоразу свіжа.
  const categoryIds = budget.categoryIds ?? [];
  const savedCategoryIds =
    categoryIds.length > 0
      ? categoryIds
      : budget.categoryId
        ? [budget.categoryId]
        : [];
  const initialDraft = (): LimitDraftState => ({
    limit: budget.limit > 0 ? budget.limit : null,
    period: budget.period ?? "month",
    categoryIds: [...savedCategoryIds],
  });
  const [draft, setDraft] = useState<LimitDraftState>(initialDraft);
  const categoryLabelById = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of expenseCategoryList) {
      m.set(c.id, c.label ? stripLeadingEmoji(c.label) : c.id);
    }
    return m;
  }, [expenseCategoryList]);
  const resolveLabel = (id: string) => categoryLabelById.get(id) ?? id;
  const draftLimit = draft.limit;
  // Як і створення: цілі гривні. Дробове значення, що вже збережене, можна
  // лишити як є (змінюєш період чи категорії), але нове з копійками — ні.
  const draftLimitFractional =
    draftLimit !== null &&
    draftLimit !== budget.limit &&
    hasKopiyky(draftLimit);
  const draftLimitValid =
    draftLimit !== null &&
    Number.isFinite(draftLimit) &&
    draftLimit > 0 &&
    !draftLimitFractional;
  const duplicateOfOther =
    draft.categoryIds.length > 0 &&
    existingBudgets.some(
      (b) =>
        b?.type === "limit" &&
        b.id !== budget.id &&
        isExactLimitDuplicate(b, draft.categoryIds, draft.period),
    );
  const draftCategoriesError =
    draft.categoryIds.length === 0
      ? "Обери категорію"
      : duplicateOfOther
        ? draft.categoryIds.length > 1
          ? "Ліміт для цього набору категорій вже існує"
          : "Ліміт для цієї категорії вже існує"
        : undefined;
  const draftChanged =
    draftLimit !== budget.limit ||
    draft.period !== (budget.period ?? "month") ||
    !isSameLimitCategorySet(draft.categoryIds, savedCategoryIds);
  const canSave = draftLimitValid && !draftCategoriesError && draftChanged;
  const handleSave = () => {
    if (!canSave || draftLimit === null) return;
    onSave({ ...draft, limit: draftLimit });
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title={title}
      description={status}
      panelClassName="finyk-sheet"
      bodyClassName="px-5 pb-4 space-y-4"
      footer={
        <div className="flex flex-col gap-1">
          <Button
            className="w-full"
            onClick={handleSave}
            disabled={!canSave}
            tone="ink"
            variant="solid"
          >
            {t.sheetSave}
          </Button>
          <Button
            className="w-full text-danger-strong hover:text-danger-strong dark:text-danger dark:hover:text-danger"
            variant="ghost"
            onClick={onDelete}
          >
            {t.deleteLimit}
          </Button>
        </div>
      }
    >
      <div>
        <Label htmlFor={limitId}>{t.sheetLimit}</Label>
        <MoneyInput
          id={limitId}
          placeholder={t.sheetAmount}
          value={draft.limit ?? ""}
          onValueChange={(next) => setDraft((d) => ({ ...d, limit: next }))}
        />
        {!draftLimitValid && (
          <p
            className="mt-1 text-style-caption text-danger-strong"
            role="alert"
          >
            {draftLimitFractional
              ? `${WHOLE_HRYVNIA_MESSAGE}.`
              : t.sheetAmountError}
          </p>
        )}
      </div>
      <div>
        <Label htmlFor={periodId}>{t.sheetPeriod}</Label>
        <Select
          id={periodId}
          value={draft.period}
          onChange={(event) =>
            setDraft((d) => ({
              ...d,
              period: event.target.value as LimitPeriodValue,
            }))
          }
        >
          <option value="month">{t.sheetMonthly}</option>
          <option value="week">{t.sheetWeekly}</option>
          <option value="one_time">{t.sheetOnce}</option>
        </Select>
      </div>
      <div>
        <p className="mb-1.5 text-style-label text-text">{t.sheetCategories}</p>
        <LimitCategoryPicker
          categoryIds={draft.categoryIds}
          expenseCategoryList={expenseCategoryList}
          existingBudgets={existingBudgets}
          excludeBudgetId={budget.id}
          period={draft.period}
          resolveLabel={resolveLabel}
          onAdd={(id) =>
            setDraft((d) =>
              !id || d.categoryIds.includes(id)
                ? d
                : { ...d, categoryIds: [...d.categoryIds, id] },
            )
          }
          onRemove={(id) =>
            setDraft((d) => ({
              ...d,
              categoryIds: d.categoryIds.filter((x) => x !== id),
            }))
          }
          error={draftCategoriesError}
        />
      </div>
    </Sheet>
  );
}
