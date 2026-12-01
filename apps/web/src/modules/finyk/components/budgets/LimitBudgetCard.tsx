/**
 * Last validated: 2026-09-24
 * Status: Active
 */
import { WHOLE_HRYVNIA_MESSAGE, hasKopiyky } from "./wholeHryvnia";
import { isExactLimitDuplicate } from "./limitDuplicate";
import { memo, useId, useMemo, useState } from "react";
import { Button } from "@shared/components/ui/Button";
import { Skeleton } from "@shared/components/ui/Skeleton";
import { Icon } from "@shared/components/ui/Icon";
import { cn } from "@shared/lib/ui/cn";
import { Card } from "@shared/components/ui/Card";
import { FinanceItemHeading } from "../FinanceItemHeading";
import { Money } from "@shared/components/ui/Money";
import { formatNumberUk, NARROW_NBSP } from "@sergeant/shared";
import { MoneyInput } from "@shared/components/ui/MoneyInput";
import { Label } from "@shared/components/ui/FormField";
import { Tooltip } from "@shared/components/ui/Tooltip";
import { Select } from "@shared/components/ui/Select";
import {
  formatLimitUsedLabel,
  limitSignal,
} from "@sergeant/finyk-domain/domain/budget";
import { MorphChevron } from "@shared/components/ui/MorphChevron";
import { CategorySwatch } from "../CategorySwatch";
import type { Budget } from "@sergeant/finyk-domain/domain/types";
import { isSameLimitCategorySet } from "@sergeant/finyk-domain/domain/budget";
import { stripLeadingEmoji } from "../txRowHelpers";
import {
  LimitCategoryPicker,
  type LimitCategoryOption,
} from "./LimitCategoryPicker";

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

interface LimitBudgetInput {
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

/** Рядок розбивки факту комбо-ліміту по категорії. */
export interface LimitBreakdownRow {
  categoryId: string;
  label: string;
  spent: number;
}

interface LimitBudgetCardProps {
  budget: LimitBudgetInput;
  categoryLabel?: string | null | undefined;
  /**
   * Потрібен для іконки й відтінку чипа. До 2026-08-21 картка малювала
   * лише підпис — а підпис резолвера ніс емодзі-префікс («🛒 Продукти»),
   * тож «іконкою» тут був системний емодзі-гліф, тоді як рядок
   * транзакції показував SVG дизайн-системи. Репорт тестувальника про
   * «в лімітах є іконки, а у витратах немає» — саме про цю розбіжність.
   */
  customCategories?: readonly { id: string }[] | undefined;
  /** «Приховати суми» (PR-F3) — маскує факт/ліміт/залишок/розбивку. */
  showBalance?: boolean;
  /**
   * Розбивка факту по категоріях комбо-ліміту (рішення founder-а 2026-08-25:
   * «сума + розбивка»). Рендериться лише коли рядків 2+; для одиночного
   * ліміту проп не передається.
   */
  breakdown?: readonly LimitBreakdownRow[] | undefined;
  /**
   * Прогноз витрат на кінець місяця за поточним темпом (`calcLimitPace`).
   * `null`/відсутнє — прогнозу нема: перші два дні місяця, не місячний
   * період або ще жодної витрати.
   */
  forecast?: number | null | undefined;
  spent: number;
  pctRaw: number;
  pctRounded: number;
  remaining: number;
  isEditing: boolean;
  showProactiveAdvice: boolean;
  proactiveText?: string | null | undefined;
  proactiveLoading?: boolean | undefined;
  onDismissAdvice?: ((() => void) | null) | undefined;
  onBeginEdit: () => void;
  /** Усі категорії витрат для пікера набору в режимі редагування. */
  expenseCategoryList?: readonly LimitCategoryOption[] | undefined;
  /** Усі бюджети: перевірка точного дубліката набору й підказка про перекриття. */
  existingBudgets?: readonly Budget[] | undefined;
  onSave: (draft: LimitEditDraft) => void;
  onCancel: () => void;
  onDelete: () => void;
}

// Презентаційна картка ліміту бюджету. Усі дані приходять готовими пропсами,
// тому memo потрібен, щоб картка не перемальовувалась при змінах сусідніх
// бюджетів чи сторонніх станів Budgets.
function LimitBudgetCardComponent({
  budget,
  categoryLabel,
  customCategories,
  showBalance = true,
  breakdown,
  forecast,
  spent,
  pctRaw,
  pctRounded,
  remaining,
  isEditing,
  showProactiveAdvice,
  proactiveText,
  proactiveLoading,
  onDismissAdvice,
  onBeginEdit,
  expenseCategoryList = [],
  existingBudgets = [],
  onSave,
  onCancel,
  onDelete,
}: LimitBudgetCardProps) {
  // Шкала порогів одна на всіх поверхнях (`limitSignal`, PR-F8,
  // 2026-11-18): тут колись стояли власні літерали 80 / 100.
  const signal = limitSignal(pctRaw);
  const overLimit = signal === "over";
  const categoryIds = budget.categoryIds ?? [];
  const singleCategoryId =
    categoryIds.length > 1 ? null : (categoryIds[0] ?? budget.categoryId);
  const warnLimit = signal === "warn";
  // «Перевищено» починається зі 100% включно (журнал 2026-11-18), але рівно
  // на межі перевищення нульове: «Перевищено на 0,00 ₴» читалось як помилка.
  // Сума показується лише коли вона більша за нуль (рахунок у копійках).
  const overAmountKopecks = Math.round((spent - budget.limit) * 100);
  const exhaustedExactly = overLimit && overAmountKopecks <= 0;
  const [adviceOpen, setAdviceOpen] = useState(true);
  const fieldId = useId();
  const limitId = `${fieldId}-limit`;
  const periodId = `${fieldId}-period`;
  // Редагування йде в ЛОКАЛЬНІЙ чернетці: у сховище (а отже і в sync) запис
  // летить один раз, на «Зберегти». Раніше кожен символ суми писався наживо:
  // стерте поле зберігало ліміт 0, а «5000» проходило через 5, 50, 500.
  // Чернетка ініціалізується при вході в редагування (патерн «стан із
  // пропів під час рендера», без ефекту й зайвого кадру зі старим станом).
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
  const [wasEditing, setWasEditing] = useState(isEditing);
  if (wasEditing !== isEditing) {
    setWasEditing(isEditing);
    if (isEditing) setDraft(initialDraft());
  }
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
  const periodLabel =
    budget.period === "week"
      ? "Щотижня"
      : budget.period === "one_time"
        ? "Одноразовий"
        : "Щомісяця";
  const amountTone = overLimit
    ? "text-danger-strong dark:text-danger font-semibold"
    : warnLimit
      ? "text-warning-strong dark:text-warning"
      : "text-muted";
  // Сума «витрачено / ліміт» — один рядок, ніколи не рветься по «/».
  const amountNode = (
    <span className={cn("tabular-nums whitespace-nowrap", amountTone)}>
      {showBalance ? (
        <>
          {formatNumberUk(Math.round(spent))} / {formatNumberUk(budget.limit)}
          {NARROW_NBSP}₴
        </>
      ) : (
        "••••"
      )}
    </span>
  );

  return (
    <Card
      as="article"
      aria-label={categoryLabel || "—"}
      prominence="ghost"
      padding="none"
      className="border-t border-line rounded-none py-4"
    >
      {isEditing ? (
        <div className="space-y-2">
          <div className="flex items-center gap-2 pb-1">
            <p className="text-style-caption text-muted">Редагування ліміту</p>
          </div>
          <div>
            <Label htmlFor={limitId}>Ліміт</Label>
            <MoneyInput
              id={limitId}
              size="sm"
              placeholder="Сума"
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
                  : "Введи ліміт більше 0"}
              </p>
            )}
          </div>
          <Label htmlFor={periodId}>Період</Label>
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
            <option value="month">Щомісяця</option>
            <option value="week">Щотижня</option>
            <option value="one_time">Одноразово</option>
          </Select>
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
          <div className="flex gap-2">
            <Button
              className="flex-1"
              size="sm"
              onClick={handleSave}
              disabled={!canSave}
              tone="ink"
              variant="solid"
            >
              Зберегти
            </Button>
            <Button
              className="flex-1"
              size="sm"
              variant="outline"
              onClick={onCancel}
            >
              Скасувати
            </Button>
          </div>
          <Button
            className="w-full"
            size="sm"
            variant="soft"
            tone="danger"
            onClick={onDelete}
          >
            Видалити
          </Button>
        </div>
      ) : (
        <>
          <FinanceItemHeading
            title={
              singleCategoryId ? (
                <span className="inline-flex min-w-0 items-center gap-2">
                  <CategorySwatch
                    categoryId={singleCategoryId}
                    customCategories={customCategories}
                  />
                  <span className="min-w-0 truncate">
                    {categoryLabel || "—"}
                  </span>
                </span>
              ) : (
                categoryLabel || "—"
              )
            }
            meta={periodLabel}
            actions={
              <Button
                type="button"
                variant="ghost"
                size="sm"
                iconOnly
                onClick={onBeginEdit}
                aria-label="Редагувати ліміт"
              >
                <Icon name="edit" size="md" aria-hidden />
              </Button>
            }
            value={
              <div
                className={cn(
                  "flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1",
                  showBalance &&
                    overLimit &&
                    "text-danger-strong dark:text-danger",
                )}
              >
                {showBalance && (
                  <span className="text-style-caption font-medium">
                    {exhaustedExactly
                      ? "Ліміт вичерпано"
                      : overLimit
                        ? "Перевищено на"
                        : "Залишок"}
                  </span>
                )}
                <span>
                  {!showBalance ? (
                    "••••"
                  ) : exhaustedExactly ? null : overLimit ? (
                    <Money
                      amount={spent - budget.limit}
                      kopecks
                      tone="inherit"
                    />
                  ) : (
                    <Money amount={remaining} tone="inherit" />
                  )}
                </span>
              </div>
            }
          />
          <div className="h-2 bg-bg rounded-[3px] overflow-hidden">
            <div
              className={cn(
                "h-full rounded-[3px] transition-[width,background-color] duration-slower",
                overLimit
                  ? "bg-danger"
                  : warnLimit
                    ? "bg-warning"
                    : "bg-success",
              )}
              style={{ width: `${Math.min(100, pctRaw)}%` }}
            />
          </div>
          <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-style-caption text-muted">
            {amountNode}
            <span>
              {showBalance ? formatLimitUsedLabel(pctRounded) : "••••"}
            </span>
          </div>
          {showBalance && forecast != null && forecast > 0 && (
            <div className="text-style-caption text-subtle mt-1">
              За поточним темпом до кінця місяця ~
              <Money amount={Math.round(forecast)} />
            </div>
          )}

          {breakdown && breakdown.length > 1 && (
            // Розбивка факту комбо-ліміту: видно, ЩО саме зʼїло бюджет.
            // Без власних під-лімітів — лише факт по кожній категорії.
            <ul
              className="mt-3 space-y-2 border-l border-line pl-3"
              aria-label="Витрати по категоріях"
            >
              {breakdown.map((row) => (
                <li
                  key={row.categoryId}
                  className="flex items-center justify-between gap-2 text-style-caption text-subtle"
                >
                  <span className="flex items-center gap-1.5 min-w-0">
                    <CategorySwatch
                      categoryId={row.categoryId}
                      customCategories={customCategories}
                    />
                    <span className="truncate">{row.label}</span>
                  </span>
                  <span className="tabular-nums shrink-0">
                    {showBalance ? <Money amount={row.spent} /> : "••••"}
                  </span>
                </li>
              ))}
            </ul>
          )}

          {showProactiveAdvice &&
            (proactiveText || proactiveLoading !== false) && (
              <div className="mt-3 bg-bg rounded-panel overflow-hidden">
                {proactiveText ? (
                  <>
                    <div className="flex items-stretch">
                      <button
                        type="button"
                        onClick={() => setAdviceOpen((v) => !v)}
                        aria-expanded={adviceOpen}
                        className="flex-1 flex items-center justify-between gap-2 px-3 py-2 text-left hover:bg-line/40 transition-colors"
                      >
                        <span className="flex items-center gap-2 text-style-caption text-text">
                          Порада Сержанта
                        </span>
                        <MorphChevron
                          open={adviceOpen}
                          className="text-subtle"
                        />
                      </button>
                      {onDismissAdvice && (
                        <Tooltip
                          content="Прибрати пораду до наступної генерації"
                          placement="top-center"
                        >
                          <Button variant="text" onClick={onDismissAdvice}>
                            Прибрати
                          </Button>
                        </Tooltip>
                      )}
                    </div>
                    {adviceOpen && (
                      <p className="px-3 pb-2.5 text-style-caption text-text leading-relaxed">
                        {proactiveText}
                      </p>
                    )}
                  </>
                ) : (
                  <div
                    className="px-3 py-2.5 space-y-1.5 min-h-14"
                    aria-busy="true"
                  >
                    <Skeleton variant="text" className="w-full" />
                    <Skeleton variant="text" className="w-4/5" />
                  </div>
                )}
              </div>
            )}
        </>
      )}
    </Card>
  );
}

export const LimitBudgetCard = memo(LimitBudgetCardComponent);
