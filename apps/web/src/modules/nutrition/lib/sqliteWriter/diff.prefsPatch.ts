import {
  NUTRITION_PREFS_DERIVED_KEYS,
  normalizeNutritionPrefs,
} from "@sergeant/nutrition-domain";
import {
  NUTRITION_PREFS_MERGE_FIELD,
  type NutritionPrefsSyncRow,
} from "@sergeant/shared";

/**
 * data-04 (аудит 2026-10-01): патч prefs для sync-outbox.
 *
 * WHY. Повний `prefs_json`, зібраний із холодного/застарілого кешу, затирав на
 * сервері шаблони страв, ціль ккал, воду й нагадування, яких клієнт не
 * торкався. Тепер у outbox їдуть лише ЗМІНЕНІ верхні ключі з
 * `prefs_merge: true` (сервер: `prefs_json || patch`). Локальний SQLite-запис
 * лишається повним знімком, патч стосується тільки мережі.
 */
export interface NutritionPrefsPatch {
  /** Змінені/додані верхні ключі `prefs_json`. */
  readonly keys: Readonly<Record<string, unknown>>;
  /** `active_pantry_id` змінився (сервер патчить його лише за наявності ключа). */
  readonly activePantryChanged: boolean;
}

interface PrefsLike {
  readonly prefsJson: string;
  readonly activePantryId: string | null;
}

function parseObject(json: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(json || "{}");
    if (v === null || typeof v !== "object" || Array.isArray(v)) return null;
    return v as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * Семантична рівність JSON-значень: ключі обʼєктів у будь-якому порядку,
 * масиви строго за порядком. `JSON.stringify` тут не годиться: той самий
 * вкладений обʼєкт з іншим порядком ключів дав би зайвий ключ у патчі й
 * перезапис на сервері.
 */
function jsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (
    typeof a !== "object" ||
    typeof b !== "object" ||
    a === null ||
    b === null
  )
    return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length)
      return false;
    return a.every((v, i) => jsonEqual(v, b[i]));
  }
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  const ak = Object.keys(ao);
  if (ak.length !== Object.keys(bo).length) return false;
  return ak.every((k) => k in bo && jsonEqual(ao[k], bo[k]));
}

/**
 * Обчислює патч `prev → next` по верхніх ключах.
 *
 * Повертає `undefined` (= повна заміна, як раніше), коли патч не можна
 * виразити безпечно:
 *  - нема `prev` (перше створення): на сервері може не бути рядка, а
 *    `INSERT` з патчем створив би рядок із самим патчем замість повного blob;
 *  - `prev`/`next` не розбираються як JSON-обʼєкт;
 *  - ключ зник у `next`: патч «пропуск» ключ не видаляє.
 */
export function computePrefsPatch(
  prev: PrefsLike | null,
  next: PrefsLike,
): NutritionPrefsPatch | undefined {
  if (!prev) return undefined;
  const p = parseObject(prev.prefsJson);
  const n = parseObject(next.prefsJson);
  if (!p || !n) return undefined;
  for (const k of Object.keys(p)) {
    if (!(k in n)) return undefined;
  }
  // AI-CONTEXT: `prev` СИРИЙ (неповний локальний рядок), `next` нормалізований.
  // Ключ, якого в `prev` не було, порівнюємо з тим, що користувач БАЧИВ, тобто
  // з `normalizeNutritionPrefs(prev)`, а не з дефолтами: нормалізація виводить
  // частину значень з інших ключів (`adaptiveGoalEnabled` з `dailyTargetKcal`),
  // і вмикання тумблера, що збігся з дефолтом, але не з показаним, мусить
  // їхати. Не змінений відносно показаного ключ не шлемо: це дало б дефолту
  // свіжу мітку на сервері (LWW по ключах) і затерло б значення іншого
  // пристрою. Ключ, що БУВ у `prev`, порівнюється з сирим значенням (явне
  // скидання на дефолт їде; нормалізація, яка «ремонтує» сміття, теж).
  // Ключів техніки/улюблених нормалізація без входу не додає, тож для них
  // `shown[k]` = undefined і перший запис їде.
  const shown: Record<string, unknown> = { ...normalizeNutritionPrefs(p) };
  const keys: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(n)) {
    if (k in p) {
      if (!jsonEqual(p[k], v)) keys[k] = v;
    } else if (!jsonEqual(shown[k], v)) {
      keys[k] = v;
    }
  }
  // AI-CONTEXT: залежний ключ (виводиться з джерела, див.
  // `NUTRITION_PREFS_DERIVED_KEYS`), якого немає в сирому `prev`, їде разом із
  // джерелом, навіть коли збігається з показаним: сервер зливає лише надіслані
  // ключі, і без нього інший пристрій вивів би його з нової цілі інакше.
  for (const [source, dependents] of Object.entries(
    NUTRITION_PREFS_DERIVED_KEYS,
  )) {
    if (!(source in keys)) continue;
    for (const d of dependents) {
      if (d in n && !(d in p) && !(d in keys)) keys[d] = n[d];
    }
  }
  return {
    keys,
    activePantryChanged: prev.activePantryId !== next.activePantryId,
  };
}

/** Патч порожній: нічого слати (семантично prefs не змінились). */
export function isEmptyPrefsPatch(patch: NutritionPrefsPatch): boolean {
  return Object.keys(patch.keys).length === 0 && !patch.activePantryChanged;
}

/** `row` для outbox-опа `nutrition_prefs`: патч або повний знімок. */
export function buildPrefsOutboxRow(
  userId: string,
  prefs: PrefsLike,
  patch?: NutritionPrefsPatch,
): NutritionPrefsSyncRow {
  if (!patch) {
    return {
      user_id: userId,
      prefs_json: prefs.prefsJson ?? "{}",
      active_pantry_id: prefs.activePantryId ?? null,
    };
  }
  const row: NutritionPrefsSyncRow = {
    user_id: userId,
    prefs_json: JSON.stringify(patch.keys),
    [NUTRITION_PREFS_MERGE_FIELD]: true,
  };
  if (patch.activePantryChanged) row.active_pantry_id = prefs.activePantryId;
  return row;
}
