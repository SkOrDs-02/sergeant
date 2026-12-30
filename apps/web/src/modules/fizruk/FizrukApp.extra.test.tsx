// @vitest-environment jsdom
/**
 * Extra coverage for FizrukApp — branches left thin in the smoke suite:
 * pwaAction start_workout, first-run markSeen, bottom-nav visibility,
 * contextual back targets, page routing props, and nav onChange.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  render as rtlRender,
  screen,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import type { ReactElement } from "react";
import { ToastProvider } from "@shared/hooks/useToast";

// `useResolveActiveWorkout` читає тости (undo після «Викинути»): рендеримо
// у справжньому ToastProvider замість мока `useToast`.
const render = (ui: ReactElement) => rtlRender(ui, { wrapper: ToastProvider });

// ── Stable mock references ────────────────────────────────────────────────────

const navigateMock = vi.fn();

const markSeenMock = vi.fn();

// ── Heavy hook stubs ─────────────────────────────────────────────────────────

vi.mock("../../core/db/kvStoreBoot", () => ({
  getActiveSqliteKvStore: () => null,
  bootstrapKvStore: () => Promise.resolve(),
}));

vi.mock("./hooks/useFizrukDualWriteBoot", () => ({
  useFizrukDualWriteBoot: vi.fn(),
}));

vi.mock("./hooks/useFizrukSqliteReadBoot", () => ({
  useFizrukSqliteReadBoot: vi.fn(),
}));

vi.mock("./hooks/useFizrukWorkoutReminder", () => ({
  useFizrukWorkoutReminder: vi.fn(),
}));

vi.mock("./hooks/useFizrukProgramStart", () => ({
  useFizrukProgramStart: vi.fn(() => vi.fn()),
}));

vi.mock("./hooks/useWorkouts", () => ({
  useWorkouts: vi.fn(() => ({
    workouts: [],
    loaded: true,
    createWorkout: vi.fn(),
    addItem: vi.fn(),
  })),
  FIZRUK_WORKOUTS_STORAGE_ERROR: "fizruk-workouts-storage-error",
}));

vi.mock("./hooks/useExerciseCatalog", () => ({
  useExerciseCatalog: vi.fn(() => ({
    exercises: [],
    musclesUk: {},
  })),
}));

vi.mock("./hooks/useMonthlyPlan", () => ({
  useMonthlyPlan: vi.fn(() => ({
    days: [],
    todayTemplateId: null,
    reminderEnabled: false,
    reminderHour: 8,
    reminderMinute: 0,
  })),
}));

vi.mock("./hooks/useTrainingProgram", () => ({
  useTrainingProgram: vi.fn(() => ({
    activeProgramId: null,
    activeProgram: null,
    todaySession: null,
    activateProgram: vi.fn(),
    deactivateProgram: vi.fn(),
  })),
}));

vi.mock("../../core/onboarding/useModuleFirstRun", () => ({
  useModuleFirstRun: vi.fn(() => ({
    firstRun: false,
    markSeen: markSeenMock,
  })),
}));

vi.mock("./hooks/useFizrukRoute", () => ({
  useFizrukRoute: vi.fn(() => ({
    page: "dashboard",
    segments: [],
    navigate: navigateMock,
  })),
}));

vi.mock("./components/workouts/RestTimerOverlayConnected", () => ({
  RestTimerOverlayConnected: () => null,
}));

vi.mock("@shared/components/layout", async () => {
  const actual = await vi.importActual<
    typeof import("@shared/components/layout")
  >("@shared/components/layout");
  return {
    ...actual,
    StorageErrorBanner: () => null,
  };
});

vi.mock("@shared/components/ui/ModuleBottomNav", () => ({
  ModuleBottomNav: ({
    activeId,
    onChange,
    ariaLabel,
  }: {
    activeId: string;
    items: unknown[];
    onChange: (id: string) => void;
    module: string;
    ariaLabel: string;
  }) => (
    <nav aria-label={ariaLabel} data-testid="fizruk-nav">
      <span data-testid="active-page">{activeId}</span>
      <button
        type="button"
        data-testid="nav-workouts"
        onClick={() => onChange("workouts")}
      >
        Тренування
      </button>
      <button
        type="button"
        data-testid="nav-body"
        onClick={() => onChange("body")}
      >
        Моє тіло
      </button>
    </nav>
  ),
}));

vi.mock("./shell/FizrukRouter", () => ({
  FizrukRouter: ({
    page,
    exerciseId,
    quickStartRequest,
    onRequestStart,
    onNavigate,
  }: {
    page: string;
    exerciseId?: string;
    quickStartRequest?: number;
    onRequestStart?: () => void;
    onNavigate: (target: string) => void;
  }) => (
    <div
      data-testid="fizruk-router"
      data-page={page}
      data-exercise-id={exerciseId ?? ""}
      data-quick-start-request={quickStartRequest ?? 0}
    >
      <button
        type="button"
        data-testid="router-request-start"
        onClick={() => onRequestStart?.()}
      >
        start
      </button>
      <button
        type="button"
        data-testid="router-navigate-programs"
        onClick={() => onNavigate("programs")}
      >
        programs
      </button>
    </div>
  ),
}));

// ── Imports under test (must come after vi.mock declarations) ─────────────────

import FizrukApp from "./FizrukApp";
import { useWorkouts } from "./hooks/useWorkouts";
import { useFizrukRoute } from "./hooks/useFizrukRoute";
import { useTrainingProgram } from "./hooks/useTrainingProgram";
import { useModuleFirstRun } from "../../core/onboarding/useModuleFirstRun";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

// ── pwaAction ─────────────────────────────────────────────────────────────────

describe("FizrukApp (extra) — pwaAction='start_workout'", () => {
  it("navigates to workouts when the action arrives", async () => {
    const onPwaActionConsumed = vi.fn();
    const { rerender } = render(
      <FizrukApp onPwaActionConsumed={onPwaActionConsumed} />,
    );
    rerender(
      <FizrukApp
        pwaAction="start_workout"
        onPwaActionConsumed={onPwaActionConsumed}
      />,
    );
    await waitFor(() => {
      expect(navigateMock).toHaveBeenCalledWith("workouts");
    });
    await waitFor(() => {
      expect(onPwaActionConsumed).toHaveBeenCalled();
    });
  });

  it("кнопка «Почати тренування» на Огляді веде на «Тренування» і просить аркуш, нічого не створюючи", () => {
    render(<FizrukApp />);
    expect(
      screen
        .getByTestId("fizruk-router")
        .getAttribute("data-quick-start-request"),
    ).toBe("0");
    fireEvent.click(screen.getByTestId("router-request-start"));
    expect(navigateMock).toHaveBeenCalledWith("workouts");
    expect(navigateMock).not.toHaveBeenCalledWith(
      expect.stringMatching(/^workout\//),
    );
    expect(
      screen
        .getByTestId("fizruk-router")
        .getAttribute("data-quick-start-request"),
    ).toBe("1");
  });

  it("ignores unknown pwaAction values", async () => {
    const onPwaActionConsumed = vi.fn();
    const { rerender } = render(
      <FizrukApp onPwaActionConsumed={onPwaActionConsumed} />,
    );
    rerender(
      <FizrukApp
        pwaAction="unknown_action"
        onPwaActionConsumed={onPwaActionConsumed}
      />,
    );
    await waitFor(() => {
      expect(onPwaActionConsumed).not.toHaveBeenCalled();
    });
    expect(navigateMock).not.toHaveBeenCalledWith("workouts");
  });
});

// ── First-run markSeen ────────────────────────────────────────────────────────

describe("FizrukApp (extra) — first-run markSeen", () => {
  it("calls markSeen on mount when firstRun is true", async () => {
    vi.mocked(useModuleFirstRun).mockReturnValueOnce({
      firstRun: true,
      markSeen: markSeenMock,
    });
    render(<FizrukApp />);
    await waitFor(() => {
      expect(markSeenMock).toHaveBeenCalled();
    });
  });

  it("does not call markSeen when firstRun is false", () => {
    vi.mocked(useModuleFirstRun).mockReturnValueOnce({
      firstRun: false,
      markSeen: markSeenMock,
    });
    render(<FizrukApp />);
    expect(markSeenMock).not.toHaveBeenCalled();
  });
});

// ── Bottom nav visibility ─────────────────────────────────────────────────────

describe("FizrukApp (extra) — bottom nav visibility", () => {
  it("відкриває синхронізоване тренування без локального вказівника", () => {
    const current = vi.mocked(useWorkouts)();
    vi.mocked(useWorkouts).mockReturnValueOnce({
      ...current,
      workouts: [
        {
          id: "closed",
          startedAt: "2026-12-28T08:00:00Z",
          endedAt: "2026-12-28T09:00:00Z",
          items: [],
          groups: [],
          warmup: null,
          cooldown: null,
          note: "",
        },
        {
          groups: [],
          warmup: null,
          cooldown: null,
          note: "",
          id: "synced",
          startedAt: "2026-12-28T10:00:00Z",
          endedAt: null,
          items: [],
        },
      ],
    });
    render(<FizrukApp />);
    fireEvent.click(
      screen.getByRole("button", { name: "Продовжити тренування" }),
    );
    expect(navigateMock).toHaveBeenCalledWith("workout/synced");
  });

  it("shows bottom nav on dashboard", () => {
    vi.mocked(useFizrukRoute).mockReturnValueOnce({
      page: "dashboard",
      segments: [],
      navigate: navigateMock,
    });
    render(<FizrukApp />);
    expect(screen.getByTestId("fizruk-nav")).toBeInTheDocument();
  });

  // V-7 chrome audit: Атлас and Вправа used to hide the bottom nav
  // entirely, so those two routes were chrome dead-ends reachable only
  // via the header's contextual «←» arrow — no way to jump sideways to
  // another module section without first backing out. They're full peer
  // screens like the rest of Fizruk, so the nav now stays present there
  // too, highlighting the tab that owns them (see `fizrukNav.test.tsx`
  // for the id-mapping coverage).
  it.each([
    ["atlas", "body"],
    ["exercise", "workouts"],
  ] as const)(
    "shows bottom nav on the %s page, active tab %s",
    (page, expectedActive) => {
      vi.mocked(useFizrukRoute).mockReturnValueOnce({
        page,
        segments: page === "exercise" ? ["ex-1"] : [],
        navigate: navigateMock,
      });
      render(<FizrukApp />);
      expect(screen.getByTestId("fizruk-nav")).toBeInTheDocument();
      expect(screen.getByTestId("active-page").textContent).toBe(
        expectedActive,
      );
    },
  );

  it.each(["workouts", "progress", "body"] as const)(
    "shows bottom nav on the %s page",
    (page) => {
      vi.mocked(useFizrukRoute).mockReturnValueOnce({
        page,
        segments: [],
        navigate: navigateMock,
      });
      render(<FizrukApp />);
      expect(screen.getByTestId("fizruk-nav")).toBeInTheDocument();
      expect(screen.getByTestId("active-page").textContent).toBe(page);
    },
  );

  // V-7: «Заміри» has its own page and its own contextual back arrow
  // (`FizrukHeader.backLabelFor`), but no tab of its own — before this
  // fix `activeId={page}` sent "measurements" straight through and
  // matched nothing in `FIZRUK_NAV`, so the nav rendered with no active
  // tab highlighted at all.
  it("shows bottom nav on the measurements page with «progress» as the active tab", () => {
    vi.mocked(useFizrukRoute).mockReturnValueOnce({
      page: "measurements",
      segments: [],
      navigate: navigateMock,
    });
    render(<FizrukApp />);
    expect(screen.getByTestId("fizruk-nav")).toBeInTheDocument();
    expect(screen.getByTestId("active-page").textContent).toBe("progress");
  });
});

// ── Bottom nav onChange ───────────────────────────────────────────────────────

describe("FizrukApp (extra) — bottom nav onChange", () => {
  it("calls navigate when a nav item is tapped", () => {
    render(<FizrukApp />);
    fireEvent.click(screen.getByTestId("nav-workouts"));
    expect(navigateMock).toHaveBeenCalledWith("workouts");
  });
});

// ── Contextual back targets ───────────────────────────────────────────────────

describe("FizrukApp (extra) — contextual back navigation", () => {
  it.each([
    ["atlas", "Моє тіло", "body"],
    ["exercise", "Тренування", "workouts"],
    ["measurements", "Прогрес", "progress"],
  ] as const)(
    "navigates from %s back to %s via contextual back",
    (page, backLabel, expectedTarget) => {
      vi.mocked(useFizrukRoute).mockReturnValueOnce({
        page,
        segments: page === "exercise" ? ["ex-1"] : [],
        navigate: navigateMock,
      });
      render(<FizrukApp />);
      fireEvent.click(
        screen.getByRole("button", { name: `Назад: ${backLabel}` }),
      );
      expect(navigateMock).toHaveBeenCalledWith(expectedTarget, {
        back: true,
      });
    },
  );
});

// ── Page routing props ────────────────────────────────────────────────────────

describe("FizrukApp (extra) — page routing", () => {
  it.each([
    "dashboard",
    "workouts",
    "progress",
    "body",
    "programs",
    "measurements",
    "atlas",
  ] as const)("passes page=%s to FizrukRouter", (page) => {
    vi.mocked(useFizrukRoute).mockReturnValueOnce({
      page,
      segments: [],
      navigate: navigateMock,
    });
    render(<FizrukApp />);
    expect(screen.getByTestId("fizruk-router")).toHaveAttribute(
      "data-page",
      page,
    );
  });

  it("passes exerciseId from route segments on the exercise page", () => {
    vi.mocked(useFizrukRoute).mockReturnValueOnce({
      page: "exercise",
      segments: ["bench-press-123"],
      navigate: navigateMock,
    });
    render(<FizrukApp />);
    expect(screen.getByTestId("fizruk-router")).toHaveAttribute(
      "data-exercise-id",
      "bench-press-123",
    );
  });

  it("omits exerciseId when the exercise page has no segment", () => {
    vi.mocked(useFizrukRoute).mockReturnValueOnce({
      page: "exercise",
      segments: [],
      navigate: navigateMock,
    });
    render(<FizrukApp />);
    expect(screen.getByTestId("fizruk-router")).toHaveAttribute(
      "data-exercise-id",
      "",
    );
  });

  it("forwards onNavigate from FizrukRouter to useFizrukRoute.navigate", () => {
    render(<FizrukApp />);
    fireEvent.click(screen.getByTestId("router-navigate-programs"));
    expect(navigateMock).toHaveBeenCalledWith("programs");
  });
});

// ── Header callbacks ──────────────────────────────────────────────────────────

describe("FizrukApp (extra) — header callbacks", () => {
  it("calls onGoToHub from the hub button on dashboard, without a back arrow", () => {
    const onGoToHub = vi.fn();
    render(<FizrukApp onGoToHub={onGoToHub} />);
    expect(screen.queryByLabelText("Назад")).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("На хаб"));
    expect(onGoToHub).toHaveBeenCalled();
  });

  it("keeps the assistant in the header and settings in the «Модулі» sheet", () => {
    const onOpenSettings = vi.fn();
    render(<FizrukApp onOpenSettings={onOpenSettings} />);
    expect(
      screen.queryByLabelText("Налаштування модуля"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Відкрити Сержанта" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("module-header-title"));
    fireEvent.click(
      screen.getByRole("button", { name: "Налаштування модуля" }),
    );
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it("shows contextual page title on atlas", () => {
    vi.mocked(useFizrukRoute).mockReturnValueOnce({
      page: "atlas",
      segments: [],
      navigate: navigateMock,
    });
    render(<FizrukApp />);
    // Назва сторінки стоїть у шапці один раз (2026-12-23).
    expect(screen.getByTestId("module-header-title")).toHaveTextContent(
      "Стан мʼязів",
    );
  });

  it("шапка «Програм» несе назву сторінки, не активну програму", () => {
    vi.mocked(useFizrukRoute).mockReturnValueOnce({
      page: "programs",
      segments: [],
      navigate: navigateMock,
    });
    vi.mocked(useTrainingProgram).mockReturnValueOnce({
      programs: [],
      activeProgramId: "prog-1",
      activeProgram: { name: "Сила 5×5" } as ReturnType<
        typeof useTrainingProgram
      >["activeProgram"],
      todaySession: null,
      restSession: null,
      programWeek: null,
      activateProgram: vi.fn(),
      deactivateProgram: vi.fn(),
    });
    render(<FizrukApp />);
    // Назва модуля — хром оболонки, свідомо не заголовок (#527).
    expect(screen.getByTestId("module-header-title")).toHaveTextContent(
      "Програми",
    );
    expect(screen.queryByText("Активна: Сила 5×5")).not.toBeInTheDocument();
  });
});

// ── Session mode (спека fizruk-active-session.md, рішення 1) ─────────────────

describe("FizrukApp (extra) — session mode on the workout page", () => {
  // Активне тренування — сесія, не сторінка: шапка модуля й нижня навігація
  // тут не рендеряться (свідомо відмінно від V-7 для Атласу/Вправи —
  // ті рівноправні екрани, ця — модальний крок). Вихід — «Згорнути» у
  // верхній смузі самої сесії.
  it("hides the module header and bottom nav on /fizruk/workout/<id>", () => {
    vi.mocked(useFizrukRoute).mockReturnValueOnce({
      page: "workout",
      segments: ["w-1"],
      navigate: navigateMock,
    });
    render(<FizrukApp />);
    expect(screen.queryByTestId("fizruk-nav")).toBeNull();
    expect(screen.queryByText("Фізрук")).toBeNull();
    expect(screen.getByTestId("fizruk-router").getAttribute("data-page")).toBe(
      "workout",
    );
  });
});
