/**
 * Last validated: 2026-08-08
 * Status: Active
 */
import { WorkoutReadError } from "../components/workouts/WorkoutReadError";
import { useDeviceDayKey } from "@shared/hooks/useDeviceDayKey";
import { useMemo, useState } from "react";
import type { FizrukPage } from "../shell/fizrukRoute";
import { Button } from "@shared/components/ui/Button";
import {
  EmptyState,
  FirstCloudPullGate,
} from "@shared/components/ui/EmptyState";
import { Skeleton } from "@shared/components/ui/Skeleton";
import { messages } from "@shared/i18n/uk";
import { useDailyLog } from "../hooks/useDailyLog";
import { useExerciseCatalog } from "../hooks/useExerciseCatalog";
import { useMeasurements } from "../hooks/useMeasurements";
import { useWorkouts } from "../hooks/useWorkouts";
import {
  buildBodyWeightSeries,
  epley1rm,
  epley1rmClamped,
  isWorkingSet,
  weeklyVolumeSeriesNow,
} from "@sergeant/fizruk-domain";
import {
  REGRESSION_NOTICE_PCT,
  computeOneRmAging,
  itemHasVolume,
  type OneRmSessionPoint,
} from "@sergeant/fizruk-domain/domain";
import { fizrukPagesMessages } from "@shared/i18n/uk.fizrukPages";
import { PrBoard } from "./Progress/PrBoard";
import { TrendRows } from "./Progress/TrendRows";
import { MeasureRecordsBoard } from "./Progress/MeasureRecordsBoard";
import { buildMeasureRecordRows } from "../lib/measureRecordRows";
import { currentExerciseMeasurePrefs } from "../lib/exerciseMeasurePrefsCache";
import { MuscleVolumeBlock } from "../components/MuscleWeekMatrix";
import { buildMuscleWeekMatrix } from "../lib/muscleWeekMatrix";
import { buildFizrukPath } from "../lib/fizrukRouter";
import { formatDateShort } from "@shared/lib/time/formatDate";

const t = fizrukPagesMessages.progress;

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

  const weightTrend = useMemo(
    () =>
      buildBodyWeightSeries(dailyLogEntries, entries, 8).map((p) => ({
        value: p.value,
        label: p.label,
        at: p.iso,
      })),
    [dailyLogEntries, entries],
  );

  const fatTrend = useMemo(() => {
    return entries
      .filter((entry) => Number.isFinite(entry.bodyFatPct))
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
      .slice(-8)
      .map((e) => ({
        value: Number(e.bodyFatPct),
        label: formatDateShort(new Date(e.at)),
        at: e.at,
      }));
  }, [entries]);

  const today = useDeviceDayKey();
  const nowMs = Date.parse(`${today}T12:00:00`);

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
  }, [workouts, exercises]);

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

  const weekly = useMemo(
    () => weeklyVolumeSeriesNow(workouts, nowMs),
    [workouts, nowMs],
  );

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
    weightTrend.length > 0;

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="max-w-4xl mx-auto px-5 pt-4 page-tabbar-pad space-y-7">
        <h1 className="sr-only">{messages.fizruk.progress.title}</h1>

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
            {/*
              П2 — a single honest empty state instead of a stack of four
              near-identical "no data yet" cards (top empty-state, weight/fat
              dashes, muscle-volume empty, PR-board empty). The rest of the
              page (everything below) only mounts once `hasAny` is true, so
              an empty profile shows exactly ONE state with ONE action.
            */}
            {!hasAny && (
              // A4: на свіжому пристрої дані ще їдуть з хмари — не «Даних
              // ще немає» з закликом почати, а «Оновлюю записи…».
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
                <section aria-label={t.weekSets}>
                  <h2 className="text-style-title text-text">{t.weekSets}</h2>
                  {muscleMatrix.rows.length === 0 ? (
                    <p className="py-2 text-style-body text-muted">
                      {messages.fizruk.progress.muscleVolumeEmptyDescription}
                    </p>
                  ) : (
                    <MuscleVolumeBlock matrix={muscleMatrix} />
                  )}
                </section>

                {/* Порожній силовий борд ховаємо, коли є рекорди часу:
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

            <TrendRows
              weight={weightTrend}
              fat={fatTrend}
              wellbeing={wellbeingData}
              weekly={
                (workouts || []).some((w) => w.endedAt) ? weekly : undefined
              }
              lastMeasurementAt={entries?.[0]?.at}
              onOpenMeasurements={() => onNavigate("measurements")}
            />
          </>
        )}
      </div>
    </div>
  );
}
