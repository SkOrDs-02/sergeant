/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Низькорівневе сховище AI-планів харчування поверх SQLite-кешу і dual-write
 * (таблиця `nutrition_plans`, міграція 180). Форму документа, легасі-перенесення
 * з localStorage і парсинг знає `planStorage.ts`; тут лише «прочитати / записати
 * рядок виду `day` | `week`» за тими самими правилами, що й решта сутностей
 * модуля (прогрітий кеш, гейт першого pull, read-your-write).
 */
import {
  isNutritionSingletonWritable,
  peekNutritionDualWriteState,
} from "./nutritionStorage.js";
import {
  getCachedNutritionSqliteState,
  type NutritionPlanRowSnapshot,
  type SqliteNutritionCache,
} from "./sqliteReader.js";
import {
  hasPendingNutritionDualWrites,
  triggerNutritionDualWrite,
  type NutritionDualWriteState,
} from "./sqliteWriter/index.js";
import type { NutritionPlanKind } from "./sqliteWriter/diff.plans.js";

/**
 * «Останній записаний план»: кеш Їжі оновлюється лише після асинхронного
 * apply -> refresh у черзі dual-write, тож читання одразу після запису бачило б
 * застарілий кеш (той самий прийом, що `prefsOverlay` у `nutritionStorage.ts`).
 * Діє, доки кеш не оновився (інший обʼєкт) і в черзі немає незавершених записів;
 * далі джерело правди знову кеш (зокрема зміни з pull).
 */
interface PlanOverlay {
  readonly row: NutritionPlanRowSnapshot;
  readonly cacheRef: SqliteNutritionCache;
}
const overlays: Partial<Record<NutritionPlanKind, PlanOverlay>> = {};

/** Чи кеш Їжі прогрітий хоч раз (інакше читання - порожній дефолт). */
export function isNutritionPlanCacheWarm(): boolean {
  try {
    return getCachedNutritionSqliteState().refreshedAt !== null;
  } catch {
    return false;
  }
}

/** Актуальний рядок плану: останній запис, поки кеш не наздогнав, інакше кеш. */
export function readNutritionPlanRow(
  kind: NutritionPlanKind,
): NutritionPlanRowSnapshot | null {
  const cache = getCachedNutritionSqliteState();
  const overlay = overlays[kind];
  if (overlay) {
    if (overlay.cacheRef === cache || hasPendingNutritionDualWrites()) {
      return overlay.row;
    }
    delete overlays[kind];
  }
  return cache.plans?.[kind] ?? null;
}

/**
 * Рядок плану, ПІДТВЕРДЖЕНИЙ сховищем: лише з кешу SQLite, без overlay-ю
 * «останній записаний». Кеш оновлюється після завершеного apply, тож рядок
 * тут означає, що dual-write справді дійшов до бази.
 */
export function readConfirmedNutritionPlanRow(
  kind: NutritionPlanKind,
): NutritionPlanRowSnapshot | null {
  return getCachedNutritionSqliteState().plans?.[kind] ?? null;
}

/**
 * Запис, який ще чекає підтвердження: overlay є, а кеш після нього не
 * оновлювався. Якщо кеш оновився без цього рядка, запис не дійшов - `null`.
 */
export function peekUnconfirmedNutritionPlanRow(
  kind: NutritionPlanKind,
): NutritionPlanRowSnapshot | null {
  const overlay = overlays[kind];
  if (!overlay) return null;
  const cache = getCachedNutritionSqliteState();
  return overlay.cacheRef === cache || hasPendingNutritionDualWrites()
    ? overlay.row
    : null;
}

/**
 * Пише рядок плану через dual-write. `false` - запис відхилено і НІЧОГО не
 * збережено: кеш не прогрітий або новий пристрій ще чекає на перший pull (запис
 * з порожнього дефолту при whole-row LWW затер би справжній план на сервері, як
 * у списку покупок, data-03/04). Викликач тоді лишає план у легасі-слоті
 * localStorage, звідки його перенесе `migrateLegacyPlans`.
 */
export function writeNutritionPlanRow(
  kind: NutritionPlanKind,
  row: NutritionPlanRowSnapshot,
  opts: { clientTs?: string } = {},
): boolean {
  const cache = getCachedNutritionSqliteState();
  if (!isNutritionSingletonWritable(cache.plans?.[kind] != null)) return false;
  const prev = peekNutritionDualWriteState();
  if (prev === null) return false;
  const others = (prev.plans ?? []).filter((p) => p.kind !== kind);
  const next: NutritionDualWriteState = {
    ...prev,
    plans: [
      ...others,
      {
        kind,
        planKey: row.planKey,
        dataJson: row.dataJson,
        ...(opts.clientTs ? { clientTs: opts.clientTs } : {}),
      },
    ],
  };
  overlays[kind] = { row, cacheRef: cache };
  triggerNutritionDualWrite(prev, next);
  return true;
}

/** Test-only: скинути overlay між кейсами. */
export function __resetNutritionPlanStoreForTests(): void {
  delete overlays.day;
  delete overlays.week;
}
