/**
 * Last validated: 2026-11-19
 * Status: Active
 */
import { useState } from "react";
import { cn } from "@shared/lib/ui/cn";
import { Button } from "@shared/components/ui/Button";
import { EmptyState } from "@shared/components/ui/EmptyState";
import { messages } from "@shared/i18n/uk";
import { fizrukPagesMessages } from "@shared/i18n/uk.fizrukPages";
import { formatDayMonth } from "@shared/lib/time/formatDate";
import { ReturnScale } from "./ReturnScale";
import { PrDot, PrRow } from "./PrRow";
import { fmtLoose } from "../../lib/numberFmt";

const t = fizrukPagesMessages.progress;

/** Скільки рекордів видно до «Усі N». */
const ROWS_SHOWN = 3;

export interface PrEntry {
  id: string;
  name: string;
  muscleGroup: string | null;
  best1rm: number;
  weightKg: number;
  reps: number;
  at: string;
  /**
   * Рекорд застарів — від останньої силової сесії вправи минуло більше за
   * поріг `ONE_RM_STALE_AFTER_DAYS` (канон `fizruk.md` §6).
   */
  isStale?: boolean;
  /** Поточний рівень помітно нижчий за пік. Констатація, не докір. */
  isRegression?: boolean;
  /** Відхилення поточного рівня від піка у відсотках (≤ 0 — просів). */
  deltaVsPeakPct?: number;
  /**
   * Орієнтир на сьогодні — знижений пік (`oneRmAging.reference1rm`).
   *
   * AI-DANGER: саме це число людина кладе на штангу, і саме воно тепер
   * стоїть у рядку головним. Пік лишається, але як підпис на краю шкали.
   * Помінявши їх місцями, знімемо захист, заради якого старіння 1RM
   * існує (канон `fizruk.md` §6).
   */
  reference1rm?: number;
  /** На скільки % орієнтир нижчий за пік. 0 — свіжа вправа. */
  reductionPct?: number;
  daysSinceLastSession?: number | null;
}

interface PrBoardProps {
  prs: readonly PrEntry[];
  prFilter: string;
  onPrFilterChange: (next: string) => void;
  /**
   * Українські назви PRIMARY-ГРУП (`FizrukData.PRIMARY_GROUPS_UK`), не
   * окремих мʼязів.
   *
   * AI-DANGER: до 2026-08-24 сюди приходив `musclesUk`, і збігалось воно
   * лише випадково — `quadriceps`/`biceps`/`calves` є в обох мапах, а
   * `chest`/`back`/`shoulders`/`core`/`glutes` — тільки в груповій. Тому
   * поруч із локалізованим «Квадрицепс» на фільтрі стояв сирий `chest`
   * (браузерне QA 2026-08-23). Пропс перейменовано навмисно: щоб наступний
   * виклик не міг тихо підставити не ту мапу.
   */
  primaryGroupsUk: Record<string, string> | undefined;
  onSelect: (id: string) => void;
}

/**
 * Strength PR leaderboard with a per-muscle-group filter strip. Extracted
 * from `Progress.tsx` to keep the page module under the 600-LOC ceiling
 * (Hard Rule #18) — mirrors the `Body/` sub-component split.
 */
export function PrBoard({
  prs,
  prFilter,
  onPrFilterChange,
  primaryGroupsUk,
  onSelect,
}: PrBoardProps) {
  const [expanded, setExpanded] = useState(false);
  const muscleGroups = [
    ...new Set(
      prs.map((p) => p.muscleGroup).filter((g): g is string => Boolean(g)),
    ),
  ].sort();
  const filtered =
    prFilter === "all" ? prs : prs.filter((p) => p.muscleGroup === prFilter);
  const visible = expanded ? filtered : prs.slice(0, ROWS_SHOWN);

  return (
    <section aria-label={t.records}>
      <h2 className="text-style-title text-text">{t.records}</h2>

      {/* Muscle group filter */}
      {expanded && muscleGroups.length > 1 && (
        <div className="flex gap-1.5 overflow-x-auto py-2 scrollbar-none">
          <button
            type="button"
            onClick={() => onPrFilterChange("all")}
            aria-pressed={prFilter === "all"}
            className={cn(
              "focus-ring shrink-0 px-3 min-h-[44px] rounded-lg text-style-caption transition-colors border",
              prFilter === "all"
                ? "bg-text text-bg border-text dark:text-bg"
                : "bg-panel border-control text-text hover:bg-panelHi",
            )}
          >
            {messages.fizruk.prBoard.filterAll}
          </button>
          {muscleGroups.map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => onPrFilterChange(g === prFilter ? "all" : g)}
              aria-pressed={prFilter === g}
              className={cn(
                "focus-ring shrink-0 px-3 min-h-[44px] rounded-lg text-style-caption transition-colors border whitespace-nowrap",
                prFilter === g
                  ? "bg-text text-bg border-text dark:text-bg"
                  : "bg-panel border-control text-text hover:bg-panelHi",
              )}
            >
              {primaryGroupsUk?.[g] || g}
            </button>
          ))}
        </div>
      )}

      {visible.length === 0 ? (
        <EmptyState
          compact
          title={
            prs.length === 0
              ? messages.fizruk.prBoard.emptyTitle
              : messages.fizruk.prBoard.emptyFilteredTitle
          }
          description={
            prs.length === 0
              ? messages.fizruk.prBoard.emptyDescription
              : messages.fizruk.prBoard.emptyFilteredDescription
          }
        />
      ) : (
        <ul className="divide-y divide-line">
          {visible.map((p) => {
            const reduced = (p.reductionPct ?? 0) > 0;
            const bestSet = `${fmtLoose(p.weightKg ?? 0)} ${messages.fizruk.kgUnit} × ${p.reps ?? 0}`;
            return (
              <PrRow
                key={p.id}
                name={p.name}
                // Після перерви головне число: знижений орієнтир, бо саме
                // його людина кладе на штангу (канон §6).
                value={
                  reduced
                    ? `${(p.reference1rm ?? p.best1rm).toFixed(0)} ${messages.fizruk.kgUnit}`
                    : bestSet
                }
                onSelect={() => onSelect(p.id)}
                facts={
                  <>
                    {p.at && (
                      <>
                        {formatDayMonth(new Date(p.at))}
                        <PrDot />
                      </>
                    )}
                    {(reduced ? t.reference : t.oneRep).replace(
                      "{n}",
                      p.best1rm.toFixed(0),
                    )}
                    {p.isStale && (
                      <>
                        <PrDot />
                        {messages.fizruk.prBoard.staleBadge}
                      </>
                    )}
                    {/* Регрес констатуємо нейтрально: факт, а не осуд. */}
                    {p.isRegression && (
                      <span className="tabular-nums">
                        <PrDot />
                        {messages.fizruk.prBoard.belowPeakPrefix}{" "}
                        {p.deltaVsPeakPct}%
                      </span>
                    )}
                  </>
                }
                footer={
                  /*
                    Шкала повернення лише там, де їй є що сказати: орієнтир
                    просів від піка або рекорд застарів (фідбек 2026-11-19;
                    переглядає рішення 2026-08-06 «шкала для всіх»). Повна
                    шкала й калькулятор — на сторінці вправи.
                  */
                  p.reductionPct != null && (reduced || p.isStale) ? (
                    <ReturnScale
                      peak1rm={p.best1rm}
                      reference1rm={p.reference1rm ?? p.best1rm}
                      reductionPct={p.reductionPct}
                      daysSinceLastSession={p.daysSinceLastSession ?? null}
                      isStale={p.isStale === true}
                    />
                  ) : null
                }
              />
            );
          })}
        </ul>
      )}
      {prs.length > ROWS_SHOWN && (
        <Button
          variant="text"
          className="-ml-2"
          aria-expanded={expanded}
          onClick={() => {
            // Згорнутий список показує топ усіх груп, тож і фільтр знімаємо.
            if (expanded) onPrFilterChange("all");
            setExpanded(!expanded);
          }}
        >
          {expanded
            ? t.collapse
            : t.allRecords.replace("{n}", String(prs.length))}
        </Button>
      )}
    </section>
  );
}
