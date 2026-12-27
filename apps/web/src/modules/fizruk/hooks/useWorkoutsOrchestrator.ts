import { useCallback, useMemo, useState } from "react";
import { safeReadStringLS } from "@shared/lib/storage/storage";
import { requestCloudPull } from "@shared/lib/modules/cloudPullRequest";
import type { DataStateQueryLike } from "@shared/components/ui/DataState";
import { useToast } from "@shared/hooks/useToast";
import { showUndoToast } from "@shared/lib/ui/undoToast";
import { useExerciseCatalog } from "./useExerciseCatalog";
import { useRecovery } from "./useRecovery";
import { useInjuries } from "./useInjuries";
import {
  useWorkoutTemplates,
  type WorkoutTemplate,
} from "./useWorkoutTemplates";
import { useWorkouts } from "./useWorkouts";
import {
  hasFizrukReadBootSettled,
  isFizrukReadBootInFlight,
} from "./useFizrukSqliteReadBoot";
import { getFizrukWriteOwner } from "../lib/sqliteWriter/index";
import { restoreRemovedItem } from "../lib/sessionItemOps";
import {
  useActiveWorkoutIdPersistence,
  useStaleActiveWorkoutCleanup,
} from "./useWorkoutsLifecycle";
import { useRestTimer } from "../context/RestTimerContext";
import { recoveryConflictsForExercise } from "@sergeant/fizruk-domain";
import { exerciseItemSeed } from "../lib/exerciseItemSeed";
import { currentExerciseMeasurePrefs } from "../lib/exerciseMeasurePrefsCache";
import { itemUsesSetRows } from "@sergeant/fizruk-domain/domain";
import type {
  ExerciseLocation,
  RawExerciseDef,
} from "@sergeant/fizruk-domain/data";
import {
  ACTIVITY_INTENSITY_MULTIPLIERS,
  ACTIVITY_MUSCLE_ZONE_MUSCLES,
  equipmentForLocation,
  matchesExerciseLocation,
} from "@sergeant/fizruk-domain/data";
import type { Workout } from "@sergeant/fizruk-domain";
import {
  ACTIVE_WORKOUT_KEY,
  summarizeWorkoutForFinish,
} from "@sergeant/fizruk-domain";
import type { FinishFlashState, WorkoutsView } from "../pages/Workouts.types";
import {
  buildGroupedExercises,
  collectLastByExerciseId,
} from "../pages/Workouts.helpers";
import {
  peekPendingRetroEnd,
  setPendingRetroEnd,
} from "../lib/pendingRetroEnd";
import type { AddExerciseForm } from "../components/workouts/AddExerciseSheet";
import type { LogPastWorkoutActivity } from "../components/workouts/LogPastWorkoutSheet";
import { findActiveWorkout } from "../lib/findActiveWorkout";
import { buildTemplateWorkout } from "../lib/buildTemplateWorkout";
import { useResolveActiveWorkout } from "./useResolveActiveWorkout";
import { useQuickLog } from "./useQuickLog";
import { trackFizrukWorkoutStarted } from "../lib/workoutTelemetry";

interface UseWorkoutsOrchestratorOptions {
  requestedWorkoutId?: string | undefined;
  initialView?: WorkoutsView | undefined;
  onWorkoutStarted?: ((workoutId: string) => void) | undefined;
}

export function useWorkoutsOrchestrator(
  options: UseWorkoutsOrchestratorOptions = {},
) {
  const toast = useToast();
  const {
    exercises,
    search,
    primaryGroupsUk,
    equipmentUk,
    musclesUk,
    musclesByPrimaryGroup,
    addExercise,
    removeExercise,
  } = useExerciseCatalog();
  const {
    workouts,
    loaded: workoutsLoaded,
    createWorkout,
    createWorkoutWithTimes,
    updateWorkout,
    deleteWorkout,
    restoreWorkout,
    endWorkout,
    addItem,
    updateItem,
    removeItem,
  } = useWorkouts();

  const removeItemWithUndo = useCallback(
    (workoutId: string, itemId: string) => {
      const w = workouts.find((x) => x.id === workoutId);
      if (!w) {
        removeItem(workoutId, itemId);
        return;
      }
      const snapshot = {
        items: w.items || [],
        groups: w.groups || [],
      };
      const owner = getFizrukWriteOwner();
      const restore = (current: Workout) =>
        owner === getFizrukWriteOwner() && current.endedAt === w.endedAt
          ? restoreRemovedItem(snapshot, current, itemId)
          : null;
      removeItem(workoutId, itemId);
      showUndoToast(toast, {
        msg: "Вправу видалено з тренування",
        onUndo: () =>
          updateWorkout(
            workoutId,
            Object.assign(restore, { restoreItemOwner: owner }),
          ),
      });
    },
    [workouts, removeItem, updateWorkout, toast],
  );

  const templateApi = useWorkoutTemplates();
  const [q, setQ] = useState("");
  const [equipmentFilter, setEquipmentFilter] = useState<string[]>([]);
  // «Зал» — не поточне місце людини, а найширший кошик: після того як
  // портативне залізо перестало бути прив'язаним до дому, там доступний
  // увесь каталог. Тому дефолт нічого не ховає, а стану «будь-де» немає.
  const [locationFilter, setLocationFilter] = useState<ExerciseLocation>("gym");
  const [selected, setSelected] = useState<RawExerciseDef | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>(() => ({}));
  const [addOpen, setAddOpen] = useState(false);
  /** Форма «Внести проведене заняття» — див. `submitPastWorkout` нижче. */
  const [logPastOpen, setLogPastOpen] = useState(false);
  /** Сабміт «Швидкого запису» — окремий хук, див. `useQuickLog`. */
  const quickLog = useQuickLog({ restoreWorkout, toast });
  // Pulled out of `options` so the start callbacks can depend on the function
  // itself rather than on the whole options object, which is a fresh literal
  // on every render of the host page.
  const { onWorkoutStarted } = options;
  const [view, setView] = useState<WorkoutsView>(options.initialView ?? "home");
  const mode = view === "templates" || view === "home" ? "catalog" : view;
  const { restTimer, setRestTimer } = useRestTimer();
  const [activeWorkoutId, setActiveWorkoutId] = useState(
    () => options.requestedWorkoutId ?? safeReadStringLS(ACTIVE_WORKOUT_KEY),
  );
  // Виклик стоїть ПІСЛЯ `activeWorkoutId` навмисно: поточна сесія
  // виключається з історії відновлення (див. `UseRecoveryOptions`).
  const rec = useRecovery({ excludeWorkoutId: activeWorkoutId });
  // Травма — жорстке застереження (ADR-0083): без `injurySites` домен
  // вважав, що позначок немає, і шаблон стартував без підтвердження, а
  // каталог у сесії не казав про біль (аудит 2026-11-17, §3.4).
  const conflictsOf = useCallback(
    (ex: RawExerciseDef) =>
      recoveryConflictsForExercise(ex, rec.by, rec.injurySites),
    [rec.by, rec.injurySites],
  );
  // Усі позначки, включно зі знятими: зняття вмикає мʼякий режим підказки
  // наступного підходу (E-5, ADR-0083).
  const { all: injuryMarks } = useInjuries();
  const [finishFlash, setFinishFlash] = useState<FinishFlashState | null>(null);
  const [deleteExerciseConfirm, setDeleteExerciseConfirm] = useState(false);
  const [riskyStartConfirm, setRiskyStartConfirm] = useState<
    WorkoutTemplate | { repeat: Workout } | null
  >(null);
  const [pendingWorkoutStart, setPendingWorkoutStart] = useState<
    (() => void) | null
  >(null);
  /**
   * Кінець ретро-сесії, яку ще заповнюють. Читаємо сховище рівно раз — при
   * монтуванні, — і далі оновлюємо явно у `submitPastWorkout`. Ефект тут був
   * би зайвим: перехід на `workout/<id>` монтує цей хук наново, тож ліниве
   * `useState` покриває і цей випадок. Значення потрібне лише для показу
   * тривалості; щойно `endedAt` записано, воно перестає впливати на будь-що.
   */
  const [pendingRetroEnd, setPendingRetroEndValue] = useState<string | null>(
    () => {
      const id =
        options.requestedWorkoutId ?? safeReadStringLS(ACTIVE_WORKOUT_KEY);
      return id ? peekPendingRetroEnd(id) : null;
    },
  );
  const [form, setForm] = useState<AddExerciseForm>(() => ({
    nameUk: "",
    primaryGroup: "chest",
    musclesPrimary: [],
    musclesSecondary: [],
    equipment: ["bodyweight"],
    description: "",
  }));

  const list = useMemo(() => search(q), [search, q]);
  const activeWorkout: Workout | null =
    workouts.find((w) => w.id === activeWorkoutId) || null;

  // The route owns which workout is focused, so a `workout/<id>` change has
  // to win over the pointer this hook already holds. Adjusting during render
  // (rather than in an effect) keeps the first paint on the new id instead of
  // flashing the previous one.
  const [syncedRequestedId, setSyncedRequestedId] = useState(
    options.requestedWorkoutId,
  );
  if (
    options.requestedWorkoutId &&
    options.requestedWorkoutId !== syncedRequestedId
  ) {
    setSyncedRequestedId(options.requestedWorkoutId);
    setActiveWorkoutId(options.requestedWorkoutId);
  }

  // Лише межі, без `now`: тік годинника живе в `ActiveDurationClock`
  // (листовий компонент), тож корінь оркестратора не перемальовується щосекунди.
  // Показуємо введену тривалість, а не лічильник від учорашнього вечора:
  // інакше над щойно внесеною сесією цокало б «30:12:05».
  const activeDurationStartedAt = activeWorkout?.startedAt ?? null;
  const activeDurationEndedAt = activeWorkout?.endedAt ?? pendingRetroEnd;

  /**
   * Правка відкладеного кінця з `WorkoutTimeEditor`. Пишемо в обидва місця
   * одразу: сховище переживає перехід маршруту й перезавантаження, стан —
   * тримає шапку («· 50:00») узгодженою з полем без перемонтування.
   */
  const updatePendingRetroEnd = useCallback(
    (iso: string) => {
      if (!activeWorkoutId) return;
      setPendingRetroEnd(activeWorkoutId, iso);
      setPendingRetroEndValue(iso);
    },
    [activeWorkoutId],
  );

  const conflictingWorkout = useMemo(
    () => findActiveWorkout(workouts, activeWorkoutId),
    [workouts, activeWorkoutId],
  );

  const requestWorkoutStart = useCallback(
    (start: () => void) => {
      if (!conflictingWorkout) {
        start();
        return;
      }
      setPendingWorkoutStart(() => start);
    },
    [conflictingWorkout],
  );

  // Спільний шлях (`useResolveActiveWorkout`): «Завершити» проходить перевірку
  // задовгої сесії, «Викинути» дає undo-тост.
  const { resolve: resolveStaleWorkout, longSessionDialog } =
    useResolveActiveWorkout({ endWorkout, deleteWorkout, workouts });
  const continuePendingWorkoutStart = useCallback(
    (resolution: "finish" | "discard") => {
      const start = pendingWorkoutStart;
      if (!start || !conflictingWorkout) return;
      setPendingWorkoutStart(null);
      resolveStaleWorkout(conflictingWorkout, resolution, () => {
        setActiveWorkoutId(null);
        start();
      });
    },
    [conflictingWorkout, pendingWorkoutStart, resolveStaleWorkout],
  );

  useActiveWorkoutIdPersistence(activeWorkoutId);
  useStaleActiveWorkoutCleanup(
    workoutsLoaded,
    workouts,
    activeWorkoutId,
    setActiveWorkoutId,
    { routeOwnsWorkoutId: Boolean(options.requestedWorkoutId) },
  );

  const addExerciseToActive = useCallback(
    (ex: RawExerciseDef) => {
      if (!activeWorkoutId) return;
      addItem(activeWorkoutId, {
        exerciseId: ex.id,
        nameUk: ex?.name?.uk || ex?.name?.en || ex.id,
        primaryGroup: ex.primaryGroup,
        musclesPrimary: ex?.muscles?.primary || [],
        musclesSecondary: ex?.muscles?.secondary || [],
        ...exerciseItemSeed(ex, currentExerciseMeasurePrefs()),
      });
    },
    [activeWorkoutId, addItem],
  );

  const handleExerciseInListClick = useCallback(
    (ex: RawExerciseDef) => {
      if (mode !== "log") {
        setSelected(ex);
        return;
      }
      if (!activeWorkoutId) {
        toast.warning("Спочатку натисни «Почати тренування».");
        return;
      }
      if (activeWorkout?.endedAt) {
        toast.warning(
          "Це тренування вже завершено. Обери чернетку в «Останні тренування» або створи нове.",
        );
        return;
      }
      if (conflictsOf(ex).injury.blocked) {
        toast.warning(
          "Ти позначив біль у цій групі. Вправу додав, але навантажувати не раджу.",
        );
      }
      addExerciseToActive(ex);
    },
    [
      mode,
      activeWorkoutId,
      activeWorkout?.endedAt,
      addExerciseToActive,
      conflictsOf,
      toast,
    ],
  );

  const executeTemplateStart = useCallback(
    (tpl: WorkoutTemplate) => {
      const picks: RawExerciseDef[] = (tpl?.exerciseIds || [])
        .map((id: string) => exercises.find((e) => e.id === id))
        .filter((e): e is RawExerciseDef => Boolean(e));
      // Одним записом (вправи + групи), як `submitPastWorkout`: серія
      // create/addItem/updateWorkout губила суперсети шаблону.
      // План з історії сіється лише в збережений шаблон; разовий набір з
      // аркуша «Підібрати вправи» (без id) стартує порожнім.
      const w = buildTemplateWorkout(
        tpl,
        picks,
        tpl?.id ? { workouts, injuryMarks } : undefined,
      );
      restoreWorkout(w);
      if (tpl?.id) templateApi.markTemplateUsed(tpl.id);
      setActiveWorkoutId(w.id);
      // Без id — разовий набір з аркуша «Почати тренування», не шаблон.
      trackFizrukWorkoutStarted(w.id, tpl?.id ? "template" : "quick_start");
      if (onWorkoutStarted) onWorkoutStarted(w.id);
      else setView("log");
    },
    [
      exercises,
      restoreWorkout,
      templateApi,
      onWorkoutStarted,
      workouts,
      injuryMarks,
    ],
  );

  const startWorkoutFromTemplate = useCallback(
    (tpl: WorkoutTemplate) => {
      const picks: RawExerciseDef[] = (tpl?.exerciseIds || [])
        .map((id: string) => exercises.find((e) => e.id === id))
        .filter((e): e is RawExerciseDef => Boolean(e));
      if (!picks.length) {
        toast.warning("У шаблоні немає вправ з каталогу. Додай їх у шаблон.");
        return;
      }
      // Втома старту не зупиняє (рішення власника 2026-12-24), лише біль.
      const risky = picks.some((ex) => conflictsOf(ex).injury.blocked);
      if (risky) {
        setRiskyStartConfirm(tpl);
        return;
      }
      requestWorkoutStart(() => executeTemplateStart(tpl));
    },
    [exercises, conflictsOf, executeTemplateStart, requestWorkoutStart, toast],
  );

  const lastByExerciseId = useMemo(
    () => collectLastByExerciseId(workouts, activeWorkoutId, injuryMarks),
    [workouts, activeWorkoutId, injuryMarks],
  );

  const grouped = useMemo(
    () =>
      buildGroupedExercises(
        list,
        equipmentFilter,
        primaryGroupsUk,
        locationFilter,
      ),
    [list, equipmentFilter, primaryGroupsUk, locationFilter],
  );

  /**
   * Скільки вправ дає кожен вид обладнання САМ ПО СОБІ в поточній локації.
   * Незалежно від інших вибраних: фільтр обладнання працює як OR, тож
   * кумулятивне число («стане, якщо додати») стрибало б від чужого вибору
   * і читалось як помилка.
   */
  const equipmentCounts = useMemo(() => {
    const inLocation = list.filter((ex) =>
      matchesExerciseLocation(ex, locationFilter),
    );
    const out: Record<string, number> = {};
    for (const eq of equipmentForLocation(locationFilter)) {
      out[eq] = inLocation.filter((ex) =>
        (ex.equipment ?? []).includes(eq),
      ).length;
    }
    return out;
  }, [list, locationFilter]);

  const finishedCount = useMemo(
    () => (workouts || []).filter((w) => w.endedAt).length,
    [workouts],
  );

  const recentWorkouts = useMemo(
    () =>
      // Поточна сесія вже стоїть карткою над списком.
      (workouts || [])
        .filter((w) => w.id !== activeWorkoutId)
        .sort(
          (a, b) =>
            new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime(),
        )
        .slice(0, 3),
    [workouts, activeWorkoutId],
  );

  const handlePullRefresh = useCallback(() => requestCloudPull(2500), []);

  // Кеш уже може мати refreshedAt, поки початкове читання ще не
  // сповістило журнал. Не показуємо «не знайдено» для такого посилання.
  const journalFailed = !workoutsLoaded && hasFizrukReadBootSettled();
  const journalLoading =
    !workoutsLoaded ||
    (!!options.requestedWorkoutId &&
      !activeWorkout &&
      isFizrukReadBootInFlight());
  const journalQuery: DataStateQueryLike<readonly Workout[]> = {
    data: journalLoading ? undefined : workouts,
    isLoading: journalLoading && !journalFailed,
    isError: journalFailed,
  };

  /**
   * «Внести проведене заняття» — тренування заднім числом.
   *
   * **Створюємо НЕзавершеним, хоч кінець уже відомий.** Перша версія ставила
   * `endedAt` одразу — і тим викидала людину повз увесь післятренувальний
   * потік: завершене тренування малюється read-only підсумком, тож ні вправ
   * не додаси, ні оцінки самопочуття та зон болю не пройдеш. Введений кінець
   * чекає у `pendingRetroEnd` і підставляється в `endWorkout`, коли людина
   * натисне «Завершити». Тобто ретро — це та сама сесія, просто з іншими
   * мітками часу, а не окремий беззмістовний режим.
   *
   * **Наслідок: слот «одне активне» тепер зайнято**, тому вхід іде через
   * `requestWorkoutStart` — той самий діалог конфлікту, що й у решти шляхів.
   * Це плата за повний потік: заповнюване ретро НЕ відрізнити від живої
   * сесії, тож удавати, що воно нічого не займає, було б неправдою, з якої
   * виросли б дві «активні» сесії одночасно.
   */
  const submitPastWorkout = useCallback(
    ({
      startedAt,
      endedAt,
      activity,
    }: {
      startedAt: string;
      endedAt: string;
      activity?: LogPastWorkoutActivity;
    }) => {
      setLogPastOpen(false);
      if (activity) {
        // Короткий запис нікуди не веде: сесія одразу завершена, слот
        // «одне активне» не займає, тож і діалог конфлікту тут зайвий.
        // Одним `restoreWorkout`, як `useQuickLog`: create + addItem +
        // updateWorkout(kcal) були трьома dual-write-циклами в одному тіку,
        // і якщо третій діставав той самий `clientTs`, що й перший, upsert
        // з `kcalBurned` відкидав LWW-гард, тож «Приблизно N ккал» інколи
        // не зберігалось (аудит 2026-10-01, data-36).
        const workoutId = `w_${crypto.randomUUID()}`;
        const workout: Workout = {
          id: workoutId,
          // eslint-disable-next-line no-restricted-syntax -- UTC-anchored wall-clock instant для startedAt (не Kyiv-межа доби)
          startedAt: startedAt || new Date().toISOString(),
          endedAt,
          items: [
            {
              id: `i_${crypto.randomUUID()}`,
              exerciseId: `activity:${activity.activityId}`,
              nameUk: activity.nameUk,
              primaryGroup: "full_body",
              musclesPrimary: ACTIVITY_MUSCLE_ZONE_MUSCLES[activity.zone],
              musclesSecondary: [],
              type: "time",
              // Інтенсивність множить саме тривалість, що йде у
              // `loadPointsForItem`: «важко 45 хв» важить як 56. Формулу
              // навантаження таким чином чіпати не довелось (D4 спеки).
              durationSec: Math.round(
                activity.durationSec *
                  ACTIVITY_INTENSITY_MULTIPLIERS[activity.intensity],
              ),
              met: activity.met,
              intensity: activity.intensity,
            },
          ],
          groups: [],
          warmup: null,
          cooldown: null,
          note: "",
          ...(activity.kcalBurned != null
            ? { kcalBurned: activity.kcalBurned }
            : {}),
        };
        restoreWorkout(workout);
        trackFizrukWorkoutStarted(workout.id, "past");
        return;
      }
      requestWorkoutStart(() => {
        const workout = createWorkoutWithTimes({ startedAt });
        setPendingRetroEnd(workout.id, endedAt);
        setPendingRetroEndValue(endedAt);
        setActiveWorkoutId(workout.id);
        trackFizrukWorkoutStarted(workout.id, "past");
        if (onWorkoutStarted) onWorkoutStarted(workout.id);
        else setView("log");
      });
    },
    [
      createWorkoutWithTimes,
      onWorkoutStarted,
      requestWorkoutStart,
      restoreWorkout,
    ],
  );

  /**
   * 02-A "Повторити це тренування" — starts a fresh session pre-loaded
   * with the same exercises as `source` (sets reset, nothing carried
   * over except the exercise identity). Routed through
   * `requestWorkoutStart` so it respects the same "one active workout"
   * invariant/conflict dialog as every other start path.
   */
  const executeRepeat = useCallback(
    (source: Workout) => {
      requestWorkoutStart(() => {
        const w = createWorkout();
        for (const item of source.items || []) {
          addItem(w.id, {
            exerciseId: item.exerciseId,
            nameUk: item.nameUk,
            primaryGroup: item.primaryGroup,
            musclesPrimary: item.musclesPrimary,
            musclesSecondary: item.musclesSecondary,
            type: item.type,
            // Тип джерела копіюється (спека типу виміру): вправа з рядками
            // підходів стартує з одним порожнім рядком.
            ...(item.measure ? { measure: item.measure } : {}),
            ...(itemUsesSetRows(item)
              ? { sets: [{ weightKg: 0, reps: 0 }] }
              : {}),
            durationSec: 0,
            distanceM: 0,
          });
        }
        setActiveWorkoutId(w.id);
        trackFizrukWorkoutStarted(w.id, "repeat");
        if (onWorkoutStarted) onWorkoutStarted(w.id);
        else setView("log");
      });
    },
    [createWorkout, addItem, onWorkoutStarted, requestWorkoutStart],
  );

  const repeatWorkout = useCallback(
    (source: Workout) => {
      if (
        source.items?.some(
          (item) =>
            recoveryConflictsForExercise(item, rec.by, rec.injurySites).injury
              .blocked,
        )
      ) {
        setRiskyStartConfirm({ repeat: source });
        return;
      }
      executeRepeat(source);
    },
    [executeRepeat, rec.by, rec.injurySites],
  );

  const handleDeleteExerciseConfirm = useCallback(() => {
    if (selected) {
      const snapshot = selected;
      if (removeExercise(snapshot.id)) {
        setSelected(null);
        showUndoToast(toast, {
          msg: `Вправу «${snapshot?.name?.uk || "без назви"}» видалено`,
          onUndo: () => addExercise(snapshot),
        });
      }
    }
    setDeleteExerciseConfirm(false);
  }, [selected, removeExercise, addExercise, toast]);

  const handleRiskyStartConfirm = useCallback(() => {
    const pending = riskyStartConfirm;
    setRiskyStartConfirm(null);
    if (!pending) return;
    if ("exerciseIds" in pending) {
      requestWorkoutStart(() => executeTemplateStart(pending));
    } else {
      executeRepeat(pending.repeat);
    }
  }, [
    riskyStartConfirm,
    executeTemplateStart,
    executeRepeat,
    requestWorkoutStart,
  ]);

  return {
    toast,
    exercises,
    search,
    primaryGroupsUk,
    equipmentUk,
    musclesUk,
    musclesByPrimaryGroup,
    addExercise,
    rec,
    workouts,
    workoutsLoaded,
    createWorkout,
    updateWorkout,
    deleteWorkout,
    restoreWorkout,
    endWorkout,
    updateItem,
    removeItemWithUndo,
    templateApi,
    q,
    setQ,
    equipmentFilter,
    setEquipmentFilter,
    locationFilter,
    setLocationFilter,
    equipmentCounts,
    selected,
    setSelected,
    open,
    setOpen,
    addOpen,
    setAddOpen,
    view,
    setView,
    mode,
    restTimer,
    setRestTimer,
    activeWorkoutId,
    setActiveWorkoutId,
    finishFlash,
    setFinishFlash,
    deleteExerciseConfirm,
    setDeleteExerciseConfirm,
    riskyStartConfirm,
    setRiskyStartConfirm,
    longSessionDialog,
    activeWorkoutConflictOpen: pendingWorkoutStart !== null,
    finishActiveAndContinue: () => continuePendingWorkoutStart("finish"),
    discardActiveAndContinue: () => continuePendingWorkoutStart("discard"),
    cancelPendingWorkoutStart: () => setPendingWorkoutStart(null),
    form,
    setForm,
    activeWorkout,
    activeDurationStartedAt,
    activeDurationEndedAt,
    pendingRetroEnd,
    updatePendingRetroEnd,
    addExerciseToActive,
    handleExerciseInListClick,
    startWorkoutFromTemplate,
    repeatWorkout,
    lastByExerciseId,
    grouped,
    finishedCount,
    recentWorkouts,
    handlePullRefresh,
    journalQuery,
    logPastOpen,
    setLogPastOpen,
    submitPastWorkout,
    ...quickLog,
    handleDeleteExerciseConfirm,
    handleRiskyStartConfirm,
    summarizeWorkoutForFinish,
    recoveryConflictsForExercise,
  };
}
