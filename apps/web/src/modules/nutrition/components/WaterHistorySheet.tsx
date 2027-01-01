/**
 * Last validated: 2026-07-26
 * Status: Active
 *
 * Tapped from `WaterTrackerCard` — shows the last-7-days bar chart, 7/30-day
 * averages, current goal streak, and a 14-day list. Значення за день можна
 * виправити (`onSetDay`, 0..10000 мл): забув додати вчора або помилився.
 */
import { useState } from "react";
import {
  getWaterLastNDays,
  getWaterAverageMl,
  getWaterLoggedDays,
  getWaterStreak,
  getPreviousWaterDayKey,
  todayISODate,
  type WaterLog,
} from "@sergeant/nutrition-domain";
import { Sheet } from "@shared/components/ui/Sheet";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import { Stat } from "@shared/components/ui/Stat";
import { EmptyState } from "@shared/components/ui/EmptyState";
import { cn } from "@shared/lib/ui/cn";
import { messages } from "@shared/i18n/uk";
import { formatDateShort } from "@shared/lib/time/formatDate";
import { Button } from "@shared/components/ui/Button";
import { Input } from "@shared/components/ui/Input";
import { keepFieldFocusProps } from "@shared/lib/ui/keepFieldFocus";
import { fmt } from "./WaterTrackerCard";
import { WATER_DAY_MAX_ML, WATER_DAY_MIN_ML } from "../lib/waterDayLimits";

const WEEKDAYS_UK = ["Нд", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];

/**
 * Заголовок секції зі старішими записами.
 *
 * AI-NOTE: літерал тут, а не в `messages.nutrition.waterHistory`, свідомо —
 * правка тримається в межах модуля Харчування, спільний i18n-файл не
 * чіпається. Переїде в `messages`, коли поруч зʼявиться друга причина його
 * редагувати.
 */
const EARLIER_TITLE = "Раніше";

function weekdayLabel(dayKey: string): string {
  const [y = 1970, m = 1, d = 1] = dayKey.split("-").map(Number);
  return WEEKDAYS_UK[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] ?? "";
}

function dayListLabel(dayKey: string, todayKey: string, yesterdayKey: string) {
  if (dayKey === todayKey) return "Сьогодні";
  if (dayKey === yesterdayKey) return "Вчора";
  const [y = 1970, m = 1, d = 1] = dayKey.split("-").map(Number);
  return formatDateShort(new Date(Date.UTC(y, m - 1, d)), {
    timeZone: "UTC",
  });
}

export interface WaterHistorySheetProps {
  open: boolean;
  onClose: () => void;
  log: WaterLog;
  goalMl?: number;
  /** Виправити обсяг за день; `false` — запис відхилено. Без нього історія лише для читання. */
  onSetDay?: ((dayKey: string, ml: number) => boolean) | undefined;
  storageErr?: string;
}

const t = messages.nutrition.waterHistory;
const te = messages.nutrition.waterDayEdit;
const invalidAmount = te.invalid
  .replace("{min}", String(WATER_DAY_MIN_ML))
  .replace("{max}", String(WATER_DAY_MAX_ML));

export function WaterHistorySheet({
  open,
  onClose,
  log,
  goalMl = 0,
  onSetDay,
  storageErr = "",
}: WaterHistorySheetProps) {
  const [editing, setEditing] = useState<{
    dayKey: string;
    value: string;
    err: "" | "invalid" | "rejected";
  } | null>(null);
  const label = (dayKey: string) =>
    dayListLabel(
      dayKey,
      todayISODate(),
      getPreviousWaterDayKey(todayISODate()),
    );
  const commitEdit = () => {
    if (!editing || !onSetDay) return;
    const n = Number(editing.value);
    if (
      editing.value.trim() === "" ||
      !Number.isFinite(n) ||
      Math.round(n) < WATER_DAY_MIN_ML ||
      Math.round(n) > WATER_DAY_MAX_ML
    ) {
      setEditing({ ...editing, err: "invalid" });
      return;
    }
    if (!onSetDay(editing.dayKey, n)) {
      setEditing({ ...editing, err: "rejected" });
      return;
    }
    setEditing(null);
  };
  const renderDay = (d: { dayKey: string; ml: number }) => {
    const pct = goalMl > 0 ? Math.round((d.ml / goalMl) * 100) : null;
    if (editing?.dayKey === d.dayKey) {
      return (
        <li key={d.dayKey} className="py-2 text-style-body">
          <div className="text-text mb-1.5">{label(d.dayKey)}</div>
          <div className="flex items-center gap-2">
            <Input
              value={editing.value}
              onChange={(e) =>
                setEditing({
                  ...editing,
                  // Мінус не вирізаємо: «-5» мусить дати помилку меж, а не
                  // мовчки стати «5» мл.
                  value: e.target.value.replace(/[^\d-]/g, ""),
                  err: "",
                })
              }
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  commitEdit();
                } else if (e.key === "Escape") {
                  // Закриває правку, а не весь аркуш.
                  e.preventDefault();
                  e.stopPropagation();
                  e.nativeEvent.stopImmediatePropagation();
                  setEditing(null);
                }
              }}
              inputMode="numeric"
              placeholder={te.unit}
              aria-label={te.fieldAria.replace("{day}", label(d.dayKey))}
              // eslint-disable-next-line jsx-a11y/no-autofocus -- фокус лише після тапу «Змінити»
              autoFocus
            />
            <Button
              type="button"
              variant="solid"
              size="sm"
              {...keepFieldFocusProps}
              onClick={commitEdit}
            >
              {te.save}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              {...keepFieldFocusProps}
              onClick={() => setEditing(null)}
            >
              {te.cancel}
            </Button>
          </div>
          {editing.err && (
            <div
              role="alert"
              className="mt-1 text-style-caption text-danger-strong"
            >
              {editing.err === "rejected" && storageErr
                ? storageErr
                : invalidAmount}
            </div>
          )}
        </li>
      );
    }
    return (
      <li
        key={d.dayKey}
        className="flex flex-wrap items-center justify-between gap-x-2 py-2 text-style-body"
      >
        <span className="text-text">{label(d.dayKey)}</span>
        <span className="ml-auto flex flex-wrap items-center justify-end gap-x-2">
          <span className="tabular-nums font-medium text-text">
            {fmt(d.ml)}
            {pct !== null && ` · ${pct}${t.goalPctSuffix}`}
          </span>
          {onSetDay && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() =>
                setEditing({ dayKey: d.dayKey, value: String(d.ml), err: "" })
              }
              aria-label={te.editAria.replace("{day}", label(d.dayKey))}
            >
              {te.edit}
            </Button>
          )}
        </span>
      </li>
    );
  };
  const week = getWaterLastNDays(log, 7);
  const last14 = getWaterLastNDays(log, 14).slice().reverse();
  const avg7 = getWaterAverageMl(log, 7);
  const avg30 = getWaterAverageMl(log, 30);
  const streak = getWaterStreak(log, goalMl);
  // Дефект: і графік, і список — фіксовані вікна від «сьогодні», тож
  // 15 л, залиті три тижні тому, не показувались НІДЕ, а порожній стан
  // ще й запевняв, що історії немає. Тому «чи є дані» рахуємо по всьому
  // журналу, а дні поза 14-денним вікном виносимо окремою секцією.
  const loggedDays = getWaterLoggedDays(log);
  const recentKeys = new Set(last14.map((d) => d.dayKey));
  const earlierDays = loggedDays.filter((d) => !recentKeys.has(d.dayKey));
  const hasAnyData = loggedDays.length > 0;

  // ADR-0078: день пристрою, а не Kyiv — той самий ключ, під яким трекер
  // (useWaterTracker → nutrition-domain waterLog) реально пише "сьогодні".
  const maxMl = Math.max(goalMl, ...week.map((d) => d.ml), 1);
  const goalPct = goalMl > 0 ? Math.min(100, (goalMl / maxMl) * 100) : null;

  return (
    <Sheet open={open} onClose={onClose} title={t.title}>
      {!hasAnyData ? (
        <div className="flex flex-col gap-3">
          <EmptyState
            compact
            title={onSetDay ? te.emptyEditable : t.emptyTitle}
          />
          {onSetDay && (
            // Історії ще немає, а внести воду за минулий день ніде: показуємо
            // останні 7 днів із нулями, кожен можна виправити.
            <ul className="flex flex-col divide-y divide-line">
              {week.slice().reverse().map(renderDay)}
            </ul>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          <div>
            <div className="text-style-caption text-subtle mb-2">
              {t.weekChartTitle}
            </div>
            <div className="relative h-24 flex items-end gap-2">
              {goalPct !== null && (
                <div
                  className="absolute left-0 right-0 border-t border-dashed border-chart-nutrition/50"
                  style={{ bottom: `${goalPct}%` }}
                  aria-hidden="true"
                />
              )}
              {week.map((d) => {
                const met = goalMl > 0 && d.ml >= goalMl;
                const pct = Math.max(2, (d.ml / maxMl) * 100);
                return (
                  <div
                    key={d.dayKey}
                    className={cn(
                      "flex-1 rounded-t-[3px] transition-[height]",
                      d.ml > 0
                        ? met
                          ? "bg-chart-nutrition"
                          : "bg-chart-nutrition/40"
                        : "bg-line/40",
                    )}
                    style={{ height: `${d.ml > 0 ? pct : 2}%` }}
                  />
                );
              })}
            </div>
            {/* Поза блоком графіка: підпис не піднімає стовпчики над лінією цілі. */}
            <div className="mt-1 flex gap-2">
              {week.map((d) => (
                <span
                  key={d.dayKey}
                  className="min-w-0 flex-1 text-center text-style-caption text-subtle"
                >
                  {weekdayLabel(d.dayKey)}
                </span>
              ))}
            </div>
          </div>

          {/* rem: з великим текстом колонок менше, і підписи не накладаються. */}
          <div className="grid grid-cols-[repeat(auto-fit,minmax(5.5rem,1fr))] gap-3">
            <Stat label={t.avg7Label} value={fmt(avg7)} size="sm" />
            <Stat label={t.avg30Label} value={fmt(avg30)} size="sm" />
            {goalMl > 0 && (
              <Stat
                label={t.streakLabel}
                value={`${streak} ${t.streakUnit}`}
                size="sm"
              />
            )}
          </div>

          <div>
            <SectionHeading as="div" size="md" className="mb-2">
              {t.dayListTitle}
            </SectionHeading>
            <ul className="flex flex-col divide-y divide-line">
              {last14.map(renderDay)}
            </ul>
          </div>

          {earlierDays.length > 0 && (
            <div>
              <SectionHeading as="div" size="md" className="mb-2">
                {EARLIER_TITLE}
              </SectionHeading>
              <ul className="flex flex-col divide-y divide-line">
                {earlierDays.map(renderDay)}
              </ul>
            </div>
          )}
        </div>
      )}
    </Sheet>
  );
}
