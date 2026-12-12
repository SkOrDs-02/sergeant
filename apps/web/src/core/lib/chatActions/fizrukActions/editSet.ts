// Правка й видалення окремого підходу (L15 аудиту 2026-12-03). Ідентифікує
// підхід як `workout_id` + вправа (назва або `item:` id) + номер підходу з
// `query_workouts` із `workout_id`. Перед записом перевіряє все, що
// перевіряє `log_set`: межі ваги, повторів, секунд і метрів.
import {
  WORKOUT_SET_DISTANCE_M_BOUNDS,
  WORKOUT_SET_DURATION_SEC_BOUNDS,
  formatNumberUk,
} from "@sergeant/shared";
import { withMeasureMirror } from "@sergeant/fizruk-domain/domain";
import { MAX_REPS, MAX_WEIGHT_KG } from "@fizruk/lib/numericBounds";
import type { Workout, WorkoutItem, WorkoutSet } from "@sergeant/fizruk-domain";
import { persistFizrukWorkouts, readFizrukWorkouts } from "./shared";
import { formatSetLine } from "./workoutDetail";
import type { ChatActionResult, EditSetAction } from "../types";

type Patch = Partial<
  Pick<WorkoutSet, "weightKg" | "reps" | "durationSec" | "distanceM">
>;

function provided(raw: unknown): boolean {
  return raw !== undefined && raw !== null && String(raw).trim() !== "";
}

/** Поле патча або повідомлення про помилку; `undefined` — поле не передано. */
function parseField(
  raw: unknown,
  label: string,
  max: number,
  integer: boolean,
): number | string | undefined {
  if (!provided(raw)) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return `Некоректне значення: ${label}.`;
  const value = integer ? Math.round(n) : n;
  if (value > max) {
    return `${label}: максимум ${formatNumberUk(max)}. Перевір число і спробуй ще раз.`;
  }
  return value;
}

function findItem(w: Workout, ref: string): WorkoutItem | WorkoutItem[] | null {
  const byId = w.items.find((it) => it.id === ref);
  if (byId) return byId;
  const q = ref.trim().toLowerCase();
  const exact = w.items.filter((it) => it.nameUk.trim().toLowerCase() === q);
  const [onlyExact] = exact;
  if (onlyExact && exact.length === 1) return onlyExact;
  const part = (exact.length > 1 ? exact : w.items).filter((it) =>
    it.nameUk.toLowerCase().includes(q),
  );
  const [onlyPart] = part;
  if (onlyPart && part.length === 1) return onlyPart;
  return part.length > 1 ? part : null;
}

export function editSet(action: EditSetAction): ChatActionResult {
  const input = action.input ?? ({} as EditSetAction["input"]);
  const workoutId = String(input.workout_id ?? "").trim();
  const ref = String(input.exercise ?? "")
    .trim()
    .replace(/^item:/i, "");
  const num = Number(input.set_number);
  if (!workoutId || !ref || !Number.isInteger(num) || num < 1) {
    return "Потрібні workout_id, exercise (назва або item id) і set_number (з 1), усе з query_workouts із workout_id.";
  }
  const workouts = readFizrukWorkouts();
  const idx = workouts.findIndex((w) => w.id === workoutId);
  const target = idx >= 0 ? workouts[idx] : undefined;
  if (!target) return `Тренування не знайдено (id:${workoutId}).`;
  const found = findItem(target, ref);
  if (!found) return `У цьому тренуванні немає вправи «${ref}».`;
  if (Array.isArray(found)) {
    return `Під «${ref}» підходить кілька вправ: ${found.map((it) => `${it.nameUk} (item:${it.id})`).join(", ")}. Уточни.`;
  }
  const item = found;
  const sets = item.sets ?? [];
  const current = sets[num - 1];
  if (!current) {
    return `У вправі «${item.nameUk}» немає підходу №${num}: усього ${sets.length}.`;
  }

  const replace = (nextItem: WorkoutItem | null): Workout => {
    const items = target.items.flatMap((it) =>
      it.id !== item.id ? [it] : nextItem ? [nextItem] : [],
    );
    return { ...target, items };
  };
  const apply = (next: Workout): void => {
    const list = workouts.slice();
    list[idx] = next;
    persistFizrukWorkouts(list);
  };
  const undo = (): void => {
    const cur = readFizrukWorkouts();
    const at = cur.findIndex((w) => w.id === workoutId);
    if (at < 0) return;
    const list = cur.slice();
    list[at] = target;
    persistFizrukWorkouts(list);
  };

  if (input.remove === true) {
    const left = sets.filter((_, i) => i !== num - 1);
    // Вправа без жодного підходу нічого не показує, тож зникає разом з
    // останнім підходом; undo повертає тренування цілим знімком.
    apply(
      replace(
        left.length > 0
          ? (withMeasureMirror({ ...item, sets: left }) as WorkoutItem)
          : null,
      ),
    );
    return {
      result: `Підхід №${num} («${formatSetLine(current)}») у «${item.nameUk}» видалено${left.length === 0 ? ", вправа теж прибрана, бо підходів не лишилось" : ""} (id:${workoutId})`,
      undo,
    };
  }

  const weight = parseField(input.weight_kg, "вага", MAX_WEIGHT_KG, false);
  const reps = parseField(input.reps, "повторення", MAX_REPS, true);
  const dur = parseField(
    input.duration_sec,
    "секунди",
    WORKOUT_SET_DURATION_SEC_BOUNDS.max,
    true,
  );
  const dist = parseField(
    input.distance_m,
    "метри",
    WORKOUT_SET_DISTANCE_M_BOUNDS.max,
    true,
  );
  for (const f of [weight, reps, dur, dist]) {
    if (typeof f === "string") return f;
  }
  const patch: Patch = {
    ...(weight !== undefined ? { weightKg: weight as number } : {}),
    ...(reps !== undefined ? { reps: reps as number } : {}),
    ...(dur !== undefined ? { durationSec: dur as number } : {}),
    ...(dist !== undefined ? { distanceM: dist as number } : {}),
  };
  if (Object.keys(patch).length === 0) {
    return "Не вказано, що змінити: потрібне хоч одне з weight_kg, reps, duration_sec, distance_m або remove=true.";
  }
  const nextSet: WorkoutSet = { ...current, ...patch };
  const nextSets = sets.map((s, i) => (i === num - 1 ? nextSet : s));
  apply(replace(withMeasureMirror({ ...item, sets: nextSets }) as WorkoutItem));
  return {
    result: `Підхід №${num} у «${item.nameUk}»: було ${formatSetLine(current)}, стало ${formatSetLine(nextSet)} (id:${workoutId})`,
    undo,
  };
}
