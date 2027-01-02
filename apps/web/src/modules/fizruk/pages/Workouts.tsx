/**
 * Last validated: 2026-06-05
 * Status: Active
 */
import { requestStrongImport } from "../../../core/settings/strongImportRequest";
import { useFirstCloudPullPhase } from "@shared/hooks/useFirstCloudPullPhase";
import { WorkoutReadError } from "../components/workouts/WorkoutReadError";
import { PullToRefresh } from "@shared/components/ui/PullToRefresh";
import { useEffect, useMemo, useState } from "react";
import { openHubSettingsSection } from "@shared/lib/modules/hubNav";
import { Skeleton } from "@shared/components/ui/Skeleton";
import { Button } from "@shared/components/ui/Button";
import { DataState } from "@shared/components/ui/DataState";
import { WorkoutTemplatesSection } from "../components/WorkoutTemplatesSection";
import { ReadinessSheet } from "../components/workouts/ReadinessSheet";
import { WorkoutFinishSheets } from "../components/workouts/WorkoutFinishSheets";
import { AddExerciseSheet } from "../components/workouts/AddExerciseSheet";
import { ExerciseDetailSheet } from "../components/workouts/ExerciseDetailSheet";
import { WorkoutJournalSection } from "../components/workouts/WorkoutJournalSection";
import { SaveWorkoutAsTemplate } from "../components/workouts/SaveWorkoutAsTemplate";
import { repeatableWorkouts } from "../lib/repeatableWorkouts";
import { WorkoutCatalogSection } from "../components/workouts/WorkoutCatalogSection";
import { WorkoutsHome } from "../components/workouts/WorkoutsHome";
import { LogPastWorkoutSheet } from "../components/workouts/LogPastWorkoutSheet";
import { QuickStartSheet } from "../components/workouts/QuickStartSheet";
import { WorkoutsHeader } from "../components/workouts/WorkoutsHeader";
import { WorkoutsConfirmDialogs } from "../components/workouts/WorkoutsConfirmDialogs";
import { Sheet } from "@shared/components/ui/Sheet";
import { ReplaceCatalogSheet } from "../components/session/ReplaceCatalogSheet";
import { useSessionItemEditing } from "../hooks/useSessionItemEditing";
import type { FizrukNavigateOptions } from "../hooks/useFizrukRoute";
import { ActiveDurationClock } from "../components/ActiveDurationClock";
import { estimateWorkoutMinutes } from "../lib/estimateWorkoutMinutes";
import { useWorkoutsOrchestrator } from "../hooks/useWorkoutsOrchestrator";
import { useTrainingProgram } from "../hooks/useTrainingProgram";
import { useDailyLog } from "../hooks/useDailyLog";
import { useCustomActivities } from "../hooks/useCustomActivities";
import { useLatestBodyWeightKg } from "../../../core/profile/useLatestBodyWeight";
import { useCloudPullPending } from "@shared/hooks/useCloudPullPending";
import { usePullRefreshErrorToast } from "@shared/hooks/usePullRefreshErrorToast";
import { messages } from "@shared/i18n/uk";
import {
  countItemsByExerciseId,
  formatAddExerciseDoneLabel,
} from "./Workouts.helpers";
import { buildFizrukPath } from "../lib/fizrukRouter";
import {
  markComposeSaved,
  useComposeTelemetry,
} from "../../../core/observability/composeTelemetry";

/** Стабільний ключ виміру тертя — той самий на всіх відкриттях форми. */
const FIZRUK_PAST_WORKOUT_COMPOSE_KEY = "fizruk:log-past-workout";

interface WorkoutsProps {
  onBackToHistory?: (() => void) | undefined;
  workoutId?: string | undefined;
  /** `workout/<id>/<itemId>` — вправа, відкрита на весь екран у сесії. */
  focusItemId?: string | undefined;
  activeOnly?: boolean;
  /**
   * Розділ із власним маршрутом (`/fizruk/catalog`, `/fizruk/templates`).
   * Сторінка та сама, але вона відкривається одразу в цьому вигляді, а
   * «назад» веде на хаб «Тренування», а не перемикає локальний `view`.
   */
  section?: "catalog" | "templates" | undefined;
  onNavigate?:
    ((target: string, options?: FizrukNavigateOptions) => void) | undefined;
  /**
   * Deep-link to the Routine module's calendar tab. Wired by
   * `FizrukRouter.tsx` from the optional `onOpenModule` prop on the
   * Fizruk shell. When present, the workouts home shows a third
   * action — «Запланувати тренування» — next to the «Почати» /
   * «Внести проведене» CTAs. This used to live on a separate «План»
   * tab that the user asked us to dissolve.
   */
  onOpenRoutine?: (() => void) | undefined;
  /**
   * Сьогоднішня сесія активної програми — третя плитка в аркуші «Почати
   * тренування». Роутер збирає її з `activeProgram` + `todaySession` і
   * віддає той самий старт, що й hero-картка Огляду; без програми —
   * `undefined`, і плитки немає.
   */
  programStart?:
    { label: string; exerciseCount: number; onStart: () => void } | undefined;
  /**
   * Лічильник зовнішніх запитів відкрити аркуш «Почати тренування»
   * (`FizrukApp` → PWA-інтент `start_workout` / клавіша `N`). Реагуємо на
   * зміну значення, не на саме значення: аркуш, закритий після першого
   * запиту, має відкритись знову на другому.
   */
  pastRequest?: boolean | undefined;
  quickStartRequest?: number | undefined;
  /**
   * Сторінка відкрила аркуш на запит. Власник лічильника скидає його в 0,
   * щоб повторне монтування сторінки (повернення з іншої вкладки) не
   * відкривало аркуш знову.
   */
  onQuickStartHandled?: (() => void) | undefined;
}

export function Workouts({
  workoutId,
  focusItemId,
  activeOnly = false,
  section,
  onNavigate,
  onBackToHistory,
  onOpenRoutine,
  programStart,
  pastRequest,
  quickStartRequest = 0,
  onQuickStartHandled,
}: WorkoutsProps = {}) {
  const o = useWorkoutsOrchestrator({
    requestedWorkoutId: workoutId,
    initialView: activeOnly ? "log" : (section ?? "home"),
    onWorkoutStarted: onNavigate
      ? (id) => onNavigate(buildFizrukPath("workout", id))
      : undefined,
  });
  const repeatable = useMemo(
    () => repeatableWorkouts(o.workouts),
    [o.workouts],
  );
  const cloudPullPending = useCloudPullPending();
  // Провал хмарного пулу (`requestCloudPull` відхиляється) — тост із
  // «Повторити», а не тихий «успіх» жесту (PR-X3, хвиля 8).
  const handlePullRefreshError = usePullRefreshErrorToast(o.handlePullRefresh);
  // Тертя запису проведеного заняття (`entry_compose_finished`, §6
  // контракту). `open` враховує ще й вкладку: шит рендериться лише на
  // `view === "home"`, тож перехід на іншу вкладку з відкритою формою — це
  // теж кинута композиція, і без цієї кон'юнкції вона зникла б зі
  // знаменника мовчки.
  const firstPull = useFirstCloudPullPhase();
  const homeLoading = o.view === "home" && o.journalQuery?.isLoading;
  const homeReady = o.view === "home" && !o.journalQuery?.isLoading;
  const logPastVisible = homeReady && !o.journalQuery?.isError && o.logPastOpen;
  useComposeTelemetry({
    key: FIZRUK_PAST_WORKOUT_COMPOSE_KEY,
    open: logPastVisible,
    module: "fizruk",
    entryKind: "past_workout",
    surface: "workouts_home",
  });
  // Вага потрібна формі «Записати заняття»: без неї витрати рахувати нічим,
  // і саме тоді форма просить її одним полем.
  const bodyWeightKg = useLatestBodyWeightKg();
  const { addEntry: addDailyLogEntry } = useDailyLog();
  const { activities, addActivity } = useCustomActivities();
  // 04-A — permanent "Програми" row in the home "Довідники" block reads
  // the active program name directly (cheap: `BUILTIN_PROGRAMS.find` over
  // a static in-memory list + one localStorage read on mount, no network).
  // A second `useTrainingProgram()` instance alongside `FizrukApp.tsx`'s
  // is intentional here — this call only *reads* `activeProgram`, never
  // `activateProgram`/`deactivateProgram`, so there is nothing to keep in
  // sync beyond what a fresh mount already re-reads from `localStorage`.
  const { activeProgram } = useTrainingProgram();
  /**
   * Аркуш «Почати тренування» (рішення власника 2026-09-16). Одна кнопка на
   * домашній замість «Швидкий старт» + «або із шаблону →»: спосіб обирають
   * усередині. Порожньої сесії тут немає навмисно — таймер стартує, коли
   * є хоча б одна вправа (докблок `QuickStartSheet`).
   */
  const [quickStartOpen, setQuickStartOpen] = useState(false);
  // Зовнішній запит відкрити аркуш — «стан, похідний від пропа»: реагуємо на
  // зміну лічильника прямо в рендері (той самий патерн, що `prevOpen` у
  // `CommandPaletteUI`), без ефекту, який би ставив стан після коміту.
  // Старт з 0, а не з поточного значення: кнопка на Огляді спершу веде
  // сюди, і сторінка монтується, коли лічильник уже 1. Початкове значення
  // з пропа вважало цей запит побаченим, і аркуш відкривався лише з другого
  // тапу (browser-QA 2026-12-08). Повторне монтування аркуш не відкриває,
  // бо власник скидає обслужений запит у 0 (`onQuickStartHandled`).
  const { setLogPastOpen } = o;
  useEffect(() => {
    if (pastRequest) {
      setLogPastOpen(true);
      onQuickStartHandled?.();
    }
  }, [pastRequest, setLogPastOpen, onQuickStartHandled]);
  const [seenQuickStartRequest, setSeenQuickStartRequest] = useState(0);
  if (quickStartRequest !== seenQuickStartRequest) {
    setSeenQuickStartRequest(quickStartRequest);
    if (quickStartRequest > 0) setQuickStartOpen(true);
  }
  useEffect(() => {
    if (quickStartRequest > 0) onQuickStartHandled?.();
  }, [quickStartRequest, onQuickStartHandled]);
  // Каталог у сесії — аркуш із «+ Вправа», а не хвіст сторінки (спека
  // `fizruk-active-session.md`, рішення 4).
  const [catalogWorkoutId, setCatalogWorkoutId] = useState<string | null>(null);
  const activeWorkoutId = o.activeWorkout?.id;
  const catalogSheetOpen =
    catalogWorkoutId !== null &&
    catalogWorkoutId === activeWorkoutId &&
    o.view === "log" &&
    !o.activeWorkout?.endedAt;
  if (catalogWorkoutId !== null && !catalogSheetOpen) setCatalogWorkoutId(null);
  const [replacement, setReplacement] = useState<{
    workoutId: string;
    itemId: string;
  } | null>(null);
  // Маршрут може змінити тренування без повторного монтування сторінки.
  const activeReplacement =
    o.view === "log" && replacement?.workoutId === activeWorkoutId
      ? replacement
      : null;
  if (replacement && !activeReplacement) setReplacement(null);
  const replaceTargetId = activeReplacement?.itemId ?? null;
  const { replaceItem } = useSessionItemEditing({
    workoutId: activeWorkoutId ?? "",
    items: o.activeWorkout?.items ?? [],
    recBy: o.rec.by,
    injurySites: o.rec.injurySites,
    updateWorkout: o.updateWorkout,
    endedAt: o.activeWorkout?.endedAt,
  });
  const pickReplacement = (ex: Parameters<typeof replaceItem>[1]) => {
    if (replaceTargetId) replaceItem(replaceTargetId, ex);
    setReplacement(null);
  };
  const [readinessOpen, setReadinessOpen] = useState(false);
  const sessionCopy = messages.fizruk.session;
  // Годинник тривалості — листовий компонент із власним тіком: корінь
  // сторінки (рядки підходів, каталог) не перемальовується щосекунди.
  const activeDurationClock = (
    <ActiveDurationClock
      startedAt={o.activeDurationStartedAt}
      endedAt={o.activeDurationEndedAt}
    />
  );

  /**
   * Скільки разів кожна вправа вже в активному тренуванні. Каталог у
   * сесії живе в аркуші, який навмисно НЕ закривається після
   * додавання, тож саме ця мапа робить успішний тап видимим — рядок
   * дістає позначку «Додано», а повторний тап показує «×2» (дублі
   * дозволені). Звіт власника 2026-09-12: додавання «нічого не
   * робило», бо єдиним сигналом була `active:`-підсвітка, яка на
   * телефоні зникає разом із пальцем.
   */
  const addedCountByExerciseId = useMemo(
    () => countItemsByExerciseId(o.activeWorkout?.items),
    [o.activeWorkout?.items],
  );
  const addedTotal = o.activeWorkout?.items?.length ?? 0;

  const workoutsLoadingSkeleton = (
    // Форма журналу: картка активного тренування (два рядки й дві
    // кнопки на всю ширину) і картка «Останні тренування».
    <div
      className="space-y-3 motion-safe:animate-pulse"
      role="status"
      aria-live="polite"
      aria-label={messages.loadingActions.loadingWorkouts}
    >
      <div className="flex flex-col items-center gap-2 rounded-panel bg-panel p-4">
        <Skeleton pulse={false} className="h-4 w-48" />
        <Skeleton pulse={false} className="h-3 w-56" />
        <Skeleton pulse={false} className="mt-2 h-11 w-full" />
        <Skeleton pulse={false} className="h-11 w-full" />
      </div>
      <div className="space-y-3 rounded-panel bg-panel p-4">
        <Skeleton pulse={false} className="h-5 w-44" />
        <Skeleton pulse={false} className="h-3 w-full" />
        <Skeleton pulse={false} className="h-3 w-2/3" />
      </div>
    </div>
  );

  return (
    <PullToRefresh
      onRefresh={o.handlePullRefresh}
      onError={handlePullRefreshError}
      variant="fizruk"
      enabled={!cloudPullPending}
    >
      <div
        className={
          activeOnly ? "" : "max-w-4xl mx-auto px-4 pt-4 page-tabbar-pad"
        }
      >
        {homeLoading && workoutsLoadingSkeleton}
        {!activeOnly && !homeLoading && (
          <WorkoutsHeader
            view={o.view}
            activeWorkout={o.activeWorkout}
            onBack={() =>
              section ? onNavigate?.("workouts") : o.setView("home")
            }
            routeOwnsBack={Boolean(section)}
            onAddCatalog={() => o.setAddOpen(true)}
          />
        )}

        {homeReady ? (
          <WorkoutsHome
            readFailed={!!o.journalQuery?.isError}
            activeWorkout={o.activeWorkout}
            activeDuration={activeDurationClock}
            recentWorkouts={o.recentWorkouts}
            activeProgramName={activeProgram?.name ?? null}
            onOpenSession={() => {
              if (o.activeWorkout?.id && onNavigate) {
                onNavigate(buildFizrukPath("workout", o.activeWorkout.id));
              } else {
                o.setView("log");
              }
            }}
            // Каталог і шаблони мають власні адреси (`FIZRUK_PAGES`), тож
            // це навігація, а не перемикання локального `view`.
            onOpenCatalog={() => onNavigate?.("catalog")}
            // 03-A — "Всі →" now owns its own URL (`/fizruk/history`)
            // instead of flipping `view` to "log" on the same
            // `/fizruk/workouts` path (the dual start-path bug).
            onOpenJournal={() => onNavigate?.("history")}
            // Рядок «Останніх» веде у свій запис, а не в загальний журнал —
            // той самий маршрут, яким уже ходять `WorkoutHistory` і активна
            // сесія (аудит 2026-09-16, WF-7).
            onOpenWorkout={(id) => onNavigate?.(buildFizrukPath("workout", id))}
            onOpenPrograms={() => onNavigate?.("programs")}
            onOpenStrongImport={() => {
              requestStrongImport();
              openHubSettingsSection("privacy");
            }}
            onRequestStart={() => setQuickStartOpen(true)}
            planned={
              programStart && {
                ...programStart,
                estimatedMin:
                  estimateWorkoutMinutes(
                    o.workouts,
                    programStart.exerciseCount,
                  ) ?? undefined,
              }
            }
            totalCount={o.finishedCount}
            onLogPast={() => o.setLogPastOpen(true)}
            onOpenReadiness={() => setReadinessOpen(true)}
            onOpenSchedule={onOpenRoutine}
          />
        ) : null}

        {homeReady ? (
          <QuickStartSheet
            open={quickStartOpen && !o.journalQuery?.isError}
            onClose={() => setQuickStartOpen(false)}
            exercises={o.exercises}
            search={o.search}
            primaryGroupsUk={o.primaryGroupsUk}
            // Шаблони мають власну адресу (`/fizruk/templates`) — це навігація.
            onPickTemplate={() => onNavigate?.("templates")}
            repeat={{
              workouts: repeatable,
              onRepeat: o.repeatWorkout,
              onOpenHistory: () => onNavigate?.("history"),
            }}
            onConfirmExercises={(picks) => {
              setQuickStartOpen(false);
              // Разовий набір — той самий шлях, що й шаблон (перевірка
              // відновлення, конфлікт «одне активне»), лише без id: його
              // не позначають використаним і телеметрія каже `quick_start`.
              o.startWorkoutFromTemplate({
                id: "",
                name: "",
                exerciseIds: picks.map((ex) => ex.id),
                groups: [],
              });
            }}
            programTile={programStart}
          />
        ) : null}

        {homeReady ? (
          <LogPastWorkoutSheet
            open={logPastVisible}
            onClose={() => o.setLogPastOpen(false)}
            onSubmit={(payload) => {
              // Позначка ДО консюмерського шляху: подію емітить закриття
              // форми, і воно прилітає вже після цього виклику.
              markComposeSaved(FIZRUK_PAST_WORKOUT_COMPOSE_KEY);
              o.submitPastWorkout(payload);
            }}
            // Третій режим форми — швидкий запис однієї вправи. Та сама форма,
            // той самий лічильник тертя: закриття після запису — завершена
            // композиція, а не кинута.
            onQuickLog={(payload) => {
              markComposeSaved(FIZRUK_PAST_WORKOUT_COMPOSE_KEY);
              o.setLogPastOpen(false);
              o.submitQuickLog(payload);
            }}
            weightKg={bodyWeightKg}
            // Той самий писач, що й у решті зважувань: `addEntry` сам
            // funnel-ить у `recordBodyWeight`, тож профільний знімок для
            // КБЖВ оновлюється разом із fizruk-журналом (ADR-0080).
            onRecordWeight={(weightKg) => addDailyLogEntry({ weightKg })}
            activities={activities}
            onCreateActivity={addActivity}
          />
        ) : null}

        {o.view === "log" && (
          // §4.4 audit fix — on desktop the outer `max-w-4xl` (896px) let
          // this panel stretch to ~1030px: set-input fields ballooned to
          // ~230px and "+ Підхід" to ~800px, even though a set row is a
          // short vertical stack of numeric fields, not something that
          // benefits from extra width. The exercise catalog right below
          // (`WorkoutCatalogSection`, outside this wrapper) intentionally
          // stays at the outer `max-w-4xl` — it is a browsable list, not a
          // form. Minimal fix per audit §4.4: narrow just this panel, no
          // two-column layout.
          <div>
            <DataState
              query={o.journalQuery}
              skeleton={workoutsLoadingSkeleton}
              error={
                <WorkoutReadError
                  onBack={() =>
                    onNavigate ? onNavigate("workouts") : o.setView("home")
                  }
                />
              }
            >
              {() => (
                <WorkoutJournalSection
                  onBackToHistory={onBackToHistory}
                  activeWorkout={o.activeWorkout}
                  activeDuration={activeDurationClock}
                  focusItemId={focusItemId}
                  onOpenItem={(itemId) => {
                    if (!o.activeWorkout) return;
                    const workoutId = o.activeWorkout.id;
                    const base = buildFizrukPath("workout", workoutId);
                    if (!itemId) {
                      // «Список»: повернення назад, коли попередній запис
                      // історії — список (інакше replace, без дубля).
                      onNavigate?.(base, { back: true });
                    } else if (focusItemId) {
                      // Між сусідніми вправами replace: системне «Назад»
                      // не ходить по всіх відкритих вправах.
                      onNavigate?.(
                        buildFizrukPath("workout", workoutId, itemId),
                        {
                          replace: true,
                        },
                      );
                    } else {
                      onNavigate?.(
                        buildFizrukPath("workout", workoutId, itemId),
                      );
                    }
                  }}
                  onAddExercise={() =>
                    setCatalogWorkoutId(activeWorkoutId ?? null)
                  }
                  onBrowseCatalogForReplace={(itemId) => {
                    if (activeWorkoutId)
                      setReplacement({ workoutId: activeWorkoutId, itemId });
                  }}
                  onOpenExerciseInfo={(exerciseId) => {
                    const ex = o.exercises.find((e) => e.id === exerciseId);
                    if (ex) o.setSelected(ex);
                  }}
                  onOpenExerciseStats={(exerciseId) =>
                    onNavigate?.(buildFizrukPath("exercise", exerciseId))
                  }
                  pendingRetroEnd={o.pendingRetroEnd}
                  onPendingRetroEndChange={o.updatePendingRetroEnd}
                  recBy={o.rec.by}
                  injurySites={o.rec.injurySites}
                  lastByExerciseId={o.lastByExerciseId}
                  setRestTimer={o.setRestTimer}
                  updateWorkout={o.updateWorkout}
                  updateItem={o.updateItem}
                  removeItem={o.removeItemWithUndo}
                  setFinishFlash={o.setFinishFlash}
                  endWorkout={o.endWorkout}
                  summarizeWorkoutForFinish={o.summarizeWorkoutForFinish}
                  deleteWorkout={o.deleteWorkout}
                  onRepeatWorkout={o.repeatWorkout}
                  templateAction={
                    o.activeWorkout?.endedAt ? (
                      <SaveWorkoutAsTemplate
                        key={o.activeWorkout.id}
                        workout={o.activeWorkout}
                        exercises={o.exercises}
                        templates={o.templateApi.templates}
                        addTemplate={o.templateApi.addTemplate}
                        onOpenTemplates={
                          onNavigate && (() => onNavigate("templates"))
                        }
                      />
                    ) : null
                  }
                  onClose={() => onNavigate?.("workouts")}
                />
              )}
            </DataState>
          </div>
        )}

        {o.view === "templates" && (
          <WorkoutTemplatesSection
            exercises={o.exercises}
            search={o.search}
            templates={o.templateApi.templates}
            workouts={o.workouts}
            addTemplate={o.templateApi.addTemplate}
            updateTemplate={o.templateApi.updateTemplate}
            removeTemplate={o.templateApi.removeTemplate}
            restoreTemplate={o.templateApi.restoreTemplate}
            {...(o.journalQuery?.isLoading || firstPull === "loading"
              ? {}
              : { onStartTemplate: o.startWorkoutFromTemplate })}
          />
        )}

        {o.view === "catalog" && (
          <WorkoutCatalogSection
            mode={o.mode}
            q={o.q}
            setQ={o.setQ}
            equipmentFilter={o.equipmentFilter}
            setEquipmentFilter={o.setEquipmentFilter}
            locationFilter={o.locationFilter}
            setLocationFilter={o.setLocationFilter}
            equipmentUk={o.equipmentUk}
            equipmentCounts={o.equipmentCounts}
            grouped={o.grouped}
            open={o.open}
            setOpen={o.setOpen}
            handleExerciseInListClick={o.handleExerciseInListClick}
            setSelected={o.setSelected}
            recoveryConflictsForExercise={o.recoveryConflictsForExercise}
            rec={o.rec}
            musclesUk={o.musclesUk}
          />
        )}

        {/* Каталог у сесії: той самий `WorkoutCatalogSection` (пошук,
            локація, обладнання, групи), лише в аркуші. Раніше він жив
            хвостом сторінки на ~6 екранів під активним тренуванням, а
            щоб додати вправу, треба було прогорнути всі картки (аудит
            09-03, A1). Аркуш не закривається після додавання — за один
            захід зазвичай беруть кілька вправ. */}
        {o.view === "log" && (
          <Sheet
            open={catalogSheetOpen}
            onClose={() => setCatalogWorkoutId(null)}
            title={sessionCopy.addExerciseSheetTitle}
            footer={
              <Button
                variant="solid"
                tone="neutral"

                className="w-full h-11"
                onClick={() => setCatalogWorkoutId(null)}
              >
                {formatAddExerciseDoneLabel(addedTotal, sessionCopy)}
              </Button>
            }
          >
            <WorkoutCatalogSection
              mode="log"
              q={o.q}
              setQ={o.setQ}
              equipmentFilter={o.equipmentFilter}
              setEquipmentFilter={o.setEquipmentFilter}
              locationFilter={o.locationFilter}
              setLocationFilter={o.setLocationFilter}
              equipmentUk={o.equipmentUk}
              equipmentCounts={o.equipmentCounts}
              grouped={o.grouped}
              open={o.open}
              setOpen={o.setOpen}
              handleExerciseInListClick={o.handleExerciseInListClick}
              setSelected={o.setSelected}
              recoveryConflictsForExercise={o.recoveryConflictsForExercise}
              rec={o.rec}
              musclesUk={o.musclesUk}
              addedCountByExerciseId={addedCountByExerciseId}
            />
          </Sheet>
        )}

        {o.view === "log" && (
          <ReplaceCatalogSheet
            itemId={replaceTargetId}
            open={
              replaceTargetId !== null &&
              Boolean(o.activeWorkout) &&
              !o.activeWorkout?.endedAt
            }
            onClose={() => setReplacement(null)}
            onPick={pickReplacement}
            catalog={{
              q: o.q,
              setQ: o.setQ,
              equipmentFilter: o.equipmentFilter,
              setEquipmentFilter: o.setEquipmentFilter,
              locationFilter: o.locationFilter,
              setLocationFilter: o.setLocationFilter,
              equipmentUk: o.equipmentUk,
              equipmentCounts: o.equipmentCounts,
              grouped: o.grouped,
              open: o.open,
              setOpen: o.setOpen,
              setSelected: o.setSelected,
              recoveryConflictsForExercise: o.recoveryConflictsForExercise,
              rec: o.rec,
              musclesUk: o.musclesUk,
            }}
          />
        )}

        <ExerciseDetailSheet
          selected={o.selected}
          onClose={() => o.setSelected(null)}
          mode={o.mode}
          musclesUk={o.musclesUk}
          primaryGroupsUk={o.primaryGroupsUk}
          equipmentUk={o.equipmentUk}
          rec={o.rec}
          recoveryConflictsForExercise={o.recoveryConflictsForExercise}
          activeWorkoutId={o.activeWorkoutId}
          activeWorkout={o.activeWorkout}
          onReplace={replaceTargetId ? pickReplacement : undefined}
          addExerciseToActive={o.addExerciseToActive}
          updateItem={o.updateItem}
          onDeleteRequest={() => o.setDeleteExerciseConfirm(true)}
          toast={o.toast}
          onNavigate={onNavigate}
        />

        <AddExerciseSheet
          open={o.addOpen}
          onClose={() => o.setAddOpen(false)}
          form={o.form}
          setForm={o.setForm}
          primaryGroupsUk={o.primaryGroupsUk}
          musclesUk={o.musclesUk}
          musclesByPrimaryGroup={o.musclesByPrimaryGroup}
          addExercise={o.addExercise}
        />

        {/*
          Аркуш відкриває лише тиха кнопка «Самопочуття» в панелі активного
          тренування (redesign v3.2, позиція 15): на вхід він більше не
          вигулькує. Без оцінки підказка ваги стан не враховує і каже про це
          сама (`WorkoutItemNextSetHint`).
        */}
        <ReadinessSheet
          open={readinessOpen && !!o.activeWorkout && !o.activeWorkout.endedAt}
          onSubmit={(answer) => {
            setReadinessOpen(false);
            const w = o.activeWorkout;
            if (!w) return;
            o.updateWorkout(w.id, {
              wellbeing: { ...(w.wellbeing ?? {}), ...answer },
            });
          }}
          onSkip={() => {
            setReadinessOpen(false);
            const w = o.activeWorkout;
            if (!w) return;
            o.updateWorkout(w.id, {
              wellbeing: {
                ...(w.wellbeing ?? {}),
                sleep: null,
                soreness: null,
              },
            });
          }}
        />

        <WorkoutFinishSheets
          finishFlash={o.finishFlash}
          setFinishFlash={o.setFinishFlash}
          workoutWellbeing={
            o.workouts.find(
              (workout) => workout.id === o.finishFlash?.workoutId,
            )?.wellbeing
          }
          updateWorkout={o.updateWorkout}
          onDone={activeOnly ? () => onNavigate?.("workouts") : undefined}
          docked={activeOnly}
        />
      </div>

      {o.longSessionDialog}
      <WorkoutsConfirmDialogs
        deleteExerciseConfirm={o.deleteExerciseConfirm}
        onDeleteExerciseConfirm={o.handleDeleteExerciseConfirm}
        onDeleteExerciseCancel={() => o.setDeleteExerciseConfirm(false)}
        riskyStartOpen={!!o.riskyStartConfirm}
        onRiskyStartConfirm={o.handleRiskyStartConfirm}
        onRiskyStartCancel={() => o.setRiskyStartConfirm(null)}
        activeWorkoutConflictOpen={o.activeWorkoutConflictOpen}
        onFinishActiveAndContinue={o.finishActiveAndContinue}
        onDiscardActiveAndContinue={o.discardActiveAndContinue}
        onCancelActiveConflict={o.cancelPendingWorkoutStart}
      />
    </PullToRefresh>
  );
}
