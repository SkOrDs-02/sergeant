import { useRootFontScale } from "@shared/hooks/useRootFontScale";
import { useMinuteNow } from "@shared/hooks/useMinuteNow";
import { useFirstCloudPullPhase } from "@shared/hooks/useFirstCloudPullPhase";
/**
 * Hero хаба «Витрати сьогодні» (redesign v3, H.2): тинт Фініка, число дня
 * 40 px, «₴ · ще N» до плану дня і лінія накопичених витрат від 06:00 до
 * 23:00 проти пунктиру плану. Єдина тинтована поверхня екрана.
 *
 * Дані: знімок quick-stats Фініка (`todaySpent`, `todayPoints`, `dayPlan`),
 * той самий, з якого читає панель модулів. План дня рахує писач Фініка
 * через канонічний селектор `getFinykDayPlan`, включно з регулярними платежами.
 *
 * Last validated: 2026-10-09
 * Status: Active
 */
import { useMemo } from "react";
import { deviceDayKey, formatNumberUk } from "@sergeant/shared";
import { Button } from "@shared/components/ui/Button";
import { Card } from "@shared/components/ui/Card";
import { FirstCloudPullGate } from "@shared/components/ui/EmptyState";
import { Icon } from "@shared/components/ui/Icon";
import { openHubModuleWithAction } from "@shared/lib/modules/hubNav";
import { formatDayMonth } from "@shared/lib/time/formatDate";
import { getKyivDateParts, getKyivDayKey } from "@shared/lib/time/kyivTime";
import { coreMessages } from "@shared/i18n/uk.core";
import { isFinykBalanceHidden, maskAmount } from "@finyk/lib/balanceVisibility";
import { readFreshFinykQuickStatsRaw } from "@finyk/lib/quickStatsSnapshot";
import { cn } from "@shared/lib/ui/cn";
import { buildSpendLine, LINE_H, LINE_W, placeNowLabel } from "./spendHeroLine";

interface SpendSnapshot {
  todaySpent: number;
  dayPlan: number | null;
  todayPoints: Array<[number, number]>;
}

function readSnapshot(nowMs: number): SpendSnapshot | null {
  const raw = readFreshFinykQuickStatsRaw(nowMs);
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as Partial<SpendSnapshot>;
    if (typeof s.todaySpent !== "number") return null;
    return {
      todaySpent: s.todaySpent,
      dayPlan: typeof s.dayPlan === "number" ? s.dayPlan : null,
      todayPoints: Array.isArray(s.todayPoints) ? s.todayPoints : [],
    };
  } catch {
    return null;
  }
}

const pad = (n: number) => String(n).padStart(2, "0");

export interface HubSpendHeroProps {
  /** Тік сховища з батька: перечитати знімок після запису у Фініку. */
  storageBump?: number | undefined;
}

export function HubSpendHero({ storageBump }: HubSpendHeroProps) {
  const t = coreMessages.hub.spendHero;
  const balanceHidden = isFinykBalanceHidden();
  const formatAmount = (amount: number) =>
    maskAmount(
      formatNumberUk(amount, { maximumFractionDigits: 0 }),
      balanceHidden,
    );
  // Refresh the clock each minute and when the browser resumes.
  // The line must not clip new transactions to the original mount hour.
  const nowMs = useMinuteNow();
  const view = useMemo(() => {
    void storageBump;
    const snap = readSnapshot(nowMs);
    if (!snap) return null;
    const { hour, minute } = getKyivDateParts(nowMs);
    const nowMinute = hour * 60 + minute;
    return {
      ...snap,
      nowLabel: `${pad(hour)}:${pad(minute)}`,
      line: buildSpendLine(snap.todayPoints, nowMinute, snap.dayPlan),
    };
  }, [storageBump, nowMs]);
  // Гроші рахуються за Києвом. Коли на телефоні ще (або вже) інший день,
  // «сьогодні» суперечило б даті в шапці, тож називаємо день прямо.
  const kyivDay = getKyivDayKey(nowMs);
  const label =
    kyivDay === deviceDayKey(nowMs)
      ? t.label
      : t.labelKyivDay.replace(
          "{date}",
          formatDayMonth(new Date(nowMs), { timeZone: "Europe/Kyiv" }),
        );
  const firstPullPhase = useFirstCloudPullPhase();
  const fontScale = useRootFontScale();

  if (!view) return null;
  const nowPlacement = placeNowLabel(view.line.now.x, fontScale);
  // bv-first-pull-gaps: «0 ₴» на новому пристрої до кінця першого pull
  // виглядав як правдивий нуль дня. Поки операції ще їдуть з хмари, hero
  // показує той самий стан, що й порожні стани модулів.
  if (firstPullPhase !== "idle" && view.todaySpent === 0) {
    return (
      <Card
        as="section"
        prominence="hero"
        tone="finyk"
        padding="none"
        aria-label={label}
        data-testid="hub-spend-hero"
        className="px-4 py-3.5"
      >
        <div className="text-style-overline text-finyk-tint-label">{label}</div>
        <FirstCloudPullGate compact>{null}</FirstCloudPullGate>
      </Card>
    );
  }
  // Одна операція повторила б суму дня: лінія має зміст від двох точок.
  const hasPoints = view.todayPoints.length > 1;
  const left = view.dayPlan === null ? null : view.dayPlan - view.todaySpent;

  return (
    <Card
      as="section"
      prominence="hero"
      tone="finyk"
      padding="none"
      aria-label={label}
      data-testid="hub-spend-hero"
      className="px-4 py-3.5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-style-overline text-finyk-tint-label">
        <span>{label}</span>
        <span className="tnum">
          {view.dayPlan === null
            ? t.noPlan
            : `${t.plan} ${formatAmount(view.dayPlan)}`}
        </span>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 text-style-display tnum text-text">
          {formatAmount(view.todaySpent)}{" "}
          <span
            className={cn(
              "text-style-label-lg font-medium tracking-normal",
              left !== null && left < 0 ? "text-danger-strong" : "text-muted",
            )}
          >
            ₴
            {left !== null &&
              ` · ${left < 0 ? t.over : t.left} ${formatAmount(Math.abs(left))}`}
          </span>
        </p>
        {/* Тиха дія (рішення власника 2026-11-19): той самий інтент, що пошук
            «Додати витрату» і клавіша N; форма відкривається в Фініку.
            `text` - канонічна тиха дія в рядку (v3.1): без заливки й hue
            модуля, зона дотику 44 px задана самим варіантом. */}
        <Button
          variant="text"
          className="-mr-2 ml-auto shrink-0"
          aria-label={t.addExpenseAria}
          onClick={() =>
            openHubModuleWithAction("finyk", "add_expense", "hub_dashboard")
          }
        >
          <Icon name="plus" size="sm" aria-hidden />
          {t.addExpense}
        </Button>
      </div>
      {/* Шкала дня без жодної витрати показувала пласку лінію й мітки
          «06:00 … 23:00» без змісту (слоп-аудит 2026-12). */}
      {hasPoints && (
        <>
          <svg
            width="100%"
            height={LINE_H}
            viewBox={`0 0 ${LINE_W} ${LINE_H}`}
            preserveAspectRatio="none"
            aria-hidden
            className="mt-2.5 block"
          >
            {view.line.planY !== null && (
              <line
                x1={0}
                x2={LINE_W}
                y1={view.line.planY}
                y2={view.line.planY}
                className="stroke-finyk-tint-label"
                strokeOpacity={0.5}
                strokeWidth={1}
                strokeDasharray="3 3"
                vectorEffect="non-scaling-stroke"
              />
            )}
            <path
              d={view.line.path}
              fill="none"
              className="stroke-chart-finyk"
              strokeWidth={2.5}
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
            <circle
              cx={view.line.now.x}
              cy={view.line.now.y}
              r={4}
              className="fill-chart-finyk"
            />
          </svg>
          <div className="relative mt-1 text-style-overline tnum text-finyk-tint-label">
            {/* Невидимий рядок тримає висоту: усі три мітки абсолютні. */}
            <span className="invisible" aria-hidden>
              00:00
            </span>
            {nowPlacement.showStart && (
              <span className="absolute left-0 top-0">06:00</span>
            )}
            <span
              className={cn(
                "absolute top-0 whitespace-nowrap text-text",
                nowPlacement.align === "center" && "-translate-x-1/2",
                nowPlacement.align === "end" && "-translate-x-full",
              )}
              style={{ left: `${nowPlacement.leftPct}%` }}
            >
              {view.nowLabel}
            </span>
            {nowPlacement.showEnd && (
              <span className="absolute right-0 top-0">23:00</span>
            )}
          </div>
        </>
      )}
    </Card>
  );
}
