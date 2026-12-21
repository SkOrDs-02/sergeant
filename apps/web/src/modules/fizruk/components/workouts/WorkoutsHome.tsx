import {
  type Workout,
  deriveWorkoutTitle,
  isWorkingSet,
} from "@sergeant/fizruk-domain";
/**
 * Last validated: 2026-05-14
 * Status: Active
 */
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import { useMemo, type ReactNode } from "react";
import { pluralExercises } from "@sergeant/shared";
import { formatShortDate } from "../../lib/dateFmt";
import {
  joinMetaParts,
  workoutHistoryMetaLines,
  workoutHistoryTitle,
} from "../../lib/workoutHistoryRow";
import { Button } from "@shared/components/ui/Button";
import { Card } from "@shared/components/ui/Card";
import { FirstCloudPullGate } from "@shared/components/ui/EmptyState";
import { messages } from "@shared/i18n/uk";
import {
  computeWorkoutSummary,
  isLightWorkout,
} from "@sergeant/fizruk-domain/domain";

type WorkoutItem = ReadonlyArray<unknown>;

type WorkoutShape = {
  id: string;
  startedAt: string;
  endedAt?: string | null;
  items?: WorkoutItem;
  /** Оцінка витрат; показується довідково, на норму КБЖВ сама не впливає. */
  kcalBurned?: number | undefined;
};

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
  onLogPast,
  onOpenReadiness,
  onOpenSchedule,
}: WorkoutsHomeProps) {
  const hasActive = !!activeWorkout && !activeWorkout.endedAt;

  return (
    <div className="space-y-4">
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
        <div className="rounded-panel border border-border bg-surface p-4 text-center">
          <div className="text-style-label text-text">
            Немає активного тренування
          </div>
          <div className="text-style-caption text-subtle mt-1">
            Почни зараз або запиши проведене.
          </div>
          {/* Дві кнопки за двома осями — «зараз» і «вже було», — а вибір
              способу живе всередині кожної (аркуш старту: шаблон / підбір /
              програма; форма запису: заняття й час / по підходах / швидкий).
              Історія: три рівні кнопки читались як три різні речі (звіт
              2026-09-03) → ієрархія з двома текстовими посиланнями → чотири
              елементи в ряду (2026-09-15) → власник 2026-09-16: «забагато
              кнопок і маршрутів», зібрати. */}
          <div
            role="group"
            className="mt-3 flex flex-col gap-2"
            aria-label="Способи почати або внести тренування"
          >
            <Button
              variant="solid"
              tone="neutral"
              className="h-12 text-base"
              onClick={onRequestStart}
            >
              Почати тренування
            </Button>
            <Button
              variant="outline"
              className="h-12 text-base"
              onClick={onLogPast}
            >
              {" "}
              {messages.fizruk.logPast.cta}
            </Button>
          </div>
        </div>
      )}

      {!readFailed && (
        <Card as="section" aria-label="Останні тренування">
          {/* Заголовки карток верхнього рівня 20 / 700, як той самий блок на
            «Огляді» (рішення власника 2026-12-14: два рівні заголовків). */}
          <div className="flex items-baseline justify-between gap-2 mb-3">
            <SectionHeading as="h2" size="lg">
              Останні тренування
            </SectionHeading>
            {recentWorkouts.length > 0 ? (
              <Button variant="text" size="sm" onClick={onOpenJournal}>
                Усі
              </Button>
            ) : null}
          </div>
          {recentWorkouts.length > 0 ? (
            <ul className="flex flex-col gap-2">
              {recentWorkouts.map((w) => (
                <li key={w.id}>
                  <button
                    type="button"
                    className="w-full text-left border-b border-line px-3 py-3 flex items-center justify-between hover:bg-panelHi transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-focus/45 focus-visible:ring-offset-2 focus-visible:ring-offset-bg"
                    onClick={() =>
                      onOpenWorkout ? onOpenWorkout(w.id) : onOpenJournal()
                    }
                  >
                    <RecentWorkoutSummary workout={w} />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            // bv-first-pull-gaps: на новому пристрої журнал ще їде з хмари.
            <FirstCloudPullGate compact>
              <div className="py-3 text-style-body text-subtle text-center">
                Після першого завершеного тренування тут зʼявляться останні
                сесії.
              </div>
            </FirstCloudPullGate>
          )}
        </Card>
      )}

      <Card as="section" aria-label="Довідники">
        <SectionHeading as="h2" size="lg" className="mb-3">
          Довідники
        </SectionHeading>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <button
            type="button"
            className="border-b border-line py-3 text-left hover:bg-panelHi transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-focus/45 focus-visible:ring-offset-2 focus-visible:ring-offset-bg"
            onClick={onOpenCatalog}
          >
            <div className="flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <div className="text-style-label text-text">Каталог вправ</div>
                <div className="text-style-caption text-subtle mt-0.5">
                  Пошук · групи мʼязів · своя вправа
                </div>
              </div>
            </div>
          </button>
          <button
            type="button"
            className="border-b border-line py-3 text-left hover:bg-panelHi transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-focus/45 focus-visible:ring-offset-2 focus-visible:ring-offset-bg"
            onClick={onOpenPrograms}
          >
            <div className="flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <div className="text-style-label text-text">
                  {messages.fizruk.programsRow.title}
                </div>
                <div className="text-style-caption text-subtle mt-0.5 truncate">
                  {activeProgramName
                    ? `${messages.fizruk.programsRow.activePrefix} ${activeProgramName}`
                    : messages.fizruk.programsRow.subtitle}
                </div>
              </div>
            </div>
          </button>
          {onOpenSchedule && (
            <button
              type="button"
              className="border-b border-line py-3 text-left hover:bg-panelHi transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-focus/45 focus-visible:ring-offset-2 focus-visible:ring-offset-bg"
              onClick={onOpenSchedule}
            >
              <div className="flex items-center gap-3">
                <div className="flex-1 min-w-0">
                  <div className="text-style-label text-text">Планування</div>
                  <div className="text-style-caption text-subtle mt-0.5">
                    Відкрити календар тренувань у Рутині
                  </div>
                </div>
              </div>
            </button>
          )}
          <button
            type="button"
            className="border-b border-line py-3 text-left hover:bg-panelHi transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-focus/45 focus-visible:ring-offset-2 focus-visible:ring-offset-bg"
            hidden={readFailed}
            onClick={onOpenStrongImport}
          >
            <div className="flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <div className="text-style-label text-text">
                  {messages.fizruk.strongImport.rowTitle}
                </div>
                <div className="text-style-caption text-subtle mt-0.5">
                  {messages.fizruk.strongImport.rowSubtitle}
                </div>
              </div>
            </div>
          </button>
        </div>
      </Card>
    </div>
  );
}

interface RecentWorkoutSummaryProps {
  workout: WorkoutShape;
}

export function RecentWorkoutSummary({ workout }: RecentWorkoutSummaryProps) {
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
  const firstLine = joinMetaParts([
    formatShortDate(workout.startedAt),
    ...lines.primary,
  ]);
  const secondary = [...lines.secondary];
  if (typeof workout.kcalBurned === "number" && workout.kcalBurned > 0) {
    secondary.push(`${workout.kcalBurned} ккал`);
  }

  return (
    <div className="min-w-0 flex-1 pr-2">
      <div className="flex items-center gap-2">
        <span className="min-w-0 line-clamp-2 text-style-label text-text">
          {rest ? first : title}
        </span>
        {rest > 0 && (
          <span className="shrink-0 text-style-caption text-muted">
            ще {rest}
          </span>
        )}
        {!summary.isFinished ? (
          <span className="text-style-caption font-semibold text-text bg-panelHi px-2 py-0.5 rounded-lg">
            Чернетка
          </span>
        ) : isLightWorkout(workout as never) ? (
          // Той самий бейдж, що в історії: легкий запис на дні є, серію не
          // рухає (канон §8, 2026-09-15).
          <span className="text-style-caption font-semibold text-text bg-panelHi px-2 py-0.5 rounded-lg">
            {messages.fizruk.workoutHistory.lightBadge}
          </span>
        ) : null}
      </div>
      <div className="mt-0.5 break-words text-style-caption text-subtle">
        {firstLine}
      </div>
      {secondary.length > 0 ? (
        <div className="break-words text-style-caption text-subtle">
          {joinMetaParts(secondary)}
        </div>
      ) : null}
    </div>
  );
}
