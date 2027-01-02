import { useDeviceDayKey } from "@shared/hooks/useDeviceDayKey";
/**
 * Last validated: 2026-09-01
 * Status: Active
 */
import { useMemo, useEffect, useRef } from "react";
import { InsightCard } from "@shared/components/ui/InsightCard";
import { emitHubBus } from "@shared/lib/modules/hubBus";
import { useAskAiQuotaExhausted } from "@shared/lib/insights/useAskAiQuota";
import { useProteinLowInsight } from "../hooks/useProteinLowInsight";
import { useStreakSevenDaysInsight } from "../hooks/useStreakSevenDaysInsight";
import { Button } from "@shared/components/ui/Button";
import { Card } from "@shared/components/ui/Card";
import { MealStrip, type MealStripSegment } from "./MealStrip";
import { messages } from "@shared/i18n/uk";
import { coreMessages } from "@shared/i18n/uk.core";

import {
  MEAL_META,
  MEAL_ORDER,
  WEEK_KCAL_OVER_TOLERANCE,
  countKcalStreakDays,
  deviceWeekStartKey,
  resolveEffectiveGoal,
  resolveKcalGoalsForDays,
  type MealTypeId,
  type NutritionLog,
  type NutritionPrefs,
} from "@sergeant/nutrition-domain";
import {
  ESTIMATED_KCAL_SHARE_THRESHOLD,
  addDaysISODate,
  getDayMacros,
  getDaySummary,
  getMacrosForDateRange,
} from "../lib/nutritionStorage";
import { mealsByTypeForDay, mealTypeKcalForDay } from "../lib/nutritionStats";
import { nextMealLabel, firstUnrecordedMealType } from "../lib/nextMealLabel";
import { quickMealType } from "../lib/quickMealType";
import { WaterTrackerCard } from "./WaterTrackerCard";
import { WeekKcalCard } from "./WeekKcalCard";
import { useToast } from "@shared/hooks/useToast";
import { useStreakMilestoneCelebration } from "@shared/hooks/useStreakMilestoneCelebration";
import { safeReadStringLS, safeWriteLS } from "@shared/lib/storage/storage";
import { useNutritionGoalPeriods } from "../hooks/useNutritionGoalPeriods";
import { useAdaptiveNutritionGoal } from "../hooks/useAdaptiveNutritionGoal";
import { AdaptiveGoalCard } from "./AdaptiveGoalCard";
import { useTrainingDayProtein } from "../hooks/useTrainingDayProtein";
import { TrainingDayProteinNote } from "./TrainingDayProteinNote";
import { useFirstCloudPullPhase } from "@shared/hooks/useFirstCloudPullPhase";
import {
  SilpoPantryOffersCard,
  type SilpoPantryOffersCardProps,
} from "./SilpoPantryOffersCard";

// ADR-0078: "сьогодні" на дашборді (кільце макросів, isToday-підсвітка в
// тижневому графіку) і межі тижневого графіка — обидва день ПРИСТРОЮ, не
// Kyiv, бо журнал, з якого читаються ці дані, сам пишеться під ключем дня
// пристрою (useNutritionLog). unification-modules.md #1.18.
interface NutritionDashboardProps {
  log: NutritionLog;
  prefs: NutritionPrefs;
  onGoToLog?: ((dateIso?: string) => void) | undefined;
  onGoToDailyPlan?: (() => void) | undefined;
  /** Тап по сегменту hero — аркуш прийому з уже обраним типом. */
  onPickMeal: (type: MealTypeId) => void;
  /**
   * Комора з `NutritionApp` для картки нових чеків Сільпо: та сама
   * інстанція, що й у вкладці «Комора», не другий `useNutritionPantries`.
   */
  hasPantryStock?: boolean;
  pantry?: SilpoPantryOffersCardProps | undefined;
}

export function NutritionDashboard({
  log,
  prefs,
  onGoToLog,
  onGoToDailyPlan,
  hasPantryStock = false,
  onPickMeal,
  pantry,
}: NutritionDashboardProps) {
  const today = useDeviceDayKey();
  const goalPeriods = useNutritionGoalPeriods();
  const adaptiveGoal = useAdaptiveNutritionGoal(log, prefs);

  const macros = useMemo(() => getDayMacros(log, today), [log, today]);
  const summary = useMemo(() => getDaySummary(log, today), [log, today]);
  // Calendar ISO week (Mon→Sun, device-local), not a rolling-7 window —
  // keeps the weekly chart consistent with Routine's Monday-first week
  // (domain invariant: week starts Monday). `getMacrosForDateRange` fills
  // oldest→newest ending at the given day, so anchoring `endIso` on Sunday
  // yields Mon…Sun in order.
  const weekRows = useMemo(() => {
    void today;
    const weekStart = deviceWeekStartKey();
    const weekEnd = addDaysISODate(weekStart, 6);
    return getMacrosForDateRange(log, weekEnd, 7);
  }, [log, today]);

  // Поденна ціль із append-only журналу: зміна норми сьогодні не
  // перефарбовує попередні стовпчики, а лінія стає східчастою.
  const weekGoals = useMemo(
    () =>
      resolveKcalGoalsForDays(
        goalPeriods,
        weekRows.map((row) => row.date),
      ),
    [goalPeriods, weekRows],
  );

  // Одне джерело цілі для hero і графіка тижня (FULL-20261126-UX-1/NUTR-1):
  // графік читає журнал цілей, тож hero бере норму сьогодні звідти ж, коли
  // prefs цього пристрою ще (або вже) її не мають. Явна норма в prefs
  // лишається першою: журнал її й записав.
  const todayGoal = useMemo(
    () => resolveEffectiveGoal(goalPeriods, today),
    [goalPeriods, today],
  );

  // Холодний старт: поки перший pull іде, порожній тиждень і «0 прийомів» не
  // правда, а ще не доїхали дані (data-59/60, як у Рутині).
  const firstPullLoading = useFirstCloudPullPhase() === "loading";
  // Hero без жодного запису під час першого pull: нулі макросів, залишок
  // «N ккал · лишилось» і заклик «Задати ціль» читались би як факт, хоча
  // записи й цілі ще їдуть з хмари (prod-2026-11-30). Тоді тире, без CTA.
  const heroLoading = firstPullLoading && summary.loggedMealTypesCount === 0;

  const hasGoal = (prefs.dailyTargetKcal || todayGoal.kcal || 0) > 0;

  // ponytail: honesty threshold for "incomplete day" (canon §5.2 — a
  // partial log must not read as a deficit). The canon's own example is
  // "1 of 4 meals", so <3 logged meal TYPES covers both an empty day and a
  // one-meal day without inventing a per-user "expected meal count"
  // setting; 3+ meal types reads as a deliberately completed log.
  //
  // `loggedMealTypesCount`, not `mealCount` (nutrition audit PR-N2,
  // 2026-09-13): a single photo split into "суп + хліб + салат" writes 3
  // journal ROWS of the same meal type, and `mealCount` (row count) read
  // that as "3 прийоми їжі" — clearing the incomplete-day marker for a day
  // that only has dinner logged.
  // Новачок: за весь час у журналі жодного прийому. Блок перших кроків
  // не з'являється щодня, доки сьогодні порожньо (це робить сам `MealStrip`).
  const isNewcomer = useMemo(
    () =>
      Object.values(log ?? {}).every(
        (day) => !(day as { meals?: unknown[] } | undefined)?.meals?.length,
      ),
    [log],
  );
  const isIncompleteDay = summary.loggedMealTypesCount < 3;

  // Nutrition audit E-5 / founder decision 2026-08-04: share is calorie-
  // weighted (see `getDaySummary`), threshold is strictly ">50%" — exactly
  // 50% shows nothing. Distinct from `isIncompleteDay`: a day can have
  // plenty of meals (dashed track off) yet still be mostly photo-guessed
  // (badge on), so the two signals read independently rather than fighting
  // for the same visual.
  const isMostlyEstimated =
    summary.estimatedKcalShare > ESTIMATED_KCAL_SHARE_THRESHOLD;

  const kcalConsumed = Math.round(macros.kcal || 0);
  const kcalGoal = prefs.dailyTargetKcal || todayGoal.kcal || 0;

  // Hero стрічка дня (спека nutrition-hero-day-strip.md) — чотири сегменти
  // за MEAL_ORDER, не за фактичним порядком запису.
  const kcalByType = useMemo(
    () => mealTypeKcalForDay(log, today),
    [log, today],
  );
  // Кількість записів поруч із калоріями: саме вона вирішує, порожній
  // сегмент чи ні (див. `MealStripSegment.count`), бо запис без макросів
  // існує, але дає нуль ккал.
  const mealsByType = useMemo(
    () => mealsByTypeForDay(log, today),
    [log, today],
  );
  const segments: MealStripSegment[] = useMemo(
    () =>
      MEAL_ORDER.map((type) => ({
        type,
        label: MEAL_META[type].label,
        kcal: kcalByType[type],
        count: mealsByType[type].length,
      })),
    [kcalByType, mealsByType],
  );
  const remainingLabel = useMemo(() => nextMealLabel(kcalByType), [kcalByType]);

  // W4 — fire a success toast once per calendar day when consumed kcal enters
  // the 95–105% window of the daily goal. Dedupe key is stored via the typed
  // storage wrapper so it survives page reload and does NOT block any save.
  const toast = useToast();
  const toastFiredRef = useRef(false);
  const LS_KEY = "nutrition:kcal-goal-toast-date";
  useEffect(() => {
    if (!hasGoal || kcalGoal <= 0) return;
    const ratio = kcalConsumed / kcalGoal;
    if (
      ratio < 2 - WEEK_KCAL_OVER_TOLERANCE ||
      ratio > WEEK_KCAL_OVER_TOLERANCE
    )
      return;
    if (toastFiredRef.current) return;

    // Persist per-day dedup so it survives remounts within the same day.
    const lastFiredDate = safeReadStringLS(LS_KEY);
    if (lastFiredDate === today) return;

    toastFiredRef.current = true;
    safeWriteLS(LS_KEY, today);
    const over = Math.round(kcalConsumed - kcalGoal);
    toast.success(
      over > 0
        ? messages.nutrition.goalToast.metSlightlyOver.replace(
            "{kcal}",
            String(over),
          )
        : messages.nutrition.goalToast.met,
    );
  }, [kcalConsumed, kcalGoal, hasGoal, today, toast]);

  // Тренувальний день: денна надбавка поверх базової цілі білка (канон §12).
  // Журнал цілей не пишемо, калорії не міняємо; прогрес - від ефективної цілі.
  const trainingProtein = useTrainingDayProtein(
    prefs,
    prefs.dailyTargetProtein_g || todayGoal.proteinG || 0,
  );
  const protein = {
    consumed: Math.round(macros.protein_g || 0),
    goal: trainingProtein.proteinGoalG ?? 0,
  };
  const fat = {
    consumed: Math.round(macros.fat_g || 0),
    goal: prefs.dailyTargetFat_g || todayGoal.fatG || 0,
  };
  const carbs = {
    consumed: Math.round(macros.carbs_g || 0),
    goal: prefs.dailyTargetCarbs_g || todayGoal.carbsG || 0,
  };

  // День без жодного запису: нулі макросів і тире сегментів не показуємо,
  // замість них одна дія (див. `MealStrip.emptyDay`).
  const isEmptyDay =
    !heroLoading &&
    summary.loggedMealTypesCount === 0 &&
    !protein.consumed &&
    !fat.consumed &&
    !carbs.consumed;
  // Phase 5d — nutrition insight triggers.
  // Both hooks return null when their condition is not met; InsightCard
  // additionally checks the dismissal LS key so dismissed cards stay gone.
  const insightPrefs = useMemo(
    () =>
      trainingProtein.bonusG > 0
        ? { ...prefs, dailyTargetProtein_g: protein.goal }
        : prefs,
    [prefs, trainingProtein.bonusG, protein.goal],
  );
  const proteinLowRaw = useProteinLowInsight(log, insightPrefs);
  // На Огляді «Білку: 62 з 120 г» стояло просто під тим самим числом у смузі
  // БЖВ героя. Тут картка веде дією і каже лише те, чого смуга не каже:
  // скільки лишилось. На хабі смуги немає, там картка повна (рішення
  // власника 2026-12-14, аудит екранів з даними).
  const proteinLowInsight =
    proteinLowRaw?.subtitleIsAction && protein.goal > protein.consumed
      ? {
          ...proteinLowRaw,
          title: proteinLowRaw.subtitle,
          subtitle: `До цілі ще ${protein.goal - protein.consumed}\u00a0г білка`,
          subtitleIsAction: false,
        }
      : proteinLowRaw;
  const streakInsight = useStreakSevenDaysInsight(log, goalPeriods);

  // Віха серії днів у нормі калорій — тиха плашка (O1, рішення власника
  // 2026-09-13: святкуємо в Рутині ТА Їжі).
  //
  // Лічильник довелось написати: `useStreakSevenDaysInsight` вище — це
  // перевірка РІВНО СЕМИ днів, булева, тож порогів 30 і 100 у ній немає на
  // чому рахувати. `countKcalStreakDays` дає довжину, і 7-денний інсайт
  // лишається окремою поверхнею зі своїм CTA — дублювання тут немає:
  // інсайт — картка з пропозицією плану, плашка — підтвердження віхи.
  // Дашборд монтується лише після бута читання (гейт у
  // `NutritionStartPage`), тож нуль холодного старту сюди не доходить.
  const kcalStreak = useMemo(
    () => countKcalStreakDays(log, goalPeriods, today),
    [log, goalPeriods, today],
  );
  useStreakMilestoneCelebration(
    "nutrition",
    kcalStreak,
    messages.nutrition.streakMilestone.toast,
  );

  // Cap at 2 simultaneous insights. Priority: streak > protein-low so the
  // positive signal surfaces first when both conditions fire together.
  const activeInsights = [streakInsight, proteinLowInsight]
    .filter(Boolean)
    .slice(0, 2) as NonNullable<typeof proteinLowInsight>[];
  const askAiDisabled = useAskAiQuotaExhausted();

  return (
    <div
      className="grid min-w-0 gap-3 pb-[calc(10rem+env(safe-area-inset-bottom,0px))] sm:gap-7"
      data-testid="nutrition-dashboard"
    >
      {/* На телефоні коротші проміжки залишають місце для кнопок води над
          смугою «Додати». Нижній запас потрібний для менших висот екрана. */}
      {/* ── Hero card ── */}
      {/* `min-w-0`: grid-item за дефолтом має `min-width:auto`, тобто його
          мінімальна ширина = min-content вмісту. Досить одного широкого
          нерозривного блоку всередині (рядок quick-add чіпів), щоб трек
          колонки роздувся і разом із ним — УСІ картки цього гріда. */}
      <Card
        prominence="hero"
        tone="nutrition"
        padding="lg"
        className="min-w-0 text-text"
      >
        <p className="text-style-overline text-nutrition-tint-label">
          {heroLoading
            ? coreMessages.firstCloudPull.loadingTitle
            : summary.hasMeals
              ? `Сьогодні · ${Math.round(summary.kcal)} ккал`
              : "Сьогодні · без записів"}
        </p>
        <div className="mt-2 flex flex-col gap-2">
          {hasGoal && isMostlyEstimated && (
            <p className="text-style-caption text-text text-pretty">
              <span aria-hidden="true">
                {messages.nutrition.estimatedBadge.label}{" "}
              </span>
              {messages.nutrition.estimatedBadge.caption}
            </p>
          )}
          <MealStrip
            onPickMeal={onPickMeal}
            segments={segments}
            goalKcal={hasGoal && !heroLoading ? kcalGoal : null}
            remainingLabel={remainingLabel}
            macros={[
              {
                label: "Білки",
                consumed: heroLoading ? null : protein.consumed,
                goal: protein.goal,
                unit: "г",
              },
              {
                label: "Жири",
                consumed: heroLoading ? null : fat.consumed,
                goal: fat.goal,
                unit: "г",
              },
              {
                label: "Вугл.",
                consumed: heroLoading ? null : carbs.consumed,
                goal: carbs.goal,
                unit: "г",
              },
            ]}
            emptyDay={isEmptyDay}
            onSetGoal={heroLoading ? undefined : (onGoToDailyPlan ?? onGoToLog)}
            // Канон §5.2: підпис «Записано N із 4» від цілі не залежить.
            incompleteNote={
              isIncompleteDay && summary.loggedMealTypesCount > 0
                ? `Записано ${summary.loggedMealTypesCount} із ${MEAL_ORDER.length} категорій із калоріями`
                : undefined
            }
          />
          {!firstPullLoading && hasPantryStock && prefs.recipePantryMode !== "ignore" &&
            kcalGoal > kcalConsumed && firstUnrecordedMealType(kcalByType) === "dinner" &&
            mealsByType.dinner.length === 0 && onGoToDailyPlan && (
              <Button type="button" variant="text" className="self-start" onClick={onGoToDailyPlan}>
                Спланувати вечерю з комори
              </Button>
            )}
          <TrainingDayProteinNote bonusG={trainingProtein.bonusG} />
          {/* Перший вхід лишається на «Огляді» (рішення власника 2026-11-29):
              другий явний крок поряд із «Задати ціль» у hero. */}
          {isEmptyDay && !firstPullLoading && (
            <div>
              <Button
                variant="solid"
                size="md"
                onClick={() => onPickMeal(quickMealType())}
              >
                {isNewcomer ? "Додай перший прийом" : "Додай прийом"}
              </Button>
            </div>
          )}
        </div>
      </Card>

      <WaterTrackerCard goalMl={prefs.waterGoalMl ?? 2000} />

      <AdaptiveGoalCard state={adaptiveGoal} />

      {pantry && <SilpoPantryOffersCard {...pantry} />}

      {/* ── Insight cards (Phase 5d) — below hero, above weekly mini-bar ── */}
      {activeInsights.map((insight) => (
        <InsightCard
          key={insight.id}
          id={insight.id}
          title={insight.title}
          subtitle={insight.subtitle}
          subtitleIsAction={insight.subtitleIsAction}
          onActivate={() => {
            if (insight.action.type === "navigate") {
              // Map insight paths to in-module navigation callbacks.
              if (insight.action.path === "/nutrition/log") {
                onGoToLog?.();
              } else if (insight.action.path === "/nutrition/menu") {
                onGoToDailyPlan?.();
              }
            }
          }}
          onAskAi={() =>
            emitHubBus("openChat", {
              message: insight.askAiPrompt,
              autoSend: false,
            })
          }
          askAiDisabled={askAiDisabled}
          className="mx-0"
        />
      ))}

      <WeekKcalCard
        log={log}
        rows={weekRows}
        goalsByDay={weekGoals}
        todayIso={today}
        loadingFromCloud={
          firstPullLoading && weekRows.every((row) => !(row.kcal > 0))
        }
        onGoToLog={onGoToLog}
      />
    </div>
  );
}
