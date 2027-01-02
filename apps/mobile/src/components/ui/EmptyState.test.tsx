/** Status: Active. Порожні стани мобільного глобального пошуку. */
import { act, cleanup, fireEvent, render } from "@testing-library/react-native";
import * as Haptics from "expo-haptics";
import { Search } from "lucide-react-native";
import { AccessibilityInfo, Animated } from "react-native";

import { EmptyState } from "./EmptyState";

const startAnimation = jest.fn();
const stopAnimation = jest.fn();

function enableReduceMotion() {
  // React Native types the last overload as announcementFinished.
  const [event, listener] = jest.mocked(AccessibilityInfo.addEventListener).mock
    .lastCall as unknown as [string, (enabled: boolean) => void];
  expect(event).toBe("reduceMotionChanged");
  act(() => listener(true));
}

beforeEach(() => {
  startAnimation.mockClear();
  stopAnimation.mockClear();
  jest
    .spyOn(AccessibilityInfo, "isReduceMotionEnabled")
    .mockResolvedValue(false);
  jest.spyOn(AccessibilityInfo, "addEventListener");
  jest.spyOn(Animated, "sequence").mockReturnValue({
    start: startAnimation,
    stop: stopAnimation,
    reset: jest.fn(),
  });
});

afterEach(() => {
  cleanup();
  jest.restoreAllMocks();
});

it.each([
  {
    title: "Глобальний пошук",
    description: "Операції, тренування, звички, їжа. Все в одному місці.",
  },
  {
    title: "Нічого не знайшов",
    description: "За запитом «йога» нічого не знайшлося. Спробуй іншу фразу.",
  },
])(
  "shows $title with its guidance and no action",
  async ({ title, description }) => {
    const view = render(
      <EmptyState icon={Search} title={title} description={description} />,
    );
    await act(async () => {});

    expect(view.getByText(title)).toBeTruthy();
    expect(view.getByText(description)).toBeTruthy();
    expect(view.queryByRole("button")).toBeNull();
  },
);

it("does not start the search entrance animation when Reduce Motion is enabled", async () => {
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(true);
  render(
    <EmptyState
      icon={Search}
      title="Нічого не знайшов"
      description="Спробуй іншу фразу."
    />,
  );
  await act(async () => {});

  expect(Animated.sequence).not.toHaveBeenCalled();
});

it("starts after Reduce Motion is read as off and stops if enabled while running", async () => {
  let resolvePreference: (enabled: boolean) => void = () => {};
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockReturnValue(
    new Promise((resolve) => {
      resolvePreference = resolve;
    }),
  );
  const { getByText } = render(
    <EmptyState icon={Search} title="Глобальний пошук" />,
  );

  expect(getByText("Глобальний пошук")).toBeTruthy();
  expect(startAnimation).not.toHaveBeenCalled();
  await act(async () => resolvePreference(false));
  expect(startAnimation).toHaveBeenCalledTimes(1);
  expect(stopAnimation).not.toHaveBeenCalled();

  enableReduceMotion();

  expect(stopAnimation).toHaveBeenCalledTimes(1);
  expect(getByText("Глобальний пошук")).toBeTruthy();
});

it("keeps the newer Reduce Motion setting when an older preference read finishes", async () => {
  let resolvePreference: (enabled: boolean) => void = () => {};
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockReturnValue(
    new Promise((resolve) => {
      resolvePreference = resolve;
    }),
  );
  render(<EmptyState icon={Search} title="Глобальний пошук" />);

  enableReduceMotion();
  await act(async () => resolvePreference(false));

  expect(startAnimation).not.toHaveBeenCalled();
});

it("keeps the text and retry action available when the preference read fails", async () => {
  jest
    .mocked(AccessibilityInfo.isReduceMotionEnabled)
    .mockRejectedValue(new Error("Accessibility preference unavailable"));
  jest.spyOn(Haptics, "impactAsync").mockResolvedValue(undefined);
  const onRetry = jest.fn();
  const { getByRole, getByText } = render(
    <EmptyState
      icon={Search}
      title="Щось пішло не так"
      description="Спробуй повторити."
      action={{ label: "Спробувати знову", onPress: onRetry }}
    />,
  );

  expect(getByText("Щось пішло не так")).toBeTruthy();
  expect(getByText("Спробуй повторити.")).toBeTruthy();
  fireEvent.press(getByRole("button", { name: "Спробувати знову" }));
  await act(async () => {});

  expect(onRetry).toHaveBeenCalledTimes(1);
  expect(startAnimation).not.toHaveBeenCalled();
});
