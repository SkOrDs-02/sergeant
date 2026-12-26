/**
 * Status: Active
 *
 * Факти під hero Огляду рядками «назва, значення» (рішення власника
 * 2026-12-22): останнє тренування, серія, свіжий рекорд. Замінює картку
 * «Останні тренування», смужку серії в hero і плашку рекорду з обрізаною
 * назвою вправи. Рядка без даних немає, нулів не показуємо.
 */
import type { ReactNode } from "react";
import { pluralDays, pluralUa, pluralWeeks } from "@sergeant/shared";
import { Icon } from "@shared/components/ui/Icon";
import { messages } from "@shared/i18n/uk";
import type { PrLatest } from "../../hooks/usePrLatest";
import { fmtLoose } from "../../lib/numberFmt";

/** Рекорд старший за два тижні вже не новина. */
const PR_DISPLAY_WINDOW_DAYS = 14;

export interface DashboardFactsProps {
  /** Найновіше завершене тренування. */
  readonly last: { readonly label: string; readonly daysAgo: number } | null;
  readonly onOpenJournal: () => void;
  readonly streakWeeks: number;
  readonly weeklyWorkoutsCount: number;
  readonly pr: PrLatest | null;
}

function daysAgoLabel(days: number): string {
  const copy = messages.fizruk.dashboardFacts;
  if (days <= 0) return copy.today;
  if (days === 1) return copy.yesterday;
  return `${days} ${pluralDays(days)} ${copy.ago}`;
}

function workoutsLabel(n: number): string {
  return `${n} ${pluralUa(n, {
    one: "тренування",
    few: "тренування",
    many: "тренувань",
  })}`;
}

function FactText({ title, detail }: { title: string; detail?: ReactNode }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="block hyphens-auto text-style-body font-semibold text-text [overflow-wrap:anywhere]">
        {title}
      </span>
      {detail && (
        <span className="block text-style-label text-muted [overflow-wrap:anywhere]">
          {detail}
        </span>
      )}
    </span>
  );
}

const ROW = "flex min-h-14 w-full items-center gap-3 py-1 text-left";
const VALUE = "shrink-0 text-style-body tabular-nums text-text";

export function DashboardFacts({
  last,
  onOpenJournal,
  streakWeeks,
  weeklyWorkoutsCount,
  pr,
}: DashboardFactsProps) {
  const copy = messages.fizruk.dashboardFacts;
  const freshPr = pr && pr.daysAgo <= PR_DISPLAY_WINDOW_DAYS ? pr : null;
  if (!last && streakWeeks <= 0 && weeklyWorkoutsCount <= 0 && !freshPr)
    return null;

  return (
    <ul aria-label={copy.ariaLabel} className="divide-y divide-line">
      {last && (
        <li>
          <button
            type="button"
            onClick={onOpenJournal}
            className={`${ROW} rounded-lg focus-ring`}
          >
            <FactText title={copy.last} detail={last.label} />
            <span className={VALUE}>{daysAgoLabel(last.daysAgo)}</span>
            <Icon
              name="chevron-right"
              size="sm"
              className="text-muted"
              aria-hidden
            />
          </button>
        </li>
      )}
      {streakWeeks > 0 ? (
        <li className={ROW}>
          <FactText
            title={copy.streak}
            detail={
              weeklyWorkoutsCount > 0 &&
              `${workoutsLabel(weeklyWorkoutsCount)} ${copy.thisWeek}`
            }
          />
          <span className={VALUE}>
            {streakWeeks} {pluralWeeks(streakWeeks)}
          </span>
        </li>
      ) : (
        weeklyWorkoutsCount > 0 && (
          <li className={ROW}>
            <FactText title={copy.week} />
            <span className={VALUE}>{workoutsLabel(weeklyWorkoutsCount)}</span>
          </li>
        )
      )}
      {freshPr && (
        <li className={ROW}>
          <FactText
            title={messages.fizruk.recordLabel}
            detail={freshPr.exerciseName}
          />
          <span className={VALUE}>
            {fmtLoose(freshPr.weightKg)} {messages.fizruk.kgUnit}
          </span>
        </li>
      )}
    </ul>
  );
}
