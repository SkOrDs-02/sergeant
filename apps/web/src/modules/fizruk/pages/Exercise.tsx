/**
 * Last validated: 2026-05-14
 * Status: Active
 */
import { WorkoutReadError } from "../components/workouts/WorkoutReadError";
import { formatMeasureSets } from "../lib/measureFormat";
import { useMemo, useState } from "react";
import type { FizrukPage } from "../shell/fizrukRoute";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import {
  EmptyState,
  FirstCloudPullGate,
} from "@shared/components/ui/EmptyState";
import { Quantity } from "../components/exercise/Quantity";
import { Button } from "@shared/components/ui/Button";
import { Skeleton } from "@shared/components/ui/Skeleton";
import { useExerciseCatalog } from "../hooks/useExerciseCatalog";
import { useWorkouts } from "../hooks/useWorkouts";
import { useInjuries } from "../hooks/useInjuries";
import {
  ACTIVITY_EXERCISE_ID_PREFIX,
  formatDurShort,
  latestClearedInjuryAtForExercise,
  suggestNextSet,
  epley1rmClamped,
} from "@sergeant/fizruk-domain";
import {
  collectExerciseHistory,
  computeExerciseBest,
  collectStrengthSessionPoints,
  isWeightStepAllowed,
  computeOneRmAgingForSummary,
  computeMeasureRecord,
  measureCountsBy,
  resolveExerciseMeasure,
} from "@sergeant/fizruk-domain/domain";
import { Card } from "@shared/components/ui/Card";
import { messages } from "@shared/i18n/uk";
import { LoadCalculator } from "../components/LoadCalculator";
import { fmt, fmtLoose } from "../lib/numberFmt";
import { ExerciseNoteBlock } from "../components/exercise/ExerciseNote";
import { ReturnProtocolNotice } from "../components/exercise/ReturnProtocolNotice";
import {
  ExerciseProgressChart,
  type ProgressPoint,
} from "../components/ExerciseProgressChart";
import { formatPaceMinKm } from "../lib/paceFormat";
import {
  formatRecordPace,
  formatRecordValue,
} from "../lib/measureRecordFormat";
import { currentExerciseMeasurePrefs } from "../lib/exerciseMeasurePrefsCache";
import { buildStrengthProgressData } from "../lib/exerciseProgress";
import { formatShortDate } from "../lib/dateFmt";
import { formatDateShort } from "@shared/lib/time/formatDate";
import { chartSeries, chartStatusSeries } from "@shared/charts";

interface ExerciseProps {
  exerciseId: string;
  /**
   * Path-based navigation back to the journal. Used by the «Перейти до
   * журналу» CTA at the bottom of the exercise card. We can’t hash-
   * assign anymore (initiative 0006 §Phase 2.c migrated Fizruk to
   * react-router; `window.location.hash = ...` only updates the URL
   * hash and does not trigger a re-render).
   */
  onNavigate: (page: FizrukPage) => void;
}

/** Set-history page size for the «Показати ще» affordance (defect #4 —
 * `history` is unbounded, the old `.slice(0, 20)` silently dropped the
 * rest with no counter or way to see more). */
const HISTORY_PAGE_SIZE = 20;

export function Exercise({ exerciseId, onNavigate }: ExerciseProps) {
  const { exercises, musclesUk } = useExerciseCatalog();
  // `loaded` mirrors `getCachedFizrukSqliteState().refreshedAt !== null` —
  // during a cold SQLite-WASM boot `workouts` (and the custom-exercise
  // overlay in `useExerciseCatalog`) resolve to `[]` before the cache is
  // warm, which used to read as "Вправу не знайдено" / "Немає силових
  // сетів" for a flash (defects #2, #3). Gate the whole page on this flag
  // instead of trusting an empty array as a final answer.
  const { workouts, readFailed, loaded } = useWorkouts();
  const { all: injuryMarks } = useInjuries();
  const [visibleHistoryCount, setVisibleHistoryCount] =
    useState(HISTORY_PAGE_SIZE);

  const ex = useMemo(
    () => (exercises || []).find((x) => x?.id === exerciseId) || null,
    [exercises, exerciseId],
  );

  // Один агрегат на веб і мобілку: сторінка колись мала власну копію цього
  // фолду, і саме тому старіння 1RM (канон §6) було нікуди додати.
  const history = useMemo(
    () => collectExerciseHistory(workouts, exerciseId),
    [workouts, exerciseId],
  );

  const best = useMemo(() => computeExerciseBest(history), [history]);

  /**
   * Старіння 1RM + протокол повернення (канон §6). Зняття позначки травми
   * теж вводить у мʼякий режим — це закриття розриву E-5 з ADR-0083.
   */
  const aging = useMemo(
    () =>
      computeOneRmAgingForSummary(
        // Усі підходи понад кеп Еплі дають best1rm = 0, а з нульовим піком
        // режим повернення не вмикається взагалі.
        best.best1rm > 0
          ? best
          : { ...best, best1rm: epley1rmClamped(best.lastTop) },
        {
          sessions: collectStrengthSessionPoints(history),
          injuryClearedAt: latestClearedInjuryAtForExercise(ex, injuryMarks),
        },
      ),
    [best, history, ex, injuryMarks],
  );

  // `aging.reductionPct` міряється від ПІКА історії, а `suggestNextSet`
  // застосовує його до ваги ОСТАННЬОГО підходу. Без перерахунку на цей підхід
  // легка сесія повернення знижувалась би вдруге; так само рахує
  // `computeNextSetAging` для підказки в тренуванні.
  const suggestedNext = useMemo(() => {
    const lastTop1rm = epley1rmClamped(best.lastTop);
    const reductionPct =
      lastTop1rm > 0
        ? Math.max(0, Math.round((1 - aging.reference1rm / lastTop1rm) * 100))
        : 0;
    return suggestNextSet(best.lastTop, {
      exercise: ex,
      aging: {
        ...aging,
        reductionPct,
        weightStepAllowed: isWeightStepAllowed(aging),
      },
    });
  }, [best.lastTop, ex, aging]);

  const muscleLabels = useMemo(() => {
    const ids = ex?.muscles?.primary || [];
    return ids.map((id) => musclesUk?.[id] || id).filter(Boolean);
  }, [ex, musclesUk]);

  const progressData = useMemo(() => {
    return buildStrengthProgressData(history);
  }, [history]);

  const cardioData = useMemo(() => {
    const pacePoints: ProgressPoint[] = [];
    const distPoints: ProgressPoint[] = [];
    for (const { workout, item } of [...history].reverse()) {
      if (item?.type !== "distance" || !workout?.startedAt) continue;
      const dist = Number(item.distanceM) || 0;
      const dur = Number(item.durationSec) || 0;
      if (dist <= 0 || dur <= 0) continue;
      const distKm = dist / 1000;
      const durMin = dur / 60;
      const paceMinKm = durMin / distKm;
      const dateLabel = formatDateShort(new Date(workout.startedAt));
      pacePoints.push({ value: paceMinKm, dateLabel });
      distPoints.push({ value: Math.round(distKm * 100) / 100, dateLabel });
    }
    return {
      pacePoints: pacePoints.slice(-12),
      distPoints: distPoints.slice(-12),
    };
  }, [history]);

  // Тип виміру визначає, що таке «рекорд»: для часу, дистанції й «лише
  // повторів» 1RM і «силові підходи» безглузді. Розрахунок один із PR-бордом
  // «Прогресу» (`computeMeasureRecord`).
  const measure = resolveExerciseMeasure(ex, currentExerciseMeasurePrefs());
  const nonStrengthRecord = useMemo(
    () => computeMeasureRecord(history, measure),
    [history, measure],
  );
  const isStrengthCard = measure === "weight_reps";
  // «Заняття й час»: запис, а не вправа — картки рекорду немає.
  const isActivity = exerciseId.startsWith(ACTIVITY_EXERCISE_ID_PREFIX);
  const recordDim = measureCountsBy(measure);
  const recordCopy = messages.fizruk.exerciseRecord;

  const hasCardio = cardioData.pacePoints.length > 0;
  const hasStrength =
    progressData.rmPoints.length > 0 ||
    history.some((h) => h.item?.type === "strength");

  if (!exerciseId) {
    return (
      <div className="flex-1 overflow-y-auto">
        <div className="max-w-4xl mx-auto px-4 pt-4 page-tabbar-pad">
          <Card padding="lg">
            <EmptyState
              title="Неправильний ID вправи"
              description="Посилання пошкоджене або застаріле. Обери вправу зі списку."
              action={
                <Button
                  variant="solid"
                  tone="neutral"
                  onClick={() => onNavigate("workouts")}
                >
                  До журналу
                </Button>
              }
            />
          </Card>
        </div>
      </div>
    );
  }

  // Defects #2/#3: `workouts` (and the custom-exercise overlay) resolve to
  // `[]` during a cold SQLite-WASM boot, before `loaded` flips true. Without
  // this gate the page briefly rendered its FINAL empty copy ("Вправу не
  // знайдено", "Немає силових сетів", "Поки немає записів") and then
  // replaced it with real content once the cache warmed up — a confusing
  // blink for anyone opening a deep-link to a custom exercise. Show a
  // skeleton instead and defer every data-dependent branch below until the
  // cache is actually warm.
  if (readFailed)
    return <WorkoutReadError onBack={() => onNavigate("workouts")} />;
  if (!loaded) {
    return (
      <div className="flex-1 overflow-y-auto">
        <div
          className="max-w-4xl mx-auto px-5 pt-4 page-tabbar-pad space-y-7"
          role="status"
          aria-live="polite"
          aria-label="Завантаження вправи"
        >
          <Skeleton className="h-8 w-2/3" />
          <div className="grid grid-cols-2 gap-3">
            <Skeleton className="h-24 w-full" variant="card" />
            <Skeleton className="h-24 w-full" variant="card" />
          </div>
          <Skeleton className="h-40 w-full" variant="card" />
        </div>
      </div>
    );
  }

  // Audit 06 F7: when the deep-link carries an `exerciseId` that does not
  // match the catalog AND there is no history for it either, the page
  // would otherwise render a blank skeleton with a confusing "Поки немає
  // записів" empty state. Surface the real cause (deleted / stale share-
  // card / typo) and route the user back to the journal.
  if (exerciseId && !ex && history.length === 0) {
    return (
      <div className="flex-1 overflow-y-auto">
        <div className="max-w-4xl mx-auto px-4 pt-4 page-tabbar-pad">
          <Card padding="lg">
            <EmptyState
              title="Вправу не знайдено"
              description="Її видалено з каталогу. Обери іншу зі списку."
              action={
                onNavigate ? (
                  <Button
                    variant="solid"
                    tone="neutral"
                    onClick={() => onNavigate("workouts")}
                  >
                    До журналу
                  </Button>
                ) : undefined
              }
            />
          </Card>
        </div>
      </div>
    );
  }

  const exerciseName =
    ex?.name?.uk || ex?.name?.en || history[0]?.item?.nameUk || "Вправа";

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="max-w-4xl mx-auto px-5 pt-4 page-tabbar-pad space-y-7">
        <div>
          <h1 className="text-style-headline text-text leading-tight">
            {exerciseName}
          </h1>
          {muscleLabels.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mt-2">
              {muscleLabels.map((m) => (
                <span
                  key={m}
                  className="text-style-caption px-2.5 py-1 rounded-lg bg-panelHi text-text border border-line"
                >
                  {m}
                </span>
              ))}
            </div>
          )}
          {muscleLabels.length === 0 && (
            <p className="text-style-caption text-muted mt-1">Профіль вправи</p>
          )}
          <ExerciseNoteBlock
            key={exerciseId}
            exerciseId={exerciseId}
            exerciseName={exerciseName}
          />
        </div>

        {/*
          Канон §6: у режимі повернення порівняння з піком ховаємо — і
          святкування, і констатацію регресу. Людина щойно повернулась;
          мірятись із власним рекордом тут не час.
        */}

        <ReturnProtocolNotice aging={aging} />

        {best.isRegression && !aging.returnMode && (
          <div className="rounded-panel border border-line bg-panel px-4 py-3">
            <p className="text-style-label text-text">
              {`${messages.fizruk.oneRmAging.regressionTitle} · ${best.deltaVsPeakPct}%`}
            </p>
            <p className="text-style-caption text-muted">
              {messages.fizruk.oneRmAging.regressionNote}
            </p>
          </div>
        )}

        <div className="space-y-7">
          {!isActivity && (
            <Card
              prominence={history.length > 0 ? "hero" : "panel"}
              tone="fizruk"
            >
              <SectionHeading as="h2" size="lg" variant="text">
                {isStrengthCard
                  ? best.isNewPR && !aging.returnMode
                    ? recordCopy.newStrengthTitle
                    : recordCopy.strengthTitle
                  : recordDim === "time"
                    ? recordCopy.timeTitle
                    : recordDim === "distance"
                      ? recordCopy.distanceTitle
                      : messages.fizruk.records.repsTitle}
              </SectionHeading>
              {isStrengthCard ? (
                <>
                  <div className="text-style-headline text-text mt-1 tabular-nums">
                    {best.bestSet ? (
                      <>
                        <Quantity
                          value={best.bestSet.weightKg ?? 0}
                          unit="кг"
                        />{" "}
                        ×{" "}
                        <Quantity value={best.bestSet.reps ?? 0} unit="повт." />
                      </>
                    ) : (
                      recordCopy.strengthEmpty
                    )}
                  </div>
                  {best.best1rm > 0 && (
                    <p className="text-style-body text-muted mt-1">
                      Оцінка максимуму на одне повторення ≈{" "}
                      <Quantity value={best.best1rm} unit="кг" />
                    </p>
                  )}
                  {best.bestSet?.at && (
                    <div className="text-style-caption text-muted mt-1">
                      {formatShortDate(best.bestSet.at)}
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="text-style-headline text-text mt-1 tabular-nums">
                    {nonStrengthRecord
                      ? formatRecordValue(nonStrengthRecord)
                      : "—"}
                  </div>
                  <div className="text-style-caption text-muted mt-1">
                    {nonStrengthRecord?.at
                      ? formatShortDate(nonStrengthRecord.at)
                      : nonStrengthRecord
                        ? ""
                        : recordDim === "time"
                          ? recordCopy.timeEmpty
                          : recordDim === "distance"
                            ? recordCopy.distanceEmpty
                            : messages.fizruk.records.repsEmpty}
                  </div>
                  {nonStrengthRecord?.bestPaceSecPerKm != null && (
                    <div className="text-style-caption text-text mt-1 tabular-nums">
                      {messages.fizruk.records.paceTitle}:{" "}
                      {formatRecordPace(nonStrengthRecord.bestPaceSecPerKm)}
                      {nonStrengthRecord.bestPaceAt &&
                        ` · ${formatShortDate(nonStrengthRecord.bestPaceAt)}`}
                    </div>
                  )}
                </>
              )}
              {aging.isStale && (
                <div className="text-style-caption text-muted mt-1">
                  {messages.fizruk.prBoard.staleBadge}
                </div>
              )}
            </Card>
          )}
          <Card>
            <SectionHeading as="h2" size="lg" variant="text">
              Наступного разу
            </SectionHeading>
            <div className="mt-1 space-y-1 text-style-body tabular-nums">
              <div className="font-bold text-text">
                {suggestedNext ? (
                  <>
                    <Quantity
                      value={suggestedNext.weightKg}
                      unit="кг"
                      fractionDigits={1}
                    />{" "}
                    × <Quantity value={suggestedNext.reps} unit="повт." />
                  </>
                ) : (
                  <span className="font-normal text-muted">
                    Заповни підходи, щоб зʼявилась рекомендація
                  </span>
                )}
              </div>
              {/* Обидва поля в гейті, а не одне: `altReps` теж необовʼязкове,
                  і шаблонний рядок до цього виводив би буквальне
                  «undefined повт.». Типізація це показала, бо `Quantity`
                  приймає число, а не рядок. */}
              {suggestedNext?.altWeightKg != null &&
                suggestedNext.altReps != null && (
                  <div className="text-text">
                    або{" "}
                    <Quantity
                      value={suggestedNext.altWeightKg}
                      unit="кг"
                      fractionDigits={1}
                    />{" "}
                    × <Quantity value={suggestedNext.altReps} unit="повт." />
                  </div>
                )}
              {suggestedNext && best.lastTop && (
                <div className="text-muted">
                  зараз:{" "}
                  <Quantity value={best.lastTop.weightKg ?? 0} unit="кг" /> ×{" "}
                  <Quantity value={best.lastTop.reps ?? 0} unit="повт." />
                </div>
              )}
            </div>
          </Card>
        </div>

        {hasStrength && (
          <Card>
            <SectionHeading as="h2" size="lg" className="mb-3" variant="text">
              Прогресія 1RM (за тижнями)
            </SectionHeading>
            <ExerciseProgressChart
              points={progressData.rmPoints}
              label="1RM"
              unit="кг"
              color={chartStatusSeries.success}
            />
          </Card>
        )}

        {hasStrength && (
          <Card>
            <SectionHeading as="h2" size="lg" className="mb-3" variant="text">
              Обʼєм тренування (кг × повтори, за тижнями)
            </SectionHeading>
            {/* PR-Z3 (ревізія 2026-11-17): `volPoints` це сума вага × повтори
                за тиждень, тож одиниця «кг×повт», як у підсумку тренування.
                Із «кг» графік казав «Поточне значення: 4 000 кг». */}
            <ExerciseProgressChart
              points={progressData.volPoints}
              label="Обʼєм"
              unit={messages.fizruk.workoutSummary.kgUnit}
              color={chartSeries.fizruk.primary}
            />
          </Card>
        )}

        {hasCardio && (
          <Card>
            <SectionHeading as="h2" size="lg" className="mb-3" variant="text">
              {recordCopy.paceTitle}
            </SectionHeading>
            <ExerciseProgressChart
              points={cardioData.pacePoints}
              label="Темп"
              unit="хв/км"
              formatValue={formatPaceMinKm}
              color={chartStatusSeries.warning}
            />
            <div className="text-style-caption text-muted mt-1">
              {recordCopy.paceHint}
            </div>
          </Card>
        )}

        {hasCardio && (
          <Card>
            <SectionHeading as="h2" size="lg" className="mb-3" variant="text">
              Дистанція (км): кардіо
            </SectionHeading>
            <ExerciseProgressChart
              points={cardioData.distPoints}
              label="Дистанція"
              unit="км"
              color={chartStatusSeries.info}
            />
          </Card>
        )}

        {/*
          AI-DANGER: сюди йде `reference1rm`, а НЕ пік. Це число людина кладе
          на штангу; повернення його до `best.best1rm` знімає рівно той
          захист, заради якого існує §6 канону.
        */}
        {aging.reference1rm > 0 && (
          <LoadCalculator
            oneRM={aging.reference1rm}
            reduced={aging.reductionPct > 0}
          />
        )}

        <Card padding="lg">
          <SectionHeading as="h2" size="lg" className="mb-3" variant="text">
            Історія підходів
          </SectionHeading>
          {history.length === 0 ? (
            <FirstCloudPullGate compact>
              <EmptyState
                compact
                title="Поки немає записів"
                description="Заверши хоча б один підхід, історія зʼявиться тут."
              />
            </FirstCloudPullGate>
          ) : (
            <div className="space-y-2">
              {history
                .slice(0, visibleHistoryCount)
                .map(({ workout, item }) => (
                  <div
                    key={`${workout.id}_${item.id}`}
                    className="border border-line rounded-panel p-3 bg-bg"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-style-caption text-muted">
                        {workout?.startedAt
                          ? formatShortDate(workout.startedAt)
                          : "—"}
                      </div>
                      <div className="text-style-caption px-2 py-1 rounded-lg border border-line text-muted">
                        {item.type === "strength"
                          ? "силова"
                          : item.type === "distance"
                            ? "дистанція"
                            : "час"}
                      </div>
                    </div>
                    <div className="text-sm text-text mt-2">
                      {formatMeasureSets(item) ??
                        (item.type === "strength"
                          ? (item.sets || [])
                              .map(
                                (s) =>
                                  `${fmtLoose(s.weightKg ?? 0)}×${s.reps ?? 0}`,
                              )
                              .join(", ") || "—"
                          : item.type === "distance"
                            ? (() => {
                                const dist = Number(item.distanceM) || 0;
                                const dur = Number(item.durationSec) || 0;
                                const base = `${dist} м за ${formatDurShort(dur)}`;
                                if (dist > 0 && dur > 0) {
                                  const distKm = dist / 1000;
                                  const paceMinKm = dur / 60 / distKm;
                                  let pm = Math.floor(paceMinKm);
                                  let ps = Math.round((paceMinKm - pm) * 60);
                                  if (ps >= 60) {
                                    pm += 1;
                                    ps = 0;
                                  }
                                  const speed = fmt(distKm / (dur / 3600), 1);
                                  return `${base} · ${pm}:${String(ps).padStart(2, "0")}\u202Fхв/км · ${speed}\u202Fкм/год`;
                                }
                                return base;
                              })()
                            : formatDurShort(item.durationSec ?? 0))}
                    </div>
                  </div>
                ))}
              {history.length > visibleHistoryCount && (
                <div className="flex flex-col items-center gap-2 pt-1">
                  <p className="text-style-caption text-muted">
                    {messages.fizruk.exercise.historyShownPrefix}{" "}
                    {visibleHistoryCount}{" "}
                    {messages.fizruk.exercise.historyShownOfWord}{" "}
                    {history.length}
                  </p>
                  <Button
                    variant="outline"
                    tone="neutral"
                    size="sm"
                    onClick={() =>
                      setVisibleHistoryCount((prev) =>
                        Math.min(prev + HISTORY_PAGE_SIZE, history.length),
                      )
                    }
                  >
                    {messages.fizruk.exercise.showMoreHistory}
                  </Button>
                </div>
              )}
            </div>
          )}

          <div className="mt-3">
            <Button
              variant="solid"
              tone="neutral"
              size="lg"
              className="w-full rounded-lg"
              onClick={() => onNavigate("workouts")}
            >
              Перейти до журналу
            </Button>
          </div>
        </Card>
      </div>
    </div>
  );
}
