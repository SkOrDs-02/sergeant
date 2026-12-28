/**
 * Last validated: 2026-05-14
 * Status: Active
 */
import type { ReactNode } from "react";
import { pluralExercises } from "@sergeant/shared";
import { WorkoutListRow, type WorkoutShape } from "./WorkoutListRow";
import { Button } from "@shared/components/ui/Button";
import { NavRow } from "@shared/components/ui/NavRow";
import { cn } from "@shared/lib/ui/cn";
import { FirstCloudPullGate } from "@shared/components/ui/EmptyState";
import { messages } from "@shared/i18n/uk";
import { fizrukPagesMessages } from "@shared/i18n/uk.fizrukPages";

const t = fizrukPagesMessages.workouts;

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
  /**
   * Веде в «Налаштування» → «З інших застосунків», де живе сам імпорт.
   * Посилання видно, лише доки журнал порожній: перенесення разове
   * (рішення власника 2026-12-28).
   */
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
          <div className="flex flex-wrap items-center justify-between gap-3">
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
                  <WorkoutListRow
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
              <Button variant="outline" onClick={onOpenStrongImport}>
                {t.fromStrong}
              </Button>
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
      </section>
    </div>
  );
}
