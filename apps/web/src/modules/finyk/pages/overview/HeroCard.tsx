import { memo } from "react";
import { Card } from "@shared/components/ui/Card";
import { Button } from "@shared/components/ui/Button";
import { Money } from "@shared/components/ui/Money";
import { messages } from "@shared/i18n";
import { MonthStrip, type MonthStripDay } from "./MonthStrip";
interface HeroCardProps {
  /**
   * `null` коли місячний план витрат не заданий — тоді замість числа
   * рендериться CTA «Постав план». Див. AI-CONTEXT у `useOverviewData`:
   * без плану будь-яке «можна сьогодні» — це похідна від уже витраченого,
   * а не бюджет.
   */
  dayBudget?: number | null;
  /**
   * Головне число hero (спека `finyk-hero-month-strip.md` § Рішення
   * дизайну, п.2) — «Лишилось на сьогодні» = `dayBudget − todaySpent`.
   * `null` РІВНО тоді, коли `dayBudget === null` (плану немає) — без цієї
   * гілки `null − todaySpent` дав би в JS `-todaySpent`, тобто без плану
   * hero показав би бадьоре «−N ₴ понад бюджет дня» замість CTA
   * «Постав план».
   */
  todayRemaining?: number | null;
  todaySpent?: number;
  /**
   * Скільки валютних підписок місяця поза нормою через відсутній курс
   * (OD-29-5): коли більше нуля, під підписом норми стоїть коротка примітка.
   */
  unconvertedSubscriptions?: number;
  /** Стрічка місяця — по одному елементу на кожен день (`MonthStrip`). */
  dailySpend?: MonthStripDay[];
  todayKey?: string;
  /** Витрати місяця (підсумок під стрічкою). */
  spent?: number;
  planExpense?: number;
  hasExpensePlan?: boolean;
  spendPlanRatio?: number;
  showBalance?: boolean;
  /** Відкриває Планування, щоб задати місячний план. */
  onSetPlan?: (() => void) | undefined;
  /** Тап по клітинці стрічки → `/finyk/transactions?date=YYYY-MM-DD`. */
  onOpenDay?: ((dayKey: string) => void) | undefined;
}

const copy = messages.finykRedesign;

/** `"2026-12-21"` → «Грудень». */
function monthTitle(dayKey: string | undefined): string {
  const [y, m] = (dayKey ?? "").split("-").map(Number);
  if (!y || !m) return messages.finyk.monthRow.label;
  const name = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("uk-UA", {
    month: "long",
    timeZone: "UTC",
  });
  return name.charAt(0).toLocaleUpperCase("uk") + name.slice(1);
}

const HeroCardImpl = function HeroCard({
  dayBudget = null,
  todayRemaining = null,
  todaySpent = 0,
  unconvertedSubscriptions = 0,
  dailySpend = [],
  todayKey = "",
  spent = 0,
  planExpense = 0,
  hasExpensePlan = false,
  spendPlanRatio = 0,
  showBalance = true,
  onSetPlan,
  onOpenDay,
}: HeroCardProps) {
  // Hero несе ярлик, число, одну дію, стрічку і один рядок-підсумок.
  return (
    <Card prominence="hero" tone="finyk" padding="lg" className="text-text">
      <p className="text-style-overline text-finyk-tint-label">
        {todayRemaining === null
          ? copy.dayPlan
          : todayRemaining < 0
            ? copy.todayDeficit
            : copy.todayAvailable}
      </p>
      {todayRemaining === null ? (
        <div className="mt-2">
          <p className="text-style-headline text-text">{copy.noDayPlan}</p>
          {onSetPlan && (
            <Button variant="outline" className="mt-3" onClick={onSetPlan}>
              {copy.setPlan}
            </Button>
          )}
        </div>
      ) : (
        <>
          <div className="mt-2 text-style-display text-text">
            {showBalance ? (
              <Money amount={todayRemaining} animate tone="inherit" />
            ) : (
              "••••"
            )}
          </div>
          <p
            data-testid="hero-today-subline"
            className="mt-2 text-style-label text-text"
          >
            {copy.spentToday}{" "}
            {showBalance ? (
              <>
                <Money amount={todaySpent} tone="inherit" /> {copy.spentOf}{" "}
                <Money amount={dayBudget ?? 0} tone="inherit" />
              </>
            ) : (
              `•••• ${copy.spentOf} ••••`
            )}
          </p>
          {unconvertedSubscriptions > 0 && (
            <p
              data-testid="hero-day-plan-no-rate"
              className="mt-1 text-style-caption text-muted"
            >
              {copy.dayPlanNoRate}
            </p>
          )}
        </>
      )}
      {dailySpend.length > 0 && (
        <div className="mt-5">
          <MonthStrip
            days={dailySpend}
            todayKey={todayKey}
            dayBudget={dayBudget}
            showBalance={showBalance}
            onOpenDay={(key) => onOpenDay?.(key)}
          />
        </div>
      )}
      <p
        data-testid="hero-strip-footer"
        className="mt-3 flex flex-wrap justify-between gap-x-3 text-style-label font-semibold text-text tabular-nums"
      >
        <span>{monthTitle(todayKey || dailySpend[0]?.dayKey)}</span>
        <span>
          {showBalance ? <Money amount={spent} tone="inherit" /> : "••••"}
          {hasExpensePlan && (
            <>
              {" "}
              {copy.spentOf}{" "}
              {showBalance ? (
                <Money amount={planExpense} tone="inherit" />
              ) : (
                "••••"
              )}
              {spendPlanRatio > 1 && ` · ${copy.overPlanInline}`}
            </>
          )}
        </span>
      </p>
    </Card>
  );
};
export const HeroCard = memo(HeroCardImpl);
