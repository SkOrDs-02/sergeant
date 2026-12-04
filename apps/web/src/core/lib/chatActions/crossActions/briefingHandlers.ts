/* eslint-disable @typescript-eslint/no-non-null-assertion --
   Pre-existing non-null assertions on already-Array.isArray-guarded
   index lookups. */
import { formatUaWeekdayDate } from "@shared/lib/time/uaWeekdayDate";
import { workoutTonnageKg } from "@sergeant/fizruk-domain";
import {
  calcRoutinePeriodCompletion,
  habitScheduledOnDate,
} from "@sergeant/routine-domain";
import { deviceDayKey, formatNumberUk } from "@sergeant/shared";
import { getTxStatAmount } from "../../../../modules/finyk/utils";
import { readFinykStatsContext } from "../../../../modules/finyk/lib/lsStats";
import { loadRoutineState } from "../../../../modules/routine/lib/routineStorage";
import { loadNutritionLog } from "../../../../modules/nutrition/lib/nutritionStorage";
import { readFizrukWorkouts } from "../fizrukActions/shared";

function greetingFor(hour: number): string {
  if (hour < 5) return "Доброї ночі.";
  if (hour < 12) return "Доброго ранку.";
  if (hour < 18) return "Добрий день.";
  return "Добрий вечір.";
}

/**
 * ADR-0078: день-ключ особистих записів (звички, їжа, тренування) визначає
 * годинник ПРИСТРОЮ, не Київ. `startedAt` тренування це UTC ISO-рядок, тож
 * порівнювати його префікс з локальним ключем не можна: після півночі за
 * UTC-зсувом день розходиться.
 */
export function morningBriefing(): string {
  const now = new Date();
  const todayKey = deviceDayKey(now);
  const dateLabel = formatUaWeekdayDate(now);
  const parts: string[] = [
    // eslint-disable-next-line sergeant-design/prefer-kyiv-time -- ADR-0078: привітання йде за годинником пристрою, як і день особистих записів
    `${greetingFor(now.getHours())} Сьогодні ${dateLabel}`,
  ];
  const routineState = loadRoutineState();
  // Лише звички, заплановані на сьогодні (той самий `habitScheduledOnDate`,
  // що й чекбокс у Рутині): тижнева звичка у вівторок не має падати в «0/N».
  const scheduledToday = routineState.habits.filter((h) =>
    habitScheduledOnDate(h, todayKey, { pausedFrom: todayKey }),
  );
  if (scheduledToday.length > 0) {
    const completions = routineState.completions || {};
    const done = scheduledToday.filter(
      (h) =>
        Array.isArray(completions[h.id]) &&
        completions[h.id]!.includes(todayKey),
    );
    parts.push(`Звички: ${done.length}/${scheduledToday.length} виконано`);
  }
  const workouts = readFizrukWorkouts();
  const todayWorkouts = workouts.filter(
    (w) =>
      deviceDayKey(new Date(w.startedAt)) === todayKey &&
      w["planned"] === true &&
      !w.endedAt,
  );
  if (todayWorkouts.length > 0) {
    parts.push(`Заплановано тренувань: ${todayWorkouts.length}`);
  }
  const nutritionLog = loadNutritionLog();
  const todayMeals = nutritionLog[todayKey]?.meals || [];
  const todayKcal = todayMeals.reduce((s, m) => s + (m?.macros?.kcal ?? 0), 0);
  if (todayKcal > 0) {
    parts.push(`Калорії: ${formatNumberUk(Math.round(todayKcal))} ккал`);
  }
  return parts.join("\n");
}

export function weeklySummary(): string {
  const now = new Date();
  const weekAgo = new Date(now.getTime() - 7 * 86400000);
  const parts: string[] = ["Тижневий підсумок:"];
  const workouts = readFizrukWorkouts();
  const weekWorkouts = workouts.filter(
    (w) => w.endedAt && new Date(w.startedAt).getTime() > weekAgo.getTime(),
  );
  parts.push(`Тренувань: ${weekWorkouts.length}`);
  const totalVolume = weekWorkouts.reduce(
    (total, w) => total + workoutTonnageKg(w),
    0,
  );
  if (totalVolume > 0)
    parts.push(`Обʼєм: ${formatNumberUk(Math.round(totalVolume))} кг×повт`);
  const routineState = loadRoutineState();
  if (routineState.habits.length > 0) {
    // Знаменник той самий, що в Рутині: заплановані дні, без пауз і
    // архівних (раніше було «усі активні звички × 7 днів»).
    const todayKey = deviceDayKey(now);
    const weekKeys = Array.from({ length: 7 }, (_, i) =>
      deviceDayKey(now.getTime() - i * 86400000),
    );
    const week = calcRoutinePeriodCompletion(
      routineState.habits,
      routineState.completions || {},
      weekKeys,
      { pausedFrom: todayKey, todayKey, weekInProgress: "as-closed" },
    );
    if (week.scheduled > 0) {
      parts.push(
        `Звички: ${formatNumberUk(week.pct)}% (${week.completed}/${week.scheduled})`,
      );
    }
  }
  const nutritionLog = loadNutritionLog();
  const weekKcal: number[] = [];
  for (let i = 0; i < 7; i++) {
    const dk = deviceDayKey(now.getTime() - i * 86400000);
    const dayMeals = nutritionLog[dk]?.meals || [];
    const k = dayMeals.reduce((s, m) => s + (m?.macros?.kcal ?? 0), 0);
    if (k > 0) weekKcal.push(k);
  }
  if (weekKcal.length > 0) {
    const avg = Math.round(
      weekKcal.reduce((a, b) => a + b, 0) / weekKcal.length,
    );
    parts.push(
      `Калорії: ~${formatNumberUk(avg)} ккал/день (${weekKcal.length} днів)`,
    );
  }
  // Банк + ручні витрати (канон finyk §5), без прихованих і «не в
  // статистиці»: той самий всесвіт, що в Оглядах і дайджесті.
  const fin = readFinykStatsContext();
  const weekTs = weekAgo.getTime() / 1000;
  const weekTxs = fin.txs.filter(
    (t) => (t.time || 0) > weekTs && !fin.excludedTxIds.has(t.id || ""),
  );
  if (weekTxs.length > 0) {
    const spent = weekTxs
      .filter((t) => t.amount < 0)
      .reduce((sum, t) => sum + getTxStatAmount(t, fin.txSplits), 0);
    parts.push(`Витрати: ${formatNumberUk(Math.round(spent))} грн`);
  }
  return parts.join("\n");
}
