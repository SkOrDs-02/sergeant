// Status: Active. Mobile reports navigation and export regressions.
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import * as FileSystem from "expo-file-system";
import * as Sharing from "expo-sharing";

import { useFlag } from "@/core/lib/featureFlags";
import { HubReports } from "./HubReports";
import { useReportInsights } from "./reports/insightsEngine";
// Keep the real lazy boundaries while moving Jest's cold transform out of the test.
import "./reports/ExpensesCard";
import "./reports/FitnessCard";
import "./reports/NutritionCard";
import "./reports/RoutineCard";

const mockRouter = {
  canGoBack: jest.fn(),
  back: jest.fn(),
  replace: jest.fn(),
};
jest.mock("expo-router", () => ({ useRouter: () => mockRouter }));
jest.mock("react-native-safe-area-context", () => ({
  SafeAreaView: jest.requireActual("react-native").View,
}));
jest.mock("@/core/lib/featureFlags", () => ({ useFlag: jest.fn() }));
jest.mock("./reports/insightsEngine", () => ({ useReportInsights: jest.fn() }));
jest.mock("expo-file-system", () => ({
  cacheDirectory: "file:///tmp/cache/",
  EncodingType: { UTF8: "utf8" },
  writeAsStringAsync: jest.fn(),
}));
jest.mock("expo-sharing", () => ({
  isAvailableAsync: jest.fn(),
  shareAsync: jest.fn(),
}));

async function renderReports(onClose?: () => void) {
  render(<HubReports {...(onClose ? { onClose } : {})} />);
  await screen.findByText("Рутина (звички)");
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers({ now: new Date(2027, 0, 1, 12) });
  mockRouter.canGoBack.mockReturnValue(false);
  jest.mocked(useFlag).mockReturnValue(false);
  jest.mocked(useReportInsights).mockReturnValue([]);
  jest.mocked(Sharing.isAvailableAsync).mockResolvedValue(true);
  jest.mocked(Sharing.shareAsync).mockResolvedValue(undefined);
  jest.mocked(FileSystem.writeAsStringAsync).mockResolvedValue(undefined);
});

afterEach(() => jest.useRealTimers());

it("loads four cards and navigates weeks and months across New Year", async () => {
  render(<HubReports />);
  expect(screen.getAllByLabelText("Завантаження секції")).toHaveLength(4);
  await act(async () => {});

  for (const title of [
    "Фізрук (тренування)",
    "Фінік (витрати)",
    "Рутина (звички)",
    "Харчування (ккал)",
  ]) {
    expect(screen.getByText(title)).toBeTruthy();
  }
  expect(screen.getByText("Звіт тижня")).toBeTruthy();
  expect(screen.getByText("Збери більше даних для інсайтів")).toBeTruthy();
  expect(screen.getByText("28 грудня – 3 січня")).toBeTruthy();

  const previous = screen.getByRole("button", { name: "Попередній" });
  const next = screen.getByRole("button", { name: "Наступний" });
  expect(next).toBeDisabled();
  fireEvent.press(previous);
  expect(screen.getByText("21 грудня – 27 грудня")).toBeTruthy();
  expect(next).toBeEnabled();
  fireEvent.press(next);
  expect(next).toBeDisabled();
  fireEvent.press(previous);

  const month = screen.getByRole("button", { name: "Місяць" });
  fireEvent.press(month);
  expect(month).toBeSelected();
  expect(screen.getByText("Січень 2027")).toBeTruthy();
  expect(screen.queryByText("Звіт тижня")).toBeNull();
  expect(next).toBeDisabled();
  fireEvent.press(previous);
  expect(screen.getByText("Грудень 2026")).toBeTruthy();
}, 15_000);

it("hides unavailable export and shows populated insights", async () => {
  jest.mocked(useReportInsights).mockReturnValue([
    {
      id: "routine",
      title: "Найпослідовніший місяць",
      stat: "100%",
      detail: "Січень 2027",
    },
  ]);
  await renderReports();

  expect(screen.queryByRole("button", { name: /Експортувати/ })).toBeNull();
  expect(screen.getByText("Інсайти")).toBeTruthy();
  expect(screen.getByText("Найпослідовніший місяць")).toBeTruthy();
  expect(screen.getByText("100%")).toBeTruthy();
  expect(screen.getByText("Січень 2027")).toBeTruthy();
});

it("explains when sharing is unavailable and does not leave an unreachable file", async () => {
  jest.mocked(useFlag).mockReturnValue(true);
  jest.mocked(Sharing.isAvailableAsync).mockResolvedValueOnce(false);
  await renderReports();

  await act(async () => {
    fireEvent.press(screen.getByRole("button", { name: "Експортувати HTML" }));
  });

  expect(screen.getByRole("alert")).toHaveTextContent(
    "Не вдалося експортувати звіт",
  );
  expect(FileSystem.writeAsStringAsync).not.toHaveBeenCalled();
  expect(Sharing.shareAsync).not.toHaveBeenCalled();
});

it("can retry after a read-only cache failure and shares the selected period as HTML", async () => {
  jest.mocked(useFlag).mockReturnValue(true);
  jest
    .mocked(FileSystem.writeAsStringAsync)
    .mockRejectedValueOnce(new Error("read-only cache"));
  await renderReports();
  fireEvent.press(screen.getByRole("button", { name: "Місяць" }));
  fireEvent.press(screen.getByRole("button", { name: "Попередній" }));

  const action = screen.getByRole("button", { name: "Експортувати HTML" });
  fireEvent.press(action);
  expect(action).toBeDisabled();
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(action).toBeEnabled();
  expect(Sharing.shareAsync).not.toHaveBeenCalled();

  await act(async () => {
    fireEvent.press(action);
  });
  expect(screen.queryByRole("alert")).toBeNull();
  const path = "file:///tmp/cache/sergeant-report.html";
  expect(FileSystem.writeAsStringAsync).toHaveBeenLastCalledWith(
    path,
    expect.stringContaining("Грудень 2026"),
    { encoding: "utf8" },
  );
  expect(Sharing.shareAsync).toHaveBeenCalledWith(path, {
    mimeType: "text/html",
    dialogTitle: "Sergeant · звіт",
    UTI: "public.html",
  });
});

it("closes an embedded report through its callback", async () => {
  const onClose = jest.fn();
  await renderReports(onClose);
  fireEvent.press(screen.getByRole("button", { name: "Закрити" }));
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(mockRouter.canGoBack).not.toHaveBeenCalled();
});

it.each([
  [true, "back"],
  [false, "replace"],
] as const)(
  "closes a routed report when canGoBack is %s",
  async (canGoBack, method) => {
    mockRouter.canGoBack.mockReturnValue(canGoBack);
    await renderReports();
    fireEvent.press(screen.getByRole("button", { name: "Закрити" }));
    expect(mockRouter[method]).toHaveBeenCalledWith(
      ...(canGoBack ? [] : ["/(tabs)"]),
    );
  },
);
