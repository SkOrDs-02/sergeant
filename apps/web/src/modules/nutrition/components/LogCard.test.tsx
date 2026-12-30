// @vitest-environment jsdom
/**
 * Last validated: 2026-06-23
 * Status: Active
 * Unit tests for `LogCard` (date nav + duplicate/trim flows + empty state).
 * Child sections are stubbed; their behaviour is covered elsewhere.
 */
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./LogCardSearch", () => ({
  LogCardSearch: () => <div data-testid="log-search" />,
}));
vi.mock("./LogCardWeeklyTable", () => ({
  LogCardWeeklyTable: () => <div data-testid="log-weekly" />,
}));
vi.mock("./LogCardAnalytics", () => ({
  LogCardAnalytics: () => <div data-testid="log-analytics" />,
}));
vi.mock("../lib/mealPhotoStorage", () => ({
  getMealThumbnailBlob: () => Promise.resolve(null),
}));
vi.mock("../lib/nutritionStorage", async () => {
  const actual = await vi.importActual<
    typeof import("../lib/nutritionStorage")
  >("../lib/nutritionStorage");
  return { ...actual, estimateLogBytes: vi.fn(() => 1000) };
});

import { estimateLogBytes } from "../lib/nutritionStorage";
import { HISTORY_FROM_DAYS, LogCard } from "./LogCard";
import { addDaysISODate, todayISODate } from "@sergeant/nutrition-domain";
import * as storage from "@shared/lib/storage/storage";

// ADR-0078: LogCard's "Сьогодні" is the device-local day key.
const today = todayISODate();

function renderLog(overrides: Record<string, unknown> = {}) {
  const setSelectedDate = vi.fn();
  const props = {
    log: {} as never,
    selectedDate: today,
    setSelectedDate,
    ...overrides,
  };
  const Comp = LogCard as (p: typeof props) => ReactElement;
  render(<Comp {...props} />);
  return props;
}

afterEach(() => vi.clearAllMocks());

/** Рівно `HISTORY_FROM_DAYS` днів із записами, останній сьогодні. */
function weekOfMeals() {
  return Object.fromEntries(
    Array.from({ length: HISTORY_FROM_DAYS }, (_, i) => [
      addDaysISODate(today, -i),
      { meals: [{ id: `m${i}`, name: "Обід", mealType: "lunch" }] },
    ]),
  ) as never;
}

describe("LogCard", () => {
  it("renders 'Сьогодні' and the empty state with no meals", () => {
    renderLog();
    expect(screen.getByText("Сьогодні")).toBeInTheDocument();
    expect(screen.getByText("За цей день записів немає")).toBeInTheDocument();
    expect(
      screen.getByText("Запиши перший прийом їжі за сьогодні."),
    ).toBeVisible();
  });

  it("ховає пошук і середні, поки днів із записами менше тижня", () => {
    renderLog({
      log: {
        [today]: { meals: [{ id: "m1", name: "Обід", mealType: "lunch" }] },
      } as never,
    });
    expect(
      screen.queryByRole("button", { name: "Шукати в журналі" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "Середні" })).toBeNull();
    expect(screen.getByRole("button", { name: "Тиждень" })).toBeVisible();
  });

  it("пошук, тиждень і середні відкриваються своїми контролами", () => {
    const { setSelectedDate } = renderLog({ log: weekOfMeals() });
    expect(screen.queryByTestId("log-search")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Шукати в журналі" }));
    expect(screen.getByTestId("log-search")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Тиждень" }));
    expect(screen.getByTestId("log-weekly")).toBeInTheDocument();
    expect(screen.queryByTestId("log-search")).toBeNull();
    fireEvent.click(screen.getByLabelText("Попередній тиждень"));
    expect(setSelectedDate).toHaveBeenCalledWith(addDaysISODate(today, -7));

    fireEvent.click(screen.getByRole("button", { name: "Середні" }));
    expect(screen.getByTestId("log-analytics")).toBeInTheDocument();
    expect(screen.queryByTestId("log-weekly")).toBeNull();
  });

  it("повертає на день, коли «Середні» зникли разом із сьомим днем", () => {
    const log = weekOfMeals() as Record<string, never>;
    const props = { selectedDate: today, setSelectedDate: vi.fn() };
    const Comp = LogCard as (
      p: typeof props & { log: Record<string, never> },
    ) => ReactElement;
    const { rerender } = render(<Comp {...props} log={log} />);
    fireEvent.click(screen.getByRole("button", { name: "Середні" }));
    expect(screen.getByTestId("log-analytics")).toBeInTheDocument();

    const { [today]: _undone, ...sixDays } = log;
    rerender(<Comp {...props} log={sixDays} />);
    expect(screen.queryByTestId("log-analytics")).toBeNull();
    expect(screen.getByRole("button", { name: "День" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("прийом відкривається аркушем, звідки його копіюють", () => {
    renderLog({
      onCopyMeals: vi.fn(),
      log: {
        [today]: {
          meals: [{ id: "m1", name: "Борщ", mealType: "lunch", time: "13:20" }],
        },
      } as never,
    });
    fireEvent.click(screen.getByRole("button", { name: /^Обід/ }));
    fireEvent.click(screen.getByRole("button", { name: "Скопіювати прийом" }));
    expect(
      screen.queryByRole("button", { name: "Скопіювати прийом" }),
    ).toBeNull();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("shifts the selected date back and forward", () => {
    const { setSelectedDate } = renderLog();
    fireEvent.click(screen.getByLabelText("Попередній день"));
    fireEvent.click(screen.getByLabelText("Наступний день"));
    expect(setSelectedDate).toHaveBeenCalledTimes(2);
  });

  it("показує страви дня", () => {
    renderLog({
      log: {
        [today]: { meals: [{ id: "m1", name: "Борщ", mealType: "lunch" }] },
      } as never,
    });
    expect(screen.getByRole("button", { name: /^Борщ/ })).toBeVisible();
  });

  it("показує збій відмітки лише за той день, який не вдалося підтвердити", () => {
    const yesterday = addDaysISODate(today, -1);
    const log = weekOfMeals();
    const setSelectedDate = vi.fn();
    const checkbox = () =>
      screen.getByRole("checkbox", { name: "Усе за день записано" });
    const write = vi.spyOn(storage, "safeWriteLSDurable");
    write.mockReturnValueOnce(false);
    try {
      const props = { log, setSelectedDate };
      const { rerender } = render(<LogCard {...props} selectedDate={today} />);
      fireEvent.click(checkbox());
      expect(screen.getByRole("alert")).toBeVisible();
      expect(checkbox()).not.toBeChecked();

      rerender(<LogCard {...props} selectedDate={yesterday} />);
      expect(screen.queryByRole("alert")).toBeNull();
      expect(checkbox()).not.toBeChecked();
      fireEvent.click(checkbox());
      expect(checkbox()).toBeChecked();

      rerender(<LogCard {...props} selectedDate={today} />);
      expect(screen.getByRole("alert")).toBeVisible();
      fireEvent.click(checkbox());
      expect(screen.queryByRole("alert")).toBeNull();
      expect(checkbox()).toBeChecked();
    } finally {
      write.mockRestore();
      localStorage.removeItem("nutrition_day_confirmation_v1");
    }
  });

  it("ховає «Скопіювати з попереднього дня», коли в дні вже є записи", () => {
    const yesterday = addDaysISODate(today, -1);
    renderLog({
      onDuplicateYesterday: vi.fn(),
      log: {
        [yesterday]: {
          meals: [{ id: "y1", name: "Вчора", mealType: "lunch" }],
        },
        [today]: { meals: [{ id: "m1", name: "Обід", mealType: "lunch" }] },
      } as never,
    });
    expect(
      screen.queryByText(/Скопіювати з попереднього дня/),
    ).not.toBeInTheDocument();
  });

  it("formats yesterday, tomorrow, and custom dates", () => {
    renderLog({ selectedDate: addDaysISODate(today, -1) });
    expect(screen.getByText("Вчора")).toBeInTheDocument();

    renderLog({ selectedDate: addDaysISODate(today, 1) });
    expect(screen.getByText("Завтра")).toBeInTheDocument();

    renderLog({ selectedDate: "2024-01-02" });
    expect(screen.getByText("2 січ 2024")).toBeInTheDocument();
  });

  it("falls back to the label-derived meal type for legacy meals", () => {
    renderLog({
      log: {
        [today]: {
          meals: [{ id: "m1", name: "Сирники", label: "Сніданок" }],
        },
      } as never,
    });
    expect(screen.getByRole("button", { name: /^Сніданок/ })).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Додати: Сніданок" }),
    ).toBeNull();
  });

  it("не дублює кутову дію кнопкою «Додати прийом їжі» (v3.2, позиція 01)", () => {
    renderLog();
    expect(screen.queryByText("Додати прийом їжі")).toBeNull();
  });

  it("shows and confirms the duplicate-yesterday flow", () => {
    const onDuplicateYesterday = vi.fn();
    // Use the same date helper the component uses (addDaysISODate) so the key
    // matches its `previousDayIso` regardless of host timezone.
    const yesterday = addDaysISODate(today, -1);
    renderLog({
      onDuplicateYesterday,
      log: {
        [yesterday]: {
          meals: [{ id: "y1", name: "Вчора", mealType: "lunch" }],
        },
      } as never,
    });
    fireEvent.click(screen.getByText(/Скопіювати з попереднього дня/));
    fireEvent.click(screen.getByText("Скопіювати"));
    expect(onDuplicateYesterday).toHaveBeenCalled();
  });

  it("для іншого року називає дату так само, як у повторі прийому", () => {
    renderLog({
      selectedDate: "2024-01-01",
      onDuplicateYesterday: vi.fn(),
      log: {
        "2023-12-31": {
          meals: [{ id: "s1", name: "Салат", mealType: "lunch" }],
        },
      } as never,
    });
    expect(
      screen.getByRole("button", {
        name: "Скопіювати з попереднього дня (31 гру 2023)",
      }),
    ).toBeVisible();
  });

  it("називає попередній день по-людськи, а не сирою ISO-датою", () => {
    const yesterday = addDaysISODate(today, -1);
    renderLog({
      onDuplicateYesterday: vi.fn(),
      log: {
        [yesterday]: {
          meals: [{ id: "y1", name: "Вчора", mealType: "lunch" }],
        },
      } as never,
    });
    const btn = screen.getByText(/Скопіювати з попереднього дня/);
    expect(btn.textContent).toContain("(Вчора)");
    expect(btn.textContent).not.toContain(yesterday);
  });

  it("cancels the duplicate-yesterday flow", () => {
    const onDuplicateYesterday = vi.fn();
    const yesterday = addDaysISODate(today, -1);
    renderLog({
      onDuplicateYesterday,
      log: {
        [yesterday]: {
          meals: [{ id: "y1", name: "Вчора", mealType: "lunch" }],
        },
      } as never,
    });
    fireEvent.click(screen.getByText(/Скопіювати з попереднього дня/));
    fireEvent.click(screen.getByText("Скасувати"));
    expect(onDuplicateYesterday).not.toHaveBeenCalled();
    expect(screen.queryByText("Скопіювати прийоми?")).not.toBeInTheDocument();
  });

  it("shows the big-log warning and confirms trim", () => {
    (estimateLogBytes as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
      400_000,
    );
    const onTrimLog = vi.fn();
    renderLog({ onTrimLog });
    fireEvent.click(screen.getByText(/Залишити лише останні 365 днів/));
    fireEvent.click(screen.getByText("Видалити"));
    expect(onTrimLog).toHaveBeenCalledWith(365);
  });

  it("cancels the big-log trim flow", () => {
    (estimateLogBytes as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
      400_000,
    );
    const onTrimLog = vi.fn();
    renderLog({ onTrimLog });
    fireEvent.click(screen.getByText(/Залишити лише останні 365 днів/));
    fireEvent.click(screen.getByText("Скасувати"));
    expect(onTrimLog).not.toHaveBeenCalled();
    expect(
      screen.queryByText("Видалити стару історію?"),
    ).not.toBeInTheDocument();
  });
});
