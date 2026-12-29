/**
 * Render tests for `<NotificationsSection>`.
 *
 * Covers:
 *  - collapsed-by-default header with the "Сповіщення" title;
 *  - expanding reveals the push-permission status card (with the
 *    correct status label driven by `Notifications.getPermissionsAsync`)
 *    plus the three sub-group titles (Habits / Fizruk / Nutrition);
 *  - tapping "Дозволити" calls `Notifications.requestPermissionsAsync`
 *    and flips the status label;
 *  - the routine-reminders toggle calls `saveRoutineState` with
 *    `routineRemindersEnabled: true` (dual-write teardown — the legacy
 *    `@routine_prefs_v1` MMKV orphan key is no longer written);
 *  - the nutrition reminder toggle/hour picker persists into the shared
 *    nutrition prefs via the SQLite-backed dual-write trigger (the
 *    MMKV `nutrition_prefs_v1` slice was tombstoned in Stage 8 PR #073,
 *    so the assertion targets the dual-write payload, not MMKV);
 *  - the Fizruk monthly-plan reminder toggle/hour/minute picker drives
 *    `useMonthlyPlan.setReminderEnabled` / `setReminder` (Phase 6 wire).
 */

import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import {
  defaultRoutineState,
  type RoutineState,
} from "@sergeant/routine-domain";

import { _getMMKVInstance } from "@/lib/storage";

// `saveNutritionPrefs` writes through `triggerNutritionDualWrite` —
// the SQLite-backed sync trigger that replaced the legacy MMKV
// `nutrition_prefs_v1` writer in Stage 8 PR #073
// (`https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/storage-roadmap.md`). The trigger ends in a write to
// the `nutrition_prefs` SQLite table; we mock the trigger itself so
// the assertion stays scoped to the component contract ("toggle drives
// a prefs write with the new shape") instead of booting the entire
// dual-write adapter + better-sqlite3 stack inside a render test.
const mockTriggerNutritionDualWrite = jest.fn();
const mockIsNutritionDualWriteRegistered = jest.fn(() => true);
jest.mock("@/modules/nutrition/lib/sqliteWriter", () => ({
  __esModule: true,
  triggerNutritionDualWrite: (...args: unknown[]) =>
    mockTriggerNutritionDualWrite(...args),
  isNutritionDualWriteRegistered: () => mockIsNutritionDualWriteRegistered(),
  // `peekNutritionDualWriteState` is consumed by `saveNutritionPrefs`
  // to build the `next` payload; returning a non-null prev unlocks the
  // early-return guard so the trigger actually fires.
  peekNutritionDualWriteState: () => ({
    log: { meals: [] },
    prefs: { prefsJson: "{}", activePantryId: null },
    pantries: [],
    waterLog: {},
    shoppingList: { items: [] },
  }),
}));

// `useRoutinePrefs` writes through `saveRoutineState` (the canonical
// dual-write pipeline). Mock it to avoid booting the SQLite stack.
const mockSaveRoutineState = jest.fn();
jest.mock("@/modules/routine/lib/routineStore", () => {
  const actual = jest.requireActual<
    typeof import("@/modules/routine/lib/routineStore")
  >("@/modules/routine/lib/routineStore");
  return {
    ...actual,
    saveRoutineState: (...args: unknown[]) => mockSaveRoutineState(...args),
  };
});

const mockMonthlyPlanState = {
  reminderEnabled: false,
  reminderHour: 9,
  reminderMinute: 0,
  days: {} as Record<string, unknown>,
  state: {
    reminderEnabled: false,
    reminderHour: 9,
    reminderMinute: 0,
    days: {},
  },
  getTemplateForDate: jest.fn(() => null),
  todayTemplateId: null as string | null,
  getTodayDateKey: jest.fn(() => "2026-07-20"),
  setDayTemplate: jest.fn(),
  setReminder: jest.fn(),
  setReminderEnabled: jest.fn(),
  refresh: jest.fn(),
};

jest.mock("@/modules/fizruk/hooks/useMonthlyPlan", () => ({
  useMonthlyPlan: () => mockMonthlyPlanState,
}));

jest.mock("expo-notifications", () => {
  const getPermissionsAsync = jest.fn();
  const requestPermissionsAsync = jest.fn();
  return {
    __esModule: true,
    IosAuthorizationStatus: { PROVISIONAL: 3 },
    SchedulableTriggerInputTypes: { WEEKLY: "weekly" },
    getPermissionsAsync,
    requestPermissionsAsync,
    cancelScheduledNotificationAsync: jest.fn(),
    scheduleNotificationAsync: jest.fn(),
  };
});

jest.mock("react-native/Libraries/Linking/Linking", () => ({
  openSettings: jest.fn(() => Promise.resolve()),
}));

import * as Notifications from "expo-notifications";
import { Linking } from "react-native";

import { NotificationsSection } from "./NotificationsSection";

const mockedGetPerms = Notifications.getPermissionsAsync as jest.Mock;
const mockedRequestPerms = Notifications.requestPermissionsAsync as jest.Mock;
const mockedCancelRoutineReminder = jest.mocked(
  Notifications.cancelScheduledNotificationAsync,
);
const mockedScheduleRoutineReminder = jest.mocked(
  Notifications.scheduleNotificationAsync,
);
const mockedOpenSettings = Linking.openSettings as unknown as jest.Mock;

import {
  SCHEDULED_MAP_KEY,
  useRoutineReminders,
} from "@/modules/routine/hooks/useRoutineReminders";
import {
  __setRoutineSqliteStateCacheForTests,
  clearSqliteRoutineStateCache,
} from "@/modules/routine/lib/sqliteReader";
import { __resetRoutineSqliteReadGateForTests } from "@/modules/routine/lib/sqliteReadGate";

beforeEach(() => {
  _getMMKVInstance().clearAll();
  clearSqliteRoutineStateCache();
  __resetRoutineSqliteReadGateForTests();
  mockedGetPerms.mockReset();
  mockedRequestPerms.mockReset();
  mockedCancelRoutineReminder.mockReset().mockResolvedValue(undefined);
  mockedScheduleRoutineReminder.mockReset().mockResolvedValue("mounted-id");
  mockedOpenSettings.mockClear();
  mockTriggerNutritionDualWrite.mockReset();
  mockIsNutritionDualWriteRegistered.mockReset().mockReturnValue(true);
  mockSaveRoutineState.mockReset();
  mockMonthlyPlanState.reminderEnabled = false;
  mockMonthlyPlanState.reminderHour = 9;
  mockMonthlyPlanState.reminderMinute = 0;
  mockMonthlyPlanState.setReminder.mockReset();
  mockMonthlyPlanState.setReminderEnabled.mockReset();
  mockedGetPerms.mockResolvedValue({
    granted: false,
    status: "undetermined",
  });
});

describe("NotificationsSection", () => {
  function writeRoutinePrefsThrough() {
    mockSaveRoutineState.mockImplementation((next: RoutineState) => {
      __setRoutineSqliteStateCacheForTests({ prefs: next.prefs });
      return true;
    });
  }

  async function renderSettingsWithMountedRoutine() {
    const state = defaultRoutineState();
    state.prefs = { ...state.prefs, routineRemindersEnabled: true };
    state.habits = [
      {
        id: "water",
        name: "Випити воду",
        recurrence: "weekly",
        weekdays: [0],
        reminderTimes: ["08:00"],
      },
    ];
    __setRoutineSqliteStateCacheForTests({ prefs: state.prefs });
    writeRoutinePrefsThrough();
    mockedGetPerms.mockResolvedValue({ granted: true, status: "granted" });
    function Harness() {
      useRoutineReminders(state);
      return <NotificationsSection />;
    }
    const view = render(<Harness />);
    fireEvent.press(view.getByText("Сповіщення"));
    await waitFor(() => {
      expect(_getMMKVInstance().getString(SCHEDULED_MAP_KEY)).toBe(
        JSON.stringify({ water: ["mounted-id"] }),
      );
    });
    return view.getByTestId("notifications-routine-toggle");
  }

  it("renders the collapsed group header", () => {
    const { getByText, queryByText } = render(<NotificationsSection />);
    expect(getByText("Сповіщення")).toBeTruthy();
    expect(queryByText("Push-сповіщення")).toBeNull();
  });

  it("expands to reveal the permission card, toggles and Fizruk/Nutrition sub-groups", async () => {
    mockedGetPerms.mockResolvedValueOnce({
      granted: true,
      status: "granted",
    });
    const { getByText, getByTestId } = render(<NotificationsSection />);

    fireEvent.press(getByText("Сповіщення"));

    await waitFor(() => {
      expect(
        getByTestId("notifications-permission-status").props.children,
      ).toBe("Дозволено");
    });

    expect(getByText("Push-сповіщення")).toBeTruthy();
    expect(getByText("Рутина (звички)")).toBeTruthy();
    expect(getByText("Нагадування про звички")).toBeTruthy();
    expect(getByText("Фізрук (тренування)")).toBeTruthy();
    expect(getByText("Нагадування про тренування")).toBeTruthy();
    expect(getByTestId("notifications-fizruk-toggle")).toBeTruthy();
    expect(getByText("Харчування")).toBeTruthy();
    expect(getByText("Нагадування про їжу")).toBeTruthy();
    expect(getByTestId("notifications-nutrition-toggle")).toBeTruthy();
  });

  it("requests permissions when 'Дозволити' is tapped and updates the label", async () => {
    mockedRequestPerms.mockResolvedValueOnce({
      granted: true,
      status: "granted",
    });
    const { getByText, getByTestId } = render(<NotificationsSection />);

    fireEvent.press(getByText("Сповіщення"));

    await waitFor(() => {
      expect(
        getByTestId("notifications-permission-status").props.children,
      ).toBe("Не встановлено");
    });

    await act(async () => {
      fireEvent.press(getByTestId("notifications-request-permission"));
    });

    expect(mockedRequestPerms).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(
        getByTestId("notifications-permission-status").props.children,
      ).toBe("Дозволено");
    });
  });

  it("offers an 'open settings' shortcut when permission is denied", async () => {
    mockedGetPerms.mockResolvedValueOnce({ granted: false, status: "denied" });
    const { getByText, getByTestId } = render(<NotificationsSection />);

    fireEvent.press(getByText("Сповіщення"));

    await waitFor(() => {
      expect(
        getByTestId("notifications-permission-status").props.children,
      ).toBe("Заблоковано");
    });

    fireEvent.press(getByTestId("notifications-open-settings"));
    expect(mockedOpenSettings).toHaveBeenCalledTimes(1);
  });

  it("calls saveRoutineState with routineRemindersEnabled on toggle (no @routine_prefs_v1 MMKV write)", async () => {
    const { getByText, getByTestId } = render(<NotificationsSection />);

    fireEvent.press(getByText("Сповіщення"));

    await waitFor(() => {
      expect(getByTestId("notifications-routine-toggle")).toBeTruthy();
    });

    fireEvent(getByTestId("notifications-routine-toggle"), "valueChange", true);

    // Dual-write teardown: the legacy @routine_prefs_v1 MMKV key is no
    // longer written by `useRoutinePrefs`. Assert via the dual-write path.
    expect(_getMMKVInstance().getString("@routine_prefs_v1")).toBeFalsy();
    expect(mockSaveRoutineState).toHaveBeenCalled();
    const savedState = mockSaveRoutineState.mock.calls[
      mockSaveRoutineState.mock.calls.length - 1
    ]![0] as { prefs: { routineRemindersEnabled?: boolean } };
    expect(savedState.prefs.routineRemindersEnabled).toBe(true);
  });

  it("cancels only Routine notifications when turned off before opening Routine", async () => {
    __setRoutineSqliteStateCacheForTests({
      prefs: { routineRemindersEnabled: true },
    });
    writeRoutinePrefsThrough();
    const tracked = { water: ["routine-water"], stretch: ["routine-stretch"] };
    _getMMKVInstance().set(SCHEDULED_MAP_KEY, JSON.stringify(tracked));
    const nativeIds = new Set(["routine-water", "routine-stretch", "fizruk"]);
    mockedCancelRoutineReminder.mockImplementation(async (id) => {
      nativeIds.delete(id);
    });
    const { getByText, getByTestId } = render(<NotificationsSection />);
    fireEvent.press(getByText("Сповіщення"));

    await act(async () => {
      fireEvent(
        getByTestId("notifications-routine-toggle"),
        "valueChange",
        false,
      );
    });

    expect(mockSaveRoutineState).toHaveBeenCalledTimes(1);
    expect(mockSaveRoutineState).toHaveBeenCalledWith(
      expect.objectContaining({
        prefs: expect.objectContaining({ routineRemindersEnabled: false }),
      }),
    );
    expect(mockedCancelRoutineReminder.mock.calls).toEqual([
      ["routine-water"],
      ["routine-stretch"],
    ]);
    expect([...nativeIds]).toEqual(["fizruk"]);
    expect(_getMMKVInstance().getString(SCHEDULED_MAP_KEY)).toBe("{}");
  });

  it("keeps mounted Routine reminders if off and on are committed in one batch", async () => {
    const toggle = await renderSettingsWithMountedRoutine();

    await act(async () => {
      fireEvent(toggle, "valueChange", false);
      fireEvent(toggle, "valueChange", true);
    });

    expect(mockSaveRoutineState).toHaveBeenCalledTimes(2);
    expect(mockedCancelRoutineReminder).not.toHaveBeenCalled();
    expect(_getMMKVInstance().getString(SCHEDULED_MAP_KEY)).toBe(
      JSON.stringify({ water: ["mounted-id"] }),
    );
  });

  it("restores mounted Routine reminders after re-enabling during native cancellation", async () => {
    const toggle = await renderSettingsWithMountedRoutine();
    let finishCancel: () => void = () => {};
    mockedCancelRoutineReminder.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finishCancel = resolve;
      }),
    );
    mockedScheduleRoutineReminder.mockResolvedValueOnce("restored-id");

    await act(async () => {
      fireEvent(toggle, "valueChange", false);
    });
    expect(mockedCancelRoutineReminder).toHaveBeenCalledWith("mounted-id");
    await act(async () => {
      fireEvent(toggle, "valueChange", true);
      finishCancel();
    });

    await waitFor(() => {
      expect(_getMMKVInstance().getString(SCHEDULED_MAP_KEY)).toBe(
        JSON.stringify({ water: ["restored-id"] }),
      );
    });
    expect(mockedScheduleRoutineReminder).toHaveBeenCalledTimes(2);
  });

  it("wires Fizruk reminder toggle and time to useMonthlyPlan", async () => {
    mockedGetPerms.mockResolvedValueOnce({
      granted: true,
      status: "granted",
    });
    mockMonthlyPlanState.reminderEnabled = true;
    mockMonthlyPlanState.reminderHour = 8;
    mockMonthlyPlanState.reminderMinute = 30;

    const { getByText, getByTestId } = render(<NotificationsSection />);

    fireEvent.press(getByText("Сповіщення"));

    await waitFor(() => {
      expect(getByTestId("notifications-fizruk-hour")).toBeTruthy();
    });

    expect(getByTestId("notifications-fizruk-minute").props.value).toBe("30");

    await act(async () => {
      fireEvent(
        getByTestId("notifications-fizruk-toggle"),
        "valueChange",
        false,
      );
    });
    expect(mockMonthlyPlanState.setReminderEnabled).toHaveBeenCalledWith(false);

    fireEvent.changeText(getByTestId("notifications-fizruk-hour"), "25");
    expect(mockMonthlyPlanState.setReminder).toHaveBeenCalledWith(23, 30);

    fireEvent.changeText(getByTestId("notifications-fizruk-minute"), "99");
    expect(mockMonthlyPlanState.setReminder).toHaveBeenCalledWith(8, 59);
  });

  it("persists nutrition reminder toggle and hour through the dual-write trigger (no MMKV write)", async () => {
    mockedGetPerms.mockResolvedValue({
      granted: true,
      status: "granted",
    });
    mockedRequestPerms.mockResolvedValue({
      granted: true,
      status: "granted",
    });
    const { getByText, getByTestId } = render(<NotificationsSection />);

    fireEvent.press(getByText("Сповіщення"));

    await waitFor(() => {
      expect(
        getByTestId("notifications-permission-status").props.children,
      ).toBe("Дозволено");
    });

    await act(async () => {
      fireEvent(
        getByTestId("notifications-nutrition-toggle"),
        "valueChange",
        true,
      );
    });

    await waitFor(() => {
      expect(getByTestId("notifications-nutrition-hour")).toBeTruthy();
    });

    fireEvent.changeText(getByTestId("notifications-nutrition-hour"), "25");

    // Stage 8 PR #073 tombstone: nutrition prefs no longer round-trip
    // through MMKV. The component contract is "toggle + hour drive a
    // single `triggerNutritionDualWrite` call whose `next.prefs`
    // carries the new `reminderEnabled` / `reminderHour` payload".
    expect(_getMMKVInstance().getString("nutrition_prefs_v1")).toBeFalsy();
    expect(mockTriggerNutritionDualWrite).toHaveBeenCalled();
    const lastCall =
      mockTriggerNutritionDualWrite.mock.calls[
        mockTriggerNutritionDualWrite.mock.calls.length - 1
      ];
    expect(lastCall).toBeDefined();
    const next = lastCall![1] as {
      prefs: { prefsJson: string; activePantryId: string | null };
    };
    const parsed = JSON.parse(next.prefs.prefsJson) as {
      reminderEnabled: boolean;
      reminderHour: number;
    };
    expect(parsed.reminderEnabled).toBe(true);
    // Component clamps the entered "25" down to the 0–23 range.
    expect(parsed.reminderHour).toBe(23);
  });
});
