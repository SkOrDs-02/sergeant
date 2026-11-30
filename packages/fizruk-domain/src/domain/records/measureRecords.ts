/**
 * Рекорди не-силових вправ за типом виміру: єдине джерело для сторінки вправи
 * і PR-борду «Час і дистанція» (спека `fizruk-exercise-measure-type.md`,
 * § Рекорди за типом).
 *
 * AI-CONTEXT: рекорд завжди ОДНА величина на тип, вага лишається контекстом
 * рядка, а не рекордом (як у `workouts/measureRecords.ts`, який дає рекорд для
 * вправи без вибору типу):
 *  - `time` / `weight_time` — найдовший один зарахований підхід, секунди;
 *  - `distance_time` / `weight_distance` — найбільша дистанція одного підходу,
 *    метри; для `distance_time` додатково найкращий темп (с/км) серед підходів
 *    від 1 км із часом;
 *  - `reps` — найбільше повторів в одному підході;
 *  - `weight_reps` — тут `null`: це e1RM (`computeExerciseBest`).
 * Для `weight_time` обрано «найдовший час, вага — контекст» а не «найбільша вага
 * при часі ≥ медіани»: одне число без порогу, який людина не обирала.
 *
 * Лічать лише робочі підходи (`isWorkingSet`: зараховані й не розминка).
 * Запис до типу виміру без підходів (`type: time|distance` із сумою на вправі)
 * дає одне значення з суми на вправі. Режиму повернення (канон §6) для
 * не-силових немає свідомо: його вводить лише рішення власника.
 */

import {
  itemMeasure,
  measureCountsBy,
  measureFields,
  type ExerciseMeasure,
  type MeasureCountDimension,
} from "../workouts/measure.js";
import { ACTIVITY_EXERCISE_ID_PREFIX } from "../../lib/kcalBurned.js";
import { isWorkingSet } from "../workouts/setCompletion.js";
import type {
  RecordItemLike,
  RecordWorkoutLike,
} from "../workouts/measureRecords.js";

/** Мінімальна дистанція, від якої темп чесний, а не екстраполяція. */
export const PACE_MIN_DISTANCE_M = 1000;

export interface MeasureRecord {
  readonly measure: ExerciseMeasure;
  readonly dimension: MeasureCountDimension;
  /** Секунди (час), метри (дистанція) або повтори. */
  readonly value: number;
  /** `startedAt` тренування з рекордом. */
  readonly at: string | null;
  /** Вага підходу-рекордсмена, кг; 0, коли ваги немає. Контекст, не рекорд. */
  readonly weightKg: number;
  /** Найкращий темп, с/км (лише дистанція × час, від 1 км); інакше `null`. */
  readonly bestPaceSecPerKm: number | null;
  readonly bestPaceAt: string | null;
  /** Дистанція підходу з найкращим темпом, м. */
  readonly bestPaceDistanceM: number | null;
}

export interface MeasureHistoryEntry {
  readonly workout: RecordWorkoutLike | null | undefined;
  readonly item: RecordItemLike | null | undefined;
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** `true`, коли `candidate` кращий: більше значення або те саме, але раніше. */
function beats(
  value: number,
  at: string | null,
  best: { value: number; at: string | null } | null,
): boolean {
  if (!best) return true;
  if (value !== best.value) return value > best.value;
  return (at ?? "") !== "" && (at ?? "") < (best.at ?? "");
}

interface Sample {
  value: number;
  weightKg: number;
  durationSec: number;
  distanceM: number;
}

/** Підходи (чи запис без підходів) item-а як вибірка для заданої величини. */
function samplesOf(item: RecordItemLike, dim: MeasureCountDimension): Sample[] {
  const out: Sample[] = [];
  const sets = Array.isArray(item.sets) ? item.sets : [];
  for (const s of sets) {
    if (!s || !isWorkingSet(s, item)) continue;
    const value =
      dim === "time"
        ? num(s.durationSec)
        : dim === "distance"
          ? num(s.distanceM)
          : num(s.reps);
    if (value <= 0) continue;
    out.push({
      value,
      weightKg: num(s.weightKg),
      durationSec: num(s.durationSec),
      distanceM: num(s.distanceM),
    });
  }
  if (out.length > 0 || dim === "reps") return out;
  // Запасна сума на вправі — лише для запису без підходів узагалі. Якщо
  // `sets` є, але нічого не зараховано (лише розминка чи незроблене), сума на
  // вправі (`withMeasureMirror`) містить і розминку: рекордом вона бути не може.
  if (sets.length > 0) return out;
  const value =
    dim === "time" ? num(item["durationSec"]) : num(item["distanceM"]);
  if (value > 0) {
    out.push({
      value,
      weightKg: 0,
      durationSec: num(item["durationSec"]),
      distanceM: num(item["distanceM"]),
    });
  }
  return out;
}

/**
 * Рекорд вправи за її ПОТОЧНИМ типом виміру. `history` — записи однієї вправи
 * (`collectExerciseHistory`). Записи з іншою лічильною величиною, ніж `measure`
 * (вправу колись перемкнули), у рекорд не йдуть.
 */
export function computeMeasureRecord(
  history: readonly MeasureHistoryEntry[] | null | undefined,
  measure: ExerciseMeasure,
): MeasureRecord | null {
  if (measure === "weight_reps") return null;
  const dim = measureCountsBy(measure);
  const withPace = measureFields(measure).time && dim === "distance";

  let top: { value: number; at: string | null; weightKg: number } | null = null;
  let pace: { sec: number; at: string | null; distanceM: number } | null = null;

  for (const { workout, item } of history ?? []) {
    if (!item || measureCountsBy(itemMeasure(item)) !== dim) continue;
    const at = workout?.startedAt || null;
    for (const smp of samplesOf(item, dim)) {
      if (beats(smp.value, at, top)) {
        top = { value: smp.value, at, weightKg: smp.weightKg };
      }
      if (
        withPace &&
        smp.distanceM >= PACE_MIN_DISTANCE_M &&
        smp.durationSec > 0
      ) {
        const sec = smp.durationSec / (smp.distanceM / 1000);
        // Менше — краще; при рівності лишаємо ранішу дату.
        if (
          !pace ||
          sec < pace.sec ||
          (sec === pace.sec &&
            (at ?? "") !== "" &&
            (at ?? "") < (pace.at ?? ""))
        ) {
          pace = { sec, at, distanceM: smp.distanceM };
        }
      }
    }
  }
  if (!top) return null;
  return {
    measure,
    dimension: dim,
    value: top.value,
    at: top.at,
    weightKg: top.weightKg,
    bestPaceSecPerKm: pace?.sec ?? null,
    bestPaceAt: pace?.at ?? null,
    bestPaceDistanceM: pace?.distanceM ?? null,
  };
}

export interface ExerciseMeasureRecordRow {
  readonly exerciseId: string;
  /** Назва з останнього запису вправи (запасна, коли каталог її не знає). */
  readonly nameUk: string | null;
  readonly record: MeasureRecord;
}

export interface CollectMeasureRecordsOptions {
  /**
   * Поточний тип вправи (памʼять людини → каталог). `undefined` — вправи
   * немає в каталозі: береться тип найсвіжішого запису.
   */
  readonly measureOf?: (exerciseId: string) => ExerciseMeasure | undefined;
}

/**
 * Рекорди всіх не-силових вправ для PR-борду «Час і дистанція». Силові
 * (`weight_reps`) пропускаються — їх рахує силовий борд. Порядок: найсвіжіший
 * рекорд першим, за рівної дати — за назвою.
 */
export function collectMeasureRecords(
  workouts:
    readonly (RecordWorkoutLike | null | undefined)[] | null | undefined,
  opts: CollectMeasureRecordsOptions = {},
): ExerciseMeasureRecordRow[] {
  const byEx = new Map<
    string,
    { entries: MeasureHistoryEntry[]; latestAt: string; latest: RecordItemLike }
  >();
  for (const w of workouts ?? []) {
    for (const it of w?.items ?? []) {
      const id = it?.exerciseId;
      if (!it || !id) continue;
      // «Заняття й час» (йога 60 хв одним записом) — не вправа, рекорду немає.
      if (id.startsWith(ACTIVITY_EXERCISE_ID_PREFIX)) continue;
      const g = byEx.get(id) ?? {
        entries: [],
        latestAt: "",
        latest: it,
      };
      g.entries.push({ workout: w, item: it });
      const at = w?.startedAt ?? "";
      if (at >= g.latestAt) {
        g.latestAt = at;
        g.latest = it;
      }
      byEx.set(id, g);
    }
  }

  const rows: ExerciseMeasureRecordRow[] = [];
  for (const [exerciseId, g] of byEx) {
    const measure = opts.measureOf?.(exerciseId) ?? itemMeasure(g.latest);
    const record = computeMeasureRecord(g.entries, measure);
    if (!record) continue;
    const nameUk = g.latest["nameUk"];
    rows.push({
      exerciseId,
      nameUk: typeof nameUk === "string" ? nameUk : null,
      record,
    });
  }
  rows.sort((a, b) => {
    const da = a.record.at ?? "";
    const db = b.record.at ?? "";
    if (da !== db) return da < db ? 1 : -1;
    return (a.nameUk ?? a.exerciseId).localeCompare(b.nameUk ?? b.exerciseId);
  });
  return rows;
}
