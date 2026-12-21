/**
 * Last validated: 2026-08-08
 * Status: Active
 */
import { WorkoutReadError } from "../components/workouts/WorkoutReadError";
import { useMemo, useState } from "react";
import type { FizrukPage } from "../shell/fizrukRoute";
import { Button } from "@shared/components/ui/Button";
import {
  EmptyState,
  FirstCloudPullGate,
} from "@shared/components/ui/EmptyState";
import { Icon } from "@shared/components/ui/Icon";
import { Skeleton } from "@shared/components/ui/Skeleton";
import { messages } from "@shared/i18n/uk";
import { useDailyLog } from "../hooks/useDailyLog";
import { useExerciseCatalog } from "../hooks/useExerciseCatalog";
import { useMeasurements } from "../hooks/useMeasurements";
import { useWorkouts } from "../hooks/useWorkouts";
import { MiniLineChart } from "../components/MiniLineChart";
import { WellbeingChart } from "../components/WellbeingChart";
import { WeeklyVolumeChart } from "../components/WeeklyVolumeChart";
import {
  buildBodyWeightSeries,
  epley1rm,
  epley1rmClamped,
  isWorkingSet,
  selectBodyWeightSamples,
  weeklyVolumeSeriesNow,
} from "@sergeant/fizruk-domain";
import {
  REGRESSION_NOTICE_PCT,
  computeOneRmAging,
  itemHasVolume,
  type OneRmSessionPoint,
} from "@sergeant/fizruk-domain/domain";
import { pluralize } from "../../../core/hub/useHubDashboardState";
import { chartStatusSeries } from "@shared/charts";
import { Card } from "@shared/components/ui/Card";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import { PrBoard } from "./Progress/PrBoard";
import { MeasureRecordsBoard } from "./Progress/MeasureRecordsBoard";
import { buildMeasureRecordRows } from "../lib/measureRecordRows";
import { currentExerciseMeasurePrefs } from "../lib/exerciseMeasurePrefsCache";
import { MuscleVolumeBlock } from "../components/MuscleWeekMatrix";
import { buildMuscleWeekMatrix } from "../lib/muscleWeekMatrix";
import { fmt, fmtLoose } from "../lib/numberFmt";
import { buildFizrukPath } from "../lib/fizrukRouter";
import { formatDateShort } from "@shared/lib/time/formatDate";

interface ProgressProps {
  onNavigate: (target: FizrukPage | string) => void;
}

export function Progress({ onNavigate }: ProgressProps) {
  // `loaded` mirrors the fizruk SQLite warm-cache flag (`refreshedAt`) —
  // `useMeasurements`/`useDailyLog` overlay the SAME cache, so this single
  // flag is a faithful readiness signal for the whole page. Without it the
  // page rendered its FINAL empty states (top empty-state, weight/fat
  // dashes, muscle-volume and PR-board empties) during the cold-start
  // window before the cache warmed — a false "nothing here" flash on every
  // fresh boot (defect П1).
  const { workouts, readFailed, loaded } = useWorkouts();
  const { entries } = useMeasurements();
  // W1-WEIGHT-SOT стадія 1: «Тренд ваги» читав тільки `fizruk_measurements`,
  // тому зважування з екрана «Тіло» (daily_log) сюди не потрапляли.
  const { entries: dailyLogEntries } = useDailyLog();
  const { exercises, musclesUk, primaryGroupsUk } = useExerciseCatalog();

  const meas = useMemo(() => {
    const latest = entries?.[0] || null;
    const prev = entries?.[1] || null;
    const delta = (field: string) => {
      const a = Number(latest?.[field]);
      const b = Number(prev?.[field]);
      if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
      return a - b;
    };
    return { latest, prev, delta };
  }, [entries]);

  const weightTrend = useMemo(
    () =>
      buildBodyWeightSeries(dailyLogEntries, entries, 8).map((p) => ({
        value: p.value,
        label: p.label,
      })),
    [dailyLogEntries, entries],
  );

  /**
   * KPI-картка «Вага» теж на union — інакше цифра над графіком розходилась
   * би з самим графіком (і з шапкою екрана «Тіло»). Дельта — між двома
   * найсвіжішими днями зважування.
   */
  const weightStat = useMemo(() => {
    const samples = selectBodyWeightSamples(dailyLogEntries, entries);
    const latest = samples[0]?.weightKg ?? null;
    const prev = samples[1]?.weightKg ?? null;
    return {
      latest,
      delta: latest != null && prev != null ? latest - prev : null,
    };
  }, [dailyLogEntries, entries]);

  const fatTrend = useMemo(() => {
    return [...(entries || [])]
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
      .slice(-8)
      .map((e) => ({
        value: e["bodyFatPct"] != null ? Number(e["bodyFatPct"]) : null,
        label: formatDateShort(new Date(e.at)),
      }));
  }, [entries]);

  const [nowMs] = useState(() => Date.now());

  // П4 signature-view: матриця будувалась і тут-таки згорталась у один
  // тиждень (`keys[0]`), тобто три чверті вже порахованого викидались за
  // рядок від обчислення. Тепер вона доїжджає до екрана цілою —
  // обґрунтування й межі у `../lib/muscleWeekMatrix.ts`.
  const muscleMatrix = useMemo(
    () => buildMuscleWeekMatrix(workouts, musclesUk, nowMs),
    [workouts, musclesUk, nowMs],
  );

  const prs = useMemo(() => {
    type PR = {
      best1rm: number;
      weightKg: number;
      reps: number;
      at: string;
      nameUk: string | null;
    };
    const by: Record<string, PR> = {};
    // Канон §6 — «PR-борд розуміє регрес». Пік сам по собі не каже нічого
    // про СЬОГОДНІ: він міг бути півтора роки тому. Тому поруч тримаємо
    // останню силову сесію вправи і її результат.
    const latest: Record<string, { at: string; best1rm: number }> = {};
    // Сесії вправи — для режиму повернення після паузи (`logic-04`): без них
    // орієнтир на борді повертався б до піка після одного легкого підходу.
    // Точка є для КОЖНОЇ силової сесії, навіть з e1RM = 0 (легка вага на
    // 12-15 повторів): така сесія закінчує паузу, і без неї сторінка вправи
    // (`collectStrengthSessionPoints`) та борд розходились би.
    const sessionsByEx: Record<string, OneRmSessionPoint[]> = {};
    // Остання силова сесія за БУДЬ-ЯКОГО e1RM — як `lastStrengthAt` у
    // `computeExerciseBest`: давність для старіння одна на борді й сторінці.
    const lastStrengthAtByEx: Record<string, string> = {};
    for (const w of workouts || []) {
      for (const it of w.items || []) {
        const exId = it.exerciseId;
        if (!exId || it.type !== "strength") continue;
        let sessionBest = 0;
        // «Лише повтори»: вага — залишок, ні PR, ні e1RM від неї (як тоннаж).
        const hasVolume = itemHasVolume(it);
        for (const s of it.sets || []) {
          // Розминка й незроблене — не рекорд (П-Фз3-1, `isWorkingSet`).
          if (!isWorkingSet(s) || !hasVolume) continue;
          // Сесійна точка — на шкалі кепу (як `collectStrengthSessionPoints`),
          // а PR нижче — лише ≤ `E1RM_REP_CAP` повторів.
          sessionBest = Math.max(sessionBest, epley1rmClamped(s));
          const est = epley1rm(s.weightKg, s.reps);
          if (!est) continue;
          if (!by[exId] || est > by[exId].best1rm)
            by[exId] = {
              best1rm: est,
              weightKg: s.weightKg,
              reps: s.reps,
              at: w.startedAt,
              nameUk: it.nameUk ?? null,
            };
          const at = w.startedAt || "";
          const prevLatest = latest[exId];
          if (!prevLatest || at > prevLatest.at) {
            latest[exId] = { at, best1rm: est };
          } else if (at === prevLatest.at && est > prevLatest.best1rm) {
            prevLatest.best1rm = est;
          }
        }
        if (typeof w.startedAt === "string" && w.startedAt.length > 0) {
          (sessionsByEx[exId] ??= []).push({
            at: w.startedAt,
            best1rm: sessionBest,
          });
          const prevAt = lastStrengthAtByEx[exId];
          if (prevAt === undefined || w.startedAt > prevAt) {
            lastStrengthAtByEx[exId] = w.startedAt;
          }
        }
      }
    }
    const labelById = new Map(
      (exercises || []).map((ex) => [
        ex.id,
        ex?.name?.uk || ex?.name?.en || ex.id,
      ]),
    );
    const groupById = new Map<string, string | null>(
      (exercises || []).map((ex) => [ex.id, ex.primaryGroup || null]),
    );
    return Object.entries(by)
      .map(([id, v]) => {
        const group = groupById.get(id) || null;
        const last = latest[id];
        const aging = computeOneRmAging({
          peak1rm: v.best1rm,
          lastSessionAt: lastStrengthAtByEx[id] ?? last?.at ?? null,
          sessions: sessionsByEx[id],
        });
        const lastBest = last?.best1rm ?? 0;
        return {
          id,
          name: labelById.get(id) || v.nameUk || id,
          muscleGroup: group,
          // AI-DANGER: `group` — це PRIMARY-ГРУПА вправи (`chest`,
          // `quadriceps`), а не окремий мʼяз. Лейбл раніше шукався в
          // `musclesUk`, де є лише ті ідентифікатори, що випадково
          // збігаються з назвами мʼязів (`quadriceps`, `biceps`,
          // `calves`…). Для `chest`/`back`/`shoulders`/`core`/`glutes`/
          // `cardio`/`full_body` там нема нічого — і на «Прогресі» поруч
          // із «Квадрицепс» стояв сирий слаг `chest`, а бейдж групи на
          // картці зникав зовсім (браузерне QA 2026-08-23). Мапа груп —
          // `primaryGroupsUk`.
          muscleGroupLabel: group ? primaryGroupsUk?.[group] || null : null,
          isStale: aging.isStale,
          // `aging` рахувався тут і раніше — з нього брали лише
          // `isStale`, а `reference1rm` викидали в тому ж виразі. Шкала
          // повернення (П1) потребує саме його: це число людина кладе
          // на штангу.
          reference1rm: aging.reference1rm,
          reductionPct: aging.reductionPct,
          daysSinceLastSession: aging.daysSinceLastSession,
          deltaVsPeakPct:
            lastBest > 0 && v.best1rm > 0
              ? Math.round(((lastBest - v.best1rm) / v.best1rm) * 100)
              : 0,
          isRegression:
            lastBest > 0 && lastBest < v.best1rm * (1 - REGRESSION_NOTICE_PCT),
          ...v,
        };
      })
      .sort((a, b) => b.best1rm - a.best1rm);
  }, [workouts, exercises, primaryGroupsUk]);

  // Не-силові рекорди (час, дистанція, лише повтори) — окрема група борду.
  const measureRecordRows = useMemo(
    () =>
      buildMeasureRecordRows(
        workouts,
        exercises,
        currentExerciseMeasurePrefs(),
      ),
    [workouts, exercises],
  );

  const quickStats = useMemo(() => {
    const done = (workouts || []).filter((w) => w.endedAt);
    const latestTs = done.reduce((mx, w) => {
      const ts = w.startedAt ? Date.parse(w.startedAt) : NaN;
      return Number.isFinite(ts) ? Math.max(mx, ts) : mx;
    }, 0);
    const latestWorkoutAt = latestTs
      ? formatDateShort(new Date(latestTs))
      : "—";
    return {
      doneCount: done.length,
      prsCount: prs.length,
      latestWorkoutAt,
    };
  }, [workouts, prs.length]);

  const weekly = useMemo(() => weeklyVolumeSeriesNow(workouts), [workouts]);

  const wellbeingData = useMemo(() => {
    return (workouts || [])
      .filter(
        (w) =>
          w.endedAt &&
          (w.wellbeing?.energy != null || w.wellbeing?.mood != null),
      )
      .slice(0, 14)
      .reverse()
      .map((w) => ({
        label: formatDateShort(new Date(w.startedAt)),
        energy: w.wellbeing?.energy ?? null,
        mood: w.wellbeing?.mood ?? null,
      }));
  }, [workouts]);

  const [prFilter, setPrFilter] = useState("all");

  // Reset the muscle-group filter when its group no longer exists — e.g. the
  // user filtered by "chest", deleted all chest sets in Workouts, then came
  // back to a stale filter that would otherwise show only an empty state
  // (07 F18).
  if (prFilter !== "all" && !prs.some((p) => p.muscleGroup === prFilter)) {
    setPrFilter("all");
  }

  if (readFailed)
    return <WorkoutReadError onBack={() => onNavigate("workouts")} />;
  const hasAny =
    (workouts?.length || 0) > 0 ||
    (entries?.length || 0) > 0 ||
    weightStat.latest != null;

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="max-w-4xl mx-auto px-5 pt-4 page-tabbar-pad space-y-7">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-style-headline text-text">
              {messages.fizruk.progress.title}
            </h1>
            <p className="text-style-caption text-muted mt-0.5">
              {quickStats.latestWorkoutAt !== "—"
                ? // Лічильник PR стоїть праворуч; «· 3 PR» після дати читався
                  // як рекорди саме того тренування (аудит 2026-12-14).
                  `Останнє тренування: ${quickStats.latestWorkoutAt}`
                : "Аналітика тренувань"}
            </p>
          </div>
          {/* «PR 0» до першого рекорду подає порожній стан як результат. */}
          {(!loaded || quickStats.prsCount > 0) && (
            <div className="text-center">
              <div className="text-style-caption text-muted">PR</div>
              {loaded ? (
                <div className="text-base font-extrabold text-text tabular-nums">
                  {quickStats.prsCount}
                </div>
              ) : (
                <Skeleton className="h-5 w-6 mx-auto mt-0.5" module="fizruk" />
              )}
            </div>
          )}
        </div>

        {!loaded ? (
          // П1 — cold-start skeleton. Before this, the page rendered its
          // FINAL empty states (top empty-state, weight/fat dashes,
          // muscle-volume and PR-board empties) while the SQLite cache was
          // still warming, i.e. a false "nothing here" flash on every fresh
          // boot. `loaded` (== `refreshedAt !== null` on the shared fizruk
          // cache) gates the whole body until the cache has actually had a
          // chance to answer.
          <div
            className="space-y-3"
            role="status"
            aria-live="polite"
            aria-label={messages.status.loading}
          >
            <Skeleton className="h-[68px] w-full" module="fizruk" />
            <Skeleton className="h-32 w-full" module="fizruk" />
            <div className="grid grid-cols-2 gap-3">
              <Skeleton className="h-20 w-full" module="fizruk" />
              <Skeleton className="h-20 w-full" module="fizruk" />
            </div>
            <Skeleton className="h-40 w-full" module="fizruk" />
          </div>
        ) : (
          <>
            {/* Round-3 UI audit T3: the old version was clickable text with no
                visual affordance — owner: "не зрозуміло що то кнопка". Now a
                bordered card-button with icon/title/subtitle/chevron, same
                shape as other tappable rows in the module. */}
            <button
              type="button"
              onClick={() => onNavigate("measurements")}
              className="focus-ring touch-target w-full flex items-center gap-3 rounded-panel bg-panel hover:bg-panelHi motion-safe:transition-colors px-5 py-3 text-left"
            >
              <div className="flex-1 min-w-0">
                <div className="text-style-label text-text">
                  {messages.fizruk.progress.measurementsTitle}
                </div>
                <div className="text-style-caption text-muted truncate">
                  {messages.fizruk.progress.measurementsSubtitle} ·{" "}
                  {entries.length}{" "}
                  {pluralize(
                    entries.length,
                    messages.fizruk.progress.measurementOne,
                    messages.fizruk.progress.measurementFew,
                    messages.fizruk.progress.measurementMany,
                  )}
                </div>
              </div>
              <Icon
                name="chevron-right"
                size="md"
                className="shrink-0 text-muted"
                aria-hidden
              />
            </button>

            {/*
              П2 — a single honest empty state instead of a stack of four
              near-identical "no data yet" cards (top empty-state, weight/fat
              dashes, muscle-volume empty, PR-board empty). The rest of the
              page (everything below) only mounts once `hasAny` is true, so
              an empty profile shows exactly ONE state with ONE action.
            */}
            {!hasAny && (
              // A4: на свіжому пристрої дані ще їдуть з хмари — не «Даних
              // ще немає» з закликом почати, а «Завантажую з хмари…».
              <FirstCloudPullGate compact>
                <EmptyState
                  compact
                  title={messages.fizruk.progress.emptyTitle}
                  description={messages.fizruk.progress.emptyDescription}
                  primaryAction={
                    <Button
                      variant="solid"
                      tone="neutral"
                      size="sm"
                      onClick={() => onNavigate("workouts")}
                    >
                      {messages.fizruk.startWorkoutFab}
                    </Button>
                  }
                />
              </FirstCloudPullGate>
            )}

            {/*
              Картки «Легка активність» тут БІЛЬШЕ НЕМАЄ — знято свідомо
              (рішення власника 2026-09-15). Лічильник відтискань жив
              окремим островом: не `Workout`, тож стрік, відновлення,
              калорії й історія його не бачили, а модуль уже мав короткий
              вхід у журнал. Тепер це режим «Швидкий запис» у формі
              «Записати проведене» (`QuickLogForm`), а історія лічильника
              перенесена в журнал
              SQL-міграціями обох сховищ (серверна 140, клієнтська fizruk 007)
              і рахується тут як усі тренування.
            */}

            {hasAny && (
              <>
                {/* Weekly volume chart */}
                {(workouts || []).some((w) => w.endedAt) && (
                  <Card prominence="hero" tone="fizruk" padding="lg">
                    <WeeklyVolumeChart
                      volumeKg={weekly.volumeKg}
                      todayIndex={weekly.todayIndex}
                      isLoading={!loaded}
                    />
                  </Card>
                )}

                {/* Вага і % жиру: два рядки на hairline в одній панелі
                    (redesign v3.2, позиція 09), не стат-тайли 2×1. Тренд
                    дельти без оцінки напрямку: цілі ваги модуль не має, і
                    «Тіло» показує ту саму дельту нейтрально. */}
                <Card padding="none" className="divide-y divide-line px-5">
                  <BodyStatRow
                    label={messages.fizruk.progress.weight}
                    value={
                      weightStat.latest != null
                        ? `${fmtLoose(weightStat.latest)} ${messages.fizruk.kgUnit}`
                        : "—"
                    }
                    trend={
                      weightStat.delta == null
                        ? null
                        : `${weightStat.delta > 0 ? "+" : ""}${fmt(weightStat.delta, 1)} ${messages.fizruk.kgUnit} ${messages.fizruk.progress.deltaFromPrevious}`
                    }
                  />
                  <BodyStatRow
                    label={messages.fizruk.progress.bodyFat}
                    value={
                      meas.latest?.["bodyFatPct"] != null
                        ? `${fmtLoose(Number(meas.latest["bodyFatPct"]))}%`
                        : "—"
                    }
                    trend={(() => {
                      const d = meas.delta("bodyFatPct");
                      return d == null
                        ? null
                        : `${d > 0 ? "+" : ""}${fmt(d, 1)}%`;
                    })()}
                  />
                </Card>

                {/* Картки графіків - блоки верхнього рівня, заголовок 20 / 700,
                    як «Обʼєм по мʼязах» (рішення власника 2026-12-14). */}
                {/* Weight trend chart */}
                {weightTrend.filter((d) => d.value != null).length >= 2 && (
                  <Card>
                    <SectionHeading size="lg" className="mb-3">
                      {messages.fizruk.progress.weightTrend}
                    </SectionHeading>
                    <MiniLineChart
                      data={weightTrend}
                      unit={messages.fizruk.kgUnit}
                      color={chartStatusSeries.success}
                      metricLabel={messages.fizruk.progress.weightMetricLabel}
                    />
                  </Card>
                )}

                {/* Body fat trend chart */}
                {fatTrend.filter((d) => d.value != null).length >= 2 && (
                  <Card>
                    <SectionHeading size="lg" className="mb-3">
                      {messages.fizruk.progress.bodyFatTrend}
                    </SectionHeading>
                    <MiniLineChart
                      data={fatTrend}
                      unit="%"
                      color={chartStatusSeries.warning}
                      metricLabel={messages.fizruk.progress.bodyFatMetricLabel}
                    />
                  </Card>
                )}

                {/* Wellbeing chart */}
                {wellbeingData.length >= 2 && (
                  <Card>
                    <SectionHeading size="lg" className="mb-3">
                      {messages.fizruk.progress.wellbeing}
                    </SectionHeading>
                    <WellbeingChart data={wellbeingData} />
                  </Card>
                )}

                {/* Muscle volume bars */}
                <Card padding="lg">
                  <SectionHeading size="lg" className="mb-3">
                    {messages.fizruk.progress.muscleVolume}
                  </SectionHeading>
                  {muscleMatrix.rows.length === 0 ? (
                    <EmptyState
                      compact
                      title={messages.empty.nothingYet}
                      description={
                        messages.fizruk.progress.muscleVolumeEmptyDescription
                      }
                    />
                  ) : (
                    <MuscleVolumeBlock matrix={muscleMatrix} />
                  )}
                </Card>

                {/* Порожню силову картку ховаємо, коли є рекорди часу:
                    людина, що лише бігає, не має бачити «немає силових PR». */}
                {(prs.length > 0 || measureRecordRows.length === 0) && (
                  <PrBoard
                    prs={prs}
                    prFilter={prFilter}
                    onPrFilterChange={setPrFilter}
                    primaryGroupsUk={primaryGroupsUk}
                    onSelect={(id) =>
                      onNavigate(buildFizrukPath("exercise", id))
                    }
                  />
                )}

                <MeasureRecordsBoard
                  rows={measureRecordRows}
                  onSelect={(id) => onNavigate(buildFizrukPath("exercise", id))}
                />
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function BodyStatRow({
  label,
  value,
  trend,
}: {
  label: string;
  value: string;
  trend: string | null;
}) {
  return (
    <div className="flex min-h-[52px] items-center justify-between gap-3 py-2">
      <span className="text-style-label font-semibold text-text">{label}</span>
      <span className="text-right">
        <span className="block text-style-label text-text tabular-nums">
          {value}
        </span>
        {trend && (
          <span className="block text-style-caption text-muted tabular-nums">
            {trend}
          </span>
        )}
      </span>
    </div>
  );
}
