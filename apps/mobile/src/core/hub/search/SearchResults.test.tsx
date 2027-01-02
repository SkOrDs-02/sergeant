/** Status: Active. Інтеграційні сценарії результатів мобільного пошуку. */
import { act, cleanup, fireEvent, render } from "@testing-library/react-native";
import { AccessibilityInfo, type FlatListProps } from "react-native";

import * as routineReader from "@/modules/routine/lib/sqliteReader";
import HubSearchRoute from "../../../../app/hub-search";
import {
  clearRecentQueries,
  getRecentQueries,
  pushRecentQuery,
} from "./hubSearchRecents";

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockReplace = jest.fn();
const mockCanGoBack = jest.fn();

jest.mock("expo-router", () => {
  const router = {
    push: (...args: unknown[]) => mockPush(...args),
    back: () => mockBack(),
    replace: (...args: unknown[]) => mockReplace(...args),
    canGoBack: () => mockCanGoBack(),
  };
  return { router, useRouter: () => router };
});

jest.mock("react-native-safe-area-context", () => {
  const RN = jest.requireActual("react-native");
  return {
    SafeAreaView: RN.View,
    SafeAreaProvider: ({ children }: { children: unknown }) => children,
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  };
});

jest.mock("react-native/Libraries/Lists/FlatList", () => {
  const NativeFlatList = jest.requireActual<
    typeof import("react-native").FlatList
  >("react-native/Libraries/Lists/FlatList");
  // The test renderer has no measured scroll viewport.
  return (props: FlatListProps<unknown>) => (
    <NativeFlatList {...props} initialNumToRender={20} />
  );
});

jest.mock("@sergeant/api-client/react", () => ({
  useApiClient: () => ({ chat: {} }),
}));

function warmRoutineCache(
  habits: routineReader.SqliteRoutineStateCache["habits"],
) {
  jest.spyOn(routineReader, "getCachedSqliteRoutineState").mockReturnValue({
    ...routineReader.getCachedSqliteRoutineState(),
    habits,
    refreshedAt: "2026-12-28T09:30:00.000Z",
  });
}

async function settleSearch() {
  await act(async () => {
    jest.advanceTimersByTime(150);
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  jest
    .spyOn(AccessibilityInfo, "isReduceMotionEnabled")
    .mockResolvedValue(true);
  mockPush.mockClear();
  mockBack.mockClear();
  mockReplace.mockClear();
  mockCanGoBack.mockReturnValue(true);
  clearRecentQueries();
});

afterEach(() => {
  cleanup();
  clearRecentQueries();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it("opens Routine after tapping a matching saved habit", async () => {
  warmRoutineCache([{ id: "morning-water", name: "Вода після прогулянки" }]);
  const { getByRole, getByTestId } = render(<HubSearchRoute />);

  fireEvent.changeText(getByTestId("hub-search-input"), "вода після");
  await settleSearch();
  fireEvent.press(
    getByRole("button", { name: "Рутина: Вода після прогулянки" }),
  );

  expect(getRecentQueries()).toEqual(["вода після"]);
  expect(mockBack).toHaveBeenCalledTimes(1);
  expect(mockPush).toHaveBeenCalledWith("/(tabs)/routine");
  expect(mockReplace).not.toHaveBeenCalled();
}, 15_000);

it("opens Routine from the full group footer on the standard search route", async () => {
  warmRoutineCache(
    Array.from({ length: 10 }, (_, index) => ({
      id: `reading-${index + 1}`,
      name: `Вечірнє читання ${index + 1}`,
    })),
  );
  const { getByRole, getByTestId } = render(<HubSearchRoute />);

  fireEvent.changeText(getByTestId("hub-search-input"), "вечірнє читання");
  await settleSearch();
  fireEvent.press(getByRole("button", { name: "Відкрити Рутина" }));

  expect(getRecentQueries()).toEqual(["вечірнє читання"]);
  expect(mockReplace).toHaveBeenCalledTimes(1);
  expect(mockReplace).toHaveBeenCalledWith("/(tabs)/routine");
  expect(mockBack).not.toHaveBeenCalled();
  expect(mockPush).not.toHaveBeenCalled();
});

it("closes the search without opening another screen when back is available", () => {
  const { getByRole } = render(<HubSearchRoute />);

  fireEvent.press(getByRole("button", { name: "Закрити пошук" }));

  expect(mockBack).toHaveBeenCalledTimes(1);
  expect(mockPush).not.toHaveBeenCalled();
  expect(mockReplace).not.toHaveBeenCalled();
});

it("replays a recent query, clears it back to the launcher and removes the saved history", async () => {
  warmRoutineCache([{ id: "morning-water", name: "Вода після прогулянки" }]);
  pushRecentQuery("вода після");
  const view = render(<HubSearchRoute />);

  fireEvent.press(view.getByRole("button", { name: "Шукати вода після" }));
  await settleSearch();
  expect(
    view.getByRole("button", { name: "Рутина: Вода після прогулянки" }),
  ).toBeTruthy();

  fireEvent.press(view.getByRole("button", { name: "Очистити запит" }));
  expect(
    view.queryByRole("button", { name: "Рутина: Вода після прогулянки" }),
  ).toBeNull();
  expect(view.getByText("Додати звичку")).toBeTruthy();
  expect(getRecentQueries()).toEqual(["вода після"]);

  fireEvent.press(
    view.getByRole("button", { name: "Очистити недавні запити" }),
  );
  expect(view.queryByRole("button", { name: "Шукати вода після" })).toBeNull();
  expect(view.getByText("Додати звичку")).toBeTruthy();
  expect(getRecentQueries()).toEqual([]);
  expect(mockPush).not.toHaveBeenCalled();
});
