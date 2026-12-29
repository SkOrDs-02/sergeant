import {
  epley1rm,
  isWorkingSet,
  type Workout,
  type WorkoutItem,
  type WorkoutSet,
} from "@sergeant/fizruk-domain";
import { itemHasVolume } from "@sergeant/fizruk-domain/domain";
import { dateKeyFromDate } from "@sergeant/fizruk-domain/domain/plan/calendar";
import { formatShortDate } from "./dateFmt";

export interface ExerciseProgressPoint {
  value: number;
  dateLabel: string;
}

interface ExerciseHistoryEntry {
  workout: Pick<Workout, "startedAt">;
  item: WorkoutItem;
}

interface WeekBucket {
  maxRm: number;
  vol: number;
  date: Date;
}

export function buildStrengthProgressData(history: ExerciseHistoryEntry[]): {
  rmPoints: ExerciseProgressPoint[];
  volPoints: ExerciseProgressPoint[];
} {
  const byWeek = new Map<string, WeekBucket>();
  for (const { workout, item } of history) {
    if (item?.type !== "strength" || !workout?.startedAt) continue;
    const weekStart = startOfLocalIsoWeek(new Date(workout.startedAt));
    const key = dateKeyFromDate(weekStart);
    const sets: WorkoutSet[] = item.sets ?? [];
    let maxRm = 0;
    let vol = 0;
    // «Лише повтори»: вага — залишок, поза 1RM і обʼємом (як тоннаж).
    const hasVolume = itemHasVolume(item);
    for (const s of sets) {
      // Розминка й незроблене поза обʼємом і 1RM (П-Фз3-1, спека прапорця).
      if (!hasVolume || !isWorkingSet(s)) continue;
      const rm = epley1rm(s.weightKg, s.reps);
      if (rm > maxRm) maxRm = rm;
      vol += (Number(s.weightKg) || 0) * (Number(s.reps) || 0);
    }
    const existing = byWeek.get(key) ?? { maxRm: 0, vol: 0, date: weekStart };
    byWeek.set(key, {
      maxRm: Math.max(existing.maxRm, maxRm),
      vol: existing.vol + vol,
      date: existing.date,
    });
  }

  const sorted = [...byWeek.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-12);

  const weekLabel = (date: Date) => {
    if (sorted.length !== 1) return formatProgressDate(date);
    const end = new Date(date);
    // eslint-disable-next-line sergeant-design/prefer-kyiv-time -- ADR-0078: межі тижня за календарем пристрою
    end.setDate(date.getDate() + 6);
    return new Intl.DateTimeFormat("uk-UA", {
      day: "numeric",
      month: "long",
    }).formatRange(date, end);
  };
  const rmPoints = sorted.map(([, v]) => ({
    value: Math.round(v.maxRm),
    dateLabel: weekLabel(v.date),
  }));
  const volPoints = sorted.map(([, v]) => ({
    value: Math.round(v.vol),
    dateLabel: weekLabel(v.date),
  }));
  return { rmPoints, volPoints };
}

export function startOfLocalIsoWeek(d: Date): Date {
  const weekStart = new Date(d);
  // fizruk is a device-local personal module; a workout's week bucket
  // follows the device clock the same way its day-key does (ADR-0078).
  // eslint-disable-next-line sergeant-design/prefer-kyiv-time -- ADR-0078: see comment above
  weekStart.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  weekStart.setHours(0, 0, 0, 0);
  return weekStart;
}

function formatProgressDate(d: Date): string {
  return formatShortDate(d);
}
