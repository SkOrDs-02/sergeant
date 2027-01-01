// Status: Active
import { act, fireEvent, render } from "@testing-library/react-native";
import { STORAGE_KEYS } from "@sergeant/shared";
import { router } from "expo-router";

import { FLAGS_KEY } from "@/core/lib/featureFlags";
import { safeRemoveLS, safeWriteLS } from "@/lib/storage";
import {
  __setRoutineSqliteCompletionsCacheForTests,
  __setRoutineSqliteStateCacheForTests,
} from "@/modules/routine/lib/sqliteReader";
import { HubReports } from "./HubReports";
import { exportReport } from "./reports/exportReport";

jest.mock("expo-router", () => {
  const router = { back: jest.fn(), canGoBack: jest.fn(), replace: jest.fn() };
  return { router, useRouter: () => router };
});

jest.mock("./reports/exportReport", () => ({ exportReport: jest.fn() }));

const exportMock = jest.mocked(exportReport);

function workout(day: number, complete = true) {
  return {
    startedAt: new Date(2027, 0, day, 12).toISOString(),
    endedAt: complete ? new Date(2027, 0, day, 13).toISOString() : null,
  };
}

describe("HubReports", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2027, 0, 13, 12));
    jest.clearAllMocks();
  });

  afterEach(() => {
    for (const key of [
      STORAGE_KEYS.FIZRUK_WORKOUTS,
      STORAGE_KEYS.FINYK_TX_CACHE,
      STORAGE_KEYS.NUTRITION_LOG,
      FLAGS_KEY,
    ]) {
      safeRemoveLS(key);
    }
    __setRoutineSqliteStateCacheForTests({ refreshedAt: null });
    __setRoutineSqliteCompletionsCacheForTests({ refreshedAt: null });
    jest.useRealTimers();
  });

  it("підтягує дані чотирьох карток і повертає кожну до поточного періоду після зміни масштабу", async () => {
    safeWriteLS(STORAGE_KEYS.FIZRUK_WORKOUTS, {
      workouts: [workout(4), workout(11), workout(12), workout(13, false)],
    });
    safeWriteLS(STORAGE_KEYS.FINYK_TX_CACHE, [
      {
        id: "expense",
        amount: -9500,
        time: new Date(2027, 0, 11, 12).getTime(),
      },
    ]);
    safeWriteLS(STORAGE_KEYS.NUTRITION_LOG, {
      "2027-01-04": { meals: [{ macros: { kcal: 400 } }] },
      "2027-01-11": {
        meals: [{ macros: { kcal: 500 } }, { macros: { kcal: 700 } }],
      },
      "2027-01-12": { meals: [{ macros: { kcal: 600 } }] },
    });
    __setRoutineSqliteStateCacheForTests({
      habits: [
        { id: "active", name: "Читати" },
        { id: "archived", name: "Архів", archived: true },
      ],
    });
    __setRoutineSqliteCompletionsCacheForTests({
      completions: {
        active: ["2027-01-11"],
        archived: ["2027-01-11", "2027-01-12"],
      },
    });

    const ui = render(<HubReports />);
    expect(await ui.findByText("2 трен.")).toBeOnTheScreen();
    expect(await ui.findByText("95 ₴")).toBeOnTheScreen();
    expect(await ui.findByText("14%")).toBeOnTheScreen();
    expect(await ui.findByText("900 ккал")).toBeOnTheScreen();
    expect(ui.getByText("11 січня – 17 січня")).toBeOnTheScreen();
    expect(ui.getByRole("button", { name: "Наступний" })).toBeDisabled();
    expect(ui.getByText("Звіт тижня")).toBeOnTheScreen();
    expect(ui.getByText("Збери більше даних для інсайтів")).toBeOnTheScreen();
    fireEvent.press(ui.getByRole("button", { name: "Експортувати звіт" }));
    expect(exportMock).not.toHaveBeenCalled();

    fireEvent.press(ui.getByRole("button", { name: "Попередній" }));
    expect(ui.getByText("4 січня – 10 січня")).toBeOnTheScreen();
    expect(ui.getByText("1 трен.")).toBeOnTheScreen();
    expect(ui.getByText("0 ₴")).toBeOnTheScreen();
    expect(ui.getByText("400 ккал")).toBeOnTheScreen();

    fireEvent.press(ui.getByRole("button", { name: "Наступний" }));
    expect(ui.getByText("2 трен.")).toBeOnTheScreen();
    fireEvent.press(ui.getByRole("button", { name: "Попередній" }));
    fireEvent.press(ui.getByRole("button", { name: "Місяць" }));

    expect(
      ui.getByRole("button", { name: "Місяць", selected: true }),
    ).toBeOnTheScreen();
    expect(ui.getByText("Січень 2027")).toBeOnTheScreen();
    expect(ui.getByText("3 трен.")).toBeOnTheScreen();
    expect(ui.getByText("733 ккал")).toBeOnTheScreen();
    expect(ui.queryByText("Звіт тижня")).toBeNull();
    expect(ui.getByRole("button", { name: "Наступний" })).toBeDisabled();
  }, 20_000);

  it("відображає висновок із завершених тренувань і кількість записів, на яких він ґрунтується", async () => {
    safeWriteLS(
      STORAGE_KEYS.FIZRUK_WORKOUTS,
      Array.from({ length: 20 }, (_, index) => workout(index < 14 ? 4 : 6)),
    );
    const ui = render(<HubReports />);
    await ui.findByText("Фізрук (тренування)");

    expect(
      ui.getByText("Найпродуктивніший день для тренувань"),
    ).toBeOnTheScreen();
    expect(ui.getByText("Понеділок")).toBeOnTheScreen();
    expect(ui.getByText("14 з 20 тренувань")).toBeOnTheScreen();
    expect(ui.queryByText("Збери більше даних для інсайтів")).toBeNull();
  });

  it("передає вибраний період в експорт і розблоковує кнопку після його завершення", async () => {
    safeWriteLS(FLAGS_KEY, { "analytics-export-pdf": true });
    let finishExport!: () => void;
    exportMock.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finishExport = resolve;
      }),
    );

    const ui = render(<HubReports />);
    await ui.findByText("Фінік (витрати)");
    fireEvent.press(ui.getByRole("button", { name: "Попередній" }));

    const button = () => ui.getByRole("button", { name: "Експортувати звіт" });
    fireEvent.press(button());
    expect(exportMock).toHaveBeenCalledWith({
      title: "Sergeant · звіт",
      subtitle: "4 січня – 10 січня",
    });
    expect(button()).toBeDisabled();
    await act(async () => finishExport());
    expect(button()).toBeEnabled();
  });

  it("передає закриття власнику екрана або повертає до хаба без історії переходів", async () => {
    const onClose = jest.fn();
    const ui = render(<HubReports onClose={onClose} />);
    await ui.findByText("Фінік (витрати)");
    const close = () =>
      fireEvent.press(ui.getByRole("button", { name: "Закрити" }));

    close();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(router.back).not.toHaveBeenCalled();

    ui.rerender(<HubReports />);
    jest
      .mocked(router.canGoBack)
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(false);
    close();
    expect(router.back).toHaveBeenCalledTimes(1);
    close();
    expect(router.replace).toHaveBeenCalledWith("/(tabs)");
  });
});
