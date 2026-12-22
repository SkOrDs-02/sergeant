import {
  type Workout,
  deriveWorkoutTitle,
  isWorkingSet,
} from "@sergeant/fizruk-domain";
/**
 * Last validated: 2026-05-14
 * Status: Active
 */
import { useMemo, type ReactNode } from "react";
import { pluralExercises } from "@sergeant/shared";
import { formatShortDate } from "../../lib/dateFmt";
import {
  joinMetaParts,
  workoutHistoryMetaLines,
  workoutHistoryTitle,
} from "../../lib/workoutHistoryRow";
import { Button } from "@shared/components/ui/Button";
import { NavRow } from "@shared/components/ui/NavRow";
import { cn } from "@shared/lib/ui/cn";
import { FirstCloudPullGate } from "@shared/components/ui/EmptyState";
import { messages } from "@shared/i18n/uk";
import { fizrukPagesMessages } from "@shared/i18n/uk.fizrukPages";
import {
  computeWorkoutSummary,
  isLightWorkout,
} from "@sergeant/fizruk-domain/domain";

const t = fizrukPagesMessages.workouts;

type WorkoutItem = ReadonlyArray<unknown>;

type WorkoutShape = {
  id: string;
  startedAt: string;
  endedAt?: string | null;
  items?: WorkoutItem;
  /** Оцінка витрат; показується довідково, на норму КБЖВ сама не впливає. */
  kcalBurned?: number | undefined;
};

export interface WorkoutsPlannedSession {
  label: string;
  exerciseCount: number;
  estimatedMin?: number | undefined;
  onStart: () => void;
}

export interface WorkoutsHomeProps {
  readFailed?: boolean;
  activeWorkout: WorkoutShape | null;
  activeDuration: ReactNode;
  recentWorkouts: ReadonlyArray<WorkoutShape>;
  onOpenSession: () => void;
  onOpenCatalog: () => void;
  onOpenJournal: () => void;
  /**
   * Відкриває КОНКРЕТНЕ тренування зі списку «Останні». Доти кожен рядок
   * викликав `onOpenJournal`, тобто всі вони вели в той самий загальний
   * журнал, хоча рядок несе повний підсумок запису і шеврон — тобто
   * обіцяє перехід саме в нього (аудит 2026-09-16, WF-7). Маршрут
   * `workout/:id` уже вживаний у `WorkoutHistory` і для активної сесії.
   * Опційний: якщо хост його не передав, рядок лишається на старій
   * поведінці, а не стає мертвим.
   */
  onOpenWorkout?: ((id: string) => void) | undefined;
  /**
   * «Почати тренування» — відкриває аркуш вибору способу (`QuickStartSheet`:
   * за шаблоном, підібрати вправи, за програмою). До 2026-09-16 кнопка
   * називалась «Швидкий старт» і одразу створювала порожню сесію, а шаблони
   * мали окреме посилання «або із шаблону →» під нею; власник попросив
   * зібрати входи за двома осями — «почати зараз» і «записати те, що вже
   * було» — по одній кнопці на кожну, з вибором усередині.
   */
  onRequestStart: () => void;
  /**
   * Сьогоднішня сесія активної програми. Є: головна кнопка починає її
   * одразу, а вибір способу лишається за «Без плану».
   */
  planned?: WorkoutsPlannedSession | undefined;
  /** Скільки тренувань у журналі, для кнопки «Усі». */
  totalCount?: number | undefined;
  /**
   * Відкриває форму «Внести проведене заняття» — тренування заднім числом.
   *
   * Третій шлях свідомо: #589 звів старт до двох, але в описі того PR
   * рішення пояснене прибиранням «Програм», а ретро змело мовчки. Від
   * решти шляхів відрізняється лише мітками часу: сесія так само жива,
   * так само займає слот «одне активне» і так само йде через «Завершити».
   */
  onLogPast: () => void;
  /** Відкриває аркуш «Самопочуття» активного тренування. */
  onOpenReadiness?: (() => void) | undefined;
  /**
   * Deep-link into the Routine module's calendar so the user can
   * schedule a future training session. Surfaced as a row in
   * «Довідники» when the host (`Workouts.tsx`) wires it through. The button is
   * hidden when `onOpenSchedule` is not provided so we don't show a
   * dead control on hosts where deep-linking isn't available.
   */
  onOpenSchedule?: (() => void) | undefined;
  /**
   * 04-A — navigates to `/fizruk/programs`. Programs used to be
   * reachable only from the empty-plan hero card on Огляд, which
   * disappears the moment a workout starts — leaving the route with no
   * in-app entry point at all. `WorkoutsHome` now surfaces a permanent
   * row in "Довідники" instead (not a fifth bottom-nav tab — the
   * founder explicitly rejected that: four tabs fit 390px, Programs is
   * a once-a-month visit).
   */
  onOpenPrograms: () => void;
  onOpenStrongImport: () => void;
  /** Active program's display name, if any — folded into the row subtitle. */
  activeProgramName?: string | null | undefined;
}

export function WorkoutsHome({
  readFailed = false,
  activeWorkout,
  activeDuration,
  recentWorkouts,
  onOpenSession,
  onOpenCatalog,
  onOpenJournal,
  onOpenWorkout,
  onOpenPrograms,
  onOpenStrongImport,
  activeProgramName,
  onRequestStart,
  planned,
  totalCount,
  onLogPast,
  onOpenReadiness,
  onOpenSchedule,
}: WorkoutsHomeProps) {
  const hasActive = !!activeWorkout && !activeWorkout.endedAt;

  return (
    <div className="space-y-7">
      {readFailed ? (
        <p role="alert">{messages.fizruk.session.journalLoadFailed}</p>
      ) : hasActive ? (
        <div className="rounded-panel bg-fizruk-tint p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-style-overline text-fizruk-tint-label">
                Активне тренування
              </div>
              <div className="mt-1 text-sm text-text">
                <span className="font-bold">{activeDuration ?? "00:00"}</span>
                {" · "}
                {(activeWorkout?.items || []).length}{" "}
                {pluralExercises((activeWorkout?.items || []).length)}
              </div>
            </div>
            <Button
              variant="solid"
              tone="neutral"
              className="h-11 px-4"
              onClick={onOpenSession}
            >
              Відкрити
            </Button>
          </div>
          {/* Ретро лишається доступним і під час живої сесії, хоч тепер воно
              теж займає слот: ховати кнопку означало б мовчки вирішити за
              людину. Показуємо — і на кліку дає той самий діалог конфлікту,
              де вибір її: завершити поточне чи викинути. Тихою кнопкою, бо
              головна дія блоку одна: «Відкрити» (інвентар v3.1, Б4). */}
          <div className="mt-2 -ml-2 flex flex-wrap gap-x-2">
            <Button variant="text" onClick={onLogPast}>
              {messages.fizruk.logPast.cta}
            </Button>
            {/* Аркуш самопочуття лише з жесту, не на вхід (redesign v3.2,
                позиція 15). */}
            {onOpenReadiness && (
              <Button variant="text" onClick={onOpenReadiness}>
                {messages.fizruk.readiness.title}
              </Button>
            )}
          </div>
        </div>
      ) : (
        <div
          role="group"
          aria-label="Способи почати або внести тренування"
          className={cn(
            "space-y-3",
            planned && "rounded-panel bg-fizruk-tint p-4 text-text",
          )}
        >
          {planned && (
            <div>
              <p className="text-style-overline text-fizruk-tint-label">
                {t.planned}
              </p>
              <h2 className="text-style-title">{planned.label}</h2>
              <p className="text-style-label">
                {[
                  `${planned.exerciseCount} ${pluralExercises(planned.exerciseCount)}`,
                  planned.estimatedMin
                    ? t.minutes.replace("{n}", String(planned.estimatedMin))
                    : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
          )}
          <Button
            variant="solid"
            tone="neutral"
            className="h-12 w-full text-base"
            onClick={planned ? planned.onStart : onRequestStart}
          >
            {t.start}
          </Button>
          {planned ? (
            <div className="-mx-2 flex flex-wrap justify-between">
              <Button variant="text" onClick={onRequestStart}>
                {t.noPlan}
              </Button>
              <Button variant="text" onClick={onLogPast}>
                {messages.fizruk.logPast.cta}
              </Button>
            </div>
          ) : (
            <Button variant="text" className="w-full" onClick={onLogPast}>
              {messages.fizruk.logPast.cta}
            </Button>
          )}
        </div>
      )}

      {!readFailed && (
        <section aria-label="Останні тренування">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-style-title text-text">{t.recent}</h2>
            {recentWorkouts.length > 0 ? (
              <Button
                variant="text"
                size="sm"
                className="-mr-2"
                onClick={onOpenJournal}
              >
                {totalCount ? `${t.all} ${totalCount}` : t.all}
              </Button>
            ) : null}
          </div>
          {recentWorkouts.length > 0 ? (
            <ul className="divide-y divide-line">
              {recentWorkouts.map((w) => (
                <li key={w.id}>
                  <RecentWorkoutRow
                    workout={w}
                    onOpen={() =>
                      onOpenWorkout ? onOpenWorkout(w.id) : onOpenJournal()
                    }
                  />
                </li>
              ))}
            </ul>
          ) : (
            // bv-first-pull-gaps: на новому пристрої журнал ще їде з хмари.
            <FirstCloudPullGate compact>
              <p className="py-3 text-style-body text-muted">
                Після першого завершеного тренування тут зʼявляться останні
                сесії.
              </p>
            </FirstCloudPullGate>
          )}
        </section>
      )}

      <section
        aria-label={t.references}
        className="divide-y divide-line border-t border-line"
      >
        <NavRow title={t.catalog} onClick={onOpenCatalog} />
        <NavRow
          title={messages.fizruk.programsRow.title}
          caption={
            activeProgramName &&
            `${messages.fizruk.programsRow.activePrefix} ${activeProgramName}`
          }
          onClick={onOpenPrograms}
        />
        {onOpenSchedule && (
          <NavRow title={t.calendar} onClick={onOpenSchedule} />
        )}
        {!readFailed && (
          <NavRow
            title={messages.fizruk.strongImport.rowTitle}
            onClick={onOpenStrongImport}
          />
        )}
      </section>
    </div>
  );
}

function RecentWorkoutRow({
  workout,
  onOpen,
}: {
  workout: WorkoutShape;
  onOpen: () => void;
}) {
  // Той самий рядок, що в журналі (`WorkoutHistoryList`): назва тренування
  // заголовком, дата й тривалість першим підрядком, вправи й підходи другим
  // (аудит 2026-11-29, V1-8). Раніше заголовком стояла дата, і той самий запис
  // на двох екранах читався по-різному.
  const full = useMemo(
    () => ({ ...workout, items: workout.items ?? [] }),
    [workout],
  );
  const summary = useMemo(
    () => computeWorkoutSummary(workout as never),
    [workout],
  );
  const lines = useMemo(() => workoutHistoryMetaLines(full as never), [full]);
  const saved = full as Workout;
  const title = workoutHistoryTitle(saved);
  const completed = saved.items.filter((item) =>
    item.sets?.some((set) => isWorkingSet(set, item)),
  );
  const named = (completed.length ? completed : saved.items)
    .map((item) => item.nameUk?.trim())
    .filter(Boolean);
  const first =
    deriveWorkoutTitle(saved)?.source === "exercises" ? named[0] : null;
  const rest = first && title.startsWith(first) ? named.length - 1 : 0;
  // Обʼєм лишається в самому записі: тут рядок відповідає на «що й коли».
  const meta = [
    formatShortDate(workout.startedAt),
    lines.secondary.slice(0, 2).join(", "),
    typeof workout.kcalBurned === "number" && workout.kcalBurned > 0
      ? `${workout.kcalBurned} ккал`
      : "",
  ].filter(Boolean);
  const badge = !summary.isFinished
    ? "Чернетка"
    : // Той самий бейдж, що в історії: легкий запис на дні є, серію не
      // рухає (канон §8, 2026-09-15).
      isLightWorkout(workout as never)
      ? messages.fizruk.workoutHistory.lightBadge
      : null;

  return (
    <NavRow
      onClick={onOpen}
      title={
        <>
          {rest > 0 ? `${first} ${t.more} ${rest}` : title}
          {badge && (
            <span className="ml-2 inline-block rounded-lg bg-panelHi px-2 py-0.5 text-style-caption font-semibold text-text">
              {badge}
            </span>
          )}
        </>
      }
      caption={joinMetaParts(meta)}
      value={lines.primary[0]}
    />
  );
}
