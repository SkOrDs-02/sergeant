/**
 * Last validated: 2026-11-29
 * Status: Active
 * Персистенція денного і тижневого планів харчування.
 *
 * Історія. До 2026-08-10 обидва плани жили ЛИШЕ в `useState` усередині
 * `useNutritionUiState`, і `/nutrition/*` (lazy-роут) розмонтовувався на будь-
 * якому переході в інший модуль - план зникав. 2026-08-10 їх поклали в
 * localStorage пристрою (`nutrition_day_plan_v1` / `nutrition_week_plan_v1`).
 *
 * З 2026-11-29 плани синхронізуються між пристроями (міграція 180, таблиця
 * `nutrition_plans`, sync-таблиця v4): рядок на `(user, kind)` з JSON-документом
 * `{ plan, raw?, savedAt }`, LWW за `updated_at` на рівні всього плану. Це
 * разовий AI-вихід без полів, що конфліктують, тож field-merge не потрібен.
 * Читання/запис ідуть тим самим шаром, що й інші сутності модуля: SQLite-кеш,
 * dual-write, гейт «кеш прогрітий + перший pull завершено» (`nutritionPlanStore`).
 *
 * **Легасі-слот localStorage лишається як запасний, а не як джерело.** Поки гейт
 * закритий (кеш не прогрітий, новий пристрій чекає першого pull), запис плану
 * відкидати не можна, тож він іде в старий слот, а `migrateLegacyPlans()`
 * переносить його в синк-сховище, щойно гейт відкриється (новіший за `savedAt`
 * виграє; слот після цього видаляється). Читання бере новіший із двох.
 *
 * `plan_key` - device-local ключ `YYYY-MM-DD` (ADR-0078): день, для якого
 * згенеровано денний план, і понеділок тижня для тижневого. Сервер його не
 * перевиводить; UI може порівняти зі своїм «сьогодні».
 *
 * **Свідомо БЕЗ протухання за днем чи тижнем.** План живе, доки його не
 * перегенерують: «денний план діє лише сьогодні» веде до того, що він знову
 * зникає сам собою. `savedAt` лишається, щоб UI казав «згенеровано тоді-то».
 */
import { deviceDayKey, deviceMondayStart } from "@sergeant/shared";

import type {
  NutritionDayPlan,
  NutritionWeekPlan,
} from "../hooks/useNutritionUiState";

import {
  isNutritionPlanCacheWarm,
  peekUnconfirmedNutritionPlanRow,
  readConfirmedNutritionPlanRow,
  readNutritionPlanRow,
  writeNutritionPlanRow,
} from "./nutritionPlanStore";
import { resolveLsStore } from "@shared/lib/storage/storage";
import { nutritionStorage } from "./nutritionStorageInstance";
import type { NutritionPlanKind } from "./sqliteWriter/diff.plans";

export const NUTRITION_DAY_PLAN_KEY = "nutrition_day_plan_v1";
// `gitleaks:allow` — це імʼя слота в localStorage, не секрет. Евристика
// `generic-api-key` ловить ALL_CAPS-константу на `_KEY` з достатньо
// «випадковим» рядком праворуч; той самий прецедент уже позначено в
// `fizruk/lib/demoSeedImport.test.ts` (`fizruk_measurements_v1`).
export const NUTRITION_WEEK_PLAN_KEY = "nutrition_week_plan_v1"; // gitleaks:allow

export interface StoredDayPlan {
  plan: NutritionDayPlan;
  /** Unix ms генерації — для маркера свіжості в UI. */
  savedAt: number;
  /**
   * Device-local `YYYY-MM-DD` дня, для якого план згенеровано (ADR-0078);
   * `null` - план зі старого localStorage без ключа.
   */
  dayKey: string | null;
}

export interface StoredWeekPlan {
  plan: NutritionWeekPlan | null;
  /** Сирий текст LLM — `DailyPlanCard` показує його, коли `days` порожній. */
  raw: string;
  savedAt: number;
  /** Device-local `YYYY-MM-DD` понеділка тижня; `null` - без ключа. */
  weekKey: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const LEGACY_KEYS: Record<NutritionPlanKind, string> = {
  day: NUTRITION_DAY_PLAN_KEY,
  week: NUTRITION_WEEK_PLAN_KEY,
};

interface PlanSource {
  /** Документ `{ plan, raw?, savedAt }`; `plan: null` - очищений план. */
  doc: Record<string, unknown>;
  planKey: string | null;
  savedAt: number;
}

function docSavedAt(doc: Record<string, unknown>): number {
  const savedAt = doc["savedAt"];
  return typeof savedAt === "number" && Number.isFinite(savedAt) ? savedAt : 0;
}

function readLegacyDoc(
  kind: NutritionPlanKind,
): Record<string, unknown> | null {
  const key = LEGACY_KEYS[kind];
  const value = nutritionStorage.readJSON<unknown>(key, null);
  const routed = isRecord(value) ? value : null;
  // Перед першим pull запис іде у фізичний localStorage, тоді як читання
  // модуля вже може дивитися в прогрітий SQLite KV.
  const raw = resolveLsStore()?.getString(key);
  if (raw == null) return routed;
  try {
    const local: unknown = JSON.parse(raw);
    if (
      isRecord(local) &&
      (!routed || docSavedAt(local) > docSavedAt(routed))
    ) {
      return local;
    }
  } catch {
    // Пошкоджена фізична копія не заважає читати документ із KV.
  }
  return routed;
}

/**
 * Кращий із двох джерел: синк-сховище (кеш SQLite) і легасі-слот localStorage.
 * Новіший за `savedAt` виграє, нічия - на користь сховища. Слот переживає, лише
 * доки гейт запису був закритий (див. шапку файлу).
 */
function readSource(kind: NutritionPlanKind): PlanSource | null {
  let stored: PlanSource | null = null;
  if (isNutritionPlanCacheWarm()) {
    const row = readNutritionPlanRow(kind);
    if (row) {
      try {
        const parsed: unknown = JSON.parse(row.dataJson);
        if (isRecord(parsed)) {
          stored = {
            doc: parsed,
            planKey: row.planKey,
            savedAt: docSavedAt(parsed),
          };
        }
      } catch {
        stored = null;
      }
    }
  }
  const legacyDoc = readLegacyDoc(kind);
  const legacy: PlanSource | null = legacyDoc
    ? { doc: legacyDoc, planKey: null, savedAt: docSavedAt(legacyDoc) }
    : null;
  if (stored && legacy)
    return legacy.savedAt > stored.savedAt ? legacy : stored;
  return stored ?? legacy;
}

function dayDocValid(plan: unknown): plan is NutritionDayPlan {
  // Порожній план еквівалентний його відсутності: картка все одно показала б
  // кнопку «Згенерувати», але з мертвим блоком підсумків над нею.
  return (
    isRecord(plan) && Array.isArray(plan["meals"]) && plan["meals"].length > 0
  );
}

// Той самий документ -> той самий обʼєкт: хук перечитує план на кожен тік кеша
// Їжі (будь-який запис у модулі), і новий обʼєкт щоразу перемальовував би
// картки та запускав ефекти без жодної зміни плану.
let lastDay: { src: string; value: StoredDayPlan | null } | null = null;
let lastWeek: { src: string; value: StoredWeekPlan | null } | null = null;

/**
 * Читання навмисно параноїдальне: JSON пережив попередні версії застосунку і
 * ручні правки в devtools. Будь-яка невідповідність формі - це `null`, тобто
 * «плану немає», а не виняток посеред рендера.
 */
export function loadDayPlan(): StoredDayPlan | null {
  const source = readSource("day");
  const src = source ? JSON.stringify([source.doc, source.planKey]) : "";
  if (lastDay && lastDay.src === src) return lastDay.value;
  let value: StoredDayPlan | null = null;
  if (source) {
    const plan = source.doc["plan"];
    if (dayDocValid(plan)) {
      value = {
        plan,
        savedAt: source.savedAt,
        dayKey: source.planKey,
      };
    }
  }
  lastDay = { src, value };
  return value;
}

/**
 * Повертає записаний `savedAt`, або `null`, якщо плану немає. Запис плану, який
 * збігається з наявним, нічого не пише й не «омолоджує» `savedAt` (перемонтування
 * не має створювати синк-оп; мітка часу не бреше).
 */
export function saveDayPlan(
  plan: NutritionDayPlan | null,
  opts: SavePlanOptions = {},
): number | null {
  const current = loadDayPlan();
  if (!dayDocValid(plan)) {
    // Кеш не прогрітий: рядок плану в SQLite міг уже бути, але ще не
    // прочитаний (`current` порожній) - очищення мусить стати міткою, інакше
    // план «воскресне», щойно кеш прогріється.
    if (current || !isNutritionPlanCacheWarm()) {
      writePlan("day", { plan: null, savedAt: Date.now() }, null);
    }
    return null;
  }
  if (current && JSON.stringify(current.plan) === JSON.stringify(plan)) {
    return current.savedAt;
  }
  const savedAt = opts.savedAt ?? Date.now();
  writePlan("day", { plan, savedAt }, deviceDayKey());
  return savedAt;
}

export interface SavePlanOptions {
  /**
   * Мітка генерації з файлу бекапу: лягає в документ як `savedAt` (підпис «згенеровано
   * тоді-то» не бреше). Мітка запису в синк (`clientTs`) лишається «зараз»: явне
   * відновлення з файлу має перемагати.
   */
  savedAt?: number | undefined;
}

export function loadWeekPlan(): StoredWeekPlan | null {
  const source = readSource("week");
  const src = source ? JSON.stringify([source.doc, source.planKey]) : "";
  if (lastWeek && lastWeek.src === src) return lastWeek.value;
  let value: StoredWeekPlan | null = null;
  if (source) {
    const plan = isRecord(source.doc["plan"])
      ? (source.doc["plan"] as NutritionWeekPlan)
      : null;
    const rawText =
      typeof source.doc["raw"] === "string" ? source.doc["raw"] : "";
    const hasDays = Array.isArray(plan?.days) && plan.days.length > 0;
    // `weekPlanRaw` — легальний самостійний носій: коли LLM не віддав
    // структуру, картка показує сирий текст. Тому запис валідний, якщо є
    // бодай одне з двох.
    if (hasDays || rawText) {
      value = {
        plan,
        raw: rawText,
        savedAt: source.savedAt,
        weekKey: source.planKey,
      };
    }
  }
  lastWeek = { src, value };
  return value;
}

export function saveWeekPlan(
  plan: NutritionWeekPlan | null,
  rawText: string,
  opts: SavePlanOptions = {},
): void {
  const current = loadWeekPlan();
  const hasDays = Array.isArray(plan?.days) && plan.days.length > 0;
  // Сирий текст LLM - лише запасний носій, коли структури немає. Разом зі
  // структурою він подвоював би документ (ліміт сервера) без користі для UI.
  const raw = hasDays ? "" : rawText;
  if (!hasDays && !raw) {
    if (current || !isNutritionPlanCacheWarm()) {
      writePlan("week", { plan: null, raw: "", savedAt: Date.now() }, null);
    }
    return;
  }
  if (
    current &&
    current.raw === raw &&
    JSON.stringify(current.plan) === JSON.stringify(plan)
  ) {
    return;
  }
  writePlan(
    "week",
    { plan, raw, savedAt: opts.savedAt ?? Date.now() },
    deviceDayKey(deviceMondayStart()),
  );
}

/**
 * Прибирає легасі-слот і з `kv_store`, і з фізичного localStorage: до
 * bootstrap ключ жив лише в localStorage, а `removeItem` після нього чіпає
 * тільки `kv_store`, тож сирий ключ лишався б назавжди.
 */
function dropLegacySlot(kind: NutritionPlanKind): void {
  nutritionStorage.removeItem(LEGACY_KEYS[kind]);
  resolveLsStore()?.remove(LEGACY_KEYS[kind]);
}

/**
 * Пише документ у синк-сховище; якщо гейт закритий (кеш не прогрітий / новий
 * пристрій чекає першого pull) - у легасі-слот localStorage, звідки його забере
 * `migrateLegacyPlans`. Успішний запис у сховище прибирає легасі-слот.
 */
function writePlan(
  kind: NutritionPlanKind,
  doc: Record<string, unknown>,
  planKey: string | null,
): void {
  const written = writeNutritionPlanRow(kind, {
    planKey,
    dataJson: JSON.stringify(doc),
  });
  if (written) {
    dropLegacySlot(kind);
    return;
  }
  if (
    doc["plan"] == null &&
    !doc["raw"] &&
    isNutritionPlanCacheWarm() &&
    !readNutritionPlanRow(kind)
  ) {
    // Очищення, а в прогрітому сховищі нічого воскресати: слот просто прибираємо.
    dropLegacySlot(kind);
    return;
  }
  // Інакше (зокрема очищення, коли рядок у сховищі вже є) документ лягає в слот:
  // порожній документ новіший за рядок, тож читання його поважає, а
  // `migrateLegacyPlans` застосує очищення в сховищі, щойно гейт відкриється.
  nutritionStorage.writeJSON(LEGACY_KEYS[kind], doc);
}

/** Ключ дня/тижня для плану без ключа: за `savedAt`, годинником пристрою. */
function derivePlanKey(
  kind: NutritionPlanKind,
  savedAt: number,
): string | null {
  if (!(savedAt > 0)) return null;
  return kind === "day"
    ? deviceDayKey(savedAt)
    : deviceDayKey(deviceMondayStart(savedAt));
}

/**
 * Межа повторів перенесення того самого легасі-документа за життя вкладки:
 * якщо dual-write стабільно падає, кожен тік кеша/pull інакше повторював би
 * `writeNutritionPlanRow` без кінця. Слот при цьому лишається єдиною копією,
 * а наступна вкладка (чи новіший документ) почне з нуля.
 */
export const MAX_LEGACY_PLAN_MIGRATION_ATTEMPTS = 3;
const legacyMigrationAttempts = new Map<string, number>();

/**
 * Одноразове перенесення планів зі старого localStorage в синк-сховище.
 * Ідемпотентне й дешеве: без легасі-слота нічого не робить. Слот прибирається,
 * коли сховище ПІДТВЕРДИЛО рядок (кеш після dual-write), а не одразу після
 * `writeNutritionPlanRow`. Поки гейт закритий, слот
 * лишається нетронутим - перенесення відбудеться на наступному виклику.
 */
export function migrateLegacyPlans(): void {
  if (!isNutritionPlanCacheWarm()) return;
  for (const kind of ["day", "week"] as const) {
    const legacy = readLegacyDoc(kind);
    if (!legacy) continue;
    const legacySavedAt = docSavedAt(legacy);
    // Слот стирається лише коли сховище ПІДТВЕРДИЛО рядок (кеш після завершеного
    // dual-write): write повертає `true` одразу, а сам запис асинхронний, і
    // якщо він упаде, слот лишається єдиною копією плану.
    const savedAtOf = (row: { dataJson: string } | null): number => {
      if (!row) return -1;
      try {
        const parsed: unknown = JSON.parse(row.dataJson);
        return isRecord(parsed) ? docSavedAt(parsed) : -1;
      } catch {
        return -1;
      }
    };
    const confirmed = readConfirmedNutritionPlanRow(kind);
    if (confirmed && savedAtOf(confirmed) >= legacySavedAt) {
      dropLegacySlot(kind);
      continue;
    }
    // Запис уже в польоті (чекає підтвердження): не пишемо вдруге, слот
    // лишається запасним до наступного тіку кеша.
    const inFlight = peekUnconfirmedNutritionPlanRow(kind);
    if (inFlight && savedAtOf(inFlight) >= legacySavedAt) continue;
    const attemptKey = `${kind}:${legacySavedAt}`;
    const attempts = legacyMigrationAttempts.get(attemptKey) ?? 0;
    if (attempts >= MAX_LEGACY_PLAN_MIGRATION_ATTEMPTS) continue;
    legacyMigrationAttempts.set(attemptKey, attempts + 1);
    // Мітка запису в синк = коли план згенеровано (обрізана до «зараз»), а не
    // момент перенесення: серверний LWW віддає перемогу пізніше згенерованому.
    const now = Date.now();
    const clientTs = new Date(
      legacySavedAt > 0 ? Math.min(legacySavedAt, now) : 0,
    ).toISOString();
    writeNutritionPlanRow(
      kind,
      {
        planKey: derivePlanKey(kind, legacySavedAt),
        dataJson: JSON.stringify(legacy),
      },
      { clientTs },
    );
  }
}

/** Test-only: скинути мемо між кейсами. */
export function __resetPlanStorageForTests(): void {
  lastDay = null;
  lastWeek = null;
  legacyMigrationAttempts.clear();
}
