/**
 * Last validated: 2027-01-02
 * Status: Active
 *
 * Денні ряди Фізрука для `get_daily_series` і «Звʼязків».
 */
import { isWorkingSet } from "@sergeant/fizruk-domain";
import { deviceDayKey } from "@sergeant/shared";
import {
  readFizrukDailyLog,
  readFizrukWorkouts,
} from "../fizrukActions/shared";

/** Обсяг або кількість тренувань по днях. */
export function readFizrukWorkoutMetric(
  kind: "workout_volume" | "workouts",
): Map<string, number> {
  const out = new Map<string, number>();
  const unmeasured = new Set<string>();
  for (const w of readFizrukWorkouts()) {
    if (!w.endedAt || !w.startedAt) continue;
    // Тренування — особиста подія: доба пристрою, не київська (ADR-0078).
    const day = deviceDayKey(new Date(w.startedAt));
    if (kind === "workouts") {
      out.set(day, (out.get(day) ?? 0) + 1);
    } else {
      const volume = (w.items ?? []).reduce(
        (s, item) =>
          s +
          (item.sets ?? []).reduce(
            // Незроблений рядок плану й розминка поза обʼємом (Фз-3 (в)).
            (ss, set) =>
              isWorkingSet(set)
                ? ss + (set.weightKg ?? 0) * (set.reps ?? 0)
                : ss,
            0,
          ),
        0,
      );
      if (volume > 0) out.set(day, (out.get(day) ?? 0) + volume);
      else unmeasured.add(day);
    }
  }
  // Турнік чи біг без ваги: тренування було, а кілограмів немає. Такий день
  // не відпочинок, тож `NaN` не дає йому стати структурним нулем.
  for (const day of unmeasured) if (!out.has(day)) out.set(day, NaN);
  return out;
}

/** Вага, сон, енергія або самопочуття дня. */
export function readFizrukDaily(
  kind: "weight" | "wellbeing" | "sleep" | "energy",
): Map<string, number> {
  const out = new Map<string, number>();
  const latest = new Map<string, number>();
  for (const e of readFizrukDailyLog()) {
    if (!e.at) continue;
    // Вага й самопочуття — запис про себе: доба пристрою (ADR-0078).
    const day = deviceDayKey(new Date(e.at));
    const value = {
      weight: e.weightKg,
      sleep: e.sleepHours,
      energy: e.energyLevel,
      wellbeing: e.moodScore ?? e.mood ?? null,
    }[kind];
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    // За день кілька записів: чинний останній за часом, а не за порядком у
    // журналі (новіші там перші, тож ранковий перекривав вечірній).
    const at = new Date(e.at).getTime();
    if (at < (latest.get(day) ?? -Infinity)) continue;
    latest.set(day, at);
    out.set(day, value);
  }
  return out;
}
