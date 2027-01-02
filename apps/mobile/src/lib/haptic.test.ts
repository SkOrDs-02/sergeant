// Status: Active.
import { act, renderHook } from "@testing-library/react-native";
import * as Haptics from "expo-haptics";
import { AccessibilityInfo } from "react-native";
import {
  hapticDragStart,
  hapticDrop,
  hapticErrorPulse,
  hapticImpact,
  hapticRigid,
  hapticSequence,
  hapticSoft,
  hapticSwipe,
  hapticTick,
  hapticToggle,
  mobileHapticAdapter,
  useHaptic,
} from "./haptic";

jest.mock("expo-haptics", () => ({
  impactAsync: jest.fn().mockResolvedValue(undefined),
  notificationAsync: jest.fn().mockResolvedValue(undefined),
  selectionAsync: jest.fn().mockResolvedValue(undefined),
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
  jest
    .spyOn(AccessibilityInfo, "isReduceMotionEnabled")
    .mockResolvedValue(false);
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it("перетворює дії спільного адаптера на відповідні нативні сигнали", () => {
  mobileHapticAdapter.tap();
  mobileHapticAdapter.success();
  mobileHapticAdapter.warning();
  mobileHapticAdapter.error();
  mobileHapticAdapter.cancel();
  mobileHapticAdapter.pattern(100);
  mobileHapticAdapter.pattern([100, 100, 100]);

  expect(selection).toHaveBeenCalledTimes(1);
  expect(notification.mock.calls).toEqual([
    [Haptics.NotificationFeedbackType.Success],
    [Haptics.NotificationFeedbackType.Warning],
    [Haptics.NotificationFeedbackType.Error],
  ]);
  expect(impact.mock.calls).toEqual([
    [Haptics.ImpactFeedbackStyle.Light],
    [Haptics.ImpactFeedbackStyle.Medium],
  ]);
});

it("переживає синхронну й асинхронну помилки нативного модуля", async () => {
  selection.mockImplementationOnce(() => {
    throw new Error("Нативний модуль недоступний");
  });
  selection.mockRejectedValueOnce(new Error("Немає вібромотора"));

  expect(() => mobileHapticAdapter.tap()).not.toThrow();
  mobileHapticAdapter.tap();
  await Promise.resolve();
  await Promise.resolve();

  mobileHapticAdapter.tap();
  expect(selection).toHaveBeenCalledTimes(3);
});

it("використовує типову силу удару й розрізняє стани перемикача", () => {
  hapticImpact();
  hapticImpact("rigid");
  hapticToggle(true);
  hapticToggle(false);

  expect(impact.mock.calls).toEqual([
    [Haptics.ImpactFeedbackStyle.Medium],
    [Haptics.ImpactFeedbackStyle.Rigid],
    [Haptics.ImpactFeedbackStyle.Light],
    [Haptics.ImpactFeedbackStyle.Soft],
  ]);
});

it("відтворює послідовність із затримкою й типовими значеннями", async () => {
  jest.useFakeTimers();
  const sequence = hapticSequence([
    { type: "impact" },
    { type: "selection", delay: 70 },
    { type: "notification", notification: "warning" },
    { type: "notification" },
  ]);
  await jest.advanceTimersByTimeAsync(69);
  expect(impact).toHaveBeenCalledWith(Haptics.ImpactFeedbackStyle.Medium);
  expect(selection).not.toHaveBeenCalled();
  expect(notification).not.toHaveBeenCalled();

  await jest.advanceTimersByTimeAsync(1);
  await sequence;
  expect(selection).toHaveBeenCalledTimes(1);
  expect(notification.mock.calls).toEqual([
    [Haptics.NotificationFeedbackType.Warning],
    [Haptics.NotificationFeedbackType.Success],
  ]);
  expect(selection.mock.invocationCallOrder[0]).toBeLessThan(
    notification.mock.invocationCallOrder[0]!,
  );
});

it("замінює послідовність одним легким імпульсом за зменшеного руху", async () => {
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(true);
  await hapticSequence([{ type: "selection", delay: 500 }]);

  expect(impact.mock.calls).toEqual([[Haptics.ImpactFeedbackStyle.Light]]);
  expect(selection).not.toHaveBeenCalled();
});

it("зберігає віддачу перетягування, якщо системне налаштування недоступне", async () => {
  jest.useFakeTimers();
  jest
    .mocked(AccessibilityInfo.isReduceMotionEnabled)
    .mockRejectedValueOnce(new Error("Налаштування недоступне"));
  hapticDrop();
  await jest.advanceTimersByTimeAsync(49);
  expect(impact.mock.calls).toEqual([[Haptics.ImpactFeedbackStyle.Heavy]]);

  await jest.advanceTimersByTimeAsync(1);
  expect(impact.mock.calls).toEqual([
    [Haptics.ImpactFeedbackStyle.Heavy],
    [Haptics.ImpactFeedbackStyle.Soft],
  ]);
});

it("застосовує останню системну подію, якщо початкове читання ще триває", async () => {
  let resolveInitial!: (enabled: boolean) => void;
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockReturnValueOnce(
    new Promise((resolve) => {
      resolveInitial = resolve;
    }),
  );
  const subscribeToChanges: (
    event: "reduceMotionChanged",
    notify: (enabled: boolean) => void,
  ) => ReturnType<typeof AccessibilityInfo.addEventListener> =
    AccessibilityInfo.addEventListener;
  const subscribe = jest.mocked(subscribeToChanges);
  const { result, unmount } = renderHook(useHaptic);
  const [eventName, notify] = subscribe.mock.calls[0]!;
  const { remove } = subscribe.mock.results[0]!.value;
  expect(eventName).toBe("reduceMotionChanged");

  act(() => notify(true));
  await act(async () => resolveInitial(false));
  expect(result.current.reduceMotion).toBe(true);
  result.current.tap();
  expect(selection).not.toHaveBeenCalled();

  act(() => notify(false));
  result.current.tap();
  expect(selection).toHaveBeenCalledTimes(1);
  unmount();
  expect(remove).toHaveBeenCalledTimes(1);
});

it("за початкового зменшеного руху вимикає тактильні дії хука", async () => {
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(true);
  const { result } = renderHook(useHaptic);
  await act(async () => {});
  expect(result.current.reduceMotion).toBe(true);

  result.current.success();
  result.current.toggle(true);
  expect(notification).not.toHaveBeenCalled();
  expect(impact).not.toHaveBeenCalled();
});

it("розрізняє жести й силу звичайних дій, якщо читання налаштування не вдалося", async () => {
  jest
    .mocked(AccessibilityInfo.isReduceMotionEnabled)
    .mockRejectedValueOnce(new Error("Налаштування недоступне"));
  const { result } = renderHook(useHaptic);
  await act(async () => {});

  result.current.light();
  result.current.medium();
  result.current.heavy();
  result.current.success();
  result.current.warning();
  result.current.error();
  result.current.toggle(false);
  hapticRigid();
  hapticSoft();
  hapticSwipe();
  hapticDragStart();
  hapticTick();

  expect(impact.mock.calls.map(([level]) => level)).toEqual([
    "light",
    "medium",
    "heavy",
    "soft",
    "rigid",
    "soft",
    "light",
    "medium",
  ]);
  expect(notification.mock.calls).toEqual([
    [Haptics.NotificationFeedbackType.Success],
    [Haptics.NotificationFeedbackType.Warning],
    [Haptics.NotificationFeedbackType.Error],
  ]);
  expect(selection).toHaveBeenCalledTimes(1);
});

it.each([
  { action: "celebration", impacts: ["medium", "light"], alerts: ["success"] },
  { action: "levelUp", impacts: ["light", "medium", "heavy"], alerts: [] },
  { action: "streak", impacts: ["heavy"], alerts: ["success"] },
  { action: "goalComplete", impacts: ["medium", "rigid"], alerts: ["success"] },
  { action: "destructive", impacts: ["heavy"], alerts: ["warning"] },
] as const)(
  "відтворює нативний шаблон $action",
  async ({ action, impacts, alerts }) => {
    jest.useFakeTimers();
    const { result } = renderHook(useHaptic);
    await act(async () => {});
    result.current[action]();
    await jest.runAllTimersAsync();

    expect(impact.mock.calls.map(([level]) => level)).toEqual(impacts);
    expect(notification.mock.calls.map(([type]) => type)).toEqual(alerts);
    expect(selection).not.toHaveBeenCalled();
  },
);

it("розділяє два сигнали помилки паузою в 200 мс", async () => {
  jest.useFakeTimers();
  hapticErrorPulse();

  await jest.advanceTimersByTimeAsync(199);
  expect(notification.mock.calls).toEqual([
    [Haptics.NotificationFeedbackType.Error],
  ]);
  await jest.advanceTimersByTimeAsync(1);
  expect(notification.mock.calls).toEqual([
    [Haptics.NotificationFeedbackType.Error],
    [Haptics.NotificationFeedbackType.Error],
  ]);
});
