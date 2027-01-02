// @vitest-environment jsdom
/**
 * Tests for the Workouts page — the main workouts orchestration surface.
 * Heavy sub-components and the orchestrator hook are stubbed so the tests
 * stay focused on view-switching logic and prop wiring, not internals.
 */
import {
  markFirstPullPending,
  markFirstPullSettled,
} from "../../../core/syncEngine/initialPullState";
import type { ComponentProps } from "react";
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  act,
  fireEvent,
  waitFor,
} from "@testing-library/react";

// ── Stubs ────────────────────────────────────────────────────────────────────

vi.mock("../hooks/useWorkoutsOrchestrator", () => ({
  useWorkoutsOrchestrator: vi.fn(),
}));

vi.mock("@shared/hooks/useCloudPullPending", () => ({
  useCloudPullPending: vi.fn(() => false),
}));

// `StrongImportReview` (модалка Strong-імпорту) читає ідентичність сесії,
// щоб порахувати неймспейс детермінованих id — див. `lib/strongIdNamespace.ts`.
// Ця сторінка рендериться тут без `AuthProvider`, а `useLocalUserId` під ним
// кидає. Мокаємо саме хук, а не провайдера: тести цього файлу про
// перемикання виглядів, а не про сесію.
vi.mock("../../../core/auth/useLocalUserId", () => ({
  useLocalUserId: () => "test-user",
}));

// Стаб `Skeleton` прибрано разом із додаванням стаба вище — гейт `vi.mock cap`
// ходить лише вниз, і платити за нього треба реальним зняттям мока, а не
// підняттям стелі. `Skeleton` для цього найкращий кандидат: жоден тест на
// нього не спирався (`data-testid="skeleton"` не згадується в жодному
// очікуванні), а сам компонент чисто презентаційний і тягне лише `cn`, тож
// сьют тепер рендерить справжній.

vi.mock("@shared/components/ui/PullToRefresh", () => ({
  PullToRefresh: ({
    children,
    onRefresh,
    onError,
  }: {
    children: React.ReactNode;
    onRefresh: () => Promise<unknown> | void;
    onError?: (err: unknown) => void;
  }) => (
    <div data-testid="pull-to-refresh" onScroll={onRefresh}>
      <button
        type="button"
        data-testid="trigger-refresh"
        onClick={() => {
          // Як справжній хук жесту: відмова йде в `onError`.
          void Promise.resolve()
            .then(onRefresh)
            .catch((err: unknown) => onError?.(err));
        }}
      >
        pull
      </button>
      {children}
    </div>
  ),
}));

vi.mock("../components/workouts/WorkoutsHeader", () => ({
  WorkoutsHeader: ({
    view,
    onBack,
    onAddCatalog,
  }: {
    view: string;
    onBack: () => void;
    onAddCatalog: () => void;
  }) => (
    <div data-testid="workouts-header" data-view={view}>
      <button type="button" onClick={onBack} data-testid="back-btn">
        Назад
      </button>
      <button
        type="button"
        onClick={onAddCatalog}
        data-testid="add-catalog-btn"
      >
        Додати
      </button>
    </div>
  ),
}));

vi.mock("../components/workouts/WorkoutsHome", () => ({
  WorkoutsHome: ({
    onOpenSession,
    onOpenCatalog,
    onOpenJournal,
    onOpenPrograms,
    onRequestStart,
    onOpenSchedule,
    onOpenWorkout,
    onOpenReadiness,
  }: {
    onOpenSession: () => void;
    onOpenCatalog: () => void;
    onOpenJournal: () => void;
    onOpenPrograms: () => void;
    onRequestStart: () => void;
    onOpenSchedule?: () => void;
    onOpenWorkout: (id: string) => void;
    onOpenReadiness?: () => void;
  }) => (
    <div data-testid="workouts-home">
      <button type="button" onClick={onOpenReadiness}>
        Самопочуття
      </button>
      <button type="button" onClick={onOpenSession} data-testid="open-session">
        Журнал
      </button>
      <button type="button" onClick={onOpenCatalog} data-testid="open-catalog">
        Каталог
      </button>
      <button type="button" onClick={onOpenJournal} data-testid="open-journal">
        Історія
      </button>
      <button
        type="button"
        onClick={onOpenPrograms}
        data-testid="open-programs"
      >
        Програми
      </button>
      <button
        type="button"
        data-testid="open-specific-workout"
        onClick={() => onOpenWorkout("w-old")}
      >
        Запис
      </button>
      <button
        type="button"
        onClick={onRequestStart}
        data-testid="request-start"
      >
        Почати
      </button>
      <button
        type="button"
        onClick={onOpenSchedule}
        data-testid="open-schedule"
      >
        Розклад
      </button>
    </div>
  ),
}));

vi.mock("../components/workouts/WorkoutJournalSection", () => ({
  WorkoutJournalSection: ({
    onOpenItem,
    onAddExercise,
    onOpenExerciseInfo,
    onOpenExerciseStats,
    onBrowseCatalogForReplace,
    onClose,
  }: {
    onOpenItem: (itemId?: string) => void;
    onAddExercise: () => void;
    onOpenExerciseInfo: (exerciseId: string) => void;
    onOpenExerciseStats: (exerciseId: string) => void;
    onBrowseCatalogForReplace: (itemId: string) => void;
    onClose: () => void;
  }) => (
    <div data-testid="workout-journal-section">
      <button data-testid="journal-open-item" onClick={() => onOpenItem("i1")}>
        Вправа
      </button>
      <button data-testid="journal-open-empty" onClick={() => onOpenItem()}>
        Сесія
      </button>
      <button data-testid="journal-add-exercise" onClick={onAddExercise}>
        Додати вправу
      </button>
      <button type="button" onClick={() => onBrowseCatalogForReplace("i1")}>
        Вибрати заміну з каталогу
      </button>
      <button
        data-testid="journal-exercise-info"
        onClick={() => onOpenExerciseInfo("e1")}
      >
        Інфо
      </button>
      <button
        data-testid="journal-exercise-stats"
        onClick={() => onOpenExerciseStats("e1")}
      >
        Статистика
      </button>
      <button data-testid="journal-close" onClick={onClose}>
        Закрити
      </button>
    </div>
  ),
}));

vi.mock("../components/workouts/WorkoutCatalogSection", () => ({
  WorkoutCatalogSection: () => <div data-testid="workout-catalog-section" />,
}));

vi.mock("../components/WorkoutTemplatesSection", () => ({
  WorkoutTemplatesSection: ({
    onStartTemplate,
  }: {
    onStartTemplate?: unknown;
  }) => (
    <div data-testid="workout-templates-section">
      {onStartTemplate ? <button>Start template</button> : null}
    </div>
  ),
}));

vi.mock("../components/workouts/ExerciseDetailSheet", () => ({
  ExerciseDetailSheet: ({
    onClose,
    onDeleteRequest,
    updateItem,
  }: {
    onClose: () => void;
    onDeleteRequest: () => void;
    updateItem?: unknown;
  }) => (
    <div
      data-testid="exercise-detail-sheet"
      data-has-update-item={updateItem ? "true" : "false"}
    >
      <button type="button" data-testid="close-detail" onClick={onClose}>
        Закрити
      </button>
      <button
        type="button"
        data-testid="delete-exercise"
        onClick={onDeleteRequest}
      >
        Видалити
      </button>
    </div>
  ),
}));

vi.mock("../components/workouts/AddExerciseSheet", () => ({
  AddExerciseSheet: ({ onClose }: { onClose: () => void }) => (
    <button type="button" data-testid="close-add-exercise" onClick={onClose}>
      Закрити вправу
    </button>
  ),
}));

vi.mock("../components/workouts/QuickStartSheet", () => ({
  QuickStartSheet: ({
    open,
    onClose,
    onPickTemplate,
    onConfirmExercises,
  }: {
    open: boolean;
    onClose: () => void;
    onPickTemplate: () => void;
    onConfirmExercises: (picks: Array<{ id: string }>) => void;
  }) =>
    !open ? null : (
      <div data-testid="quick-start-sheet">
        <button type="button" data-testid="close-quick-start" onClick={onClose}>
          Закрити старт
        </button>
        <button
          type="button"
          data-testid="pick-template"
          onClick={onPickTemplate}
        >
          З шаблону
        </button>
        <button
          type="button"
          data-testid="confirm-quick-picks"
          onClick={() => onConfirmExercises([{ id: "e1" }, { id: "e2" }])}
        >
          Вибрати вправи
        </button>
      </div>
    ),
}));

vi.mock("../components/workouts/WorkoutFinishSheets", () => ({
  WorkoutFinishSheets: ({
    setFinishFlash,
  }: {
    setFinishFlash: (value: null) => void;
  }) => (
    <button
      type="button"
      data-testid="clear-finish-flash"
      onClick={() => setFinishFlash(null)}
    >
      Закрити фініш
    </button>
  ),
}));

vi.mock("../components/workouts/WorkoutsConfirmDialogs", () => ({
  WorkoutsConfirmDialogs: ({
    onDeleteExerciseConfirm,
    onDeleteExerciseCancel,
    onRiskyStartConfirm,
    onRiskyStartCancel,
  }: {
    onDeleteExerciseConfirm: () => void;
    onDeleteExerciseCancel: () => void;
    onRiskyStartConfirm: () => void;
    onRiskyStartCancel: () => void;
  }) => (
    <div data-testid="confirm-dialogs">
      <button
        type="button"
        data-testid="confirm-delete-exercise"
        onClick={onDeleteExerciseConfirm}
      >
        Так, видалити
      </button>
      <button
        type="button"
        data-testid="cancel-delete-exercise"
        onClick={onDeleteExerciseCancel}
      >
        Скасувати видалення
      </button>
      <button
        type="button"
        data-testid="confirm-risky-template"
        onClick={onRiskyStartConfirm}
      >
        Стартувати ризиковий
      </button>
      <button
        type="button"
        data-testid="cancel-risky-template"
        onClick={onRiskyStartCancel}
      >
        Скасувати шаблон
      </button>
    </div>
  ),
}));

vi.mock("@shared/components/ui/DataState", () => ({
  DataState: ({
    children,
  }: {
    children: () => React.ReactNode;
    query: unknown;
    skeleton: React.ReactNode;
  }) => <>{children()}</>,
}));

// ── Helpers ──────────────────────────────────────────────────────────────────

import { useWorkoutsOrchestrator } from "../hooks/useWorkoutsOrchestrator";
import { ToastProvider } from "@shared/hooks/useToast";
import { ToastContainer } from "@shared/components/ui/Toast";
import { MemoryRouter } from "react-router-dom";
import { ActiveWorkout } from "./ActiveWorkout";
import { Workouts } from "./Workouts";

// `StrongImportReview` НЕ мокаємо: замість стаба дитини сьют дає сторінці
// справжній `ToastProvider`, якого тій дитині бракувало. Так тест перевіряє
// реальний контракт props сторінка↔дитина, а не власний стаб
// (`scripts/ci/check-vi-mock-cap.mjs` — храповик проти over-mocking).
function renderWorkouts(props: ComponentProps<typeof Workouts> = {}) {
  return render(
    <ToastProvider>
      <Workouts {...props} />
      <ToastContainer />
    </ToastProvider>,
  );
}

const mockedOrchestrator = vi.mocked(useWorkoutsOrchestrator);

function makeOrchestrator(view: string = "home", overrides: object = {}) {
  return {
    view,
    mode: view === "log" ? "log" : "catalog",
    activeWorkout: null,
    activeDurationStartedAt: null,
    activeDurationEndedAt: null,
    longSessionDialog: null,
    recentWorkouts: [],
    workouts: [],
    activeWorkoutId: null,
    finishedCount: 0,
    journalQuery: {},
    q: "",
    setQ: vi.fn(),
    equipmentFilter: [],
    setEquipmentFilter: vi.fn(),
    equipmentUk: {},
    grouped: [],
    open: {},
    setOpen: vi.fn(),
    selected: null,
    addOpen: false,
    quickStartOpen: false,
    finishFlash: null,
    setFinishFlash: vi.fn(),
    toast: vi.fn(),
    form: {
      nameUk: "",
      primaryGroup: "",
      musclesPrimary: [],
      musclesSecondary: [],
      equipment: [],
      description: "",
    },
    setForm: vi.fn(),
    exercises: [],
    search: [],
    musclesUk: {},
    primaryGroupsUk: {},
    musclesByPrimaryGroup: {},
    rec: { by: {}, injurySites: new Set<never>() },
    lastByExerciseId: {},
    deleteExerciseConfirm: false,
    riskyStartConfirm: null,
    setView: vi.fn(),
    setAddOpen: vi.fn(),
    setQuickStartOpen: vi.fn(),
    setDeleteExerciseConfirm: vi.fn(),
    setRiskyStartConfirm: vi.fn(),
    setActiveWorkoutId: vi.fn(),
    setSelected: vi.fn(),
    createWorkout: vi.fn(),
    endWorkout: vi.fn(),
    updateWorkout: vi.fn(),
    updateItem: vi.fn(),
    removeItemWithUndo: vi.fn(),
    addItem: vi.fn(),
    addExercise: vi.fn(),
    addExerciseToActive: vi.fn(),
    handleExerciseInListClick: vi.fn(),
    handlePullRefresh: vi.fn(),
    handleDeleteExerciseConfirm: vi.fn(),
    handleRiskyStartConfirm: vi.fn(),
    startWorkoutFromTemplate: vi.fn(),
    repeatWorkout: vi.fn(),
    summarizeWorkoutForFinish: vi.fn(),
    deleteWorkout: vi.fn(),
    restoreWorkout: vi.fn(),
    setRestTimer: vi.fn(),
    workoutsLoaded: true,
    restTimer: null,
    now: Date.now(),
    recoveryConflictsForExercise: vi.fn(() => ({
      hasWarning: false,
      hasHardBlock: false,
      red: [],
      yellow: [],
    })),
    templateApi: {
      templates: [],
      addTemplate: vi.fn(),
      updateTemplate: vi.fn(),
      removeTemplate: vi.fn(),
      restoreTemplate: vi.fn(),
    },
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("Workouts page — home view", () => {
  beforeEach(() => {
    mockedOrchestrator.mockReturnValue(
      makeOrchestrator("home") as unknown as unknown as ReturnType<
        typeof useWorkoutsOrchestrator
      >,
    );
  });

  it("waits for the initial journal read before offering workout actions", () => {
    const initial = makeOrchestrator("home") as unknown as ReturnType<
      typeof useWorkoutsOrchestrator
    >;
    mockedOrchestrator.mockReturnValueOnce({
      ...initial,
      journalQuery: { ...initial.journalQuery, isLoading: true },
    });
    renderWorkouts();
    expect(screen.queryByTestId("workouts-home")).toBeNull();
    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  it("renders WorkoutsHome in home view", () => {
    renderWorkouts();
    expect(screen.getByTestId("workouts-home")).toBeInTheDocument();
  });

  it("does not render journal or catalog sections in home view", () => {
    renderWorkouts();
    expect(
      screen.queryByTestId("workout-journal-section"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("workout-catalog-section"),
    ).not.toBeInTheDocument();
  });

  // PR-X3 (хвиля 8): провал хмарного пулу жесту доходить до тосту з
  // «Повторити», а повтор тягне той самий пул.
  it("a rejected pull shows the retry toast and retry pulls again", async () => {
    const handlePullRefresh = vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(undefined);
    mockedOrchestrator.mockReturnValue(
      makeOrchestrator("home", { handlePullRefresh }) as unknown as ReturnType<
        typeof useWorkoutsOrchestrator
      >,
    );
    renderWorkouts();
    fireEvent.click(screen.getByTestId("trigger-refresh"));
    expect(
      await screen.findByText("Не вдалося оновити дані. Перевір зʼєднання."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Повторити" }));
    await waitFor(() => expect(handlePullRefresh).toHaveBeenCalledTimes(2));
  });
});

describe("Workouts page — log view", () => {
  beforeEach(() => {
    mockedOrchestrator.mockReturnValue(
      makeOrchestrator("log") as unknown as ReturnType<
        typeof useWorkoutsOrchestrator
      >,
    );
  });

  it("renders the journal section in log view", () => {
    renderWorkouts();
    expect(screen.getByTestId("workout-journal-section")).toBeInTheDocument();
  });

  // §4.4 audit fix — the outer page container is `max-w-4xl` (896px), which
  // used to stretch the set-input fields to ~230px and "+ Підхід" to
  // ~800px on a 1280px viewport. The active-workout panel (a vertical
  // list of short numeric fields) now gets its own narrower `max-w-xl`.
  it("renders the journal section in log view", () => {
    renderWorkouts();
    expect(screen.getByTestId("workout-journal-section")).toBeInTheDocument();
  });

  // Сесійний режим (спека `fizruk-active-session.md`, рішення 4): каталог
  // більше не хвіст сторінки під активним тренуванням — він живе в
  // аркуші «+ Вправа», який відкривається з `SessionView`.
  it("does not render the catalog tail in log view even with an in-flight workout", () => {
    mockedOrchestrator.mockReturnValue(
      makeOrchestrator("log", {
        activeWorkout: { id: "w1", endedAt: null },
      }) as unknown as ReturnType<typeof useWorkoutsOrchestrator>,
    );
    renderWorkouts();
    expect(
      screen.queryByTestId("workout-catalog-section"),
    ).not.toBeInTheDocument();
  });

  it("does not render WorkoutsHome in log view", () => {
    renderWorkouts();
    expect(screen.queryByTestId("workouts-home")).not.toBeInTheDocument();
  });

  // 02-A item 3 — the exercise catalog used to hang around in "log" view
  // even when the routed workout was finished or missing (the dead-end
  // "Активне тренування не знайдено" + full catalog combo from the audit).
  it("does not render the catalog when there is no in-flight active workout", () => {
    renderWorkouts();
    expect(
      screen.queryByTestId("workout-catalog-section"),
    ).not.toBeInTheDocument();
  });

  it("does not render the catalog when the routed workout is already ended", () => {
    mockedOrchestrator.mockReturnValue(
      makeOrchestrator("log", {
        activeWorkout: { id: "w1", endedAt: "2026-01-01T00:00:00Z" },
      }) as unknown as ReturnType<typeof useWorkoutsOrchestrator>,
    );
    renderWorkouts();
    expect(
      screen.queryByTestId("workout-catalog-section"),
    ).not.toBeInTheDocument();
  });

  it("forwards journal navigation and exercise callbacks to their routes", () => {
    const onNavigate = vi.fn();
    const setSelected = vi.fn();
    mockedOrchestrator.mockReturnValue(
      makeOrchestrator("log", {
        activeWorkout: { id: "w1", endedAt: null },
        exercises: [{ id: "e1" }],
        setSelected,
      }) as unknown as ReturnType<typeof useWorkoutsOrchestrator>,
    );
    renderWorkouts({ onNavigate });

    fireEvent.click(screen.getByTestId("journal-open-item"));
    fireEvent.click(screen.getByTestId("journal-open-empty"));
    fireEvent.click(screen.getByTestId("journal-exercise-info"));
    fireEvent.click(screen.getByTestId("journal-exercise-stats"));
    fireEvent.click(screen.getByTestId("journal-close"));

    expect(onNavigate.mock.calls).toEqual([
      ["workout/w1/i1"],
      ["workout/w1", { back: true }],
      ["exercise/e1"],
      ["workouts"],
    ]);
    expect(setSelected).toHaveBeenCalledWith({ id: "e1" });
  });

  it("між сусідніми вправами сесії навігація йде replace, зі списку - push", () => {
    const onNavigate = vi.fn();
    mockedOrchestrator.mockReturnValue(
      makeOrchestrator("log", {
        activeWorkout: { id: "w1", endedAt: null },
      }) as unknown as ReturnType<typeof useWorkoutsOrchestrator>,
    );
    // Вправа вже відкрита (`focusItemId`): сусідня замінює запис історії.
    renderWorkouts({ onNavigate, focusItemId: "i0" });
    fireEvent.click(screen.getByTestId("journal-open-item"));
    expect(onNavigate).toHaveBeenCalledWith("workout/w1/i1", {
      replace: true,
    });
  });

  it("does not select an exercise that is absent from the local catalog", () => {
    const setSelected = vi.fn();
    mockedOrchestrator.mockReturnValue(
      makeOrchestrator("log", { setSelected }) as unknown as ReturnType<
        typeof useWorkoutsOrchestrator
      >,
    );
    renderWorkouts();
    fireEvent.click(screen.getByTestId("journal-exercise-info"));
    expect(setSelected).not.toHaveBeenCalled();
  });

  it("opens the exercise catalog sheet from an active session", () => {
    mockedOrchestrator.mockReturnValue(
      makeOrchestrator("log", {
        activeWorkout: { id: "w1", endedAt: null, items: [] },
      }) as unknown as ReturnType<typeof useWorkoutsOrchestrator>,
    );
    renderWorkouts();
    fireEvent.click(screen.getByTestId("journal-add-exercise"));
    expect(
      screen
        .getAllByRole("dialog")
        .some((dialog) => dialog.textContent?.includes("Додати вправу")),
    ).toBe(true);
  });

  it("закриває аркуш додавання при зміні тренування, зберігаючи його в межах сесії", async () => {
    mockedOrchestrator.mockImplementation(
      ({ requestedWorkoutId } = {}) =>
        makeOrchestrator("log", {
          activeWorkout: {
            id: requestedWorkoutId,
            endedAt: null,
            items: [{ id: requestedWorkoutId === "w1" ? "i1" : "i2" }],
          },
        }) as unknown as ReturnType<typeof useWorkoutsOrchestrator>,
    );
    const onNavigate = vi.fn();
    const route = (workoutId: string, focusItemId?: string) => (
      <ToastProvider>
        <MemoryRouter>
          <ActiveWorkout
            workoutId={workoutId}
            focusItemId={focusItemId}
            onNavigate={onNavigate}
          />
        </MemoryRouter>
      </ToastProvider>
    );
    const view = render(route("w1"));
    const addCatalog = () =>
      screen.queryByRole("dialog", { name: "Додати вправу" });

    fireEvent.click(screen.getByTestId("journal-add-exercise"));
    expect(addCatalog()).toBeVisible();
    view.rerender(route("w1", "i1"));
    expect(addCatalog()).toBeVisible();

    view.rerender(route("w2"));
    await waitFor(() => expect(addCatalog()).toBeNull());
    view.rerender(route("w1"));
    expect(addCatalog()).toBeNull();
  });

  it("закриває каталог заміни лише після переходу до іншого тренування", async () => {
    mockedOrchestrator.mockImplementation(({ requestedWorkoutId } = {}) => {
      const activeWorkout = {
        id: requestedWorkoutId,
        endedAt: null,
        items: [{ id: requestedWorkoutId === "w1" ? "i1" : "i2" }],
      };
      return makeOrchestrator("log", {
        activeWorkout,
      }) as unknown as ReturnType<typeof useWorkoutsOrchestrator>;
    });
    const onNavigate = vi.fn();
    const route = (workoutId: string, focusItemId?: string) => (
      <ToastProvider>
        <MemoryRouter>
          <ActiveWorkout
            workoutId={workoutId}
            focusItemId={focusItemId}
            onNavigate={onNavigate}
          />
        </MemoryRouter>
      </ToastProvider>
    );
    const view = render(route("w1"));
    const replacementCatalog = () =>
      screen.queryByRole("dialog", { name: "Замінити вправу" });

    fireEvent.click(
      screen.getByRole("button", { name: "Вибрати заміну з каталогу" }),
    );
    expect(replacementCatalog()).toBeVisible();

    view.rerender(route("w1", "i1"));
    expect(replacementCatalog()).toBeVisible();

    view.rerender(route("w2"));
    await waitFor(() => expect(replacementCatalog()).toBeNull());

    view.rerender(route("w1"));
    expect(replacementCatalog()).toBeNull();
  });

  it("аркуш самопочуття не відкривається сам, лише з кнопки (v3.2, 15)", () => {
    const updateWorkout = vi.fn();
    mockedOrchestrator.mockReturnValue(
      makeOrchestrator("home", {
        activeWorkout: { id: "w1", endedAt: null },
        updateWorkout,
      }) as unknown as ReturnType<typeof useWorkoutsOrchestrator>,
    );
    renderWorkouts();
    expect(screen.queryByRole("radio", { name: "Сон 4" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Самопочуття" }));
    fireEvent.click(screen.getByRole("radio", { name: "Сон 4" }));
    fireEvent.click(screen.getByRole("radio", { name: "Мʼязи 2" }));
    fireEvent.click(screen.getByRole("button", { name: "Готово" }));

    expect(updateWorkout).toHaveBeenCalledWith("w1", {
      wellbeing: { sleep: 4, soreness: 2 },
    });
  });
});

describe("Workouts page — catalog view", () => {
  beforeEach(() => {
    mockedOrchestrator.mockReturnValue(
      makeOrchestrator("catalog") as unknown as ReturnType<
        typeof useWorkoutsOrchestrator
      >,
    );
  });

  it("renders catalog section in catalog view", () => {
    renderWorkouts();
    expect(screen.getByTestId("workout-catalog-section")).toBeInTheDocument();
  });

  it("does not render journal section in catalog view", () => {
    renderWorkouts();
    expect(
      screen.queryByTestId("workout-journal-section"),
    ).not.toBeInTheDocument();
  });
});

describe("Workouts page — templates view", () => {
  beforeEach(() => {
    mockedOrchestrator.mockReturnValue(
      makeOrchestrator("templates") as unknown as ReturnType<
        typeof useWorkoutsOrchestrator
      >,
    );
  });

  it.each([true, false])(
    "gates template starts while journal loading is %s",
    (isLoading) => {
      const initial = makeOrchestrator("templates") as unknown as ReturnType<
        typeof useWorkoutsOrchestrator
      >;
      mockedOrchestrator.mockReturnValueOnce({
        ...initial,
        journalQuery: { ...initial.journalQuery, isLoading },
      });
      renderWorkouts();
      expect(
        screen.getByTestId("workout-templates-section"),
      ).toBeInTheDocument();
      expect(Boolean(screen.queryByText("Start template"))).toBe(!isLoading);
    },
  );
  it("waits for cloud injury marks even after local journal load", () => {
    markFirstPullPending();
    try {
      renderWorkouts();
      expect(screen.queryByText("Start template")).toBeNull();
    } finally {
      act(() => markFirstPullSettled());
    }
  });
  it("renders templates section in templates view", () => {
    renderWorkouts();
    expect(screen.getByTestId("workout-templates-section")).toBeInTheDocument();
  });
});

describe("Workouts page — header wiring", () => {
  it("passes view prop to WorkoutsHeader", () => {
    mockedOrchestrator.mockReturnValue(
      makeOrchestrator("log") as unknown as ReturnType<
        typeof useWorkoutsOrchestrator
      >,
    );
    renderWorkouts();
    expect(screen.getByTestId("workouts-header")).toHaveAttribute(
      "data-view",
      "log",
    );
  });

  it("back button calls setView('home')", () => {
    const setView = vi.fn();
    mockedOrchestrator.mockReturnValue(
      makeOrchestrator("log", { setView }) as unknown as ReturnType<
        typeof useWorkoutsOrchestrator
      >,
    );
    renderWorkouts();
    fireEvent.click(screen.getByTestId("back-btn"));
    expect(setView).toHaveBeenCalledWith("home");
  });

  it("add catalog button calls setAddOpen(true)", () => {
    const setAddOpen = vi.fn();
    mockedOrchestrator.mockReturnValue(
      makeOrchestrator("home", { setAddOpen }) as unknown as ReturnType<
        typeof useWorkoutsOrchestrator
      >,
    );
    renderWorkouts();
    fireEvent.click(screen.getByTestId("add-catalog-btn"));
    expect(setAddOpen).toHaveBeenCalledWith(true);
  });
});

describe("Workouts page — home action wiring", () => {
  it("'open-session' button sets view to 'log'", () => {
    const setView = vi.fn();
    mockedOrchestrator.mockReturnValue(
      makeOrchestrator("home", { setView }) as unknown as ReturnType<
        typeof useWorkoutsOrchestrator
      >,
    );
    renderWorkouts();
    fireEvent.click(screen.getByTestId("open-session"));
    expect(setView).toHaveBeenCalledWith("log");
  });

  // Каталог і шаблони мають власні маршрути, тож входи навігують, а не
  // перемикають локальний `view` (інакше «назад» у браузері викидало з
  // модуля, а посиланням на каталог не поділитись).
  it("'open-catalog' button navigates to the catalog route", () => {
    const setView = vi.fn();
    const onNavigate = vi.fn();
    mockedOrchestrator.mockReturnValue(
      makeOrchestrator("home", { setView }) as unknown as ReturnType<
        typeof useWorkoutsOrchestrator
      >,
    );
    renderWorkouts({ onNavigate });
    fireEvent.click(screen.getByTestId("open-catalog"));
    expect(onNavigate).toHaveBeenCalledWith("catalog");
    expect(setView).not.toHaveBeenCalled();
  });

  it("back from a routed section returns to the workouts hub", () => {
    const setView = vi.fn();
    const onNavigate = vi.fn();
    mockedOrchestrator.mockReturnValue(
      makeOrchestrator("catalog", { setView }) as unknown as ReturnType<
        typeof useWorkoutsOrchestrator
      >,
    );
    renderWorkouts({ section: "catalog", onNavigate });
    fireEvent.click(screen.getByTestId("back-btn"));
    expect(onNavigate).toHaveBeenCalledWith("workouts");
    expect(setView).not.toHaveBeenCalled();
  });

  it("passes the routine deep-link callback through the planning tile", () => {
    const onOpenRoutine = vi.fn();
    mockedOrchestrator.mockReturnValue(
      makeOrchestrator("home") as unknown as ReturnType<
        typeof useWorkoutsOrchestrator
      >,
    );

    renderWorkouts({ onOpenRoutine });
    fireEvent.click(screen.getByTestId("open-schedule"));

    expect(onOpenRoutine).toHaveBeenCalledTimes(1);
  });

  it("«Почати тренування» відкриває аркуш вибору, а не порожню сесію", () => {
    // Рішення власника 2026-09-16: спосіб старту обирають усередині аркуша
    // (шаблон / підбір вправ / програма), тож кнопка більше не створює
    // порожнє тренування напряму.
    const startWorkoutFromTemplate = vi.fn();
    mockedOrchestrator.mockReturnValue(
      makeOrchestrator("home", {
        startWorkoutFromTemplate,
      }) as unknown as ReturnType<typeof useWorkoutsOrchestrator>,
    );

    renderWorkouts();
    fireEvent.click(screen.getByTestId("request-start"));

    expect(startWorkoutFromTemplate).not.toHaveBeenCalled();
    expect(screen.getByTestId("quick-start-sheet")).toBeInTheDocument();
  });

  it("запит старту, що прийшов разом із переходом на сторінку, відкриває аркуш одразу", () => {
    // Кнопка «Почати тренування» на Огляді спершу веде сюди, а лічильник
    // уже 1 на момент монтування. Раніше сторінка вважала його побаченим,
    // і аркуш відкривався лише з другого тапу (browser-QA 2026-12-08).
    mockedOrchestrator.mockReturnValue(
      makeOrchestrator("home") as unknown as ReturnType<
        typeof useWorkoutsOrchestrator
      >,
    );
    const onQuickStartHandled = vi.fn();

    renderWorkouts({ quickStartRequest: 1, onQuickStartHandled });

    expect(screen.getByTestId("quick-start-sheet")).toBeInTheDocument();
    expect(onQuickStartHandled).toHaveBeenCalledTimes(1);
  });

  it("обслужений запит не відкриває аркуш знову при повторному монтуванні", () => {
    mockedOrchestrator.mockReturnValue(
      makeOrchestrator("home") as unknown as ReturnType<
        typeof useWorkoutsOrchestrator
      >,
    );

    renderWorkouts({ quickStartRequest: 0 });

    expect(screen.queryByTestId("quick-start-sheet")).not.toBeInTheDocument();
  });

  it("плитка «За шаблоном» в аркуші веде на адресу шаблонів", () => {
    mockedOrchestrator.mockReturnValue(
      makeOrchestrator("home") as unknown as ReturnType<
        typeof useWorkoutsOrchestrator
      >,
    );
    const onNavigate = vi.fn();

    renderWorkouts({ onNavigate });
    fireEvent.click(screen.getByTestId("request-start"));
    fireEvent.click(screen.getByTestId("pick-template"));

    expect(onNavigate).toHaveBeenCalledWith("templates");
  });

  // 03-A — "Всі →" must own its own URL instead of flipping `view` to
  // "log" on the same `/fizruk/workouts` path (the dual start-path bug).
  it("'open-journal' navigates to the dedicated history route", () => {
    mockedOrchestrator.mockReturnValue(
      makeOrchestrator("home") as unknown as ReturnType<
        typeof useWorkoutsOrchestrator
      >,
    );
    const onNavigate = vi.fn();

    renderWorkouts({ onNavigate });
    fireEvent.click(screen.getByTestId("open-journal"));

    expect(onNavigate).toHaveBeenCalledWith("history");
  });

  it("opens the selected workout and confirms a one-off exercise selection", () => {
    const onNavigate = vi.fn();
    const startWorkoutFromTemplate = vi.fn();
    mockedOrchestrator.mockReturnValue(
      makeOrchestrator("home", {
        startWorkoutFromTemplate,
      }) as unknown as ReturnType<typeof useWorkoutsOrchestrator>,
    );
    renderWorkouts({ onNavigate });

    fireEvent.click(screen.getByTestId("open-specific-workout"));
    fireEvent.click(screen.getByTestId("request-start"));
    fireEvent.click(screen.getByTestId("confirm-quick-picks"));

    expect(onNavigate).toHaveBeenCalledWith("workout/w-old");
    expect(startWorkoutFromTemplate).toHaveBeenCalledWith({
      id: "",
      name: "",
      exerciseIds: ["e1", "e2"],
      groups: [],
    });
  });

  // 04-A — permanent "Програми" entry in the Довідники block.
  it("'open-programs' navigates to the programs route", () => {
    mockedOrchestrator.mockReturnValue(
      makeOrchestrator("home") as unknown as ReturnType<
        typeof useWorkoutsOrchestrator
      >,
    );
    const onNavigate = vi.fn();

    renderWorkouts({ onNavigate });
    fireEvent.click(screen.getByTestId("open-programs"));

    expect(onNavigate).toHaveBeenCalledWith("programs");
  });
});

describe("Workouts page — sheet and confirm callback wiring", () => {
  // Regression guard (01-A follow-up): the exercise-type switcher moved
  // out of the item card and into `ExerciseDetailSheet`, which needs
  // `updateItem` to render it at all. `Workouts.tsx` is the only mounter
  // of this sheet — dropping the prop makes the switcher unreachable
  // anywhere in the app.
  it("passes updateItem through to ExerciseDetailSheet", () => {
    mockedOrchestrator.mockReturnValue(
      makeOrchestrator("home") as unknown as ReturnType<
        typeof useWorkoutsOrchestrator
      >,
    );
    renderWorkouts();
    expect(screen.getByTestId("exercise-detail-sheet")).toHaveAttribute(
      "data-has-update-item",
      "true",
    );
  });

  it("wires close/delete callbacks for always-mounted sheets", () => {
    const setSelected = vi.fn();
    const setAddOpen = vi.fn();
    const setDeleteExerciseConfirm = vi.fn();
    mockedOrchestrator.mockReturnValue(
      makeOrchestrator("home", {
        setSelected,
        setAddOpen,
        setDeleteExerciseConfirm,
      }) as unknown as ReturnType<typeof useWorkoutsOrchestrator>,
    );

    renderWorkouts();
    fireEvent.click(screen.getByTestId("close-detail"));
    fireEvent.click(screen.getByTestId("delete-exercise"));
    fireEvent.click(screen.getByTestId("close-add-exercise"));

    expect(setSelected).toHaveBeenCalledWith(null);
    expect(setDeleteExerciseConfirm).toHaveBeenCalledWith(true);
    expect(setAddOpen).toHaveBeenCalledWith(false);
  });

  it("wires finish flash and confirmation dialog callbacks", () => {
    const setFinishFlash = vi.fn();
    const setDeleteExerciseConfirm = vi.fn();
    const setRiskyStartConfirm = vi.fn();
    const handleDeleteExerciseConfirm = vi.fn();
    const handleRiskyStartConfirm = vi.fn();
    mockedOrchestrator.mockReturnValue(
      makeOrchestrator("home", {
        setFinishFlash,
        setDeleteExerciseConfirm,
        setRiskyStartConfirm,
        handleDeleteExerciseConfirm,
        handleRiskyStartConfirm,
      }) as unknown as ReturnType<typeof useWorkoutsOrchestrator>,
    );

    renderWorkouts();
    fireEvent.click(screen.getByTestId("clear-finish-flash"));
    fireEvent.click(screen.getByTestId("confirm-delete-exercise"));
    fireEvent.click(screen.getByTestId("cancel-delete-exercise"));
    fireEvent.click(screen.getByTestId("confirm-risky-template"));
    fireEvent.click(screen.getByTestId("cancel-risky-template"));

    expect(setFinishFlash).toHaveBeenCalledWith(null);
    expect(handleDeleteExerciseConfirm).toHaveBeenCalledTimes(1);
    expect(setDeleteExerciseConfirm).toHaveBeenCalledWith(false);
    expect(handleRiskyStartConfirm).toHaveBeenCalledTimes(1);
    expect(setRiskyStartConfirm).toHaveBeenCalledWith(null);
  });
});
