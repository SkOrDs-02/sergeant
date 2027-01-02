import { formatDateShort } from "@shared/lib/time/formatDate";
import {
  ACTIVE_WORKOUT_KEY,
  completedWorkoutsCount,
  countCompletedInCurrentWeek,
  totalCompletedVolumeKg,
  weeklyVolumeSeriesNow,
} from "@sergeant/fizruk-domain";
import {
  GOAL_MEMORY_CATEGORY,
  WEIGHT_GOAL_CONTEXT_LABEL,
  isWeightGoalFact,
} from "@sergeant/shared";
import { safeReadStringLS } from "@shared/lib/storage/storage";
import { logger } from "@shared/lib";
import {
  addDays,
  calcRoutineDayProgress,
  completionRateForRange,
  dateKeyFromDate,
  flexibleMaxActiveStreak,
  habitScheduledOnDate,
  isFlexibleHabit,
  roundedCompletionCounts,
  weekDoneCountExcludingDate,
} from "@sergeant/routine-domain";
import { fmt } from "../hubChatUtils";
import { loadRoutineState } from "../../../modules/routine/lib/routineStorage";
import { getCachedFizrukSqliteState } from "../../../modules/fizruk/lib/sqliteReader";
import {
  loadNutritionGoalPeriods,
  loadNutritionLog,
  loadNutritionPrefs,
} from "../../../modules/nutrition/lib/nutritionStorage";
import { readTodayProteinGoal } from "../../../modules/nutrition/lib/trainingDayProtein";
import { resolveKcalGoalsForDays } from "@sergeant/nutrition-domain";
import { generateRecommendations } from "../recommendationEngine";
import { generateInsights } from "../insightsEngine";
import {
  CATEGORY_META,
  isMemoryBankReady,
  readMemoryEntries,
} from "../../profile/memoryBank";
import type { NutritionMeal } from "./types";

/**
 * AI-CONTEXT: явний маркер збою джерела для промпт-секцій нижче.
 *
 * До цього патча кожна секція гасила свій виняток порожнім `catch {}` —
 * секція просто зникала з промпту без сліду. Для моделі відсутня секція
 * невідрізненна від «даних немає», тож вона впевнено відповідала «звичок
 * немає» / «тренувань немає», хоча джерело просто впало (тимбстоуни цього
 * файлу вже двічі мігрували джерела — сценарій не гіпотетичний). Тепер
 * збій підставляє цей рядок замість тиші, а сам виняток іде в `logger`.
 */
const DATA_UNAVAILABLE_MARKER = "дані тимчасово недоступні";

/**
 * День-ключ (`YYYY-MM-DD`) для `offsetDays` відносно ЛОКАЛЬНОЇ дати пристрою.
 *
 * AI-CONTEXT: ключі звідси звіряються зі сховищами Рутини й Харчування, а ті
 * пишуться device-local (`dateKeyFromDate` у `@sergeant/routine-domain`).
 * Раніше секція рахувала київський день, тож поза Києвом контекст асистента
 * шукав відмітки за ЧУЖИМ ключем: людина у Варшаві о 23:30 бачила «виконано
 * 0 з 5», хоча відмітила все — її запис ліг під завтрашню київську дату.
 * Межа особистої доби належить пристрою ([ADR-0078](../../../../../../docs/governance/adr/0078-day-boundary-device-local.md)).
 *
 * Київ лишається правильним для ФІНАНСОВОГО періоду — див. `finance.ts`, там
 * межа доби навмисно київська (ADR-0078 §3). Не зводь ці два місця до одного.
 */
function deviceDayKeyOffset(from: Date, offsetDays: number): string {
  return dateKeyFromDate(addDays(from, offsetDays));
}

export function appendWorkoutLines(lines: string[]): void {
  try {
    // Канонічне джерело — SQLite warm cache, як у Фізрука й чат-тулів:
    // LS-ключ `fizruk_workouts_v1` tombstoned і ніким не пишеться.
    const cache = getCachedFizrukSqliteState();
    if (cache.refreshedAt === null) {
      lines.push(`[Тренування] ${DATA_UNAVAILABLE_MARKER}`);
      return;
    }
    const w = cache.workouts;
    if (w.length === 0) return;

    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const dated = w
      .map((workout) => ({
        workout,
        startedAtMs: Date.parse(workout.startedAt ?? ""),
      }))
      .filter(({ startedAtMs }) => Number.isFinite(startedAtMs));
    const cnt = dated.filter(({ startedAtMs }) => startedAtMs > weekAgo).length;
    const last = dated.sort((a, b) => b.startedAtMs - a.startedAtMs)[0];
    const dt = last ? formatDateShort(new Date(last.startedAtMs)) : "—";
    lines.push(
      `[Тренування] завершених всього: ${completedWorkoutsCount(w)}, цього тижня завершено: ${countCompletedInCurrentWeek(w)}, за останні 7 днів сесій: ${cnt}, остання дата: ${dt}`,
    );
    const { volumeKg } = weeklyVolumeSeriesNow(w);
    const weekVol = volumeKg.reduce((a, b) => a + b, 0);
    lines.push(`[Фізрук тиждень] обʼєм кг×повт (Пн–Нд): ${fmt(weekVol)}`);
    lines.push(
      `[Фізрук загалом] сумарний обʼєм завершених: ${fmt(totalCompletedVolumeKg(w))} кг×повт`,
    );

    let activeHint = "немає";
    try {
      const aid = safeReadStringLS(ACTIVE_WORKOUT_KEY);
      if (aid) {
        const aw = w.find((x) => x.id === aid && !x.endedAt);
        if (aw)
          activeHint = `${(aw.items || []).length} вправ у поточній сесії (id тренування ${aid})`;
      }
    } catch (err) {
      logger.warn(
        "[hubChatContext] не вдалося прочитати активне тренування",
        err,
      );
      activeHint = DATA_UNAVAILABLE_MARKER;
    }
    lines.push(`[Фізрук активне тренування] ${activeHint}`);

    const firstItems = last?.workout.items;
    if (firstItems && firstItems.length > 0) {
      const exercises = firstItems
        .map(
          (i: { nameUk?: string; name?: string; exercise?: string }) =>
            i.nameUk || i.name || i.exercise || "—",
        )
        .join(", ");
      lines.push(`[Останнє тренування вправи] ${exercises}`);
    }
  } catch (err) {
    logger.error("[hubChatContext] секція тренувань не сформувалась", err);
    lines.push(`[Тренування] ${DATA_UNAVAILABLE_MARKER}`);
  }
}

export function appendRoutineLines(lines: string[], now: Date): void {
  try {
    // Stage 8 PR #057r-tombstone retired `hub_routine_v1` — read the canonical
    // SQLite-backed state (same source the Routine UI + queryRoutineActions use)
    // so the AI chat context isn't blind to the user's habits.
    const routineState = loadRoutineState();
    const habits = (routineState.habits || []).filter((h) => !h.archived);
    const completions = routineState.completions || {};
    if (habits.length === 0) return;

    // Ті самі доменні селектори, що в модулі й хабі: розклад, паузи, разові
    // й гнучкі звички та пропуски з причиною. Наївне «виконано / усі звички»
    // давало моделі «2 з 6» там, де людина бачить «2 з 2».
    const todayKey = dateKeyFromDate(now);
    const skips = routineState.skips ?? {};
    const today = calcRoutineDayProgress(
      habits,
      completions,
      todayKey,
      todayKey,
      skips,
    );
    lines.push(
      `[Рутина] ${habits.length} активних звичок, виконано сьогодні: ${today.completed} з ${today.scheduled}`,
    );

    const habitDetails = habits
      .filter((h) =>
        habitScheduledOnDate(h, todayKey, {
          pausedFrom: todayKey,
          weekDoneCount: isFlexibleHabit(h)
            ? weekDoneCountExcludingDate(completions[h.id], todayKey)
            : undefined,
        }),
      )
      .map((h) => {
        const done = (completions[h.id] ?? []).includes(todayKey);
        const status = done
          ? "виконано"
          : skips[h.id]?.[todayKey]
            ? "пропущено з причиною"
            : "не виконано";
        return `${h.name} (id:${h.id}): ${status}`;
      })
      .join(", ");
    if (habitDetails) lines.push(`[Рутина сьогодні] ${habitDetails}`);

    // eslint-disable-next-line sergeant-design/prefer-kyiv-time -- ADR-0078: тиждень рахується від дня пристрою, бо самі відмітки лежать під device-local ключами; київський weekday зсунув би вікно на добу для всіх поза Києвом.
    const dow = (now.getDay() + 6) % 7;
    const week = completionRateForRange(
      habits,
      completions,
      deviceDayKeyOffset(now, -dow),
      todayKey,
      { pausedFrom: todayKey, skips },
    );
    // Лічильник «N з M» лише по негнучких звичках: у гнучких знаменник
    // дробовий, для них лишається відсоток (рішення власника 2026-11-29).
    const hasFlexible = habits.some(isFlexibleHabit);
    const countsSource = hasFlexible
      ? completionRateForRange(
          habits.filter((h) => !isFlexibleHabit(h)),
          completions,
          deviceDayKeyOffset(now, -dow),
          todayKey,
          { pausedFrom: todayKey, skips },
        )
      : week;
    const weekCounts = roundedCompletionCounts(
      countsSource.completed,
      countsSource.scheduled,
    );
    const weekPct = `${Math.round(week.rate * 100)}% виконання`;
    lines.push(
      weekCounts.scheduled > 0
        ? `[Рутина тиждень] ${weekPct} (${weekCounts.completed} з ${weekCounts.scheduled}${hasFlexible ? ", без звичок «N разів на тиждень»" : ""})`
        : `[Рутина тиждень] ${weekPct}`,
    );

    const streak = flexibleMaxActiveStreak(
      habits,
      completions,
      todayKey,
      skips,
    );
    if (streak > 0)
      lines.push(`[Рутина серія] найкраща поточна серія звички: ${streak} дн.`);
  } catch (err) {
    logger.error("[hubChatContext] секція рутини не сформувалась", err);
    lines.push(`[Рутина] ${DATA_UNAVAILABLE_MARKER}`);
  }
}

export function appendNutritionLines(lines: string[], now: Date): void {
  try {
    // Tombstoned (#057n) — read the canonical nutrition cache so the AI sees
    // today's meals + targets, not an empty LS shim.
    const nutritionLog = loadNutritionLog();
    const nutritionPrefs = loadNutritionPrefs();
    const goalPeriods = loadNutritionGoalPeriods();
    const todayKey = dateKeyFromDate(now);
    const todayData = nutritionLog[todayKey];

    if (todayData) {
      const meals = Array.isArray(todayData.meals) ? todayData.meals : [];
      const kcal = meals.reduce((s, m) => s + (m?.macros?.kcal ?? 0), 0);
      const protein = meals.reduce(
        (s, m) => s + (m?.macros?.protein_g ?? 0),
        0,
      );
      const fat = meals.reduce((s, m) => s + (m?.macros?.fat_g ?? 0), 0);
      const carbs = meals.reduce((s, m) => s + (m?.macros?.carbs_g ?? 0), 0);
      lines.push(
        `[Харчування сьогодні] ${Math.round(kcal)} ккал | білок: ${Math.round(protein)}г | жири: ${Math.round(fat)}г | вуглеводи: ${Math.round(carbs)}г | прийомів: ${meals.length}`,
      );
      if (meals.length > 0) {
        const mealList = meals
          .slice(0, 6)
          .map(
            (m) =>
              `${m.name || "?"} (${Math.round(m?.macros?.kcal ?? 0)} ккал${m.id ? `, id:${m.id}` : ""})`,
          )
          .join(", ");
        lines.push(`[Харчування прийоми] ${mealList}`);
      }
    }

    if (nutritionPrefs) {
      const tKcal = nutritionPrefs.dailyTargetKcal;
      const { proteinGoalG: tProt, bonusG } = readTodayProteinGoal(
        nutritionPrefs,
        nutritionPrefs.dailyTargetProtein_g,
        todayKey,
      );
      if (tKcal || tProt) {
        lines.push(
          `[Харчування ціль] ${tKcal ? `${tKcal} ккал/день` : ""}${tKcal && tProt ? ", " : ""}${tProt ? `білок: ${tProt}г/день${bonusG > 0 ? ` (сьогодні, з них ${bonusG}г за тренувальний день)` : ""}` : ""}`,
        );
      }
    }

    const weekDays: string[] = [];
    const weekKcalArr: number[] = [];
    for (let i = 6; i >= 0; i--) {
      const dk = deviceDayKeyOffset(now, -i);
      weekDays.push(dk);
      const dayMeals: NutritionMeal[] = Array.isArray(nutritionLog[dk]?.meals)
        ? (nutritionLog[dk].meals as NutritionMeal[])
        : [];
      const k = dayMeals.reduce((s, m) => s + (m?.macros?.kcal ?? 0), 0);
      if (k > 0) weekKcalArr.push(k);
    }
    if (weekKcalArr.length > 0) {
      const avg = Math.round(
        weekKcalArr.reduce((a, b) => a + b, 0) / weekKcalArr.length,
      );
      lines.push(
        `[Харчування тиждень] середньо ${avg} ккал/день (за ${weekKcalArr.length} днів)`,
      );
      const targets = resolveKcalGoalsForDays(goalPeriods, weekDays);
      const comparable = weekDays
        .map((day, index) => `${day}: ${targets[index] ?? "ціль невідома"}`)
        .join(", ");
      lines.push(`[Харчування поденні цілі] ${comparable}`);
    }
  } catch (err) {
    logger.error("[hubChatContext] секція харчування не сформувалась", err);
    lines.push(`[Харчування] ${DATA_UNAVAILABLE_MARKER}`);
  }
}

export function appendAiSignalLines(lines: string[]): void {
  try {
    const recs = generateRecommendations().slice(0, 5);
    if (recs.length > 0) {
      lines.push("[Активні рекомендації]");
      recs.forEach((r) => {
        lines.push(`  ${r.icon} ${r.title}: ${r.body} (модуль: ${r.module})`);
      });
    }
  } catch (err) {
    logger.error("[hubChatContext] рекомендації не сформувались", err);
    lines.push(`[Активні рекомендації] ${DATA_UNAVAILABLE_MARKER}`);
  }

  try {
    const insights = generateInsights();
    if (insights.length > 0) {
      lines.push("[Аналітичні інсайти]");
      insights.forEach((i) => {
        lines.push(`  ${i.title}${i.stat ? ` (${i.stat})` : ""}: ${i.detail}`);
      });
    }
  } catch (err) {
    logger.error("[hubChatContext] інсайти не сформувались", err);
    lines.push(`[Аналітичні інсайти] ${DATA_UNAVAILABLE_MARKER}`);
  }

  try {
    // B24: нерозшифрований банк — це «недоступно», а не «порожньо».
    if (!isMemoryBankReady()) {
      lines.push(`[Профіль користувача] ${DATA_UNAVAILABLE_MARKER}`);
    }
    const profile = isMemoryBankReady() ? readMemoryEntries() : [];
    if (profile.length > 0) {
      lines.push("[Профіль користувача]");
      // AI-DANGER: мітка рядка — контракт із сервером. `healthGate.ts`
      // (`stripHealthContext`) без згоди на дані про здоровʼя зрізає рядки
      // за переліком health-категорій із `@sergeant/shared` (health,
      // allergy, diet, training). Цілі про вагу кладемо в окремий рядок
      // `WEIGHT_GOAL_CONTEXT_LABEL`, щоб сервер різав їх за міткою, не
      // розбираючи факти. Міняєш мітки — онови `healthMemory.ts` і тести.
      const grouped: Record<string, string[]> = {};
      const labelOf = (cat: string) => CATEGORY_META[cat]?.label || cat;
      for (const entry of profile) {
        const cat = entry.category || "other";
        const key =
          cat === GOAL_MEMORY_CATEGORY && isWeightGoalFact(entry.fact)
            ? WEIGHT_GOAL_CONTEXT_LABEL
            : labelOf(cat);
        if (!grouped[key]) grouped[key] = [];
        grouped[key].push(entry.fact);
      }
      for (const [label, facts] of Object.entries(grouped)) {
        lines.push(`  ${label}: ${facts.join("; ")}`);
      }
    }
  } catch (err) {
    logger.error("[hubChatContext] профіль користувача не сформувався", err);
    lines.push(`[Профіль користувача] ${DATA_UNAVAILABLE_MARKER}`);
  }
}
