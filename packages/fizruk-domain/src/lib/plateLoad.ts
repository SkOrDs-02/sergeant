/**
 * Диски на штангу (спека `docs/work/specs/fizruk-warmup-notes-program-weeks.md`):
 * що вішати на КОЖЕН бік грифа, щоб вийшла потрібна вага.
 *
 * Дисків кожного номіналу вважаємо досить; номінал, якого в залі немає,
 * людина вимикає, і тоді розклад рахується без нього.
 */

export const PLATE_SIZES_KG = [25, 20, 15, 10, 5, 2.5, 1.25] as const;
export const BAR_WEIGHTS_KG = [20, 15, 10] as const;
export const DEFAULT_BAR_KG = 20;

/** Найменший номінал: усі диски кратні йому, тож рахуємо в цілих кроках. */
const UNIT_KG = 1.25;

export type PlateLoad =
  /** Вагу зібрано; порожній `perSide` = сам гриф. */
  | { kind: "exact"; perSide: number[] }
  /** Вага менша за гриф. */
  | { kind: "below_bar" }
  /** Не збирається: найближчі ваги, які зібрати можна (`upper` може не бути). */
  | { kind: "nearest"; lowerKg: number; upperKg: number | null };

/** Найменше дисків для кожної суми `0..max` (у кроках); `null` = не зібрати. */
function fewestPlates(
  max: number,
  plates: readonly number[],
): Array<number[] | null> {
  const units = [...plates]
    .sort((a, b) => b - a)
    .map((kg) => ({ kg, n: Math.round(kg / UNIT_KG) }))
    .filter((p) => p.n > 0);
  const best: Array<number[] | null> = [[]];
  for (let sum = 1; sum <= max; sum += 1) {
    let found: number[] | null = null;
    for (const { kg, n } of units) {
      const rest = best[sum - n];
      if (rest && (!found || rest.length + 1 < found.length)) {
        found = [kg, ...rest];
      }
    }
    best[sum] = found;
  }
  return best;
}

/** Розклад дисків на бік для ваги `totalKg` разом із грифом `barKg`. */
export function plateLoad(
  totalKg: number,
  barKg: number = DEFAULT_BAR_KG,
  plates: readonly number[] = PLATE_SIZES_KG,
): PlateLoad {
  if (!Number.isFinite(totalKg) || totalKg < barKg) {
    return { kind: "below_bar" };
  }
  const target = (totalKg - barKg) / 2 / UNIT_KG;
  const largest = Math.max(0, ...plates) / UNIT_KG;
  // Запас на один найбільший диск угору: там точно є найближча більша вага.
  const best = fewestPlates(Math.ceil(target + largest), plates);
  const whole = Math.round(target);
  if (Math.abs(target - whole) < 1e-6) {
    const perSide = best[whole];
    if (perSide) {
      return { kind: "exact", perSide: [...perSide].sort((a, b) => b - a) };
    }
  }
  const toKg = (units: number) => barKg + units * UNIT_KG * 2;
  let lower = Math.floor(target);
  while (lower > 0 && !best[lower]) lower -= 1;
  let upper = Math.floor(target) + 1;
  while (upper < best.length && !best[upper]) upper += 1;
  return {
    kind: "nearest",
    lowerKg: toKg(lower),
    upperKg: upper < best.length ? toKg(upper) : null,
  };
}

/**
 * Вправи, де штанга стоїть одним кінцем на підлозі чи в опорі: диски лише з
 * одного боку, «на бік» там неправда.
 */
const ONE_SIDED_BAR_EXERCISES: ReadonlySet<string> = new Set([
  "t_bar_row",
  "landmine_press",
  "landmine_rotation",
  "meadows_row",
]);

export type BarbellPlatesMode = "auto" | "menu";

/**
 * Чи має вправа диски: `auto` = лише штанга, рядок видно одразу; `menu` =
 * роблять і зі штангою, і з гантелями, тож диски відкриває людина; `null` =
 * дисків на бік немає.
 */
export function barbellPlatesMode(
  exercise:
    | {
        id?: string | null | undefined;
        equipment?: readonly string[] | null | undefined;
      }
    | null
    | undefined,
): BarbellPlatesMode | null {
  const equipment = exercise?.equipment ?? [];
  if (!equipment.includes("barbell")) return null;
  if (exercise?.id && ONE_SIDED_BAR_EXERCISES.has(exercise.id)) return null;
  return equipment.includes("dumbbell") ? "menu" : "auto";
}
