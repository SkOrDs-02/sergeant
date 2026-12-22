/**
 * Last validated: 2026-09-24
 * Status: Active
 */
import { finykPagesMessages } from "@shared/i18n/uk.finykPages";
import { WHOLE_HRYVNIA_MESSAGE, hasKopiyky } from "./wholeHryvnia";
import { isExactLimitDuplicate } from "./limitDuplicate";
import { memo, useId, useMemo, useState } from "react";
import { Button } from "@shared/components/ui/Button";
import { Skeleton } from "@shared/components/ui/Skeleton";
import { cn } from "@shared/lib/ui/cn";
import { Card } from "@shared/components/ui/Card";
import { Money } from "@shared/components/ui/Money";
import { messages } from "@shared/i18n";
import { formatNumberUk } from "@sergeant/shared";
import { MoneyInput } from "@shared/components/ui/MoneyInput";
import { Label } from "@shared/components/ui/FormField";
import { Tooltip } from "@shared/components/ui/Tooltip";
import { Select } from "@shared/components/ui/Select";
import { limitSignal } from "@sergeant/finyk-domain/domain/budget";
import { MorphChevron } from "@shared/components/ui/MorphChevron";
import type { Budget } from "@sergeant/finyk-domain/domain/types";
import { isSameLimitCategorySet } from "@sergeant/finyk-domain/domain/budget";
import { stripLeadingEmoji } from "../txRowHelpers";
import {
  LimitCategoryPicker,
  type LimitCategoryOption,
} from "./LimitCategoryPicker";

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
  showBalance = true,
  breakdown,
  forecast,
  spent,
  pctRaw,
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
  const periodSuffix =
    budget.period === "week"
      ? ` · ${t.weekly}`
      : budget.period === "one_time"
        ? ` · ${t.oneTime}`
        : "";
  // Прогноз лише тоді, коли за ним ліміт не втримається: інакше це число без дії.
  const paceBreaksLimit =
    !overLimit && forecast != null && forecast > budget.limit;
  const factLine =
    spent <= 0 ? (
      <>
        {t.noSpend}
        {periodSuffix}
      </>
    ) : !showBalance ? (
      <>••••{periodSuffix}</>
    ) : (
      <>
        {formatNumberUk(Math.round(spent))} {messages.finykRedesign.spentOf}{" "}
        <Money amount={budget.limit} tone="inherit" />
        {periodSuffix}
        {paceBreaksLimit && (
          <>
            {" "}
            · {t.pace} <Money amount={Math.round(forecast)} tone="inherit" />
          </>
        )}
      </>
    );

  return (
    <Card
      as="article"
      aria-label={categoryLabel || "—"}
      prominence="ghost"
      padding="none"
      className="border-t border-line rounded-none py-2.5"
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
          <button
            type="button"
            onClick={onBeginEdit}
            className="block w-full text-left focus-ring"
          >
            <span className="flex items-baseline justify-between gap-3 text-style-body font-semibold text-text">
              <span className="min-w-0 wrap-break-word">
                {categoryLabel || "–"}
              </span>
              <span
                className={cn(
                  "shrink-0 tabular-nums",
                  showBalance &&
                    overLimit &&
                    "text-danger-strong dark:text-danger",
                )}
              >
                {!showBalance ? (
                  "••••"
                ) : exhaustedExactly ? (
                  t.exhausted
                ) : (
                  <Money
                    amount={overLimit ? budget.limit - spent : remaining}
                    kopecks={overLimit && overAmountKopecks % 100 !== 0}
                    tone="inherit"
                  />
                )}
              </span>
            </span>
            <span
              aria-hidden="true"
              className="mt-1.5 block h-1.5 overflow-hidden rounded-[3px] bg-line"
            >
              <span
                className={cn(
                  "block h-full rounded-[3px] transition-[width] duration-slower",
                  overLimit
                    ? "bg-danger"
                    : warnLimit
                      ? "bg-warning"
                      : "bg-finyk",
                )}
                style={{ width: `${Math.min(100, pctRaw)}%` }}
              />
            </span>
            <span className="mt-1.5 block text-style-caption text-muted tabular-nums">
              {factLine}
            </span>
            <span className="sr-only">. {t.editLimit}</span>
          </button>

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
