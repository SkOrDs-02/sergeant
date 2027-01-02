import { FizrukData } from "@sergeant/fizruk-domain";
import { deviceDayKey } from "@sergeant/shared";
import { loadRoutineState } from "@routine/lib/routineStorage";
import { getCachedFizrukSqliteState } from "@fizruk/lib/sqliteReader";
import { workoutItemsLabel } from "@fizruk/lib/workoutItemsLabel";
import { loadNutritionLog } from "@nutrition/lib/nutritionStorage";
import { getCachedNutritionSqliteState } from "@nutrition/lib/sqliteReader";
import { getVisibleFinykMonoMirrorState } from "@finyk/lib/monoMirrorReader";
import { getCachedFinykSqliteState } from "@finyk/lib/sqliteReader";
import { tokenize } from "../hubSearchEngine";
import { searchActions, searchAiHandoff } from "./searchActions";
import { finykManualSearchSnapshot, searchFinyk } from "./searchFinyk";
import { habitScheduleLabel } from "./habitScheduleLabel";
import { scoreLru } from "./searchCache";
import { dedupeHits } from "./searchDedupe";
import { searchProfile } from "./searchProfile";
import { searchAssistantTools, searchSettings } from "./searchSettings";
import { type Hit, localDateKey, pushScored } from "./searchTypes";

function searchFizruk(tokens: string[]): Hit[] {
  const results: Hit[] = [];

  // Built-in catalogue from `@sergeant/fizruk-domain` — користувач шукав
  // «жим» (Жим лежачи) і не знаходив, бо раніше ми проходили лише по
  // `fizruk_custom_exercises_v1` (порожньому до першої кастомної вправи)
  // та по логах тренувань. Тепер проганяємо ще й вбудований каталог,
  // щоб глобальний пошук відповідав тому, що показує `useExerciseCatalog`
  // у Фізрука. Беремо невеликий ліміт, бо це не основний фокус —
  // користувацькі вправи + тренування мають пріоритет вище.
  for (const ex of FizrukData.EXERCISES) {
    if (!ex || typeof ex !== "object") continue;
    const nameUk = ex.name?.uk;
    if (!nameUk) continue;
    const groupUk =
      (ex.primaryGroup &&
        FizrukData.PRIMARY_GROUPS_UK[ex.primaryGroup as string]) ||
      ex.primaryGroupUk ||
      ex.primaryGroup ||
      "";
    const aliases = Array.isArray(ex.aliases) ? ex.aliases.join(" ") : "";
    const stop = pushScored(
      results,
      {
        id: `fizruk_cat_${ex.id}`,
        module: "fizruk",
        moduleLabel: "Фізрук",
        title: nameUk,
        // subtitle включає aliases та англійську назву — щоб scoreMatch
        // ловив запит «bench», «жим лежа» тощо. Перед рендером ми
        // повертаємо короткий subtitle (lookup по id у мапі нижче).
        subtitle: `${groupUk} · ${ex.name?.en ?? ""} ${aliases}`.trim(),
        icon: "dumbbell",
        target: { kind: "module", moduleId: "fizruk" },
      },
      tokens,
      8,
    );
    if (stop) break;
  }
  // Заміняємо subtitle на коротку версію (без aliases) перед рендером —
  // довгий список синонімів був корисний для скорінгу, але в UI хочеться
  // лише примарну мʼязову групу.
  for (const r of results) {
    const ex = FizrukData.EXERCISES.find((e) => `fizruk_cat_${e?.id}` === r.id);
    if (!ex) continue;
    const groupUk =
      (ex.primaryGroup &&
        FizrukData.PRIMARY_GROUPS_UK[ex.primaryGroup as string]) ||
      ex.primaryGroupUk ||
      ex.primaryGroup ||
      "Вправа";
    r.subtitle = `${groupUk} · з каталогу Фізрука`;
  }

  // `fizruk_workouts_v1` / `fizruk_custom_exercises_v1` are tombstoned — read
  // the canonical SQLite warm cache.
  const fizrukCache = getCachedFizrukSqliteState();
  const workouts = fizrukCache.refreshedAt === null ? [] : fizrukCache.workouts;
  for (const w of workouts) {
    const itemsRaw = w.items;
    const exNames = itemsRaw
      .slice(0, 2)
      .map((i) => i.nameUk)
      .filter(Boolean);
    const dateLabel = w.startedAt ? localDateKey(new Date(w.startedAt)) : "";
    const combinedTitle = w.note || exNames.join(", ") || "Тренування";
    // subtitle додатково "розширює" текст усіма вправами, щоб токен
    // типу "присідання" знайшовся навіть коли він не в `note`.
    const fullTokensText = itemsRaw
      .map((i) => i.nameUk)
      .filter(Boolean)
      .join(" ");
    const stop = pushScored(
      results,
      {
        id: `fizruk_w_${w.id}`,
        module: "fizruk",
        moduleLabel: "Фізрук",
        title: combinedTitle,
        // Число вправ тим самим хелпером, що історія Фізрука: «1 з 2 вправ»,
        // коли зроблено не всі (рішення founder-а 2026-11-18, «Вправ N з M»).
        subtitle:
          dateLabel +
          (itemsRaw.length
            ? ` · ${workoutItemsLabel(w)} · ${fullTokensText}`
            : ""),
        icon: "dumbbell",
        target: { kind: "module", moduleId: "fizruk" },
      },
      tokens,
      10,
    );
    if (stop) break;
  }

  const customExercises =
    fizrukCache.refreshedAt === null ? [] : fizrukCache.customExercises;
  for (const e of customExercises) {
    const groupUk =
      (e.primaryGroup &&
        FizrukData.PRIMARY_GROUPS_UK[e.primaryGroup as string]) ||
      e.primaryGroupUk ||
      e.primaryGroup ||
      "Власна вправа";
    const stop = pushScored(
      results,
      {
        id: `fizruk_ex_${e.id}`,
        module: "fizruk",
        moduleLabel: "Фізрук",
        title: e.name?.uk || "Вправа",
        subtitle: groupUk,
        icon: "dumbbell",
        target: { kind: "module", moduleId: "fizruk" },
      },
      tokens,
      15,
    );
    if (stop) break;
  }

  return results.sort((a, b) => b._score - a._score).slice(0, 10);
}

function searchRoutine(tokens: string[]): Hit[] {
  const results: Hit[] = [];
  // `hub_routine_v1` is tombstoned — read the canonical SQLite warm cache.
  const habits = loadRoutineState().habits;
  // Ціль тижня звички — особиста сутність: день за годинником пристрою
  // (ADR-0078), а не київський `localDateKey`.
  const todayKey = deviceDayKey();
  for (const h of habits) {
    // AI-CONTEXT (2026-08-21): тут стояло `${h.emoji || ""} ${h.name}`.
    // Після переходу Рутини на icon-slug-и (2026-08-03) поле `emoji`
    // містить НЕ емодзі, а імʼя гліфа, тож рядок пошуку показував
    // «droplet Пити воду»; на легасі-записах лишалось сире емодзі. Гліф
    // малює `HabitGlyph` там, де він доречний, — у заголовок результату
    // він не потрапляє взагалі.
    const title = (h.name || "Звичка").trim();
    const stop = pushScored(
      results,
      {
        id: `routine_h_${h.id}`,
        module: "routine",
        moduleLabel: "Рутина",
        title,
        subtitle: h.archived ? "Архівовано" : habitScheduleLabel(h, todayKey),
        icon: "check-circle",
        target: { kind: "module", moduleId: "routine" },
      },
      tokens,
      10,
    );
    if (stop) break;
  }
  return results.sort((a, b) => b._score - a._score).slice(0, 10);
}

function searchNutrition(tokens: string[]): Hit[] {
  const results: Hit[] = [];
  const seen = new Set<string>();
  // `nutrition_log_v1` is tombstoned — read the canonical SQLite warm cache.
  const log = loadNutritionLog();
  const dates = Object.keys(log).sort().reverse();

  for (const date of dates) {
    const dayLog = log[date];
    const meals = Array.isArray(dayLog?.meals) ? dayLog.meals : [];
    for (const m of meals) {
      if (!m || typeof m !== "object") continue;
      const key = m.name || `${date}_${m.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const stop = pushScored(
        results,
        {
          id: `nutrition_m_${m.id || date}`,
          module: "nutrition",
          moduleLabel: "Їжа",
          title: m.name || "Прийом їжі",
          subtitle: `${date} · ${m.macros?.kcal ?? 0} ккал`,
          icon: "utensils",
          target: { kind: "module", moduleId: "nutrition" },
        },
        tokens,
        10,
      );
      if (stop) break;
    }
    if (results.length >= 10) break;
  }
  return results.sort((a, b) => b._score - a._score).slice(0, 10);
}

const nutritionSearchRevisions = new WeakMap<object, number>();
let nextNutritionSearchRevision = 0;

function storageSnapshot(): string {
  // routine / fizruk / nutrition / finyk-підписки живуть у SQLite warm
  // caches (їхні LS-ключі — tombstone). Build the cache half from the
  // canonical readers using identifiers, selected labels and snapshot
  // identity where the reader replaces the whole snapshot on refresh.
  // finyk_tx_cache is now tombstoned — derive change-signal from the mirror cache
  // (same semantics: length change + prefix/suffix fingerprint).
  const mirrorTxs = getVisibleFinykMonoMirrorState().transactions;
  const mirrorSnapshot =
    mirrorTxs.length === 0
      ? "0"
      : `${mirrorTxs.length}:${mirrorTxs[0]?.id ?? ""}:${mirrorTxs[mirrorTxs.length - 1]?.id ?? ""}`;
  const subsSnapshot = getCachedFinykSqliteState()
    .subscriptions.map((s) => `${s?.id ?? ""}${s?.name ?? ""}`)
    .join("|");
  const lsParts = [
    mirrorSnapshot,
    `s:${subsSnapshot}`,
    finykManualSearchSnapshot(),
  ];
  const routine = loadRoutineState();
  const fizruk = getCachedFizrukSqliteState();
  // SQLite replaces the log on refresh. Identity also catches edits that
  // keep the same date and meal count, without walking the meal history.
  const nutritionLog = getCachedNutritionSqliteState().log;
  let nutritionRevision = nutritionSearchRevisions.get(nutritionLog);
  if (nutritionRevision === undefined) {
    nutritionRevision = ++nextNutritionSearchRevision;
    nutritionSearchRevisions.set(nutritionLog, nutritionRevision);
  }
  const fizrukWarm = fizruk.refreshedAt !== null;
  const cacheParts = [
    `r:${routine.habits.map((h) => `${h.id}${h.name ?? ""}`).join("|")}`,
    `w:${fizrukWarm ? fizruk.workouts.map((w) => w.id).join("|") : ""}`,
    `x:${fizrukWarm ? fizruk.customExercises.map((e) => e.id).join("|") : ""}`,
    `n:${nutritionRevision}`,
  ];
  return [...lsParts, ...cacheParts].join(",");
}

export function performSearch(query: string): Hit[] {
  const tokens = tokenize(query);
  // Empty query: launcher landing — only the four quick-add Actions so the
  // palette doubles as a Spotlight-style command bar (no FAB lookup needed).
  if (tokens.length === 0) return searchActions(tokens);

  // LRU(16) hit: same query + same storage snapshot → return cached results.
  const snapshot = storageSnapshot();
  const lruKey = `${query}\x00${snapshot}`;
  const cached = scoreLru.get(lruKey);
  if (cached !== undefined) return cached as Hit[];

  // Order matters for the rendered groups (see `flat`/`grouped` below).
  // Actions surface first so command-style queries («витрата», «trening»)
  // land on a do-it row before stale data; module hits follow because the
  // user may be chasing concrete records; settings + AI capabilities are
  // the «what can I do?» tail; AI handoff sits at the very end as the
  // graceful-degradation fallback when nothing structured matched.
  // Різні джерела можуть повернути ту саму сутність (дію і однойменну
  // можливість Сержанта) — зливаємо їх в одному місці, див. `searchDedupe`.
  const results: Hit[] = dedupeHits([
    ...searchActions(tokens),
    ...searchFinyk(tokens),
    ...searchFizruk(tokens),
    ...searchRoutine(tokens),
    ...searchNutrition(tokens),
    ...searchSettings(tokens),
    ...searchProfile(tokens),
    ...searchAssistantTools(tokens),
    ...searchAiHandoff(query),
  ]);
  scoreLru.set(lruKey, results);
  return results;
}
