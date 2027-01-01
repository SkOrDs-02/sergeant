import {
  LARGE_TEXT_SCALE,
  useRootFontScale,
} from "@shared/hooks/useRootFontScale";
import { AtlasSideContext } from "./lib/atlasSide";
/**
 * Last validated: 2026-06-05
 * Status: Active
 */
import { ModuleAccentContext } from "@shared/components/layout/ModuleAccentProvider";
import {
  isApplyingInjuries,
  subscribeInjuryPull,
} from "../../core/syncEngine/injuryPullState";
import { useToast } from "@shared/hooks/useToast";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  ModuleShell,
  StorageErrorBanner,
  SwipePages,
} from "@shared/components/layout";
import { ModuleBottomNav } from "@shared/components/ui/ModuleBottomNav";
import { CornerAction } from "@shared/components/ui/CornerAction";
import { Modal } from "@shared/components/ui/Modal";
import { ConfirmDialog } from "@shared/components/ui/ConfirmDialog";
import { Button } from "@shared/components/ui/Button";
import { findActiveWorkout } from "./lib/findActiveWorkout";
import { useActiveFizrukWorkout } from "@shared/hooks/useActiveFizrukWorkout";
import { messages } from "@shared/i18n/uk";
import { useModuleFirstRun } from "../../core/onboarding/useModuleFirstRun";
import { useResolveActiveWorkout } from "./hooks/useResolveActiveWorkout";
import { useFizrukRoute } from "./hooks/useFizrukRoute";
import { usePwaAction } from "@shared/hooks/usePwaAction";
import { useExerciseCatalog } from "./hooks/useExerciseCatalog";
import { useFizrukProgramStart } from "./hooks/useFizrukProgramStart";
import { useRecovery } from "./hooks/useRecovery";
import { useInjuries } from "./hooks/useInjuries";
import { PAIN_START_COPY } from "./lib/painStartCopy";
import { useFizrukDualWriteBoot } from "./hooks/useFizrukDualWriteBoot";
import { useFizrukSqliteReadBoot } from "./hooks/useFizrukSqliteReadBoot";
import { useFizrukWorkoutReminder } from "./hooks/useFizrukWorkoutReminder";
import { useFirstCloudPullPhase } from "@shared/hooks/useFirstCloudPullPhase";
import { useMonthlyPlan } from "./hooks/useMonthlyPlan";
import { useTrainingProgram } from "./hooks/useTrainingProgram";
import {
  FIZRUK_WORKOUTS_STORAGE_ERROR,
  useWorkouts,
} from "./hooks/useWorkouts";
import { useFizrukQuickStatsWriter } from "./hooks/useFizrukQuickStatsWriter";
import {
  FIZRUK_NAV,
  fizrukNavActiveId,
  SWIPE_PAGE_IDS,
} from "./shell/fizrukNav";
import { FizrukHeader } from "./shell/FizrukHeader";
import { FizrukRouter } from "./shell/FizrukRouter";
import { type FizrukPage } from "./shell/fizrukRoute";
import { buildFizrukPath } from "./lib/fizrukRouter";
import { RestTimerProvider } from "./context/RestTimerProvider";
import { RestTimerOverlayConnected } from "./components/workouts/RestTimerOverlayConnected";

interface FizrukAppProps {
  onGoToHub?: () => void;
  onOpenSettings?: () => void;
  onOpenModule?: (moduleId: string, opts?: { hash?: string }) => void;
  pwaAction?: string | null;
  onPwaActionConsumed?: () => void;
}

/**
 * Провайдер таймера відпочинку стоїть ЗОВНІ тіла: шлях конфлікту старту
 * (`useResolveActiveWorkout`) скидає таймер старої сесії, а читати контекст
 * із компонента, що сам його створює, не можна.
 */
export default function FizrukApp(props: FizrukAppProps = {}) {
  return (
    <RestTimerProvider>
      <FizrukAppBody {...props} />
    </RestTimerProvider>
  );
}

function FizrukAppBody({
  onGoToHub,
  onOpenSettings,
  onOpenModule,
  pwaAction,
  onPwaActionConsumed,
}: FizrukAppProps = {}) {
  const [side, setSide] = useState<"front" | "back">("front");
  const {
    page,
    segments,
    navigate,
    evidenceDate,
    reminderTemplateId,
    clearWorkoutReminder,
  } = useFizrukRoute("dashboard");
  const exerciseId =
    page === "exercise" && segments[0] ? segments[0] : undefined;
  const workoutId = page === "workout" && segments[0] ? segments[0] : undefined;
  // `workout/<id>/<itemId>` — вправа, відкрита на весь екран усередині сесії
  // (спека `fizruk-active-session.md`, рішення 2).
  const workoutItemId =
    page === "workout" && segments[1] ? segments[1] : undefined;
  // Сесійний режим (спека `fizruk-active-session.md`, рішення 1): активне
  // тренування — єдиний екран модуля, що є СЕСІЄЮ, а не сторінкою. Шапка
  // модуля, таби й нижня навігація тут не потрібні й шкідливі: випадковий
  // тап по табу викидає із сесії посеред підходу, а разом вони зʼїдають
  // ~212 px із 844. Свідомо ВІДМІННО від V-7 (аудит 08-07), яка повернула
  // нав на Атлас і Вправу: ті — рівноправні сторінки, ця — модальний крок.
  // Вихід із сесії — «Згорнути» у власній верхній смузі; FAB «Продовжити»
  // на решті сторінок уже є, тож сесія не губиться.
  const sessionMode = page === "workout";
  // Спека `fizruk-hero-recovery-bars.md` рішення 4: `atlas/<id>` — атласна
  // зона (або зона травми) hero-рядок просить підсвітити.
  const atlasMuscleId =
    page === "atlas" && segments[0] ? segments[0] : undefined;

  // Stage 4 PR #028 follow-up: install the dual-write context once the
  // user is known and the flag is on. Without this the `triggerFizrukDualWrite`
  // calls in the hooks below would early-out at the
  // `isFizrukDualWriteRegistered()` check, leaving SQLite empty.
  useFizrukDualWriteBoot();
  // Stage 4 PR #029: boot the SQLite read path. When
  // `feature.fizruk.sqlite_v2.read_sqlite` is on, hooks below overlay
  // their state from the local fizruk_* tables instead of LS.
  useFizrukSqliteReadBoot();

  const monthlyPlan = useMonthlyPlan();
  const {
    workouts,
    loaded: journalLoaded,
    readFailed,
    createWorkout,
    addItem,
    endWorkout,
    deleteWorkout,
  } = useWorkouts();
  const firstPull = useFirstCloudPullPhase();
  const programPending = journalLoaded === false || firstPull === "loading";
  const { info } = useToast();
  const handledReminder = useRef<string | null>(null);
  useEffect(() => {
    if (!reminderTemplateId) {
      handledReminder.current = null;
      return;
    }
    if (programPending || handledReminder.current === reminderTemplateId)
      return;
    handledReminder.current = reminderTemplateId;
    clearWorkoutReminder?.();
    if (monthlyPlan.todayTemplateId !== reminderTemplateId)
      info(
        "План на сьогодні змінився. Перевір, яке тренування заплановано зараз.",
      );
  }, [
    programPending,
    reminderTemplateId,
    monthlyPlan.todayTemplateId,
    info,
    clearWorkoutReminder,
  ]);
  // Журнал веде курсор програми (П-10): сьогоднішня сесія — слот після
  // останнього повноцінного тренування програми, а не день тижня.
  const {
    activeProgramId,
    activeProgram,
    todaySession,
    restSession,
    programWeek,
    activateProgram,
    deactivateProgram,
  } = useTrainingProgram(workouts);
  const { exercises } = useExerciseCatalog();
  // Keep the Hub fizruk bento card's quick-stats snapshot in sync with real
  // workouts, not just the onboarding demo seed.
  useFizrukQuickStatsWriter(workouts);

  useFizrukWorkoutReminder({
    enabled: !!monthlyPlan.todayTemplateId,
    templateId: monthlyPlan.todayTemplateId,
    reminderEnabled: monthlyPlan.reminderEnabled,
    reminderHour: monthlyPlan.reminderHour,
    reminderMinute: monthlyPlan.reminderMinute,
  });

  const injuriesPending = useSyncExternalStore(
    subscribeInjuryPull,
    isApplyingInjuries,
    isApplyingInjuries,
  );
  const conflictCopy = messages.fizruk.activeWorkoutConflict;
  const [pendingProgramStart, setPendingProgramStart] = useState<{
    id: string;
    start: () => void;
  } | null>(null);
  // Старт програми проходить ту саму перевірку відновлення й травми, що й
  // старт шаблону (ADR-0083; аудит 2026-11-17, §3.4).
  const rec = useRecovery();
  const { all: injuryMarks } = useInjuries();
  const [pendingRiskyProgramStart, setPendingRiskyProgramStart] = useState<
    (() => void) | null
  >(null);
  const handleStartProgramWorkout = useFizrukProgramStart({
    workouts,
    createWorkout,
    addItem,
    exercises,
    navigate,
    onConflict: (start, id) => setPendingProgramStart({ id, start }),
    recoveryBy: rec.by,
    injurySites: rec.injurySites,
    injuryMarks,
    onRecoveryConflict: (start) => setPendingRiskyProgramStart(() => start),
  });

  // Активне тренування (указівник сесії), а не перше незавершене в списку:
  // інакше «Завершити» могло закрити не те. Без указівника (стерся) беремо
  // перше незавершене, як і детектор конфлікту.
  const pointer = useActiveFizrukWorkout();
  const activeWorkoutId = findActiveWorkout(workouts, pointer)?.id ?? pointer;
  const { resolve: resolveStaleWorkout, longSessionDialog } =
    useResolveActiveWorkout({ endWorkout, deleteWorkout, workouts });
  // Після синхронізації порядок сесій і вказівник можуть змінитися.
  const current =
    pendingProgramStart &&
    workouts.find((w) => w.id === pendingProgramStart.id && !w.endedAt);
  if (pendingProgramStart && !current) setPendingProgramStart(null);
  const resolveProgramStartConflict = (resolution: "finish" | "discard") => {
    const pending = pendingProgramStart;
    if (!current || !pending) return;
    setPendingProgramStart(null);
    resolveStaleWorkout(current, resolution, pending.start);
  };

  // `start_workout` (PWA-ярлик, чекліст, `N` на клавіатурі) і кнопка
  // «Почати тренування» на порожньому Огляді відкривають аркуш вибору
  // способу, а не лише ведуть на сторінку: стан аркуша живе у `Workouts`,
  // тож сюди йде лічильник-запит, а не boolean — повторний запит має
  // відкрити аркуш і після того, як його закрили. Порожньої сесії в один
  // тап немає ніде (канон §3, рішення власника 2026-09-16 і 2026-11-29).
  const [quickStartRequest, setQuickStartRequest] = useState(0);
  const [pastRequest, setPastRequest] = useState(false);
  const openStartSheet = () => {
    navigate("workouts");
    setQuickStartRequest((n) => n + 1);
  };
  const handleQuickStartHandled = useCallback(() => {
    setQuickStartRequest(0);
    setPastRequest(false);
  }, []);
  usePwaAction(pwaAction, onPwaActionConsumed, {
    start_workout: openStartSheet,
    log_past_workout: () => {
      navigate("workouts");
      setPastRequest(true);
    },
  });

  // First-run flag bookkeeping. Fizruk's Dashboard already surfaces an
  // empty-state hero with «Програми» / «Створити шаблон» CTAs and a
  // KpiRow that promotes «Запланувати тренування» when the user has no
  // workouts yet — there is no separate weekly-target field that we
  // could route to. So the per-module first-run treatment here is to
  // simply mark the flag seen on first mount, retiring the old
  // `<ModuleFirstRunGoalSheet />` prompt without replacing it. See
  // `core/onboarding/useModuleFirstRun.ts` for the broader rework.
  const fizrukFirstRun = useModuleFirstRun("fizruk");
  useEffect(() => {
    if (fizrukFirstRun.firstRun) fizrukFirstRun.markSeen();
  }, [fizrukFirstRun]);

  // Fizruk chrome audit V-7: Атлас і Вправа used to hide the bottom nav
  // entirely, leaving those two routes as chrome dead-ends reachable only
  // via the contextual «←» back arrow (see `FizrukHeader`). They're full
  // peer screens like every other Fizruk page, not modal steps, so the
  // module nav — and with it lateral navigation to any other section —
  // now stays present everywhere. `fizrukNavActiveId` resolves which tab
  // should read as active on routes that don't own one of their own
  // (Атлас → «Моє тіло», Вправа → «Тренування», …).
  const handleFabClick = () => {
    if (activeWorkoutId) navigate(buildFizrukPath("workout", activeWorkoutId));
  };
  // FAB лише в режимі «Продовжити» (рішення власника 2026-08-08): стан
  // «Почати» дублював таб «Тренування» в нижній навігації та hero-картку
  // Дашборда, тож прибраний. Коли є активна сесія — один тап з будь-якої
  // сторінки модуля веде прямо в її лог (canonical selector, той самий,
  // що й Dashboard hero-картка). Лише на Огляді (redesign v3.2, позиція
  // 15): на інших вкладках кнопка дублювала «Відкрити» в панелі
  // тренування й накривала контент. При великому шрифті кнопка на всю ширину
  // закривала рядки, тож там дія стоїть у потоці сторінки (`Dashboard`).
  const showFab =
    useRootFontScale() < LARGE_TEXT_SCALE &&
    Boolean(activeWorkoutId) &&
    page === "dashboard";

  // Contextual back-button targets for the three sub-pages that show
  // a `← <label>` arrow instead of the module's "back to hub" arrow.
  // The header's `backLabelFor()` mirrors these destinations so what
  // the label promises matches where the user actually lands. Until
  // round-12 the header always navigated to "dashboard" no matter
  // what label it advertised — that's the disconnect the user
  // flagged on the Measurements screen ("← Прогрес і заміри" but
  // landing on Огляд).
  const contextualBackTarget: FizrukPage = (() => {
    switch (page) {
      case "atlas":
        return "body";
      case "exercise":
        return "workouts";
      case "workout":
        return "workouts";
      case "catalog":
      case "templates":
        return "workouts";
      case "measurements":
        return "progress";
      default:
        return "dashboard";
    }
  })();

  return (
    <ModuleAccentContext.Provider value={null}>
      <>
        {/* Module-level rest-timer overlay — rendered above the router so it
          survives navigation between Огляд / Атлас / Тренування while a
          rest countdown is active (audit-06 F3). */}
        <RestTimerOverlayConnected hidden={sessionMode} />

        <ModuleShell
          header={
            sessionMode ? undefined : (
              <FizrukHeader
                page={page}
                activeProgram={activeProgram}
                onGoToHub={onGoToHub}
                onOpenSettings={onOpenSettings}
                onContextualBack={() =>
                  navigate(contextualBackTarget, { back: true })
                }
              />
            )
          }
          banner={
            <StorageErrorBanner eventName={FIZRUK_WORKOUTS_STORAGE_ERROR} />
          }
          nav={
            sessionMode ? undefined : (
              <ModuleBottomNav
                module="fizruk"
                items={FIZRUK_NAV}
                activeId={fizrukNavActiveId(page)}
                onChange={(id) => navigate(id)}
                ariaLabel={messages.nav.fizrukSections}
              />
            )
          }
        >
          {/* Свайп між чотирма вкладками нижньої навігації. `activeId={page}`
            навмисно передає сиру сторінку, а не `fizrukNavActiveId(page)`:
            на детальних екранах («Вправа», «Тренування», «Атлас», «Заміри»)
            її нема в `SWIPE_PAGE_IDS`, і `SwipePages` вимикає жест сам —
            свайпати «наступну вкладку» з відкритої вправи безглуздо. */}
          <SwipePages
            ids={SWIPE_PAGE_IDS}
            activeId={page}
            onChange={(next) => navigate(next)}
          >
            <AtlasSideContext.Provider value={{ side, setSide }}>
              <FizrukRouter
                evidenceDate={evidenceDate}
                page={page}
                exerciseId={exerciseId}
                workoutId={workoutId}
                workoutItemId={workoutItemId}
                atlasMuscleId={atlasMuscleId}
                activeProgramId={activeProgramId}
                activeProgram={activeProgram}
                readFailed={readFailed}
                journalPending={programPending && !readFailed}
                activateProgram={activateProgram}
                deactivateProgram={deactivateProgram}
                todaySession={programPending ? null : todaySession}
                restSession={programPending ? null : restSession}
                programWeek={programPending ? null : programWeek}
                pastRequest={pastRequest}
                quickStartRequest={quickStartRequest}
                onQuickStartHandled={handleQuickStartHandled}
                onNavigate={(target, options) =>
                  options ? navigate(target, options) : navigate(target)
                }
                onStartProgramWorkout={(session, program, slot) =>
                  handleStartProgramWorkout(
                    session,
                    {
                      programId: program.id,
                      slot,
                    },
                    program.id === activeProgramId && programWeek?.lighter,
                  )
                }
                onRequestStart={openStartSheet}
                onOpenModule={onOpenModule}
              />
            </AtlasSideContext.Provider>
          </SwipePages>
          <ConfirmDialog
            open={pendingRiskyProgramStart !== null}
            title={PAIN_START_COPY.title}
            description={PAIN_START_COPY.description}
            confirmLabel={PAIN_START_COPY.confirmLabel}
            cancelLabel={PAIN_START_COPY.cancelLabel}
            danger={false}
            onConfirm={() => {
              const proceed = pendingRiskyProgramStart;
              setPendingRiskyProgramStart(null);
              proceed?.();
            }}
            onCancel={() => setPendingRiskyProgramStart(null)}
          />
          <Modal
            open={pendingProgramStart !== null}
            onClose={() => setPendingProgramStart(null)}
            title={conflictCopy.title}
            description={conflictCopy.description}
            size="sm"
            footer={
              <div className="flex flex-col gap-2">
                <Button
                  variant="solid"
                  tone="neutral"

                  className="w-full h-12"
                  disabled={injuriesPending}
                  onClick={() => resolveProgramStartConflict("finish")}
                >
                  {conflictCopy.finish}
                </Button>
                <Button
                  variant="solid"
                  tone="danger"
                  className="w-full h-12"
                  disabled={injuriesPending}
                  onClick={() => resolveProgramStartConflict("discard")}
                >
                  {conflictCopy.discard}
                </Button>
                <Button
                  variant="outline"
                  className="w-full h-12"
                  onClick={() => setPendingProgramStart(null)}
                >
                  {messages.actions.cancel}
                </Button>
              </div>
            }
          />
          {longSessionDialog}
          {showFab && (
            <CornerAction
              label={messages.fizruk.resumeWorkoutFab}
              onClick={handleFabClick}
            />
          )}
        </ModuleShell>
      </>
    </ModuleAccentContext.Provider>
  );
}
