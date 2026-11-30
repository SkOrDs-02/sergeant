// @vitest-environment jsdom
/**
 * Extended tests for the Dashboard page — covers branches not exercised by
 * the base Dashboard.test.tsx:
 *   • Hydration skeleton when user is signed in + data still loading
 *   • Quick-start card when templates are available
 *   • RecentWorkoutsSection when completed workouts exist
 *   • Insight cards (PR-pending, rest-day)
 *   • Plan-confirm sheet (recovery conflict)
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import {
  render as rtlRender,
  screen,
  fireEvent,
  cleanup,
} from "@testing-library/react";
import { useEffect, type ReactNode } from "react";
import { ToastProvider, useToast } from "@shared/hooks/useToast";

// `useResolveActiveWorkout` читає тости (undo після «Викинути»): справжній
// ToastProvider замість мока `useToast`; Probe віддає живі тости тестові.
const live: { toasts: ReturnType<typeof useToast>["toasts"] } = {
  toasts: [],
};
function ToastProbe() {
  const { toasts } = useToast();
  useEffect(() => {
    live.toasts = toasts;
  }, [toasts]);
  return null;
}
const render = (ui: ReactNode) =>
  rtlRender(
    <ToastProvider>
      <ToastProbe />
      {ui}
    </ToastProvider>,
  );

// Справжня телеметрія: `trackEvent` пише у ring-buffer `window.__hubAnalytics`.
let analyticsBase = 0;
const analyticsLog = () =>
  (
    ((window as unknown as { __hubAnalytics?: unknown[] }).__hubAnalytics ??
      []) as { eventName: string; payload: Record<string, unknown> }[]
  ).slice(analyticsBase);

// ── Stubs (same pattern as Dashboard.test.tsx) ───────────────────────────────

vi.mock("../../../core/db/kvStoreBoot", () => ({
  getActiveSqliteKvStore: () => null,
  bootstrapKvStore: () => Promise.resolve(),
}));

vi.mock("../../../core/auth/AuthContext", () => ({
  useAuth: vi.fn(() => ({ user: null })),
  // `usePlan` читає `useAuthOptional` (FUN-1, аудит 2026-09): поза провайдером
  // повертає null — така сама поведінка, як у застосунку без сесії.
  useAuthOptional: vi.fn(() => null),
}));

vi.mock("../hooks/useExerciseCatalog", () => ({
  useExerciseCatalog: vi.fn(() => ({
    exercises: [],
    musclesUk: {},
  })),
}));

vi.mock("../hooks/useWorkouts", () => ({
  useWorkouts: vi.fn(() => ({
    workouts: [],
    loaded: true,
    restoreWorkout: vi.fn(),
  })),
}));

vi.mock("../hooks/useRecovery", () => ({
  useRecovery: vi.fn(() => ({
    by: {},
    list: [],
    ready: [],
    avoid: [],
    wellbeingMult: 1,
    wellbeingSignal: {
      multiplier: 1,
      sleepAgeHours: null,
      energyAgeHours: null,
      usedSleep: false,
      usedEnergy: false,
      stale: false,
      windowHours: 72,
    },
    injurySites: new Set<never>(),
  })),
}));

vi.mock("../hooks/useWorkoutTemplates", () => ({
  useWorkoutTemplates: vi.fn(() => ({
    templates: [],
    loaded: true,
    recentlyUsed: [],
    markTemplateUsed: vi.fn(),
  })),
}));

vi.mock("../hooks/useMonthlyPlan", () => ({
  useMonthlyPlan: vi.fn(() => ({
    days: [],
    todayTemplateId: null,
    reminderEnabled: false,
    reminderHour: 8,
    reminderMinute: 0,
  })),
}));

vi.mock("../hooks/useMeasurements", () => ({
  useMeasurements: vi.fn(() => ({
    entries: [],
  })),
}));

vi.mock("../hooks/useRestDayOverdueInsight", () => ({
  useRestDayOverdueInsight: vi.fn(() => null),
}));

vi.mock("../hooks/usePrPendingInsight", () => ({
  usePrPendingInsight: vi.fn(() => null),
}));

vi.mock("../hooks/usePrLatest", () => ({
  usePrLatest: vi.fn(() => null),
}));

vi.mock("@shared/hooks/useActiveFizrukWorkout", () => ({
  useActiveFizrukWorkout: vi.fn(() => null),
}));

vi.mock("../components/dashboard/HeroCard", () => ({
  HeroCard: ({
    state,
    today,
    streakWeeks,
    weeklyWorkoutsCount,
    onOpenAtlas,
    onStartToday,
    onOpenPlan,
    onOpenTemplates,
    onOpenPrograms,
    cornerSlot,
  }: {
    state: { kind: string };
    today: string;
    streakWeeks: number;
    weeklyWorkoutsCount: number;
    onOpenAtlas: (atlasId: string) => void;
    onStartToday: () => void;
    onOpenPlan: () => void;
    onOpenTemplates: () => void;
    onOpenPrograms: () => void;
    cornerSlot?: React.ReactNode;
  }) => (
    <div data-testid="hero-card" data-hero-kind={state.kind}>
      <span data-testid="hero-today">{today}</span>
      <span data-testid="hero-streak-weeks">{streakWeeks}</span>
      <span data-testid="hero-weekly-workouts">{weeklyWorkoutsCount}</span>
      <button
        type="button"
        data-testid="hero-start-today"
        onClick={onStartToday}
      >
        Start
      </button>
      <button type="button" data-testid="hero-open-plan" onClick={onOpenPlan}>
        Plan
      </button>
      <button
        type="button"
        data-testid="hero-open-templates"
        onClick={onOpenTemplates}
      >
        Templates
      </button>
      <button
        type="button"
        data-testid="hero-open-programs"
        onClick={onOpenPrograms}
      >
        Programs
      </button>
      <button
        type="button"
        data-testid="hero-open-atlas"
        onClick={() => onOpenAtlas("chest")}
      >
        Atlas
      </button>
      {cornerSlot}
    </div>
  ),
}));

vi.mock("../components/dashboard/RecentWorkoutsSection", () => ({
  RecentWorkoutsSection: ({
    recent,
    onSeeAll,
  }: {
    recent: unknown[];
    onSeeAll: () => void;
  }) => (
    <div data-testid="recent-workouts" data-count={recent.length}>
      <button type="button" onClick={onSeeAll}>
        Усі
      </button>
    </div>
  ),
}));

vi.mock("../components/dashboard/PrBadge", () => ({
  PrBadge: () => <div data-testid="pr-badge" />,
  isPrBadgeVisible: (pr: unknown) => pr != null,
}));

// ── Imports under test ───────────────────────────────────────────────────────
import React from "react";
import { Dashboard } from "./Dashboard";
import { useWorkouts } from "../hooks/useWorkouts";
import { __setFizrukReadBootInFlightForTests } from "../hooks/useFizrukSqliteReadBoot";
import { useWorkoutTemplates } from "../hooks/useWorkoutTemplates";
import { useRestDayOverdueInsight } from "../hooks/useRestDayOverdueInsight";
import { usePrPendingInsight } from "../hooks/usePrPendingInsight";
import { useActiveFizrukWorkout } from "@shared/hooks/useActiveFizrukWorkout";
import { useRecovery } from "../hooks/useRecovery";
import type { InjurySiteId } from "@sergeant/fizruk-domain/data";
import { useExerciseCatalog } from "../hooks/useExerciseCatalog";

const mockNavigate = vi.fn();

const defaultProps = {
  onOpenPrograms: vi.fn(),
  activeProgram: null,
  todaySession: null,
  onStartProgramWorkout: vi.fn(),
  onNavigate: mockNavigate,
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  // Прапорець польоту — модульний, тож без скидання він протік би в
  // наступну специфікацію і намалював би скелетон там, де його не чекають.
  __setFizrukReadBootInFlightForTests(false);
});

beforeEach(() => {
  live.toasts = [];
  analyticsBase = (
    (window as unknown as { __hubAnalytics?: unknown[] }).__hubAnalytics ?? []
  ).length;
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-06-04T09:00:00+03:00"));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Dashboard extended coverage", () => {
  // Контракт змінено 2026-09-14 (PR-Z9): скелетон прив'язаний не до
  // «залогінений і дані не приїхали», а до «бут ЗАРАЗ їх везе». Старий
  // варіант не мав виходу, якщо бут упав або не стартував — розбір у
  // застережному блоці всередині `useFizrukSqliteReadBoot`. Тому тести
  // тепер позначають політ явно, замість підміняти його наявністю сесії.
  it("малює скелетон, поки бут читання ще в польоті", () => {
    __setFizrukReadBootInFlightForTests(true);
    vi.mocked(useWorkouts).mockReturnValueOnce({
      workouts: [],
      loaded: false,
      restoreWorkout: vi.fn(),
    } as unknown as ReturnType<typeof useWorkouts>);

    render(<Dashboard {...defaultProps} />);

    // Skeleton root has aria-label="Завантаження дашборду"
    expect(screen.getByLabelText("Завантаження дашборду")).toBeInTheDocument();
    // HeroCard should NOT render while skeleton is shown
    expect(screen.queryByTestId("hero-card")).not.toBeInTheDocument();
  });

  it("малює скелетон, поки шаблони ще вантажаться, а бут у польоті", () => {
    __setFizrukReadBootInFlightForTests(true);
    vi.mocked(useWorkoutTemplates).mockReturnValueOnce({
      templates: [],
      loaded: false,
      recentlyUsed: [],
      markTemplateUsed: vi.fn(),
    } as unknown as ReturnType<typeof useWorkoutTemplates>);

    render(<Dashboard {...defaultProps} />);

    expect(screen.getByLabelText("Завантаження дашборду")).toBeInTheDocument();
  });

  it("renders the quick-start card when templates are available", () => {
    vi.mocked(useWorkoutTemplates).mockReturnValueOnce({
      templates: [
        {
          id: "tpl1",
          name: "Жим лежачи A",
          exerciseIds: [],
        },
      ] as unknown as ReturnType<typeof useWorkoutTemplates>["templates"],
      loaded: true,
      recentlyUsed: [],
      markTemplateUsed: vi.fn(),
      addTemplate: vi.fn(),
      updateTemplate: vi.fn(),
      removeTemplate: vi.fn(),
      restoreTemplate: vi.fn(),
    } as unknown as ReturnType<typeof useWorkoutTemplates>);

    render(<Dashboard {...defaultProps} />);

    // Картка шаблонів. Була «Швидкий старт» — так само називалась кнопка на
    // вкладці «Тренування», яка робила інше (власник 2026-09-16).
    expect(screen.getByLabelText("Шаблони")).toBeInTheDocument();
    expect(screen.getByText("Жим лежачи A")).toBeInTheDocument();
    // Старт — явна дія в рядку («Почати» з назвою шаблону в aria-label), а
    // не тап по всьому рядку; шаблон без вправ у каталозі вимкнений.
    const start = screen.getByRole("button", {
      name: "Почати тренування за шаблоном «Жим лежачи A»",
    });
    expect(start).toHaveTextContent("Почати");
    expect(start).toBeDisabled();
  });

  it("shows 'Нещодавно використані' label when recentlyUsed templates exist", () => {
    const tpl = { id: "tpl1", name: "Присідання", exerciseIds: [] };
    vi.mocked(useWorkoutTemplates).mockReturnValueOnce({
      templates: [tpl] as unknown as ReturnType<
        typeof useWorkoutTemplates
      >["templates"],
      loaded: true,
      recentlyUsed: [tpl] as unknown as ReturnType<
        typeof useWorkoutTemplates
      >["recentlyUsed"],
      markTemplateUsed: vi.fn(),
      addTemplate: vi.fn(),
      updateTemplate: vi.fn(),
      removeTemplate: vi.fn(),
      restoreTemplate: vi.fn(),
    } as unknown as ReturnType<typeof useWorkoutTemplates>);

    render(<Dashboard {...defaultProps} />);

    expect(screen.getByText("Нещодавно використані")).toBeInTheDocument();
  });

  it("shows 'Останні шаблони' label when recentlyUsed is empty", () => {
    const tpl = { id: "tpl1", name: "Планка", exerciseIds: [] };
    vi.mocked(useWorkoutTemplates).mockReturnValueOnce({
      templates: [tpl] as unknown as ReturnType<
        typeof useWorkoutTemplates
      >["templates"],
      loaded: true,
      recentlyUsed: [],
      markTemplateUsed: vi.fn(),
      addTemplate: vi.fn(),
      updateTemplate: vi.fn(),
      removeTemplate: vi.fn(),
      restoreTemplate: vi.fn(),
    } as unknown as ReturnType<typeof useWorkoutTemplates>);

    render(<Dashboard {...defaultProps} />);

    expect(screen.getByText("Останні шаблони")).toBeInTheDocument();
  });

  // N-10 (аудит 2026-09-16): герой і список шаблонів не пропонують одне й
  // те саме тренування двічі - коли герой уже показує конкретний шаблон,
  // рядок цього шаблону зникає зі списку нижче.
  it("hides the recently-used template row that the hero already recommends", () => {
    vi.mocked(useExerciseCatalog).mockReturnValueOnce({
      exercises: [
        {
          id: "bench",
          name: { uk: "Жим лежачи", en: "Bench press" },
          primaryGroup: "chest",
          muscles: { primary: ["pec"], secondary: [] },
        },
      ],
      musclesUk: { pec: "Груди" },
    } as unknown as ReturnType<typeof useExerciseCatalog>);
    vi.mocked(useWorkoutTemplates).mockReturnValueOnce({
      templates: [
        { id: "tpl1", name: "Грудні", exerciseIds: ["bench"] },
        { id: "tpl2", name: "Спина", exerciseIds: ["bench"] },
      ] as unknown as ReturnType<typeof useWorkoutTemplates>["templates"],
      loaded: true,
      recentlyUsed: [
        { id: "tpl1", name: "Грудні", exerciseIds: ["bench"] },
        { id: "tpl2", name: "Спина", exerciseIds: ["bench"] },
      ] as unknown as ReturnType<typeof useWorkoutTemplates>["recentlyUsed"],
      markTemplateUsed: vi.fn(),
      addTemplate: vi.fn(),
      updateTemplate: vi.fn(),
      removeTemplate: vi.fn(),
      restoreTemplate: vi.fn(),
    } as unknown as ReturnType<typeof useWorkoutTemplates>);

    render(<Dashboard {...defaultProps} />);

    // `HeroCard` у цьому файлі замокано і власного `label` не рендерить, тож
    // судити про дубль по кількості входжень назви тут не можна - тест
    // дивиться на СПИСОК: рядок героя зник, сусідній лишився.
    expect(screen.getByTestId("hero-card")).toHaveAttribute(
      "data-hero-kind",
      "today",
    );
    expect(screen.getByText("Нещодавно використані")).toBeInTheDocument();
    expect(screen.queryByText("Грудні")).not.toBeInTheDocument();
    expect(screen.getByText("Спина")).toBeInTheDocument();
  });

  it("drops the whole template card when the hero row was its only row", () => {
    vi.mocked(useExerciseCatalog).mockReturnValueOnce({
      exercises: [
        {
          id: "bench",
          name: { uk: "Жим лежачи", en: "Bench press" },
          primaryGroup: "chest",
          muscles: { primary: ["pec"], secondary: [] },
        },
      ],
      musclesUk: { pec: "Груди" },
    } as unknown as ReturnType<typeof useExerciseCatalog>);
    vi.mocked(useWorkoutTemplates).mockReturnValueOnce({
      templates: [
        { id: "tpl1", name: "Грудні", exerciseIds: ["bench"] },
      ] as unknown as ReturnType<typeof useWorkoutTemplates>["templates"],
      loaded: true,
      recentlyUsed: [
        { id: "tpl1", name: "Грудні", exerciseIds: ["bench"] },
      ] as unknown as ReturnType<typeof useWorkoutTemplates>["recentlyUsed"],
      markTemplateUsed: vi.fn(),
      addTemplate: vi.fn(),
      updateTemplate: vi.fn(),
      removeTemplate: vi.fn(),
      restoreTemplate: vi.fn(),
    } as unknown as ReturnType<typeof useWorkoutTemplates>);

    render(<Dashboard {...defaultProps} />);

    expect(screen.queryByText("Нещодавно використані")).not.toBeInTheDocument();
  });

  it("renders the RecentWorkoutsSection when completed workouts exist", () => {
    vi.mocked(useWorkouts).mockReturnValueOnce({
      workouts: [
        {
          id: "w1",
          startedAt: "2026-06-01T10:00:00Z",
          endedAt: "2026-06-01T11:00:00Z",
          items: [],
          groups: [],
          warmup: null,
          cooldown: null,
          note: "",
        },
      ],
      loaded: true,
      restoreWorkout: vi.fn(),
    } as unknown as ReturnType<typeof useWorkouts>);

    render(<Dashboard {...defaultProps} />);

    expect(screen.getByTestId("recent-workouts")).toBeInTheDocument();
  });

  it("calls onNavigate('workouts') when RecentWorkoutsSection 'see all' is clicked", () => {
    vi.mocked(useWorkouts).mockReturnValueOnce({
      workouts: [
        {
          id: "w1",
          startedAt: "2026-06-01T10:00:00Z",
          endedAt: "2026-06-01T11:00:00Z",
          items: [],
          groups: [],
          warmup: null,
          cooldown: null,
          note: "",
        },
      ],
      loaded: true,
      restoreWorkout: vi.fn(),
    } as unknown as ReturnType<typeof useWorkouts>);

    render(<Dashboard {...defaultProps} />);
    fireEvent.click(screen.getByText("Усі"));
    expect(mockNavigate).toHaveBeenCalledWith("workouts");
  });

  it("renders an InsightCard when a PR-pending insight is active", () => {
    vi.mocked(usePrPendingInsight).mockReturnValueOnce({
      id: "pr-pending",
      module: "fizruk" as const,
      showOn: "module" as const,
      title: "Побий рекорд!",
      subtitle: "Завтра шанс для нового PR",
      askAiPrompt: "Питання про PR",
      action: { type: "navigate", path: "workouts" },
    });

    render(<Dashboard {...defaultProps} />);

    expect(screen.getByText("Побий рекорд!")).toBeInTheDocument();
  });

  it("renders an InsightCard when a rest-day insight is active", () => {
    vi.mocked(useRestDayOverdueInsight).mockReturnValueOnce({
      id: "rest-day-overdue",
      module: "fizruk" as const,
      showOn: "module" as const,
      title: "День відпочинку",
      subtitle: "Ти тренуєшся 5 днів поспіль",
      askAiPrompt: "Питання про відпочинок",
      action: { type: "navigate", path: "workouts" },
    });

    render(<Dashboard {...defaultProps} />);

    expect(screen.getByText("День відпочинку")).toBeInTheDocument();
  });

  it("sets hero state to 'active' when there is an active workout", () => {
    vi.mocked(useActiveFizrukWorkout).mockReturnValueOnce("w-active");
    vi.mocked(useWorkouts).mockReturnValueOnce({
      workouts: [
        {
          id: "w-active",
          startedAt: "2026-06-04T08:00:00Z",
          endedAt: null,
          items: [{ id: "i1" }],
          groups: [],
          warmup: null,
          cooldown: null,
          note: "",
        },
      ],
      loaded: true,
      restoreWorkout: vi.fn(),
    } as unknown as ReturnType<typeof useWorkouts>);

    render(<Dashboard {...defaultProps} />);

    const hero = screen.getByTestId("hero-card");
    expect(hero.getAttribute("data-hero-kind")).toBe("active");
  });

  it("plan confirm sheet opens when tryStartPlan detects a recovery conflict", () => {
    // `recoveryConflictsForExercise` from @sergeant/fizruk-domain checks
    // `by[muscle].status === "red"`.  Set the mock values to match.
    vi.mocked(useExerciseCatalog).mockReturnValueOnce({
      exercises: [
        {
          id: "bench",
          name: { uk: "Жим лежачи", en: "Bench press" },
          primaryGroup: "chest",
          muscles: { primary: ["pec"], secondary: [] },
        },
      ],
      musclesUk: { pec: "Груди" },
    } as unknown as ReturnType<typeof useExerciseCatalog>);
    vi.mocked(useWorkoutTemplates).mockReturnValueOnce({
      templates: [
        // Два шаблони навмисно: перший стає пропозицією героя, і після N-10
        // його рядок зі списку зникає. Тест тут про аркуш підтвердження, а
        // не про дедуп, тож клікати треба саме ДРУГИЙ рядок.
        { id: "tpl1", name: "Грудні", exerciseIds: ["bench"] },
        { id: "tpl2", name: "Спина", exerciseIds: ["bench"] },
      ] as unknown as ReturnType<typeof useWorkoutTemplates>["templates"],
      loaded: true,
      recentlyUsed: [],
      markTemplateUsed: vi.fn(),
      addTemplate: vi.fn(),
      updateTemplate: vi.fn(),
      removeTemplate: vi.fn(),
      restoreTemplate: vi.fn(),
    } as unknown as ReturnType<typeof useWorkoutTemplates>);
    // status "red" triggers hasWarning = true in recoveryConflictsForExercise
    vi.mocked(useRecovery).mockReturnValueOnce({
      by: {
        pec: {
          id: "pec",
          label: "Груди",
          status: "red" as const,
          lastAt: Date.now() - 86400000,
          daysSince: 1,
          load7d: 0,
          fatigue: 0,
        },
      } as ReturnType<typeof useRecovery>["by"],
      list: [],
      ready: [],
      avoid: [],
      wellbeingMult: 1,
      wellbeingSignal: {
        multiplier: 1,
        sleepAgeHours: null,
        energyAgeHours: null,
        usedSleep: false,
        usedEnergy: false,
        stale: false,
        windowHours: 72,
      },
      injurySites: new Set<never>(),
    } as ReturnType<typeof useRecovery>);

    render(<Dashboard {...defaultProps} />);

    // Click the template button — recovery conflict → plan confirm sheet opens
    fireEvent.click(
      screen.getByRole("button", {
        name: /Почати тренування за шаблоном «Спина»/,
      }),
    );

    // Sheet title "Мʼязи ще відновлюються" should appear
    expect(screen.getByText("Мʼязи ще відновлюються")).toBeInTheDocument();
    expect(screen.getByText("Скасувати")).toBeInTheDocument();
    expect(screen.getByText("Почати все одно")).toBeInTheDocument();
  });

  it("позначка болю на зоні вправи теж зупиняє старт плану (ADR-0083)", () => {
    // Втоми немає (`by` порожній): аркуш має відкрити саме травма. До фіксу
    // `tryStartPlan` не передавав `rec.injurySites`, і шаблон стартував.
    const catalogImpl = vi.mocked(useExerciseCatalog).getMockImplementation();
    const recoveryImpl = vi.mocked(useRecovery).getMockImplementation();
    vi.mocked(useExerciseCatalog).mockImplementation(
      () =>
        ({
          exercises: [
            {
              id: "bench_press_barbell",
              name: { uk: "Жим лежачи", en: "Bench press" },
              primaryGroup: "chest",
              muscles: { primary: ["pectoralis_major"], secondary: [] },
            },
          ],
          musclesUk: { pectoralis_major: "Груди" },
        }) as unknown as ReturnType<typeof useExerciseCatalog>,
    );
    vi.mocked(useRecovery).mockImplementation(
      () =>
        ({
          ...recoveryImpl!(),
          injurySites: new Set<InjurySiteId>(["shoulder"]),
        }) as ReturnType<typeof useRecovery>,
    );
    vi.mocked(useWorkoutTemplates).mockReturnValueOnce({
      templates: [
        { id: "tpl1", name: "Грудні", exerciseIds: ["bench_press_barbell"] },
        { id: "tpl2", name: "Спина", exerciseIds: ["bench_press_barbell"] },
      ] as unknown as ReturnType<typeof useWorkoutTemplates>["templates"],
      loaded: true,
      recentlyUsed: [],
      markTemplateUsed: vi.fn(),
      addTemplate: vi.fn(),
      updateTemplate: vi.fn(),
      removeTemplate: vi.fn(),
      restoreTemplate: vi.fn(),
    } as unknown as ReturnType<typeof useWorkoutTemplates>);
    try {
      render(<Dashboard {...defaultProps} />);
      fireEvent.click(
        screen.getByRole("button", {
          name: /Почати тренування за шаблоном «Спина»/,
        }),
      );
      expect(screen.getByText("Є позначка болю")).toBeInTheDocument();
      expect(screen.queryByText("Мʼязи ще відновлюються")).toBeNull();
    } finally {
      vi.mocked(useExerciseCatalog).mockImplementation(catalogImpl!);
      vi.mocked(useRecovery).mockImplementation(recoveryImpl!);
    }
  });
});

describe("Dashboard — navigation callbacks", () => {
  // `openBody`/`onOpenProgress` were call sites owned only by that old
  // strip; the readiness row's navigation target became `onOpenAtlas`
  // (рішення 4) — hero rows now open the atlas focused on the tapped group
  // instead of «Тіло». Прогрес лишається доступний з таббару без окремого
  // входу.
  it("calls onNavigate('atlas/<id>') via HeroCard's onOpenAtlas", () => {
    render(<Dashboard {...defaultProps} />);
    fireEvent.click(screen.getByTestId("hero-open-atlas"));
    expect(mockNavigate).toHaveBeenCalledWith("atlas/chest");
  });

  it("calls onNavigate('workouts') via HeroCard open-plan button", () => {
    render(<Dashboard {...defaultProps} />);
    fireEvent.click(screen.getByTestId("hero-open-plan"));
    expect(mockNavigate).toHaveBeenCalledWith("workouts");
  });

  it("closes the plan confirm sheet when Скасувати is clicked", () => {
    vi.mocked(useExerciseCatalog).mockReturnValueOnce({
      exercises: [
        {
          id: "bench",
          name: { uk: "Жим лежачи", en: "Bench press" },
          primaryGroup: "chest",
          muscles: { primary: ["pec"], secondary: [] },
        },
      ],
      musclesUk: { pec: "Груди" },
    } as unknown as ReturnType<typeof useExerciseCatalog>);
    vi.mocked(useWorkoutTemplates).mockReturnValueOnce({
      templates: [
        // Два шаблони навмисно: перший стає пропозицією героя, і після N-10
        // його рядок зі списку зникає. Тест тут про аркуш підтвердження, а
        // не про дедуп, тож клікати треба саме ДРУГИЙ рядок.
        { id: "tpl1", name: "Грудні", exerciseIds: ["bench"] },
        { id: "tpl2", name: "Спина", exerciseIds: ["bench"] },
      ] as unknown as ReturnType<typeof useWorkoutTemplates>["templates"],
      loaded: true,
      recentlyUsed: [],
      markTemplateUsed: vi.fn(),
      addTemplate: vi.fn(),
      updateTemplate: vi.fn(),
      removeTemplate: vi.fn(),
      restoreTemplate: vi.fn(),
    } as unknown as ReturnType<typeof useWorkoutTemplates>);
    vi.mocked(useRecovery).mockReturnValueOnce({
      by: {
        pec: {
          id: "pec",
          label: "Груди",
          status: "red" as const,
          lastAt: Date.now() - 86400000,
          daysSince: 1,
          load7d: 0,
          fatigue: 0,
        },
      } as ReturnType<typeof useRecovery>["by"],
      list: [],
      ready: [],
      avoid: [],
      wellbeingMult: 1,
      wellbeingSignal: {
        multiplier: 1,
        sleepAgeHours: null,
        energyAgeHours: null,
        usedSleep: false,
        usedEnergy: false,
        stale: false,
        windowHours: 72,
      },
      injurySites: new Set<never>(),
    } as ReturnType<typeof useRecovery>);

    render(<Dashboard {...defaultProps} />);
    fireEvent.click(
      screen.getByRole("button", {
        name: /Почати тренування за шаблоном «Спина»/,
      }),
    );
    // Sheet is now open
    expect(screen.getByText("Мʼязи ще відновлюються")).toBeInTheDocument();
    // Click Скасувати to dismiss
    fireEvent.click(screen.getByText("Скасувати"));
    // Sheet should be gone
    expect(
      screen.queryByText("Мʼязи ще відновлюються"),
    ).not.toBeInTheDocument();
  });

  it("calls onNavigate('workouts') when InsightCard is activated", () => {
    vi.mocked(usePrPendingInsight).mockReturnValueOnce({
      id: "pr-pending",
      module: "fizruk" as const,
      showOn: "module" as const,
      title: "Побий рекорд!",
      subtitle: "Завтра шанс для нового PR",
      askAiPrompt: "Питання про PR",
      action: { type: "navigate", path: "workouts" },
    });

    render(<Dashboard {...defaultProps} />);
    // The InsightCard activate button wraps title + subtitle text.
    // Clicking the title fires onActivate → onNavigate("workouts").
    fireEvent.click(screen.getByText("Побий рекорд!"));
    expect(mockNavigate).toHaveBeenCalledWith("workouts");
  });

  it("веде на КАНОНІЧНИЙ маршрут шаблонів, а не на 'workouts' із прапорцем", () => {
    // PR-Z8. Раніше цей шлях писав `fizruk_workouts_mode=templates` у
    // sessionStorage і навігував на `workouts`: на екрані були «Шаблони»,
    // а в адресі — `/fizruk/workouts`. Наслідки бачила людина, не код:
    // браузерне «назад» виходило з модуля, а перезавантаження давало інший
    // екран, бо прапорець споживався на читанні.
    render(<Dashboard {...defaultProps} />);
    fireEvent.click(screen.getByTestId("hero-open-templates"));
    expect(mockNavigate).toHaveBeenCalledWith("templates");
    expect(mockNavigate).not.toHaveBeenCalledWith("workouts");
  });
});

describe("Dashboard — Продовжити confirm flow", () => {
  function setupRecoveryConflict() {
    vi.mocked(useExerciseCatalog).mockReturnValueOnce({
      exercises: [
        {
          id: "squat",
          name: { uk: "Присідання", en: "Squat" },
          primaryGroup: "quads",
          muscles: { primary: ["quad"], secondary: [] },
        },
      ],
      musclesUk: { quad: "Квадрицепс" },
    } as unknown as ReturnType<typeof useExerciseCatalog>);
    vi.mocked(useWorkoutTemplates).mockReturnValueOnce({
      templates: [
        // Другий шаблон - з тієї ж причини, що вище: перший забирає герой,
        // і після N-10 його рядок зі списку зникає.
        { id: "leg-day", name: "Ноги", exerciseIds: ["squat"] },
        { id: "arm-day", name: "Руки", exerciseIds: ["squat"] },
      ] as unknown as ReturnType<typeof useWorkoutTemplates>["templates"],
      loaded: true,
      recentlyUsed: [],
      markTemplateUsed: vi.fn(),
      addTemplate: vi.fn(),
      updateTemplate: vi.fn(),
      removeTemplate: vi.fn(),
      restoreTemplate: vi.fn(),
    } as unknown as ReturnType<typeof useWorkoutTemplates>);
    vi.mocked(useRecovery).mockReturnValueOnce({
      by: {
        quad: {
          id: "quad",
          label: "Квадрицепс",
          status: "red" as const,
          lastAt: Date.now() - 86400000,
          daysSince: 1,
          load7d: 0,
          fatigue: 0,
        },
      } as ReturnType<typeof useRecovery>["by"],
      list: [],
      ready: [],
      avoid: [],
      wellbeingMult: 1,
      wellbeingSignal: {
        multiplier: 1,
        sleepAgeHours: null,
        energyAgeHours: null,
        usedSleep: false,
        usedEnergy: false,
        stale: false,
        windowHours: 72,
      },
      injurySites: new Set<never>(),
    } as ReturnType<typeof useRecovery>);
  }

  it("clicking Продовжити in confirm sheet opens the new workout route and closes sheet", () => {
    const restoreWorkout = vi.fn();
    // Use mockReturnValue (not Once) so re-renders after state changes also get the right createWorkout
    vi.mocked(useWorkouts).mockReturnValue({
      workouts: [],
      loaded: true,
      restoreWorkout,
    } as unknown as ReturnType<typeof useWorkouts>);
    setupRecoveryConflict();

    render(<Dashboard {...defaultProps} />);
    fireEvent.click(
      screen.getByRole("button", {
        name: /Почати тренування за шаблоном «Руки»/,
      }),
    );
    expect(screen.getByText("Мʼязи ще відновлюються")).toBeInTheDocument();

    fireEvent.click(screen.getByText("Почати все одно"));

    // Sheet closes
    expect(
      screen.queryByText("Мʼязи ще відновлюються"),
    ).not.toBeInTheDocument();
    // Lands straight in the freshly created session
    const started = restoreWorkout.mock.calls[0]![0] as { id: string };
    expect(mockNavigate).toHaveBeenCalledWith(`workout/${started.id}`);
  });
});

describe("Dashboard — program primaryAction hero state", () => {
  it("calls onStartProgramWorkout when handleStartPrimary is triggered with a program", () => {
    const onStartProgramWorkout = vi.fn();
    const activeProgram = {
      name: "Сила А",
      sessions: {
        day1: {
          name: "День 1",
          exerciseIds: ["bench"],
        },
      },
    } as unknown as import("@sergeant/fizruk-domain/domain").TrainingProgramDef;
    const todaySession = { sessionKey: "day1", name: "День 1", slot: 0 };

    render(
      <Dashboard
        {...defaultProps}
        onStartProgramWorkout={onStartProgramWorkout}
        activeProgram={activeProgram}
        todaySession={todaySession}
      />,
    );
    fireEvent.click(screen.getByTestId("hero-start-today"));
    expect(onStartProgramWorkout).toHaveBeenCalledWith(
      expect.objectContaining({ name: "День 1" }),
      activeProgram,
      0,
    );
  });
});

describe("Dashboard — starting a plan while another workout is active", () => {
  function renderConflict() {
    const restoreWorkout = vi.fn();
    const endWorkout = vi.fn();
    const deleteWorkout = vi.fn();
    vi.mocked(useActiveFizrukWorkout).mockReturnValue("w-active");
    vi.mocked(useWorkouts).mockReturnValue({
      workouts: [
        {
          id: "w-active",
          // Забуте вчорашнє тренування (>12 год до зафіксованого «зараз»).
          startedAt: "2026-06-03T08:00:00Z",
          endedAt: null,
          items: [],
        },
      ],
      loaded: true,
      restoreWorkout,
      endWorkout,
      deleteWorkout,
    } as unknown as ReturnType<typeof useWorkouts>);
    vi.mocked(useExerciseCatalog).mockReturnValue({
      exercises: [
        {
          id: "squat",
          name: { uk: "Присідання" },
          primaryGroup: "legs",
          muscles: { primary: ["quad"], secondary: [] },
        },
      ],
      musclesUk: {},
    } as unknown as ReturnType<typeof useExerciseCatalog>);
    vi.mocked(useWorkoutTemplates).mockReturnValue({
      templates: [{ id: "tpl", name: "Ноги", exerciseIds: ["squat"] }],
      loaded: true,
      recentlyUsed: [],
      markTemplateUsed: vi.fn(),
    } as unknown as ReturnType<typeof useWorkoutTemplates>);
    render(<Dashboard {...defaultProps} />);
    return { restoreWorkout, endWorkout, deleteWorkout };
  }

  it("finishes the active workout, then starts the selected plan", () => {
    const { restoreWorkout, endWorkout, deleteWorkout } = renderConflict();
    fireEvent.click(screen.getByTestId("hero-start-today"));
    expect(screen.getByText("Уже є активне тренування")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Завершити старе й почати нове" }),
    );

    // Фікстура стартувала місяці тому: «Завершити» не закриває її мовчки
    // «зараз», а питає про кінець (data-37), і нове ще не створене.
    expect(screen.getByText("Тренування вийшло задовгим")).toBeInTheDocument();
    expect(endWorkout).not.toHaveBeenCalled();
    expect(restoreWorkout).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Лишити як є" }));
    expect(endWorkout).toHaveBeenCalledWith("w-active");
    expect(deleteWorkout).not.toHaveBeenCalled();
    expect(restoreWorkout).toHaveBeenCalledTimes(1);
    const started = restoreWorkout.mock.calls[0]![0] as {
      id: string;
      items: { exerciseId: string }[];
    };
    expect(started.items[0]).toMatchObject({ exerciseId: "squat" });
    expect(mockNavigate).toHaveBeenCalledWith(`workout/${started.id}`);
  });

  it("discards the active workout when that resolution is chosen", () => {
    const { restoreWorkout, deleteWorkout, endWorkout } = renderConflict();
    fireEvent.click(screen.getByTestId("hero-start-today"));
    fireEvent.click(
      screen.getByRole("button", { name: "Викинути старе й почати нове" }),
    );

    expect(deleteWorkout).toHaveBeenCalledWith("w-active");
    // Видалення з undo-тостом, не голе (знімок до `deleteWorkout`).
    expect(live.toasts).toHaveLength(1);
    expect(endWorkout).not.toHaveBeenCalled();
    expect(restoreWorkout).toHaveBeenCalledTimes(1);
    const started = restoreWorkout.mock.calls[0]![0] as { id: string };
    expect(mockNavigate).toHaveBeenCalledWith(`workout/${started.id}`);
  });
});

describe("Dashboard — старт шаблону одним записом", () => {
  it("переносить групи (суперсети) шаблону й шле подію started", () => {
    const restoreWorkout = vi.fn();
    vi.mocked(useActiveFizrukWorkout).mockReturnValue(null);
    vi.mocked(useWorkouts).mockReturnValue({
      workouts: [],
      loaded: true,
      restoreWorkout,
    } as unknown as ReturnType<typeof useWorkouts>);
    vi.mocked(useExerciseCatalog).mockReturnValue({
      exercises: [
        { id: "a", name: { uk: "А" }, primaryGroup: "legs", muscles: {} },
        { id: "b", name: { uk: "Б" }, primaryGroup: "legs", muscles: {} },
      ],
      musclesUk: {},
    } as unknown as ReturnType<typeof useExerciseCatalog>);
    vi.mocked(useWorkoutTemplates).mockReturnValue({
      templates: [
        { id: "t1", name: "Перший", exerciseIds: ["a"] },
        {
          id: "t2",
          name: "Суперсет",
          exerciseIds: ["a", "b"],
          groups: [
            { id: "g", type: "superset", exerciseIds: ["a", "b"], restSec: 30 },
          ],
        },
      ],
      loaded: true,
      recentlyUsed: [],
      markTemplateUsed: vi.fn(),
    } as unknown as ReturnType<typeof useWorkoutTemplates>);
    render(<Dashboard {...defaultProps} />);
    fireEvent.click(
      screen.getByRole("button", {
        name: /Почати тренування за шаблоном «Суперсет»/,
      }),
    );
    expect(restoreWorkout).toHaveBeenCalledTimes(1);
    const started = restoreWorkout.mock.calls[0]![0] as {
      id: string;
      items: { id: string }[];
      groups: { itemIds: string[] }[];
    };
    expect(started.groups).toHaveLength(1);
    expect(started.groups[0]!.itemIds).toEqual(started.items.map((i) => i.id));
    expect(
      analyticsLog().filter((e) => e.eventName === "fizruk_workout_started"),
    ).toEqual([expect.objectContaining({ payload: { source: "template" } })]);
  });
});
