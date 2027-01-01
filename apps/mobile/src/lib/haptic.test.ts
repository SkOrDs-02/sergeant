// Status: Active
import { act, renderHook } from "@testing-library/react-native";
import * as Haptics from "expo-haptics";
import { AccessibilityInfo } from "react-native";
import { hapticCancel, hapticPattern, hapticTap } from "@sergeant/shared";

import {
  hapticCelebration,
  hapticDestructive,
  hapticErrorPulse,
  hapticSequence,
  hapticToggle,
  mobileHapticAdapter,
  useHaptic,
} from "./haptic";

jest.mock("expo-haptics", () => ({
  selectionAsync: jest.fn(),
  impactAsync: jest.fn(),
  notificationAsync: jest.fn(),
  ImpactFeedbackStyle: {
    Light: "light",
    Medium: "medium",
    Heavy: "heavy",
    Rigid: "rigid",
    Soft: "soft",
  },
  NotificationFeedbackType: {
    Success: "success",
    Warning: "warning",
    Error: "error",
  },
}));

const impact = jest.mocked(Haptics.impactAsync);
const selection = jest.mocked(Haptics.selectionAsync);
const notification = jest.mocked(Haptics.notificationAsync);

beforeEach(() => {
  jest.clearAllMocks();
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe("mobile haptic feedback", () => {
  it("uses the registered native adapter for the shared contract", () => {
    hapticTap();
    hapticCancel();
    hapticPattern(30);
    hapticPattern([30, 70, 30]);
    mobileHapticAdapter.success();
    mobileHapticAdapter.warning();
    mobileHapticAdapter.error();

    expect(selection).toHaveBeenCalledTimes(1);
    expect(impact.mock.calls).toEqual([
      [Haptics.ImpactFeedbackStyle.Light],
      [Haptics.ImpactFeedbackStyle.Medium],
    ]);
    expect(notification.mock.calls).toEqual([
      [Haptics.NotificationFeedbackType.Success],
      [Haptics.NotificationFeedbackType.Warning],
      [Haptics.NotificationFeedbackType.Error],
    ]);
  });

  it("continues after unsupported hardware throws or rejects", async () => {
    selection.mockImplementationOnce(() => {
      throw new Error("not supported");
    });
    impact.mockRejectedValueOnce(new Error("not supported"));

    expect(() => hapticTap()).not.toThrow();
    expect(() => hapticToggle(true)).not.toThrow();
    await Promise.resolve();
    hapticToggle(false);
    expect(impact).toHaveBeenLastCalledWith(Haptics.ImpactFeedbackStyle.Soft);
  });

  it("replaces a timed sequence with one light pulse when reduced motion is on", async () => {
    jest
      .spyOn(AccessibilityInfo, "isReduceMotionEnabled")
      .mockResolvedValue(true);
    await hapticSequence([
      { type: "selection", delay: 80 },
      { type: "notification", notification: "warning", delay: 120 },
    ]);

    expect(impact.mock.calls).toEqual([[Haptics.ImpactFeedbackStyle.Light]]);
    expect(selection).not.toHaveBeenCalled();
    expect(notification).not.toHaveBeenCalled();
  });

  it("uses the default levels and waits for each delay when the preference query rejects", async () => {
    jest.useFakeTimers();
    jest
      .spyOn(AccessibilityInfo, "isReduceMotionEnabled")
      .mockRejectedValue(new Error("unavailable"));
    const run = hapticSequence([
      { type: "impact" },
      { type: "selection", delay: 40 },
      { type: "notification", delay: 20 },
    ]);

    await jest.advanceTimersByTimeAsync(39);
    expect(impact).toHaveBeenCalledWith(Haptics.ImpactFeedbackStyle.Medium);
    expect(selection).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(selection).toHaveBeenCalledTimes(1);
    expect(notification).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(20);
    await run;
    expect(notification).toHaveBeenCalledWith(
      Haptics.NotificationFeedbackType.Success,
    );
  });

  it("keeps the warning and error patterns distinct", async () => {
    jest.useFakeTimers();
    jest
      .spyOn(AccessibilityInfo, "isReduceMotionEnabled")
      .mockResolvedValue(false);
    hapticDestructive();
    await jest.advanceTimersByTimeAsync(149);
    expect(notification.mock.calls).toEqual([
      [Haptics.NotificationFeedbackType.Warning],
    ]);
    expect(impact).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(impact).toHaveBeenCalledWith(Haptics.ImpactFeedbackStyle.Heavy);

    hapticErrorPulse();
    await jest.advanceTimersByTimeAsync(199);
    expect(notification).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(1);
    expect(notification.mock.calls.slice(1)).toEqual([
      [Haptics.NotificationFeedbackType.Error],
      [Haptics.NotificationFeedbackType.Error],
    ]);
  });

  it("paces the first-entry celebration across three distinct native calls", async () => {
    jest.useFakeTimers();
    jest
      .spyOn(AccessibilityInfo, "isReduceMotionEnabled")
      .mockResolvedValue(false);

    hapticCelebration();
    await jest.advanceTimersByTimeAsync(99);
    expect(notification.mock.calls).toEqual([
      [Haptics.NotificationFeedbackType.Success],
    ]);
    expect(impact).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(100);
    expect(impact.mock.calls).toEqual([[Haptics.ImpactFeedbackStyle.Medium]]);
    await jest.advanceTimersByTimeAsync(1);
    expect(impact.mock.calls).toEqual([
      [Haptics.ImpactFeedbackStyle.Medium],
      [Haptics.ImpactFeedbackStyle.Light],
    ]);
  });
});

describe("useHaptic", () => {
  it("uses the system snapshot if no newer change has arrived", async () => {
    jest
      .spyOn(AccessibilityInfo, "isReduceMotionEnabled")
      .mockResolvedValue(true);
    jest.spyOn(AccessibilityInfo, "addEventListener").mockReturnValue({
      remove: jest.fn(),
    } as unknown as ReturnType<typeof AccessibilityInfo.addEventListener>);
    const { result } = renderHook(useHaptic);
    await act(async () => {});

    expect(result.current.reduceMotion).toBe(true);
    act(() => result.current.tap());
    expect(selection).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    "keeps the new reduced motion value %s when the initial read resolves late",
    async (latest) => {
      let resolveInitial!: (value: boolean) => void;
      const initial = new Promise<boolean>((resolve) => {
        resolveInitial = resolve;
      });
      jest
        .spyOn(AccessibilityInfo, "isReduceMotionEnabled")
        .mockReturnValue(initial);
      const remove = jest.fn();
      const subscribe = jest
        .spyOn(AccessibilityInfo, "addEventListener")
        .mockReturnValue({ remove } as unknown as ReturnType<
          typeof AccessibilityInfo.addEventListener
        >);
      const { result, unmount } = renderHook(useHaptic);
      const subscription = subscribe.mock.calls[0] as unknown as
        [string, (enabled: boolean) => void] | undefined;
      if (subscription?.[0] !== "reduceMotionChanged") {
        throw new Error("Expected reduced motion subscription");
      }

      act(() => subscription[1](latest));
      await act(async () => resolveInitial(!latest));

      expect(result.current.reduceMotion).toBe(latest);
      act(() => result.current.tap());
      expect(selection).toHaveBeenCalledTimes(latest ? 0 : 1);
      unmount();
      expect(remove).toHaveBeenCalledTimes(1);
    },
  );
});
