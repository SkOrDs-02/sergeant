import { getKyivDayKey } from "@shared/lib/time/kyivTime";
import {
  readFizrukDailyLog,
  readFizrukMeasurements,
  readFizrukWorkouts,
} from "./fizrukActions/shared";
import { clamp, clampDays, normalizeText, round } from "./queryArgs";
import type { Workout, WorkoutItem } from "@sergeant/fizruk-domain";
import {
  MOBILITY_GROUP,
  selectBodyWeightSamples,
  isWorkingSet,
  workoutTonnageKg,
} from "@sergeant/fizruk-domain";
import { listFizrukItems } from "./fizrukActions/listItems";
import { workoutDetail } from "./fizrukActions/workoutDetail";
import type {
  ChatAction,
  ChatActionResult,
  ListFizrukItemsAction,
} from "./types";
import { itemTonnageKg } from "@sergeant/fizruk-domain/lib/workoutStats";
import { formatNumberUk, pluralUa, pluralDays } from "@sergeant/shared";
import { formatDateShort } from "@shared/lib/time/formatDate";

/**
 * Read-only "talk to your data" виконавці для Фізрука (PR2 talk-to-your-data).
 * Дзеркало серверних `QUERY_FIZRUK_TOOLS` (`toolDefs/queryFizruk.ts`). Лише
 * читають журнал тренувань через спільний `readWorkouts` (з
 * `fizrukActions/shared.ts`) і повертають числові відповіді / агрегації.
 *
 * Реєструється у `hubChatActions.ts` dispatch-chain окремою гілкою, не
 * чіпаючи мутаційний `handleFizrukAction`. Періоди рахуються від `Date.now()`
 * (days-ago cutoff) — як у наявному `fizrukActions/analytics.ts`.
 */

interface QueryWorkoutsAction {
  name: "query_workouts";
  input: {
    workout_id?: string;
    period_days?: number | string;
    exercise?: string;
    muscle?: string;
    limit?: number | string;
  };
}

interface ExerciseProgressAction {
  name: "exercise_progress";
  input: { exercise_name?: string; period_days?: number | string };
}

interface TrainingStatsAction {
  name: "training_stats";
  input: { period_days?: number | string; top?: number | string };
}

interface QueryBodyLogAction {
  name: "query_body_log";
  input: { metric?: string; period_days?: number | string };
}

const DAY_MS = 86_400_000;

// ─── helpers ────────────────────────────────────────────────────────────────

function startedTs(w: Workout): number {
  return new Date(w.startedAt).getTime();
}

function itemVolume(item: WorkoutItem): number {
  return itemTonnageKg(item);
}

function workoutVolume(w: Workout): number {
  return workoutTonnageKg(w);
}

function itemMatches(
  item: WorkoutItem,
  exercise: string,
  muscle: string,
): boolean {
  if (exercise && !item.nameUk.toLowerCase().includes(exercise)) return false;
  if (
    muscle &&
    ![...item.musclesPrimary, ...item.musclesSecondary].some((m) =>
      m.toLowerCase().includes(muscle),
    )
  ) {
    return false;
  }
  return true;
}

/** Completed workouts within the last `days`, newest first. */
function completedSince(days: number): Workout[] {
  const now = Date.now();
  const cutoff = now - days * DAY_MS;
  return readFizrukWorkouts()
    .filter((w) => {
      const started = startedTs(w);
      return w.endedAt && started >= cutoff && started <= now;
    })
    .sort((a, b) => startedTs(b) - startedTs(a));
}

function dayLabel(w: Workout): string {
  return getKyivDayKey(new Date(w.startedAt));
}

// ─── executors ──────────────────────────────────────────────────────────────

export function queryWorkouts(action: QueryWorkoutsAction): ChatActionResult {
  const input = action.input;
  const workoutId = String(input.workout_id ?? "").trim();
  if (workoutId) return workoutDetail(workoutId);
  const days = clampDays(input.period_days, 30);
  const exercise = normalizeText(input.exercise);
  const muscle = normalizeText(input.muscle);
  const limit = clamp(input.limit, 15, 50);

  const matched = completedSince(days).filter((w) => {
    if (!exercise && !muscle) return true;
    return w.items.some((it) => itemMatches(it, exercise, muscle));
  });

  if (matched.length === 0) {
    const flt = exercise || muscle ? ` (${exercise || muscle})` : "";
    return `Немає завершених тренувань${flt} за останні ${days} днів.`;
  }

  const totalVolume = matched.reduce((s, w) => s + workoutVolume(w), 0);
  const shown = matched.slice(0, limit);
  const list = shown
    .map((w) => {
      const names = w.items.map((it) => it.nameUk).join(", ") || "без вправ";
      const sets = w.items.reduce((s, it) => s + workingSets(it).length, 0);
      return `${dayLabel(w)} (id:${w.id}): ${names} · ${sets} підх. · ${formatNumberUk(round(workoutVolume(w)))} кг×повт`;
    })
    .join("; ");
  const more =
    matched.length > shown.length
      ? ` (показано ${shown.length} з ${matched.length})`
      : "";
  return `Тренувань за ${days} днів: ${matched.length}, сумарний обʼєм ${formatNumberUk(round(totalVolume))} кг×повт${more}: ${list}`;
}

/**
 * Зроблені робочі підходи вправи (`isWorkingSet`): рядок плану з `done: false`
 * і розминка не йдуть ні в кількість підходів, ні в вагу (Фз-3 (в), спека
 * `fizruk-set-done-flag-and-set-type.md`).
 */
function workingSets(it: WorkoutItem): NonNullable<WorkoutItem["sets"]> {
  return (it.sets ?? []).filter((s) => isWorkingSet(s, it));
}

export function exerciseProgress(
  action: ExerciseProgressAction,
): ChatActionResult {
  const exercise = normalizeText(action.input.exercise_name);
  if (!exercise) {
    return "Вкажи назву вправи (exercise_name) для аналізу прогресу.";
  }
  const days = clampDays(action.input.period_days, 90);

  const sessions = completedSince(days)
    .map((w) => {
      const items = w.items.filter((it) =>
        it.nameUk.toLowerCase().includes(exercise),
      );
      if (items.length === 0) return null;
      const maxWeight = Math.max(
        0,
        ...items.flatMap((it) => workingSets(it).map((s) => s.weightKg)),
      );
      const reps = items.reduce(
        (s, it) => s + workingSets(it).reduce((ss, set) => ss + set.reps, 0),
        0,
      );
      const volume = items.reduce((s, it) => s + itemVolume(it), 0);
      return { ts: startedTs(w), day: dayLabel(w), maxWeight, reps, volume };
    })
    .filter((s): s is NonNullable<typeof s> => s !== null)
    .sort((a, b) => a.ts - b.ts);

  const first = sessions[0];
  const last = sessions[sessions.length - 1];
  if (!first || !last) {
    return `Немає записів вправи "${exercise}" за останні ${days} днів.`;
  }
  const bestWeight = Math.max(...sessions.map((s) => s.maxWeight));
  const bestVolume = Math.max(...sessions.map((s) => s.volume));
  const volPct =
    first.volume > 0
      ? round(((last.volume - first.volume) / first.volume) * 100)
      : 0;
  const wDelta = last.maxWeight - first.maxWeight;
  const sign = (n: number): string => (n >= 0 ? "+" : "");

  return [
    `Прогрес "${exercise}" за ${days} днів (${sessions.length} сесій):`,
    `Макс. вага: ${formatNumberUk(first.maxWeight)} → ${formatNumberUk(last.maxWeight)} кг (${sign(wDelta)}${formatNumberUk(wDelta)})`,
    `Обʼєм: ${formatNumberUk(round(first.volume))} → ${formatNumberUk(round(last.volume))} кг×повт (${sign(volPct)}${formatNumberUk(volPct)}%)`,
    `Найкраще: ${formatNumberUk(bestWeight)} кг, обʼєм ${formatNumberUk(round(bestVolume))} кг×повт`,
  ].join("\n");
}

export function trainingStats(action: TrainingStatsAction): ChatActionResult {
  const days = clampDays(action.input.period_days, 30);
  const top = clamp(action.input.top, 8, 20);
  const completed = completedSince(days);

  if (completed.length === 0) {
    return `Немає завершених тренувань за останні ${days} днів.`;
  }

  const perWeek = completed.length / Math.max(1, days / 7);
  const exerciseFreq = new Map<string, number>();
  const muscleFreq = new Map<string, number>();
  let totalSets = 0;
  for (const w of completed) {
    for (const item of w.items) {
      exerciseFreq.set(item.nameUk, (exerciseFreq.get(item.nameUk) ?? 0) + 1);
      totalSets += workingSets(item).length;
      for (const m of item.primaryGroup === MOBILITY_GROUP
        ? []
        : item.musclesPrimary) {
        muscleFreq.set(m, (muscleFreq.get(m) ?? 0) + 1);
      }
    }
  }

  const topList = (m: Map<string, number>): string =>
    [...m.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, top)
      .map(([k, v]) => `${k} (${v})`)
      .join(", ");

  return [
    `Статистика тренувань за ${days} днів:`,
    `Тренувань: ${completed.length} (~${formatNumberUk(perWeek, { maximumFractionDigits: 1 })}/тиждень), підходів: ${totalSets}`,
    `Топ вправи: ${topList(exerciseFreq) || "—"}`,
    `Топ мʼязи: ${topList(muscleFreq) || "—"}`,
  ].join("\n");
}

type BodyMetric = {
  label: string;
  unit: string;
  /** Поле у замірах (`MeasurementEntry`) і/або в щоденному журналі. */
  measurement?: string;
  log?: string;
};

const BODY_METRICS: Readonly<Record<string, BodyMetric>> = {
  weight: {
    label: "Вага",
    unit: "кг",
  },
  body_fat: { label: "Відсоток жиру", unit: "%", measurement: "bodyFatPct" },
  waist: { label: "Талія", unit: "см", measurement: "waistCm" },
  chest: { label: "Груди", unit: "см", measurement: "chestCm" },
  hips: { label: "Стегна", unit: "см", measurement: "hipsCm" },
  neck: { label: "Шия", unit: "см", measurement: "neckCm" },
  sleep: { label: "Сон", unit: "год", log: "sleepHours" },
  energy: { label: "Енергія", unit: "/5", log: "energyLevel" },
  mood: { label: "Настрій", unit: "/5", log: "moodScore" },
};

/** Динаміка показника тіла: заміри + щоденний журнал (вага, сон, енергія, настрій). */
export function queryBodyLog(action: QueryBodyLogAction): ChatActionResult {
  const key = normalizeText(action.input?.metric);
  const metric = BODY_METRICS[key];
  if (!metric) {
    return `Невідомий показник "${key}". Доступні: ${Object.keys(BODY_METRICS).join(", ")}.`;
  }
  const days = clampDays(action.input?.period_days, 30);
  const now = Date.now();
  const cutoff = now - days * DAY_MS;
  const points: Array<{ ts: number; value: number }> = [];
  const collect = (rows: ReadonlyArray<object>, field?: string) => {
    if (!field) return;
    for (const item of rows) {
      const row = item as Record<string, unknown>;
      const ts = new Date(String(row["at"] ?? "")).getTime();
      const value = Number(row[field]);
      if (row[field] == null || !(ts >= cutoff && ts <= now)) continue;
      if (Number.isFinite(value)) points.push({ ts, value });
    }
  };
  if (key === "weight") {
    // Відсікаємо майбутнє до вибору останньої ваги доби, інакше
    // майбутній запис сховає справжнє сьогоднішнє зважування.
    const inPeriod = (row: { at?: string | null | undefined }) => {
      const ts = Date.parse(row.at ?? "");
      return ts >= cutoff && ts <= now;
    };
    const samples = selectBodyWeightSamples(
      readFizrukDailyLog()
        .filter(inPeriod)
        .map(({ at, weightKg }) => ({ at, weightKg })),
      readFizrukMeasurements().filter(inPeriod),
    );
    for (const sample of samples) {
      points.push({ ts: Date.parse(sample.at), value: sample.weightKg });
    }
  } else {
    collect(readFizrukMeasurements(), metric.measurement);
    collect(readFizrukDailyLog(), metric.log);
  }
  if (points.length === 0) {
    return `Немає записів "${metric.label.toLowerCase()}". Період охоплює ${days} ${pluralDays(days)}.`;
  }
  points.sort((a, b) => a.ts - b.ts);
  const values = points.map((p) => p.value);
  const first = values[0] ?? 0;
  const last = values[values.length - 1] ?? 0;
  const diff = last - first;
  const fmt = (n: number) => formatNumberUk(n, { maximumFractionDigits: 1 });
  const lines = [
    `${metric.label} за ${days} ${pluralDays(days)} (${points.length} ${pluralUa(points.length, { one: "запис", few: "записи", many: "записів" })}):`,
    `Перший: ${fmt(first)} ${metric.unit} → останній: ${fmt(last)} ${metric.unit} (${diff >= 0 ? "+" : ""}${fmt(diff)})`,
    `Мін: ${fmt(Math.min(...values))} | макс: ${fmt(Math.max(...values))} ${metric.unit}`,
  ];
  const recent = points.slice(-7);
  if (recent.length > 1) {
    lines.push(
      `Останні: ${recent.map((p) => `${formatDateShort(new Date(p.ts))} ${fmt(p.value)}`).join("; ")}`,
    );
  }
  return lines.join("\n");
}

/**
 * Доменний router для read-only fizruk query-tools. Повертає `undefined` для
 * нерелевантних дій, щоб `hubChatActions.dispatch` пішов далі по ланцюгу.
 */
export function handleQueryFizrukAction(
  action: ChatAction,
): ChatActionResult | undefined {
  switch (action.name) {
    case "query_workouts":
      return queryWorkouts(action as QueryWorkoutsAction);
    case "exercise_progress":
      return exerciseProgress(action as ExerciseProgressAction);
    case "training_stats":
      return trainingStats(action as TrainingStatsAction);
    case "query_body_log":
      return queryBodyLog(action as QueryBodyLogAction);
    case "list_fizruk_items":
      return listFizrukItems(action as ListFizrukItemsAction);
    default:
      return undefined;
  }
}
