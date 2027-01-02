/**
 * HubDashboard — one-hero rule tests.
 *
 * Verifies the FTUX priority chain: `FirstActionHeroCard` >
 * `SoftAuthPromptCard` > `TodayFocusCard`. Each frame renders at most
 * one hero. When no recommendation is available `TodayFocusCard`
 * intentionally renders nothing — the bento module rows below already
 * handle quick-add, so a chip fallback would just duplicate them.
 */

import { ApiClientProvider } from "@sergeant/api-client/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react-native";
import { Animated } from "react-native";

import {
  ANALYTICS_EVENTS,
  FIRST_ACTION_PENDING_KEY,
  FIRST_REAL_ENTRY_KEY,
  FIRST_REAL_ENTRY_SOURCES,
  SOFT_AUTH_DISMISSED_KEY,
  STORAGE_KEYS,
  type Rec,
} from "@sergeant/shared";

import { HubDashboard } from "./HubDashboard";
import * as coachInsightHooks from "./useCoachInsight";
import * as digestHooks from "./useWeeklyDigest";
import { apiClient } from "@/api/apiClient";
import { _getMMKVInstance } from "@/lib/storage";
import { ToastProvider } from "@/components/ui/Toast";

jest.mock("expo-router", () => ({
  router: { push: jest.fn() },
}));

// --- HubModuleStorageBoot hook mocks ---
// Mock the seven boot hooks so HubDashboard tests don't need real SQLite infra.
const mockUseFinykDualWriteBoot = jest.fn();
const mockUseRoutineDualWriteBoot = jest.fn();
const mockUseFinykSqliteReadBoot = jest.fn();
const mockUseFinykMonoMirrorBoot = jest.fn();
const mockUseRoutineSqliteReadBoot = jest.fn();
const mockUseFizrukSqliteReadBoot = jest.fn();
const mockUseNutritionSqliteReadBoot = jest.fn();

jest.mock("@/modules/finyk/hooks/useFinykDualWriteBoot", () => ({
  useFinykDualWriteBoot: () => mockUseFinykDualWriteBoot(),
}));
jest.mock("@/modules/routine/hooks/useRoutineDualWriteBoot", () => ({
  useRoutineDualWriteBoot: () => mockUseRoutineDualWriteBoot(),
}));
jest.mock("@/modules/finyk/hooks/useFinykSqliteReadBoot", () => ({
  useFinykSqliteReadBoot: () => mockUseFinykSqliteReadBoot(),
}));
jest.mock("@/modules/finyk/hooks/useFinykMonoMirrorBoot", () => ({
  useFinykMonoMirrorBoot: () => mockUseFinykMonoMirrorBoot(),
}));
jest.mock("@/modules/routine/hooks/useRoutineSqliteReadBoot", () => ({
  useRoutineSqliteReadBoot: () => mockUseRoutineSqliteReadBoot(),
}));
jest.mock("@/modules/fizruk/hooks/useFizrukSqliteReadBoot", () => ({
  useFizrukSqliteReadBoot: () => mockUseFizrukSqliteReadBoot(),
}));
jest.mock("@/modules/nutrition/hooks/useNutritionSqliteReadBoot", () => ({
  useNutritionSqliteReadBoot: () => mockUseNutritionSqliteReadBoot(),
}));

jest.mock("@/lib/analytics", () => {
  const { ANALYTICS_EVENTS } = jest.requireActual("@sergeant/shared") as {
    ANALYTICS_EVENTS: Record<string, string>;
  };
  return {
    ANALYTICS_EVENTS,
    trackEvent: jest.fn(),
  };
});

jest.mock("react-native-safe-area-context", () => {
  const RN = jest.requireActual("react-native");
  return {
    SafeAreaView: RN.View,
    SafeAreaProvider: ({ children }: { children: unknown }) => children,
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  };
});

// `useUser()` returns `{ data: { user: null } }` by default so the
// dashboard renders the unsigned-in variant of the hero chain.
const mockUserData: { data: { user: null | { name?: string } } } = {
  data: { user: null },
};
jest.mock("@sergeant/api-client/react", () => ({
  ...jest.requireActual("@sergeant/api-client/react"),
  useUser: () => mockUserData,
}));

// Аргумент хука ЗАПИСУЄМО, а не ковтаємо: `enabled` тут вирішує, чи піде
// запит у `api.coach.postInsight`, тобто чи спалиться денна AI-квота
// Free-плану. Доти мок ігнорував аргумент, і саме тому дрейф `enabled:
// signedIn` жив непоміченим (знахідка PR-A1).
const mockUseCoachInsight = jest.fn((_options: { enabled: boolean }) => ({
  insight: null,
  loading: false,
  error: null,
  refresh: jest.fn(),
}));
jest.mock("./useCoachInsight", () => ({
  useCoachInsight: (options: { enabled: boolean }) =>
    mockUseCoachInsight(options),
}));

// Мобільний `generateRecommendations` лишається заглушкою з `[]`, тож фокус-картку
// без підміни генератора не побачити. Решта хука (вибір, dismissals) жива.
let mockRecs: Rec[] = [];
jest.mock("./useDashboardFocus", () => {
  const actual = jest.requireActual("./useDashboardFocus");
  return {
    ...actual,
    useDashboardFocus: () =>
      actual.useDashboardFocus({ generate: () => mockRecs }),
  };
});

jest.mock("../hints/useHints", () => ({
  useHints: jest.fn(),
}));

function resetStore() {
  const mmkv = _getMMKVInstance();
  mmkv.clearAll();
  mmkv.set("dashboard_drag_coach_seen", JSON.stringify(true));
}

function renderDashboard() {
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { gcTime: Infinity } },
  });
  return render(
    <ApiClientProvider client={apiClient}>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <HubDashboard />
        </ToastProvider>
      </QueryClientProvider>
    </ApiClientProvider>,
  );
}

function stubDashboardAnimation() {
  const inertAnimation = () => ({
    reset: jest.fn(),
    start: jest.fn(),
    stop: jest.fn(),
  });
  jest.spyOn(Animated, "loop").mockImplementation(inertAnimation);
  jest.spyOn(Animated, "timing").mockImplementation(inertAnimation);
}

describe("HubDashboard weekly digest", () => {
  const monday = new Date("2026-12-21T12:00:00");
  const dayLabel = (day: number) =>
    new Date(2026, 11, day, 12).toLocaleDateString("uk-UA", {
      day: "numeric",
      month: "short",
    });

  function mockDigestGeneration() {
    jest.spyOn(apiClient.coach, "postMemory").mockResolvedValue({ ok: true });
    return jest.spyOn(apiClient.weeklyDigest, "generate").mockResolvedValue({
      generatedAt: monday.toISOString(),
      report: {
        finyk: null,
        fizruk: null,
        nutrition: null,
        routine: null,
        overallRecommendations: ["Підсумок тестового тижня"],
      },
    });
  }

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(monday);
    stubDashboardAnimation();
    resetStore();
    mockUserData.data = { user: { name: "Test" } };
  });

  afterEach(() => {
    cleanup();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it("automatically generates and opens the completed week on Monday", async () => {
    const generate = mockDigestGeneration();
    const getCoachMemory = jest
      .spyOn(apiClient.coach, "getMemory")
      .mockResolvedValue({});
    const generateCoachInsight = jest
      .spyOn(apiClient.coach, "postInsight")
      .mockResolvedValue({ insight: "Порада коуча" });
    jest
      .spyOn(coachInsightHooks, "useCoachInsight")
      .mockImplementation(
        jest.requireActual<typeof coachInsightHooks>("./useCoachInsight")
          .useCoachInsight,
      );
    _getMMKVInstance().set(STORAGE_KEYS.WEEKLY_DIGEST_MONDAY_AUTO, "1");
    const { getByTestId, getByText, queryByText } = renderDashboard();

    await act(async () => {
      await jest.advanceTimersByTimeAsync(3000);
    });

    expect(generate).toHaveBeenCalledTimes(1);
    expect(generate).toHaveBeenCalledWith(
      expect.objectContaining({
        weekKey: "2026-12-14",
        weekRange: `${dayLabel(14)} – ${dayLabel(20)}`,
        ifAbsent: true,
      }),
    );

    fireEvent.press(getByTestId("weekly-digest-footer-link"));

    expect(getByText("Тиждень 2026-12-14")).toBeTruthy();
    expect(getByText("★ Підсумок тестового тижня")).toBeTruthy();
    expect(apiClient.coach.postMemory).toHaveBeenCalledTimes(1);
    expect(getCoachMemory).not.toHaveBeenCalled();
    expect(generateCoachInsight).not.toHaveBeenCalled();
    expect(queryByText("Порада коуча")).toBeNull();
  });

  it("still generates the current week from the manual action", async () => {
    const generate = mockDigestGeneration();
    const { getByTestId, getByText } = renderDashboard();

    fireEvent.press(getByTestId("weekly-digest-footer-link"));
    await act(async () => {
      fireEvent.press(getByText("Згенерувати звіт"));
    });

    expect(generate).toHaveBeenCalledTimes(1);
    expect(generate).toHaveBeenCalledWith(
      expect.objectContaining({
        weekKey: "2026-12-21",
        weekRange: `${dayLabel(21)} – ${dayLabel(27)}`,
      }),
    );
    expect(generate.mock.calls[0]?.[0]).not.toHaveProperty("ifAbsent");
  });
});

describe("HubDashboard one-hero rule", () => {
  beforeEach(() => {
    stubDashboardAnimation();
    jest.spyOn(digestHooks, "useWeeklyDigest").mockReturnValue({
      digest: null,
      loading: false,
      error: null,
      weekKey: "2026-01-01",
      weekRange: "",
      generate: jest.fn(),
      isCurrentWeek: true,
    });
    resetStore();
    mockUserData.data = { user: null };
    mockUseFinykDualWriteBoot.mockReset();
    mockUseRoutineDualWriteBoot.mockReset();
    mockUseFinykSqliteReadBoot.mockReset();
    mockUseFinykMonoMirrorBoot.mockReset();
    mockUseRoutineSqliteReadBoot.mockReset();
    mockUseFizrukSqliteReadBoot.mockReset();
    mockUseNutritionSqliteReadBoot.mockReset();
    mockUseCoachInsight.mockClear();
    mockRecs = [];
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("shows only FirstActionHeroCard when the FTUX flag is pending", () => {
    _getMMKVInstance().set(FIRST_ACTION_PENDING_KEY, "1");

    const { getByTestId, queryByTestId } = renderDashboard();

    expect(getByTestId("first-action-hero")).toBeTruthy();
    expect(queryByTestId("soft-auth-prompt")).toBeNull();
    expect(queryByTestId("today-focus-empty")).toBeNull();
    expect(queryByTestId("today-focus-card-r1")).toBeNull();
  });

  it("shows only SoftAuthPromptCard after first real entry when not signed in", () => {
    const mmkv = _getMMKVInstance();
    mmkv.set(FIRST_REAL_ENTRY_KEY, "1");

    const { getByTestId, queryByTestId } = renderDashboard();

    expect(getByTestId("soft-auth-prompt")).toBeTruthy();
    expect(queryByTestId("first-action-hero")).toBeNull();
    expect(queryByTestId("today-focus-empty")).toBeNull();
  });

  it("hides SoftAuthPromptCard once the user has signed in", () => {
    _getMMKVInstance().set(FIRST_REAL_ENTRY_KEY, "1");
    mockUserData.data = { user: { name: "Test" } };

    const { queryByTestId } = renderDashboard();

    expect(queryByTestId("soft-auth-prompt")).toBeNull();
    // No focus rec available — TodayFocusCard renders nothing in this
    // case; the bento module rows below carry the activation surface.
    expect(queryByTestId("today-focus-empty")).toBeNull();
  });

  it("renders no hero when no FTUX prompt and no focus rec are eligible", () => {
    const { queryByTestId } = renderDashboard();

    expect(queryByTestId("first-action-hero")).toBeNull();
    expect(queryByTestId("soft-auth-prompt")).toBeNull();
    expect(queryByTestId("today-focus-empty")).toBeNull();
  });

  // PR-A1: запит поради коуча йде в `api.coach.postInsight` і палить денну
  // AI-квоту Free-плану. Текст рендериться ЛИШЕ в третій гілці hero
  // (`TodayFocusCard`).
  //
  // Break-test (відкат компонента) уточнив, який саме кейс був дефектом, і
  // це вужче, ніж здавалося: зі старим `enabled: signedIn` падає **лише
  // FTUX-гілка** — залогінений користувач із незавершеним first-action
  // платив квотою за текст, якого не бачив. Гілка soft-auth вимагає
  // `!signedIn`, тож туди запит і так не йшов.
  //
  // Тест на soft-auth лишається СВІДОМО, але пінує інваріант на майбутнє,
  // а не цей дефект: якщо колись умову гілки послаблять і вона стане
  // досяжною для залогіненого, запит не має ожити мовчки.
  const enabledArg = () => mockUseCoachInsight.mock.calls[0]?.[0]?.enabled;

  it("PR-A1: does not request the coach insight while the FTUX hero is up", () => {
    _getMMKVInstance().set(FIRST_ACTION_PENDING_KEY, "1");
    mockUserData.data = { user: { name: "Test" } };

    renderDashboard();

    expect(mockUseCoachInsight).toHaveBeenCalled();
    expect(enabledArg()).toBe(false);
  });

  it("PR-A1: does not request the coach insight behind the soft-auth hero", () => {
    _getMMKVInstance().set(FIRST_REAL_ENTRY_KEY, "1");

    renderDashboard();

    expect(mockUseCoachInsight).toHaveBeenCalled();
    expect(enabledArg()).toBe(false);
  });

  it("PR-A1: requests the coach insight only where the text can render", () => {
    _getMMKVInstance().set(FIRST_REAL_ENTRY_KEY, "1");
    mockUserData.data = { user: { name: "Test" } };
    mockRecs = [
      {
        id: "r1",
        module: "routine",
        priority: 1,
        icon: "",
        title: "Звички на сьогодні",
        body: "",
        action: "routine",
      },
    ];

    const { getByTestId } = renderDashboard();

    expect(getByTestId("today-focus-card-r1")).toBeTruthy();
    expect(enabledArg()).toBe(true);
  });

  // `TodayFocusCard` без рекомендації повертає `null`, а мобільний
  // генератор рекомендацій досі заглушка: без цього терма квоту палив
  // кожен залогінений щодня.
  it("PR-A1: does not request the coach insight when no focus card renders", () => {
    _getMMKVInstance().set(FIRST_REAL_ENTRY_KEY, "1");
    mockUserData.data = { user: { name: "Test" } };

    renderDashboard();

    expect(mockUseCoachInsight).toHaveBeenCalled();
    expect(enabledArg()).toBe(false);
  });

  it("respects a previous soft-auth dismissal", () => {
    const mmkv = _getMMKVInstance();
    mmkv.set(FIRST_REAL_ENTRY_KEY, "1");
    mmkv.set(SOFT_AUTH_DISMISSED_KEY, "1");

    const { queryByTestId } = renderDashboard();

    expect(queryByTestId("soft-auth-prompt")).toBeNull();
    expect(queryByTestId("today-focus-empty")).toBeNull();
  });

  it("renders Nutrition in the dashboard stack", () => {
    const { getByTestId } = renderDashboard();

    expect(getByTestId("dashboard-module-row-nutrition")).toBeTruthy();
  });

  it("mounts HubModuleStorageBoot — all seven storage boot hooks are called", () => {
    renderDashboard();

    // Dashboard-first boot guarantee: all SQLite read-caches and dual-write
    // registrations must be active when the Hub dashboard renders so
    // coachSnapshot / weeklyDigestAggregates / searchSources see fresh data
    // even before the user visits any module tab.
    expect(mockUseFinykDualWriteBoot).toHaveBeenCalled();
    expect(mockUseRoutineDualWriteBoot).toHaveBeenCalled();
    expect(mockUseFinykSqliteReadBoot).toHaveBeenCalled();
    expect(mockUseFinykMonoMirrorBoot).toHaveBeenCalled();
    expect(mockUseRoutineSqliteReadBoot).toHaveBeenCalled();
    expect(mockUseFizrukSqliteReadBoot).toHaveBeenCalled();
    expect(mockUseNutritionSqliteReadBoot).toHaveBeenCalled();
  });

  it("fires first_action_completed when a module gains its first real entry", () => {
    const mmkv = _getMMKVInstance();
    mmkv.set(
      FIRST_REAL_ENTRY_SOURCES.ROUTINE,
      JSON.stringify({ habits: [{ id: "h1", title: "Вода" }] }),
    );

    renderDashboard();

    const { trackEvent } = jest.requireMock("@/lib/analytics") as {
      trackEvent: jest.Mock;
    };
    expect(trackEvent).toHaveBeenCalledWith(
      ANALYTICS_EVENTS.FIRST_ACTION_COMPLETED,
      { module: "routine" },
    );

    // Second render must not re-fire — the per-module flag is persisted.
    trackEvent.mockClear();
    renderDashboard();
    expect(trackEvent).not.toHaveBeenCalledWith(
      ANALYTICS_EVENTS.FIRST_ACTION_COMPLETED,
      expect.anything(),
    );
  });

  it("navigates to sign-in when SoftAuthPromptCard CTA is tapped", () => {
    const mmkv = _getMMKVInstance();
    mmkv.set(FIRST_REAL_ENTRY_KEY, "1");

    const { getByTestId } = renderDashboard();

    fireEvent.press(getByTestId("soft-auth-open"));

    const { router } = jest.requireMock("expo-router") as {
      router: { push: jest.Mock };
    };
    expect(router.push).toHaveBeenCalledWith("/(auth)/sign-in");
  });
});
