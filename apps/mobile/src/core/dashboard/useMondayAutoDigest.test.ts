/** Status: Active. Регресії понеділкової автогенерації. */
import { act, renderHook } from "@testing-library/react-native";
import { STORAGE_KEYS, getWeekKey } from "@sergeant/shared";

import { safeRemoveLS, safeWriteLS } from "@/lib/storage";
import { useMondayAutoDigest } from "./useMondayAutoDigest";
import { loadDigest } from "./weeklyDigestStorage";

jest.mock("./weeklyDigestStorage", () => ({ loadDigest: jest.fn() }));

const monday = new Date("2026-12-21T12:00:00");
const tuesday = new Date("2026-12-22T12:00:00");
const completedWeekKey = "2026-12-14";
const prefKey = STORAGE_KEYS.WEEKLY_DIGEST_MONDAY_AUTO;

beforeEach(() => {
  jest.useFakeTimers();
  jest.mocked(loadDigest).mockReturnValue(null);
  safeRemoveLS(prefKey);
});

afterEach(() => {
  jest.clearAllMocks();
  jest.useRealTimers();
});

it("honors the raw opt-in written by settings and fires once after the delay", () => {
  safeWriteLS(prefKey, "1");
  const generate = jest.fn();
  const hook = renderHook(
    ({ now }: { now: Date }) => useMondayAutoDigest({ generate, now }),
    { initialProps: { now: monday } },
  );
  expect(loadDigest).toHaveBeenCalledWith(completedWeekKey);
  act(() => jest.advanceTimersByTime(2999));
  expect(generate).not.toHaveBeenCalled();
  act(() => jest.advanceTimersByTime(1));
  expect(generate).toHaveBeenCalledTimes(1);
  expect(generate).toHaveBeenCalledWith(completedWeekKey);
  hook.rerender({ now: new Date(monday.getTime() + 1) });
  act(() => jest.advanceTimersByTime(3000));
  expect(generate).toHaveBeenCalledTimes(1);
});

it.each([
  { enabled: true, now: monday, pref: "0" },
  { enabled: true, now: monday, pref: "" },
  { enabled: false, now: monday, pref: "1" },
  { enabled: true, now: tuesday, pref: "1" },
])("skips generation with options %o", ({ enabled, now, pref }) => {
  safeWriteLS(prefKey, pref);
  const generate = jest.fn();
  renderHook(() => useMondayAutoDigest({ enabled, generate, now }));
  act(() => jest.advanceTimersByTime(3000));
  expect(loadDigest).not.toHaveBeenCalled();
  expect(generate).not.toHaveBeenCalled();
});

it("cancels the pending generation when the hub unmounts", () => {
  safeWriteLS(prefKey, "1");
  const generate = jest.fn();
  const hook = renderHook(() => useMondayAutoDigest({ generate, now: monday }));
  expect(loadDigest).toHaveBeenCalledTimes(1);
  hook.unmount();
  act(() => jest.advanceTimersByTime(3000));
  expect(generate).not.toHaveBeenCalled();
});

it("skips automatic generation when the completed report arrives before the timer", () => {
  safeWriteLS(prefKey, "1");
  const generate = jest.fn();
  renderHook(() => useMondayAutoDigest({ generate, now: monday }));
  act(() => jest.advanceTimersByTime(2000));
  jest
    .mocked(loadDigest)
    .mockImplementation((weekKey) =>
      weekKey === completedWeekKey ? { weekKey } : null,
    );
  act(() => jest.advanceTimersByTime(1000));
  expect(generate).not.toHaveBeenCalled();
});

it("can schedule again after the pending generation is cancelled", () => {
  safeWriteLS(prefKey, "1");
  const generate = jest.fn();
  const hook = renderHook<void, { enabled: boolean }>(
    ({ enabled }) => useMondayAutoDigest({ enabled, generate, now: monday }),
    { initialProps: { enabled: true } },
  );
  act(() => jest.advanceTimersByTime(2000));
  hook.rerender({ enabled: false });
  act(() => jest.advanceTimersByTime(3000));
  expect(generate).not.toHaveBeenCalled();
  hook.rerender({ enabled: true });
  act(() => jest.advanceTimersByTime(3000));
  expect(generate).toHaveBeenCalledTimes(1);
});

it("keeps an existing digest when the hub mounts on Monday", () => {
  safeWriteLS(prefKey, "1");
  jest
    .mocked(loadDigest)
    .mockImplementation((weekKey) =>
      weekKey === completedWeekKey ? { weekKey } : null,
    );
  jest.setSystemTime(monday);
  const generate = jest.fn();
  renderHook(() => useMondayAutoDigest({ generate }));
  expect(loadDigest).toHaveBeenCalledWith(completedWeekKey);
  act(() => jest.advanceTimersByTime(3000));
  expect(generate).not.toHaveBeenCalled();
});

it("generates the completed report when only the current week is cached", () => {
  safeWriteLS(prefKey, "1");
  jest
    .mocked(loadDigest)
    .mockImplementation((weekKey) =>
      weekKey === getWeekKey(monday) ? { weekKey } : null,
    );
  const generate = jest.fn();
  renderHook(() => useMondayAutoDigest({ generate, now: monday }));

  act(() => jest.advanceTimersByTime(3000));

  expect(generate).toHaveBeenCalledWith(completedWeekKey);
});
