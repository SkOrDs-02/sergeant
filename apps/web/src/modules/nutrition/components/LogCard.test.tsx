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
vi.mock("./VirtualMealList", () => ({
  VirtualMealList: () => <div data-testid="virtual-meals" />,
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
      screen.getByText("Додай перший прийом їжі за сьогодні."),
    ).toBeVisible();
  });

  it("ховає пошук і тренди, поки днів із записами менше тижня", () => {
    renderLog({
      log: {
        [today]: { meals: [{ id: "m1", name: "Обід", mealType: "lunch" }] },
      } as never,
    });
    expect(screen.queryByTestId("log-search")).toBeNull();
    expect(screen.queryByTestId("log-analytics")).toBeNull();
  });

  it("shifts the selected date back and forward", () => {
    const { setSelectedDate } = renderLog();
    fireEvent.click(screen.getByLabelText("Попередній день"));
    fireEvent.click(screen.getByLabelText("Наступний день"));
    expect(setSelectedDate).toHaveBeenCalledTimes(2);
  });

  it("renders the meal list when meals exist", () => {
    renderLog({
      log: {
        [today]: { meals: [{ id: "m1", name: "Обід", mealType: "lunch" }] },
      } as never,
    });
    expect(screen.getByTestId("virtual-meals")).toBeInTheDocument();
  });

  it("ставить записи дня перед пошуком, тижнем і трендами", () => {
    renderLog({ log: weekOfMeals() });
    const meals = screen.getByTestId("virtual-meals");
    for (const id of ["log-search", "log-weekly", "log-analytics"]) {
      expect(
        meals.compareDocumentPosition(screen.getByTestId(id)) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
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

    renderLog({ selectedDate: "2026-01-02" });
    expect(screen.getByText("02.01.2026")).toBeInTheDocument();
  });

  it("falls back to the label-derived meal type for legacy meals", () => {
    renderLog({
      log: {
        [today]: {
          meals: [{ id: "m1", name: "Сирники", label: "Сніданок" }],
        },
      } as never,
    });
    expect(screen.getByTestId("virtual-meals")).toBeInTheDocument();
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

  // Regression PR-N6 (аудит 2026-09-13): у підписі кнопки стояла сира
  // ISO-дата (`2026-09-11`), хоча заголовок за 60 рядків вище вже показував
  // той самий день по-людськи через `formatDate`. Пін дивиться саме на
  // «Вчора»: коли відкрито сьогодні, попередній день — це вчора, і
  // `formatDate` має його так і назвати.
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
