import { useDeviceDayKey } from "@shared/hooks/useDeviceDayKey";
import { useMemo } from "react";
import { Measure } from "@shared/components/ui/Measure";
import { habitCompletionRate } from "../lib/streaks";
import { anchoredTodayKey } from "../lib/dayAnchor";
import {
  dateKeyMinusDays,
  isFlexibleHabit,
  roundedCompletionCounts,
} from "@sergeant/routine-domain";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import { Card } from "@shared/components/ui/Card";
import type { Habit, RoutineState } from "../lib/types";

/**
 * Пороги показу «Найслабша». Блок «найкраща й найгірша» при малій різниці
 * читається як докір: дві звички з 80% і 78% не «сильна й слабка». Тому
 * найслабшу показуємо лише коли є з чого вибирати (звичок ≥ 3) і розрив
 * між найкращою та найгіршою вагомий (≥ 15 відсоткових пунктів).
 */
export const WEAKEST_MIN_HABITS = 3;
export const WEAKEST_MIN_GAP = 0.15;

export interface HabitLeadersBlockProps {
  habits: Habit[];
  completions: RoutineState["completions"];
  /** «Не зміг» виходить зі знаменника (канон §5, П-18 (А) 2026-11-18). */
  skips?: RoutineState["skips"];
}

export function HabitLeadersBlock({
  habits,
  completions,
  skips,
}: HabitLeadersBlockProps) {
  const dayKey = useDeviceDayKey();

  const { best, worst } = useMemo(() => {
    void dayKey;
    const active = habits.filter((h) => !h.archived);
    if (active.length === 0) return { best: null, worst: null };

    // Device-local inclusive 30-day window (today + 29 days back),
    // same anchor as the rest of web-routine (ADR-0078, cutover 2026-09-01).
    const endKey = anchoredTodayKey();
    const startKey = dateKeyMinusDays(endKey, 29);

    const rates = active
      .map((h) => {
        const r = habitCompletionRate(
          h,
          completions[h.id] || [],
          startKey,
          endKey,
          { skips: skips?.[h.id], pausedFrom: endKey },
        );
        // Лічильник «N/M» цілий, відсоток — з точних значень (v27).
        return {
          habit: h,
          ...r,
          counts: roundedCompletionCounts(r.completed, r.scheduled),
          // Гнучка звичка: лише відсоток (рішення власника 2026-11-29).
          percentOnly: isFlexibleHabit(h),
        };
      })
      .filter((r) => r.scheduled > 0);

    if (rates.length === 0) return { best: null, worst: null };

    rates.sort((a, b) => b.rate - a.rate);
    const best = rates[0];
    const lowest = rates[rates.length - 1];
    const worst =
      rates.length >= WEAKEST_MIN_HABITS &&
      lowest &&
      best &&
      // Епсилон проти плаваючої крапки: 0.15 мусить рахуватись порогом.
      best.rate - lowest.rate >= WEAKEST_MIN_GAP - 1e-9
        ? lowest
        : null;

    if (best && worst && worst.habit.id === best.habit.id)
      return { best, worst: null };

    return { best, worst };
  }, [habits, completions, skips, dayKey]);

  if (!best) return null;

  return (
    <Card>
      <SectionHeading as="p" size="lg" className="mb-3">
        {worst ? "Найстабільніша й найслабша" : "Найстабільніша"} · 30 днів
      </SectionHeading>
      <div className="divide-y divide-line">
        <div className="py-3">
          <p className="text-style-label text-muted mb-1">Найстабільніша</p>
          <p className="text-style-label-lg font-semibold text-text [overflow-wrap:anywhere]">
            {best.habit.name}
          </p>
          <p className="text-style-label text-muted mt-0.5 tabular-nums">
            <Measure value={Math.round(best.rate * 100)} unit="%" />
            {!best.percentOnly &&
              ` · ${best.counts.completed}/${best.counts.scheduled}`}
          </p>
        </div>
        {worst && (
          <div className="py-3">
            <p className="text-style-label text-muted mb-1">Найслабша</p>
            <p className="text-style-label-lg font-semibold text-text [overflow-wrap:anywhere]">
              {worst.habit.name}
            </p>
            <p className="text-style-label text-muted mt-0.5 tabular-nums">
              <Measure value={Math.round(worst.rate * 100)} unit="%" />
              {!worst.percentOnly &&
                ` · ${worst.counts.completed}/${worst.counts.scheduled}`}
            </p>
          </div>
        )}
      </div>
    </Card>
  );
}
