// Status: Active
import { act, renderHook } from "@testing-library/react-native";
import {
  STORAGE_KEYS,
  createMmkvKVStore,
  getHintState,
  markFirstActionStartedAt,
  recordHintDismissed,
  recordHintShown,
} from "@sergeant/shared";
import { MMKV } from "react-native-mmkv";

import { ANALYTICS_EVENTS, trackEvent } from "@/lib/analytics";
import { _getMMKVInstance, mobileKVStore, safeWriteLS } from "@/lib/storage";
import { useHints, type UseHintsOptions } from "./useHints";

const mockToast = { info: jest.fn() };
jest.mock("@/components/ui/Toast", () => ({ useToast: () => mockToast }));
jest.mock("@/lib/analytics", () => ({
  ANALYTICS_EVENTS: jest.requireActual("@sergeant/shared").ANALYTICS_EVENTS,
  trackEvent: jest.fn(),
}));

const now = Date.parse("2026-12-20T10:00:00Z");
const dayMs = 24 * 60 * 60 * 1000;
const beforeFirstEntry = { inFtuxSession: true, hasFirstRealEntry: false };
const afterFirstEntry = { inFtuxSession: false, hasFirstRealEntry: true };

type HintProps = Omit<UseHintsOptions, "store">;

function renderHints(initialProps: HintProps, store = mobileKVStore) {
  return renderHook((options: HintProps) => useHints({ ...options, store }), {
    initialProps,
  });
}

beforeEach(() => {
  _getMMKVInstance().clearAll();
  jest.clearAllMocks();
  jest.useFakeTimers({ now });
});

afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
});

it("honors the persisted showHints setting on a new mount", () => {
  safeWriteLS(STORAGE_KEYS.HUB_PREFS, { showHints: false });
  renderHints(beforeFirstEntry);

  expect(mockToast.info).not.toHaveBeenCalled();
  expect(trackEvent).not.toHaveBeenCalled();
  expect(getHintState(mobileKVStore, "ftux_quick_add")).toEqual({
    shownCount: 0,
  });
});

it("starts with quick add only during onboarding and shows one hint per mount", () => {
  const { rerender } = renderHints({
    inFtuxSession: false,
    hasFirstRealEntry: false,
  });
  expect(mockToast.info).not.toHaveBeenCalled();

  rerender(beforeFirstEntry);
  expect(mockToast.info).toHaveBeenCalledWith(
    "Швидке додавання – найкоротший шлях до результату.",
    5000,
  );
  expect(trackEvent).toHaveBeenCalledWith(ANALYTICS_EVENTS.HINT_SHOWN, {
    id: "ftux_quick_add",
    surface: "hub",
    platform: "mobile",
    inFtuxSession: true,
    hasFirstRealEntry: false,
  });

  rerender(afterFirstEntry);
  expect(mockToast.info).toHaveBeenCalledTimes(1);
  expect(getHintState(mobileKVStore, "module_first_entry")).toEqual({
    shownCount: 0,
  });

  act(() => {
    jest.advanceTimersByTime(4999);
  });
  expect(trackEvent).toHaveBeenCalledTimes(1);
  act(() => {
    jest.advanceTimersByTime(1);
  });
  expect(trackEvent).toHaveBeenLastCalledWith(ANALYTICS_EVENTS.HINT_DISMISSED, {
    id: "ftux_quick_add",
    via: "timeout",
  });
});

it("keeps a dismissed hint out of the queue after reopening its MMKV store", () => {
  const id = "test-mobile-hint-reopen";
  const firstHandle = new MMKV({ id });
  firstHandle.clearAll();
  const firstStore = createMmkvKVStore(firstHandle);
  const dismissedAt = now - 2 * dayMs;
  recordHintShown(firstStore, "ftux_quick_add", () => dismissedAt);
  recordHintDismissed(firstStore, "ftux_quick_add", () => dismissedAt);

  const reopened = createMmkvKVStore(new MMKV({ id }));
  const { unmount } = renderHints(beforeFirstEntry, reopened);
  expect(mockToast.info).toHaveBeenLastCalledWith(
    "Перемикай модулі внизу, це один хаб.",
    5000,
  );
  expect(getHintState(reopened, "ftux_quick_add")).toEqual({
    shownCount: 1,
    lastShownAt: dismissedAt,
    dismissedAt,
  });

  unmount();
  const nextSession = createMmkvKVStore(new MMKV({ id }));
  expect(getHintState(nextSession, "ftux_switch_modules")).toEqual({
    shownCount: 1,
    lastShownAt: now,
  });
  renderHints(beforeFirstEntry, nextSession);
  expect(mockToast.info).toHaveBeenLastCalledWith(
    "Порада: в чаті спитай «Що мені важливо сьогодні?»",
    5000,
  );
});

it("advances to the reports hint once the earlier onboarding hints are cooling down", () => {
  for (const id of [
    "ftux_quick_add",
    "ftux_switch_modules",
    "ftux_open_chat",
  ] as const) {
    recordHintShown(mobileKVStore, id);
  }

  renderHints(beforeFirstEntry);
  expect(mockToast.info).toHaveBeenCalledWith(
    "Звіти зʼявляться після першого запису.",
    5000,
  );
  expect(getHintState(mobileKVStore, "ftux_reports_unlock").shownCount).toBe(1);
});

it.each([
  [0, "retention_day_1", "Перший день, вже здобуток. Повернись завтра."],
  [3, "retention_day_3", "3 дні поспіль, серія пішла!"],
  [7, "retention_day_7", "Тиждень, серйозна заявка! 7 днів поспіль."],
] as const)(
  "prioritizes the due retention hint after %i days, once",
  (days, id, copy) => {
    markFirstActionStartedAt(mobileKVStore, () => now - days * dayMs);
    const { unmount } = renderHints(afterFirstEntry);
    expect(mockToast.info).toHaveBeenLastCalledWith(copy, 6000);
    expect(getHintState(mobileKVStore, id)).toEqual({
      shownCount: 1,
      lastShownAt: now,
    });
    expect(getHintState(mobileKVStore, "module_first_entry")).toEqual({
      shownCount: 0,
    });

    unmount();
    renderHints(afterFirstEntry);
    expect(mockToast.info).toHaveBeenLastCalledWith(
      "Після першого запису спробуй «Звіти», там найшвидше видно прогрес.",
      5000,
    );
    expect(getHintState(mobileKVStore, id).shownCount).toBe(1);
  },
);

it("advances the post-entry queue without showing a module-only swipe hint in the Hub", () => {
  markFirstActionStartedAt(mobileKVStore, () => now - 2 * dayMs);
  const { unmount } = renderHints(afterFirstEntry);
  expect(getHintState(mobileKVStore, "module_first_entry").shownCount).toBe(1);
  unmount();

  const second = renderHints(afterFirstEntry);
  expect(mockToast.info).toHaveBeenLastCalledWith(
    "Можна переставити модулі в Налаштуваннях → Загальні.",
    5000,
  );
  second.unmount();

  mockToast.info.mockClear();
  renderHints(afterFirstEntry);
  expect(mockToast.info).not.toHaveBeenCalled();
  expect(getHintState(mobileKVStore, "ftux_swipe_to_delete").shownCount).toBe(
    0,
  );
});

it("shows a post-entry tip when existing entries have no first-action timestamp", () => {
  renderHints(afterFirstEntry);

  expect(mockToast.info).toHaveBeenCalledTimes(1);
  expect(mockToast.info).toHaveBeenCalledWith(
    "Після першого запису спробуй «Звіти», там найшвидше видно прогрес.",
    5000,
  );
  expect(getHintState(mobileKVStore, "module_first_entry").shownCount).toBe(1);
});
