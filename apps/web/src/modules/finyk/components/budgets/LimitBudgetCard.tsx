/**
 * Last validated: 2026-09-24
 * Status: Active
 */
import { finykPagesMessages } from "@shared/i18n/uk.finykPages";
import { memo, useState } from "react";
import { Button } from "@shared/components/ui/Button";
import { Skeleton } from "@shared/components/ui/Skeleton";
import { cn } from "@shared/lib/ui/cn";
import { Card } from "@shared/components/ui/Card";
import { Money } from "@shared/components/ui/Money";
import { messages } from "@shared/i18n";
import { formatNumberUk } from "@sergeant/shared";
import { Tooltip } from "@shared/components/ui/Tooltip";
import { limitSignal } from "@sergeant/finyk-domain/domain/budget";
import { MorphChevron } from "@shared/components/ui/MorphChevron";
import type { Budget } from "@sergeant/finyk-domain/domain/types";
import type { LimitCategoryOption } from "./LimitCategoryPicker";
import {
  LimitEditSheet,
  type LimitBudgetInput,
  type LimitEditDraft,
} from "./LimitEditSheet";

export type { LimitEditDraft };

const t = finykPagesMessages.plan;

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
  const warnLimit = signal === "warn";
  // «Перевищено» починається зі 100% включно (журнал 2026-11-18), але рівно
  // на межі перевищення нульове: «Перевищено на 0,00 ₴» читалось як помилка.
  // Сума показується лише коли вона більша за нуль (рахунок у копійках).
  const overAmountKopecks = Math.round((spent - budget.limit) * 100);
  const showKopecks = overAmountKopecks % 100 !== 0;
  const exhaustedExactly = overLimit && overAmountKopecks <= 0;
  const [adviceOpen, setAdviceOpen] = useState(true);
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
        {formatNumberUk(spent, {
          minimumFractionDigits: Math.round(spent * 100) % 100 === 0 ? 0 : 2,
          maximumFractionDigits: 2,
        })}{" "}
        {messages.finykRedesign.spentOf}{" "}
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

  // Той самий залишок, що й у рядку списку: в аркуші він стоїть під назвою.
  const factText = !showBalance ? undefined : exhaustedExactly ? (
    t.exhausted
  ) : (
    <>
      <Money
        amount={overLimit ? spent - budget.limit : remaining}
        kopecks={showKopecks}
        tone="inherit"
      />{" "}
      {overLimit ? t.sheetOver : t.sheetLeft} {formatNumberUk(budget.limit)}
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
      <button
        type="button"
        onClick={onBeginEdit}
        className="block w-full text-left focus-ring"
      >
        <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-style-body font-semibold text-text">
          <span className="min-w-0 wrap-break-word">
            {categoryLabel || "–"}
          </span>
          <span
            className={cn(
              "ml-auto flex max-w-full flex-wrap items-baseline justify-end gap-x-1.5 tabular-nums",
              showBalance && overLimit && "text-danger-strong dark:text-danger",
            )}
          >
            {showBalance && !overLimit && (
              <span className="text-style-label font-normal text-muted">
                {t.left}
              </span>
            )}
            {!showBalance ? (
              "••••"
            ) : exhaustedExactly ? (
              t.exhausted
            ) : (
              <Money
                amount={overLimit ? budget.limit - spent : remaining}
                kopecks={showKopecks}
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
              overLimit ? "bg-danger" : warnLimit ? "bg-warning" : "bg-finyk",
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

      {showProactiveAdvice && (proactiveText || proactiveLoading !== false) && (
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
                  <MorphChevron open={adviceOpen} className="text-subtle" />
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
            <div className="px-3 py-2.5 space-y-1.5 min-h-14" aria-busy="true">
              <Skeleton variant="text" className="w-full" />
              <Skeleton variant="text" className="w-4/5" />
            </div>
          )}
        </div>
      )}
      {isEditing && (
        <LimitEditSheet
          budget={budget}
          title={categoryLabel || t.editLimit}
          status={factText}
          expenseCategoryList={expenseCategoryList}
          existingBudgets={existingBudgets}
          onSave={onSave}
          onClose={onCancel}
          onDelete={onDelete}
        />
      )}
    </Card>
  );
}

export const LimitBudgetCard = memo(LimitBudgetCardComponent);
