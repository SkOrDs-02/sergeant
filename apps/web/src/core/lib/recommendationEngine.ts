/**
 * Rule-based recommendation engine.
 * Reads data from localStorage and generates cross-module nudges.
 *
 * Last validated: 2026-05-19
 */

/* eslint-disable sergeant-design/prefer-kyiv-time, @typescript-eslint/no-non-null-assertion -- pre-existing burndown: localDateKey/daysBetween/startOfWeek read host-local date parts (kyiv-time Theme 1) and a few non-null assertions sit on already-Array.isArray-guarded index lookups; both pre-existing and out of scope for this tombstone read-source fix. */
import { buildFinanceContext } from "./recommendations/financeContext";
import {
  buildRoutineRecs,
  buildWeeklyHabitPctText,
} from "./recommendations/routineRecs";
import { Recommendations } from "@sergeant/insights";
import { formatDayKeyUk } from "@shared/lib/time/dayKeyLabel";
import {
  ACTIVE_WORKOUT_KEY,
  BUILTIN_PROGRAMS,
  resolveProgramWeek,
} from "@sergeant/fizruk-domain";
import { getCachedFizrukSqliteState } from "@fizruk/lib/sqliteReader";
import { findActiveWorkout } from "@fizruk/lib/findActiveWorkout";
import { fizrukRoutePath } from "@fizruk/lib/fizrukRouter";
import { safeReadStringLS } from "@shared/lib/storage/storage";
import { readActiveModules } from "@shared/lib/modules/moduleFacts";
import { loadRoutineState } from "@routine/lib/routineStorage";
import {
  loadNutritionGoalPeriods,
  loadNutritionLog,
  loadNutritionPrefs,
} from "@nutrition/lib/nutritionStorage";
import { readTodayProteinGoal } from "@nutrition/lib/trainingDayProtein";
import { resolveEffectiveGoal } from "@sergeant/nutrition-domain";
import { calcFinykPeriodAggregate } from "@sergeant/finyk-domain/lib/spending";
import { weekWindowByMondayKey } from "@sergeant/finyk-domain/domain/weekSlices";
import { readFinykStatsContext } from "@finyk/lib/lsStats";
import {
  isFinykBalanceHidden,
  maskAmountsInText,
} from "@finyk/lib/balanceVisibility";
import { formatNumberUk, pluralDays, pluralUa } from "@sergeant/shared";
import { dateKeyFromDate } from "@sergeant/routine-domain";
import { wholeDaysSince } from "@shared/lib/time/wholeDaysSince";
import {
  BODY_ATLAS_MUSCLE_LABELS_UK,
  mapDomainMuscleToAtlas,
  type BodyAtlasMuscleId,
} from "@sergeant/fizruk-domain/data/bodyAtlas";
import { MOBILITY_GROUP } from "@sergeant/fizruk-domain/constants";

const { FINANCE_RULES, runRules } = Recommendations;
export type Rec = Recommendations.Rec & {
  destination?: { path: string; label: string };
  pauseSince?: number;
  muscleTargets?: { muscle: BodyAtlasMuscleId; label: string; days: number }[];
};

interface Exercise {
  nameUk?: string;
  name?: string;
  exercise?: string;
  muscleGroups?: string[];
  muscles?: string[];
}

interface Workout {
  id: string;
  startedAt: string;
  endedAt?: string | undefined;
  items?: Exercise[];
}

// Device-local day key (ADR-0078) — делегат до канонічного `dateKeyFromDate`
// з `@sergeant/routine-domain` замість колишньої інлайн-копії.
const localDateKey = (d: Date = new Date()): string => dateKeyFromDate(d);

function daysBetween(isoA: string, isoB: string): number {
  const a = new Date(isoA);
  const b = new Date(isoB);
  return Math.round(Math.abs(b.getTime() - a.getTime()) / 86_400_000);
}

/**
 * Loose muscle keys → canonical `@sergeant/fizruk-domain` muscle ids.
 *
 * AI-CONTEXT: два джерела мʼязів сходяться в одну купу. `getExerciseMuscles`
 * дає грубі ключі з regex по назві вправи (`chest`, `legs`, …), а
 * `musclesPrimary`/`musclesSecondary` з каталогу — доменні id
 * (`pectoralis_major`, `rhomboids`, …). Раніше рушій підписував їх власною
 * табличкою на 10 рядків, тож усе поза нею витікало в UI сирим англійським
 * id («rhomboids не тренували 10 днів» — скріншот 2026-08-18). Тепер обидва
 * простори нормалізуються в доменний id, а звідти —
 * `mapDomainMuscleToAtlas` в атласний keyspace, де UA-підпис є для КОЖНОГО
 * ключа. Що не мапиться — не показуємо взагалі, англійський fallback більше
 * не існує.
 */
const LOOSE_MUSCLE_ALIASES: Record<string, string> = {
  chest: "pectoralis_major",
  back: "upper_back",
  lats: "latissimus_dorsi",
  legs: "quadriceps",
  quads: "quadriceps",
  shoulders: "front_deltoid",
  delts: "front_deltoid",
  core: "rectus_abdominis",
  abs: "rectus_abdominis",
  glutes: "gluteus_maximus",
  traps: "trapezius",
};

/** Fold any muscle key onto the canonical atlas keyspace (or drop it). */
function toAtlasMuscle(raw: unknown): BodyAtlasMuscleId | null {
  const key = String(raw ?? "")
    .trim()
    .toLowerCase();
  if (!key) return null;
  return mapDomainMuscleToAtlas(LOOSE_MUSCLE_ALIASES[key] ?? key);
}

function parseFizrukWorkouts(): Workout[] {
  // `fizruk_workouts_v1` is tombstoned — read the canonical SQLite warm cache
  // (the source `useWorkouts` reads). Map the domain workout onto the loose
  // shape the muscle-balance heuristics expect; folding `musclesPrimary` +
  // `musclesSecondary` into `muscleGroups` gives more accurate muscle
  // detection than the legacy exercise-name regex alone.
  const fizruk = getCachedFizrukSqliteState();
  const workouts = fizruk.refreshedAt === null ? [] : fizruk.workouts;
  return workouts.map((w) => ({
    id: w.id,
    startedAt: w.startedAt,
    endedAt: w.endedAt ?? undefined,
    // Розтяжка не тренує мʼяз (рішення власника 2026-12-15).
    items: (w.items ?? [])
      .filter((it) => it.primaryGroup !== MOBILITY_GROUP)
      .map((it) => ({
        nameUk: it.nameUk,
        muscleGroups: [
          ...(it.musclesPrimary ?? []),
          ...(it.musclesSecondary ?? []),
        ],
      })),
  }));
}

function getExerciseMuscles(exercise: Exercise | null | undefined): string[] {
  const muscles: string[] = [];
  const ex = exercise || {};
  const name = (ex.nameUk || ex.name || ex.exercise || "").toLowerCase();
  if (/присід|squat/.test(name)) muscles.push("legs");
  if (/жим|press|bench/.test(name)) muscles.push("chest");
  if (/тяга|row|pull|deadlift/.test(name)) muscles.push("back");
  if (/плечей|lateral|shoulder|press overhead/.test(name))
    muscles.push("shoulders");
  if (/біцепс|curl|bicep/.test(name)) muscles.push("biceps");
  if (/триципс|tricep|dip/.test(name)) muscles.push("triceps");
  if (/прес|plank|crunch|abs/.test(name)) muscles.push("core");
  if (/ягодиц|glute|lunge/.test(name)) muscles.push("glutes");
  const muscleGroups = ex.muscleGroups || ex.muscles || [];
  if (Array.isArray(muscleGroups)) {
    for (const g of muscleGroups) muscles.push(String(g).toLowerCase());
  }
  return [...new Set(muscles)];
}

function buildMuscleLastTrained(
  workouts: Workout[],
): Partial<Record<BodyAtlasMuscleId, string>> {
  const last: Partial<Record<BodyAtlasMuscleId, string>> = {};
  const completed = workouts.filter((w) => w.endedAt);
  for (const w of completed) {
    for (const item of w.items || []) {
      for (const raw of getExerciseMuscles(item)) {
        // Кілька доменних мʼязів (rhomboids + upper_back + latissimus_dorsi)
        // згортаються в одну атласну групу — саме тому «спина» лишається
        // однією карткою, а не трьома.
        const m = toAtlasMuscle(raw);
        if (!m) continue;
        const prev = last[m];
        if (!prev || w.startedAt > prev) {
          last[m] = w.startedAt;
        }
      }
    }
  }
  return last;
}

function startOfWeek(d: Date): Date {
  const x = new Date(d);
  const dow = (x.getDay() + 6) % 7;
  x.setDate(x.getDate() - dow);
  x.setHours(0, 0, 0, 0);
  return x;
}

function buildFinanceRecs(): Rec[] {
  // Делегує правилам з реєстру. Контекст будується один раз, далі кожне
  // правило читає потрібні зрізи і повертає 0..N рекомендацій.
  const ctx = buildFinanceContext();
  return runRules(FINANCE_RULES, ctx);
}

/** Днів без жодного тренування, після яких говорить `fizruk_long_break`. */
const LONG_BREAK_DAYS = 5;
/** Днів без конкретної мʼязової групи, після яких вона вважається несвіжою. */
const STALE_DAYS = 8;
/** Далі цієї межі група випадає з нагадування (див. коментар у місці фільтра). */
const STALE_LOOKBACK_DAYS = 45;
/** Скільки груп перелічуємо в тілі агрегованої картки. */
const STALE_MUSCLES_IN_BODY = 3;
const MUSCLE_GROUP_FORMS = {
  one: "група",
  few: "групи",
  many: "груп",
} as const;

/** Не пропонувати вільний старт поверх запланованого заняття. */
function workoutPlan(today: string, before?: string) {
  const { programs, monthlyPlan, workoutTemplates, workouts } =
    getCachedFizrukSqliteState();
  const program = BUILTIN_PROGRAMS.find(
    (p) =>
      p.id === programs?.activeProgramId &&
      !resolveProgramWeek(p, workouts, programs.run)?.finished,
  );
  const days = monthlyPlan?.days ?? {};
  for (const day of Object.keys(days)
    .filter((d) => d >= today && (!before || d < before))
    .sort()) {
    if (program && day > today) break;
    const id = days[day]?.templateId;
    const template = workoutTemplates.find((t) => t.id === id);
    if (template) {
      const calendar =
        readActiveModules().includes("routine") &&
        loadRoutineState().prefs.showFizrukInCalendar !== false;
      return {
        body: `${template.name} · ${formatDayKeyUk(day, { todayKey: today })}`,
        destination: calendar
          ? { path: `/routine?routineDay=${day}`, label: "Переглянути день" }
          : day > today
            ? {
                path: fizrukRoutePath("templates"),
                label: "Переглянути шаблони",
              }
            : { path: fizrukRoutePath("dashboard"), label: "Відкрити Фізрука" },
      };
    }
  }
  return program
    ? {
        body: program.name,
        destination: {
          path: fizrukRoutePath("programs"),
          label: "Переглянути програму",
        },
      }
    : null;
}

function plannedWorkoutRec(
  plan: NonNullable<ReturnType<typeof workoutPlan>>,
  priority: number,
): Rec {
  return {
    id: "fizruk_upcoming",
    module: "fizruk",
    priority,
    icon: "dumbbell",
    action: "fizruk",
    title: "План тренувань",
    ...plan,
  };
}

function buildFizrukRecs(): Rec[] {
  const recs: Rec[] = [];
  const workouts = parseFizrukWorkouts();
  const completed = workouts.filter((w) => w.endedAt);
  if (!completed.length) return recs;
  const active = findActiveWorkout(
    getCachedFizrukSqliteState().workouts,
    safeReadStringLS(ACTIVE_WORKOUT_KEY),
  );

  const now = new Date();
  // AI-CONTEXT: одна пауза — одне число. Тут ділили ГОДИНИ на 24 і
  // округляли, а `useRestDayOverdueInsight` (fizruk) рахував календарні
  // доби від `endedAt`, тож хаб одночасно показував «15 днів» у картці
  // «Що зараз важливо» і «16 днів» в інсайтах (browser QA 2026-08-23).
  // Обидва тепер міряють `wholeDaysSince` від ОСТАННЬОГО завершення.
  let lastEndedMs = -Infinity;
  let lastWorkout: Workout | undefined;
  for (const w of completed) {
    const ms = Date.parse(w.endedAt as string);
    if (Number.isFinite(ms) && ms > lastEndedMs) {
      lastEndedMs = ms;
      lastWorkout = w;
    }
  }
  const daysSinceWorkout = wholeDaysSince(
    lastEndedMs === -Infinity ? null : lastEndedMs,
    now,
  );

  // Нескінченність = жодного парсабельного `endedAt`. Тоді мовчимо обидві
  // гілки: «Infinity днів без тренування» — не повідомлення, а баг напоказ.
  if (!Number.isFinite(daysSinceWorkout)) return recs;
  if (daysSinceWorkout > LONG_BREAK_DAYS) {
    if (active) return recs;
    const today = localDateKey(now);
    const plan = workoutPlan(today);
    if (plan) return [plannedWorkoutRec(plan, 85)];
    // Журнал показує день початку, навіть якщо тренування закінчилось після півночі.
    // Вибір останньої сесії й тривалість паузи лишаються за часом завершення.
    const start = Date.parse(lastWorkout?.startedAt ?? "");
    const journalDate = new Date(Number.isFinite(start) ? start : lastEndedMs);
    return [
      {
        module: "fizruk",
        priority: 85,
        icon: "dumbbell",
        action: "fizruk",
        id: "fizruk_long_break",
        title: "Останнє тренування в журналі",
        body: formatDayKeyUk(localDateKey(journalDate), {
          todayKey: today,
        }),
        pauseSince: lastEndedMs,
        destination: {
          path: lastWorkout?.id
            ? fizrukRoutePath("workout", lastWorkout.id)
            : fizrukRoutePath("history"),
          label: "Переглянути тренування",
        },
      },
    ];
  }

  // Мʼязовий баланс. ОДНА картка на весь дисбаланс, а не картка на групу:
  // після паузи стають несвіжими всі групи одразу, і старий цикл висипав у
  // «Що зараз важливо» до 18 однакових рядків (скріншот 2026-08-18).
  //
  // Так само мовчимо, поки діє `fizruk_long_break`: «10 днів без тренування»
  // вже сказало те саме, а перелік груп після нього — лише шум.
  if (daysSinceWorkout <= LONG_BREAK_DAYS) {
    const muscleLastTrained = buildMuscleLastTrained(completed);
    const stale = Object.entries(muscleLastTrained)
      .map(([muscle, lastIso]) => ({
        muscle: muscle as BodyAtlasMuscleId,
        days: daysBetween(lastIso as string, now.toISOString()),
      }))
      // Верхня межа: група, забута на місяці, — це вже не дисбаланс поточного
      // циклу, а слід старої історії. Нагадувати про неї щодня немає сенсу.
      .filter((s) => s.days >= STALE_DAYS && s.days <= STALE_LOOKBACK_DAYS)
      .sort((a, b) => b.days - a.days);

    if (stale.length > 0) {
      const labels = stale.map((s) => BODY_ATLAS_MUSCLE_LABELS_UK[s.muscle]);
      const maxDays = stale[0]!.days;
      const single = stale.length === 1;
      const shown = labels.slice(0, STALE_MUSCLES_IN_BODY);
      recs.push({
        id: "fizruk_muscle_balance",
        module: "fizruk",
        // Пріоритет тримається під `fizruk_long_break` (85): пауза в залі —
        // сильніший сигнал, ніж перекіс усередині активного циклу.
        priority: Math.min(55 + maxDays, 84),
        icon: "dumbbell",
        title: single
          ? `${labels[0]} · ${maxDays} ${pluralDays(maxDays)} без записів`
          : `${stale.length} ${pluralUa(stale.length, MUSCLE_GROUP_FORMS)} мʼязів без недавніх записів`,
        body: single
          ? ""
          : `${shown.join(", ")}${
              labels.length > shown.length
                ? ` і ще ${labels.length - shown.length}`
                : ""
            }`,
        action: "fizruk",
        muscleTargets: stale.map((target) => ({
          ...target,
          label: BODY_ATLAS_MUSCLE_LABELS_UK[target.muscle],
        })),
      });
    }
  }

  const monAgo = new Date(now);
  monAgo.setDate(now.getDate() - ((now.getDay() + 6) % 7));
  monAgo.setHours(0, 0, 0, 0);
  const trained = completed.some((w) => new Date(w.startedAt) >= monAgo);
  if (!active && !trained && now.getDay() >= 3) {
    // План наступного тижня не замінює нагадування за цей тиждень.
    const nextMonday = new Date(monAgo);
    nextMonday.setDate(monAgo.getDate() + 7);
    const plan = workoutPlan(localDateKey(now), localDateKey(nextMonday));
    if (plan) return [...recs, plannedWorkoutRec(plan, 70)];
    recs.push({
      id: "fizruk_no_week_workout",
      module: "fizruk",
      priority: 70,
      icon: "calendar",
      title: "Цього тижня ще немає тренувань",
      body: "Середина тижня. Заплануй хоча б одне тренування.",
      action: "fizruk",
      destination: {
        path: fizrukRoutePath("programs"),
        label: "Переглянути програми",
      },
    });
  }

  return recs;
}

const POST_WORKOUT_WINDOW_MS = 2 * 3_600_000;

/** Ціль вважається заданою лише якщо це додатне число. `0` — не ціль. */
function positiveTarget(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : null;
}

function buildNutritionRecs(): Rec[] {
  const recs: Rec[] = [];
  // `nutrition_log_v1` / `nutrition_prefs_v1` are tombstoned — read the
  // canonical SQLite warm caches.
  const log = loadNutritionLog();
  const goalPeriods = loadNutritionGoalPeriods();
  const today = localDateKey();
  const todayGoal = resolveEffectiveGoal(goalPeriods, today);
  const dayData = log[today];
  const destination = {
    path: `/nutrition/log?date=${today}`,
    label: "Переглянути журнал",
  };
  const meals = Array.isArray(dayData?.meals) ? dayData.meals : [];

  let kcal = 0;
  let protein = 0;
  for (const m of meals) {
    kcal += m?.macros?.kcal ?? 0;
    protein += m?.macros?.protein_g ?? 0;
  }

  // Ціль може бути не задана — і тоді її НЕМА, а не «2000 за замовчуванням».
  // Раніше тут стояв фолбек, тож Hub заявляв «Лише 0 ккал з 2000 ккал цілі»
  // людині, якій сам модуль «Їжа» на сусідньому екрані пропонував ту ціль
  // спершу встановити (browser QA 2026-08-05, F-010). Сигнали, що міряють
  // прогрес відносно цілі, без цілі просто мовчать.
  const targetKcal = positiveTarget(todayGoal.kcal);
  const targetProtein = readTodayProteinGoal(
    loadNutritionPrefs(),
    todayGoal.proteinG,
    today,
  ).proteinGoalG;

  const hour = new Date().getHours();

  if (meals.length === 0 && hour >= 13) {
    // Вода, відновлена міграцією ціль і ціль з майбутнього не свідчать,
    // що людина вже вирішила вести харчування.
    const hasFoodGoal =
      (todayGoal.origin === "manual" ||
        todayGoal.origin === "preset" ||
        todayGoal.origin === "tdee") &&
      (targetKcal !== null ||
        targetProtein !== null ||
        positiveTarget(todayGoal.fatG) !== null ||
        positiveTarget(todayGoal.carbsG) !== null);
    if (
      !hasFoodGoal &&
      !Object.keys(log).some((day) => day < today && log[day]?.meals.length)
    ) {
      return recs;
    }

    recs.push({
      id: "nutrition_no_meals_today",
      module: "nutrition",
      priority: 75,
      icon: "leaf",
      title: "Їжа: сьогодні 0 записів",
      body: "",
      action: "nutrition",
      destination,
    });
  } else if (meals.length > 0) {
    const pctKcal = targetKcal === null ? null : kcal / targetKcal;
    if (
      targetKcal !== null &&
      pctKcal !== null &&
      pctKcal < 0.5 &&
      hour >= 18
    ) {
      recs.push({
        id: "nutrition_kcal_low",
        module: "nutrition",
        priority: 70,
        icon: "zap",
        title: `Лише ${Math.round(kcal)} ккал з ${targetKcal} ккал цілі`,
        body: "",
        action: "nutrition",
        destination,
      });
    }

    const lastEndedMs = Math.max(
      ...parseFizrukWorkouts().map((w) =>
        w.endedAt ? Date.parse(w.endedAt) || 0 : 0,
      ),
      0,
    );
    const elapsed = Date.now() - lastEndedMs;
    const justTrained = elapsed >= 0 && elapsed < POST_WORKOUT_WINDOW_MS;
    // Після тренування підказка та сама за змістом, тож стоїть одна з двох.
    if (
      targetProtein !== null &&
      justTrained &&
      protein < 0.4 * targetProtein
    ) {
      recs.push({
        id: "nutrition_post_workout_protein",
        module: "nutrition",
        priority: 88,
        icon: "award",
        title: `Після тренування: до цілі ще ${Math.round(targetProtein - protein)}\u00a0г білка`,
        body: "Важить білок за весь день, поспішати не треба.",
        action: "nutrition",
        destination,
      });
    } else if (
      targetProtein !== null &&
      protein < 0.6 * targetProtein &&
      hour >= 16
    ) {
      recs.push({
        id: "nutrition_protein_low",
        module: "nutrition",
        priority: 68,
        icon: "utensils",
        title: `Білок · ${Math.round(protein)} з ${targetProtein}\u00a0г`,
        body: "",
        action: "nutrition",
        destination,
      });
    }
  }

  return recs;
}

function buildWeeklyDigestRecs(): Rec[] {
  // Понеділок 7:00-12:00 — підсумок минулого тижня
  const now = new Date();
  if (now.getDay() !== 1) return [];
  const hour = now.getHours();
  if (hour < 7 || hour >= 12) return [];

  const monThis = startOfWeek(now);
  const monPrev = new Date(monThis);
  monPrev.setDate(monPrev.getDate() - 7);
  const sunPrev = new Date(monThis);
  sunPrev.setMilliseconds(-1);

  // Тренування
  const workouts = parseFizrukWorkouts().filter((w) => w.endedAt);
  const workoutsLastWeek = workouts.filter((w) => {
    const t = new Date(w.startedAt);
    return t >= monPrev && t <= sunPrev;
  }).length;

  // Звички — лише заплановані дні (логіка в `recommendations/routineRecs.ts`),
  // а не `habits.length * 7`: число збігається зі Звітами й дайджестом.
  const habitPctText = buildWeeklyHabitPctText(monPrev, now);

  // Витрати минулого тижня — канонічний конвеєр, той самий, що обслуговує
  // тижневий дайджест і Hub-Reports (`readFinykStatsContext` → всесвіт
  // `bank + manual`, канонічний excluded-set, спліти).
  //
  // AI-CONTEXT: до 2026-08-04 цей блок був СЬОМИМ конвеєром витрат, якого
  // навіть не було в таблиці реєстру: він фільтрував лише `finyk_hidden_txs`
  // і внутрішні перекази, тож не знав ані про спліти, ані про
  // `finyk_excluded_stat_txs`, ані про звʼязані з receivables транзакції, ані
  // про готівку. Число в цьому нагадуванні розходилось із дайджестом на тих
  // самих даних.
  //
  // Межа вікна: канон бере `end` ЕКСКЛЮЗИВНО, тож кінець тижня — це початок
  // наступного (`weekWindowByMondayKey` дає саме `[пн, наступний пн)`), а не
  // його остання мілісекунда.
  //
  // Тиждень названо понеділком пристрою (той самий ключ у `weekly_digest_*`,
  // звички й тренування вище — за годинником телефона, ADR-0078), а гроші до
  // його семи дат відносить КИЇВСЬКИЙ день транзакції (рішення власника
  // 2026-10-01): так само рахує тижневий дайджест, тож «витрати N ₴» тут
  // збігається з його підсумком. Для київського пристрою вікно те саме.
  const {
    txs,
    excludedTxIds,
    txSplits,
    txCategories,
    customCategories,
    refundCredits,
  } = readFinykStatsContext();
  const lastWeekMoney = weekWindowByMondayKey(localDateKey(monPrev));
  const { totalSpent: spendLastWeek } = calcFinykPeriodAggregate(txs, {
    start: lastWeekMoney.startMs,
    end: lastWeekMoney.endMs,
    excludedTxIds,
    txSplits,
    txCategories,
    customCategories,
    refundCredits,
  });

  const parts: string[] = [];
  if (workoutsLastWeek > 0) parts.push(`${workoutsLastWeek} трен.`);
  if (habitPctText) parts.push(habitPctText);
  if (spendLastWeek > 0)
    parts.push(`витрати ${formatNumberUk(Math.round(spendLastWeek))} ₴`);

  if (parts.length === 0) return [];

  return [
    {
      id: `weekly_digest_${localDateKey(monPrev)}`,
      module: "hub",
      priority: 92,
      icon: "activity",
      title: "Підсумок минулого тижня",
      body: parts.join(" · "),
      // «Звіт тижня» на хабі (блок «Порада й тиждень»), а не `"reports"`:
      // «Відкрити» йде через `openModule`, який мовчки ігнорує все, що не є id
      // модуля, тож колишнє значення робило кнопку мертвою. Блок тримає й
      // тижневий дайджест, тобто саме звіт про цей тиждень (рішення власника
      // 2026-10-01). Паритет дій — `hub/now/recActionParity.test.ts`.
      action: Recommendations.WEEK_REPORT_ACTION,
    },
  ];
}

/**
 * Returns sorted list of recommendations.
 */
export function generateRecommendations(): Rec[] {
  const all: Rec[] = [
    ...buildFinanceRecs(),
    ...buildFizrukRecs(),
    ...buildRoutineRecs(),
    ...buildNutritionRecs(),
    ...buildWeeklyDigestRecs(),
  ];
  all.sort((a, b) => b.priority - a.priority);
  const seen = new Set<string>();
  const hidden = isFinykBalanceHidden();
  return all
    .filter((r) => {
      if (seen.has(r.id)) return false;
      seen.add(r.id);
      return true;
    })
    .map((r) =>
      hidden
        ? {
            ...r,
            title: maskAmountsInText(r.title, hidden),
            body: maskAmountsInText(r.body, hidden),
          }
        : r,
    );
}
