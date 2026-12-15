import { formatDateShort } from "@shared/lib/time/formatDate";
import {
  readFizrukDailyLog,
  readFizrukInjuries,
  readFizrukWorkouts,
} from "./shared";
import { siteLabel } from "./injuries";
import { MOBILITY_GROUP, activeInjurySites } from "@sergeant/fizruk-domain";
import type { Workout, WorkoutItem } from "@sergeant/fizruk-domain";
import {
  BODY_ATLAS_MUSCLE_LABELS_UK,
  mapDomainMuscleToAtlas,
} from "@sergeant/fizruk-domain/data/bodyAtlas";
import { wholeDaysSince } from "@shared/lib/time/wholeDaysSince";
import type {
  SuggestWorkoutAction,
  CompareProgressAction,
  WeightChartAction,
  ChatActionResult,
} from "../types";
import { itemTonnageKg } from "@sergeant/fizruk-domain/lib/workoutStats";
import { formatNumberUk } from "@sergeant/shared";

export function suggestWorkout(action: SuggestWorkoutAction): ChatActionResult {
  const { focus } = action.input || {};
  const workouts = readFizrukWorkouts();
  const completed = workouts.filter((w) => w.endedAt);
  // Активні травми (ADR-0083): зона з позначкою не радиться, поки її не зняли.
  const injured = activeInjurySites(readFizrukInjuries());
  const injuryNote =
    injured.size > 0
      ? `Активні травми, вправи на ці зони НЕ пропонуй: ${[...injured].map(siteLabel).join(", ")}`
      : "";
  if (completed.length === 0) {
    return `Немає завершених тренувань: історії для поради немає.${focus ? ` Бажаний фокус: ${focus}.` : ""}${injuryNote ? ` ${injuryNote}.` : ""}`;
  }
  const muscleLastTrained: Record<string, number> = {};
  for (const w of completed) {
    const ts = new Date(w.startedAt).getTime();
    for (const item of w.items.filter(
      (it) => it.primaryGroup !== MOBILITY_GROUP,
    )) {
      for (const mg of [...item.musclesPrimary, ...item.musclesSecondary]) {
        if (!muscleLastTrained[mg] || muscleLastTrained[mg] < ts) {
          muscleLastTrained[mg] = ts;
        }
      }
    }
  }
  const now = new Date();
  const sorted = Object.entries(muscleLastTrained)
    .map(([m, ts]) => ({
      muscle: m,
      daysAgo: wholeDaysSince(ts, now),
    }))
    .sort((a, b) => b.daysAgo - a.daysAgo);
  // Підпис, а не сирий доменний id: без цього в українську відповідь
  // асистента протікали `rhomboids` / `erector_spinae`. Кілька доменних
  // мʼязів згортаються в одну атласну групу, тому дедуплікуємо по підпису
  // і лишаємо найдавніший запис групи (масив уже відсортований за спаданням).
  const seenLabels = new Set<string>();
  const neglected: Array<{ label: string; daysAgo: number }> = [];
  for (const s of sorted) {
    if (s.daysAgo < 3) continue;
    const atlas = mapDomainMuscleToAtlas(s.muscle);
    if (!atlas) continue;
    // Травмований мʼяз не потрапляє в «найдавніше не тренували»: порада не
    // має штовхати на зону з позначкою.
    if (injured.has(atlas)) continue;
    const label = BODY_ATLAS_MUSCLE_LABELS_UK[atlas];
    if (seenLabels.has(label)) continue;
    seenLabels.add(label);
    neglected.push({ label, daysAgo: s.daysAgo });
    if (neglected.length >= 5) break;
  }
  const lastW = completed.sort(
    (a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime(),
  )[0];
  const lastExercises = lastW
    ? lastW.items.map((i) => i.nameUk).join(", ")
    : "";
  const parts: string[] = [];
  if (neglected.length > 0) {
    parts.push(
      `Мʼязи, які найдовше не тренували: ${neglected.map((n) => `${n.label} (${n.daysAgo}д)`).join(", ")}`,
    );
  }
  if (lastExercises) {
    parts.push(`Останнє тренування: ${lastExercises}`);
  }
  parts.push(`Всього завершених: ${completed.length}`);
  if (focus) parts.push(`Бажаний фокус: ${focus}`);
  if (injuryNote) parts.push(injuryNote);
  return parts.join(". ") + ".";
}

export function compareProgress(
  action: CompareProgressAction,
): ChatActionResult {
  const { exercise_name, muscle_group, period_days } = action.input || {};
  const rawDays = Number(period_days);
  const days = Number.isFinite(rawDays) && rawDays > 0 ? rawDays : 30;
  const workouts = readFizrukWorkouts();
  const completed = workouts.filter((w) => w.endedAt);
  if (completed.length === 0) return "Немає завершених тренувань для аналізу.";
  const now = Date.now();
  const cutoff = now - days * 86400000;
  const midpoint = now - (days / 2) * 86400000;
  const firstHalf = completed.filter((w) => {
    const ts = new Date(w.startedAt).getTime();
    return ts >= cutoff && ts < midpoint;
  });
  const secondHalf = completed.filter((w) => {
    const ts = new Date(w.startedAt).getTime();
    return ts >= midpoint;
  });
  const matchItem = (item: WorkoutItem): boolean => {
    if (
      exercise_name &&
      item.nameUk.toLowerCase().includes(exercise_name.toLowerCase())
    )
      return true;
    if (
      muscle_group &&
      item.musclesPrimary.some((m) =>
        m.toLowerCase().includes(muscle_group.toLowerCase()),
      )
    )
      return true;
    if (!exercise_name && !muscle_group) return true;
    return false;
  };
  const calcVolume = (ws: Workout[]): number =>
    ws.reduce(
      (total, w) =>
        total +
        w.items
          .filter(matchItem)
          .reduce((s, item) => s + itemTonnageKg(item), 0),
      0,
    );
  const calcMaxWeight = (ws: Workout[]): number =>
    ws.reduce(
      (max, w) =>
        Math.max(
          max,
          ...w.items
            .filter(matchItem)
            .flatMap((item) => (item.sets ?? []).map((s) => s.weightKg)),
        ),
      0,
    );
  const vol1 = calcVolume(firstHalf);
  const vol2 = calcVolume(secondHalf);
  const max1 = calcMaxWeight(firstHalf);
  const max2 = calcMaxWeight(secondHalf);
  const label = exercise_name || muscle_group || "загалом";
  const volChange = vol1 > 0 ? Math.round(((vol2 - vol1) / vol1) * 100) : 0;
  const parts: string[] = [
    `Прогрес (${label}) за ${days} днів:`,
    `Обʼєм (кг×повт): ${formatNumberUk(Math.round(vol1))} → ${formatNumberUk(Math.round(vol2))} (${volChange >= 0 ? "+" : ""}${formatNumberUk(volChange)}%)`,
    `Макс. вага: ${formatNumberUk(max1)} → ${formatNumberUk(max2)} кг`,
    `Тренувань: ${firstHalf.length} → ${secondHalf.length}`,
  ];
  return parts.join("\n");
}

export function weightChart(action: WeightChartAction): ChatActionResult {
  const { period_days } = action.input || {};
  const rawDays = Number(period_days);
  const days = Number.isFinite(rawDays) && rawDays > 0 ? rawDays : 30;
  const log = readFizrukDailyLog();
  const cutoff = Date.now() - days * 86400000;
  const entries = log
    .filter(
      (e) =>
        e.at &&
        e.weightKg != null &&
        Number.isFinite(Number(e.weightKg)) &&
        new Date(e.at).getTime() >= cutoff,
    )
    .sort((a, b) => (a.at ?? "").localeCompare(b.at ?? ""));
  if (entries.length === 0)
    return `Немає записів ваги за останні ${days} днів.`;
  const weights = entries.map((e) => e.weightKg as number);
  const min = Math.min(...weights);
  const max = Math.max(...weights);
  const first = weights[0] ?? 0;
  const last = weights[weights.length - 1] ?? 0;
  const diff = last - first;
  const parts: string[] = [
    `Вага за ${days} днів (${entries.length} записів):`,
    `Перша: ${formatNumberUk(first)} кг → Остання: ${formatNumberUk(last)} кг (${diff >= 0 ? "+" : ""}${formatNumberUk(diff, { maximumFractionDigits: 1 })} кг)`,
    `Мін: ${formatNumberUk(min)} кг | Макс: ${formatNumberUk(max)} кг`,
  ];
  const recent = entries.slice(-7);
  if (recent.length > 1) {
    parts.push("Останні записи:");
    for (const e of recent) {
      const d = formatDateShort(new Date(e.at ?? ""));
      parts.push(`  ${d}: ${formatNumberUk(Number(e.weightKg))} кг`);
    }
  }
  return parts.join("\n");
}
