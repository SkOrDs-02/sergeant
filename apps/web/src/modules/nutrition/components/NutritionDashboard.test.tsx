// @vitest-environment jsdom
/**
 * Last validated: 2026-09-01
 * Status: Active
 * Unit tests for the `NutritionDashboard` hero/insights/week render.
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../hooks/useProteinLowInsight", () => ({
  useProteinLowInsight: () => null,
}));
vi.mock("../hooks/useStreakSevenDaysInsight", () => ({
  useStreakSevenDaysInsight: () => null,
}));
vi.mock("../hooks/useNutritionQuickChips", () => ({
  useNutritionQuickChips: () => [],
}));
vi.mock("./WaterTrackerCard", () => ({
  WaterTrackerCard: () => <div data-testid="water-card" />,
}));
const toastSuccess = vi.fn();
vi.mock("@shared/hooks/useToast", () => ({
  useToast: () => ({ success: toastSuccess, error: vi.fn(), info: vi.fn() }),
}));

import { NutritionDashboard } from "./NutritionDashboard";
import {
  markFirstPullPending,
  markFirstPullSettled,
} from "../../../core/syncEngine/initialPullState";
import { todayISODate } from "@sergeant/nutrition-domain";

// ADR-0078: NutritionDashboard's "today" macros card is device-local.
const today = todayISODate();

function logWith(kcal: number, protein = 0, fat = 0, carbs = 0) {
  return {
    [today]: {
      meals: [
        {
          id: "m1",
          time: "12:00",
          mealType: "lunch",
          name: "Обід",
          macros: { kcal, protein_g: protein, fat_g: fat, carbs_g: carbs },
        },
      ],
    },
  } as never;
}

function logWithSources(entries: Array<{ kcal: number; macroSource: string }>) {
  return {
    [today]: {
      meals: entries.map((e, i) => ({
        id: `m${i + 1}`,
        time: "12:00",
        mealType: "lunch",
        name: `Прийом ${i + 1}`,
        macroSource: e.macroSource,
        macros: { kcal: e.kcal, protein_g: 0, fat_g: 0, carbs_g: 0 },
      })),
    },
  } as never;
}

/**
 * `mealTypes` lets a test control how many DISTINCT meal occasions the
 * fixture carries — as opposed to how many journal rows it has. Passing the
 * same type N times (e.g. `["dinner", "dinner", "dinner"]`) reproduces the
 * nutrition audit PR-N2 fixture: a single photo saved as N rows of one meal.
 */
function logWithMealTypes(mealTypes: string[]) {
  return {
    [today]: {
      meals: mealTypes.map((mealType, i) => ({
        id: `m${i + 1}`,
        time: "12:00",
        mealType,
        name: `Прийом ${i + 1}`,
        macros: { kcal: 300, protein_g: 20, fat_g: 10, carbs_g: 30 },
      })),
    },
  } as never;
}

const GOAL_PREFS = {
  dailyTargetKcal: 2000,
  dailyTargetProtein_g: 120,
  dailyTargetFat_g: 60,
  dailyTargetCarbs_g: 200,
  waterGoalMl: 2000,
} as never;

beforeEach(() => {
  localStorage.clear();
  toastSuccess.mockReset();
});

afterEach(() => {
  markFirstPullSettled();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe("NutritionDashboard", () => {
  it("відкриває план перед вечерею, коли є продукти й залишок калорій", () => {
    const open = vi.fn();
    const props = { onPickMeal: vi.fn(), onGoToDailyPlan: open, prefs: GOAL_PREFS,
      log: logWithMealTypes(["breakfast", "lunch"]), hasPantryStock: true };
    const { rerender } = render(<NutritionDashboard {...props} />);
    const name = "Спланувати вечерю з комори";
    fireEvent.click(screen.getByRole("button", { name }));
    expect(open).toHaveBeenCalledOnce();
    rerender(<NutritionDashboard {...props} hasPantryStock={false} />);
    expect(screen.queryByRole("button", { name })).toBeNull();
    rerender(<NutritionDashboard {...props} prefs={{dailyTargetKcal: 2000, recipePantryMode: "ignore"} as never} />);
    expect(screen.queryByRole("button", { name })).toBeNull();
    rerender(<NutritionDashboard {...props} prefs={{dailyTargetKcal: 600} as never} />);
    expect(screen.queryByRole("button", { name })).toBeNull();
    rerender(<NutritionDashboard {...props} log={logWithMealTypes(["breakfast", "lunch", "dinner"])} />);
    expect(screen.queryByRole("button", { name })).toBeNull();
  });

  it("moves the weekly chart to the new week without changing the log", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-18T12:00:00Z"));
    const log = {
      "2026-10-18": {
        meals: [
          {
            id: "m",
            name: "Суп",
            time: "12:00",
            mealType: "lunch",
            macros: { kcal: 640, protein_g: 0, fat_g: 0, carbs_g: 0 },
          },
        ],
      },
    } as never;
    render(
      <NutritionDashboard log={log} prefs={GOAL_PREFS} onPickMeal={vi.fn()} />,
    );
    expect(screen.getByTestId("week-kcal-bar-2026-10-18")).toBeInTheDocument();
    act(() => {
      vi.setSystemTime(new Date("2026-10-19T12:00:00Z"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(
      screen.queryByTestId("week-kcal-bar-2026-10-18"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("Ще немає записів цього тижня"),
    ).toBeInTheDocument();
  });
  it("keeps the final card scrollable above the fixed add-meal button", () => {
    render(
      <NutritionDashboard
        onPickMeal={vi.fn()}
        log={logWith(0)}
        prefs={GOAL_PREFS}
      />,
    );

    expect(screen.getByTestId("nutrition-dashboard")).toHaveClass(
      "pb-[calc(10rem+env(safe-area-inset-bottom,0px))]",
    );
  });

  it("renders the hero meal strip and macro bars when a goal is set", () => {
    render(
      <NutritionDashboard
        onPickMeal={vi.fn()}
        log={logWith(1000, 50, 20, 100)}
        prefs={GOAL_PREFS}
      />,
    );
    expect(screen.getByText(/^Сьогодні ·/)).toBeInTheDocument();
    // Прийом тепер оголошує власна кнопка сегмента, не спільна мітка
    // картинки: сегменти стали клікабельними, а кнопка не може жити під
    // `aria-hidden`.
    expect(
      screen.getByRole("button", { name: /^Обід, 1000 ккал/ }),
    ).toBeInTheDocument();
    expect(screen.getByText("Білки")).toBeInTheDocument();
    const water = screen.getByTestId("water-card");
    expect(
      water.compareDocumentPosition(
        screen.getByRole("group", { name: "Калорії за тиждень" }),
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("hero has no ProgressRing/MacroRings — the meal strip replaces both (anti-slop Q3/F6)", () => {
    render(
      <NutritionDashboard
        onPickMeal={vi.fn()}
        log={logWith(500)}
        prefs={GOAL_PREFS}
      />,
    );
    // ProgressRing renders `role="progressbar"`; MacroRings rendered three
    // of them. Neither exists in the hero anymore.
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    // The strip itself is the single `role="img"` carrying "ккал" text.
    expect(screen.getByRole("img", { name: /ккал/ })).toBeInTheDocument();
  });

  it("renders the set-goal CTA when no goal is configured", () => {
    const onGoToDailyPlan = vi.fn();
    render(
      <NutritionDashboard
        onPickMeal={vi.fn()}
        log={logWith(0)}
        prefs={{ waterGoalMl: 2000 } as never}
        onGoToDailyPlan={onGoToDailyPlan}
      />,
    );
    const cta = screen.getByRole("button", { name: "Задати ціль вручну" });
    expect(cta).toBeInTheDocument();
    fireEvent.click(cta);
    expect(onGoToDailyPlan).toHaveBeenCalledTimes(1);
  });

  it("invokes the journal callback", () => {
    const onGoToLog = vi.fn();
    render(
      <NutritionDashboard
        onPickMeal={vi.fn()}
        log={logWith(500)}
        prefs={GOAL_PREFS}
        onGoToLog={onGoToLog}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Журнал" }));
    expect(onGoToLog).toHaveBeenCalled();
  });

  it("fires the daily-norm toast when kcal enters the 95-105% band", () => {
    render(
      <NutritionDashboard
        onPickMeal={vi.fn()}
        log={logWith(2000, 120, 60, 200)}
        prefs={GOAL_PREFS}
      />,
    );
    expect(toastSuccess).toHaveBeenCalledWith("Денну ціль виконано");
  });

  it("тост не суперечить підпису «понад ціль», коли сума трохи вище норми", () => {
    render(
      <NutritionDashboard
        onPickMeal={vi.fn()}
        log={logWith(2070, 120, 60, 200)}
        prefs={GOAL_PREFS}
      />,
    );
    expect(toastSuccess).toHaveBeenCalledWith(
      "Ціль дня виконано, трохи вище норми: +70 ккал",
    );
    expect(toastSuccess).not.toHaveBeenCalledWith("Денну ціль виконано");
  });

  it("поки перший pull іде, не показує «0 прийомів» і порожній тиждень", () => {
    markFirstPullPending();
    render(
      <NutritionDashboard
        onPickMeal={vi.fn()}
        log={{} as never}
        prefs={GOAL_PREFS}
      />,
    );
    expect(screen.queryByText(/0 прийомів/)).toBeNull();
    expect(screen.queryByText("Ще немає записів цього тижня")).toBeNull();
    expect(screen.getAllByText("Завантажую з хмари…").length).toBeGreaterThan(
      0,
    );
  });

  it("поки перший pull іде, hero не показує «0 г» і «Задати ціль» (prod-2026-11-30)", () => {
    markFirstPullPending();
    render(
      <NutritionDashboard
        onPickMeal={vi.fn()}
        log={{} as never}
        prefs={{ waterGoalMl: 2000 } as never}
        onGoToDailyPlan={vi.fn()}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "Задати ціль вручну" }),
    ).toBeNull();
    expect(screen.queryByText(/^0\s*г$/)).toBeNull();
    expect(
      screen.getByRole("img", { name: "Білки: Завантажую з хмари…" }),
    ).toBeInTheDocument();
    expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(3);
  });

  it("поки перший pull іде, відома ціль не дає залишку «лишилось» від нуля", () => {
    markFirstPullPending();
    render(
      <NutritionDashboard
        onPickMeal={vi.fn()}
        log={{} as never}
        prefs={GOAL_PREFS}
      />,
    );
    expect(screen.queryByText(/лишилось/)).toBeNull();
    expect(screen.queryByText(/Записано 0 із 4/)).toBeNull();
    expect(screen.getByText("— / 120 г")).toBeInTheDocument();
  });

  it("перший pull з уже записаним прийомом показує факти, як звичайно", () => {
    markFirstPullPending();
    render(
      <NutritionDashboard
        onPickMeal={vi.fn()}
        log={logWith(1000, 50, 20, 100)}
        prefs={GOAL_PREFS}
      />,
    );
    expect(screen.getByText(/^Сьогодні ·/)).toBeInTheDocument();
    expect(screen.getByText("50 / 120 г")).toBeInTheDocument();
  });

  it("після першого pull hero показує «Задати ціль» без нулів макросів", () => {
    markFirstPullSettled();
    render(
      <NutritionDashboard
        onPickMeal={vi.fn()}
        log={{} as never}
        prefs={{ waterGoalMl: 2000 } as never}
        onGoToDailyPlan={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Задати ціль вручну" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("0 г")).toBeNull();
    expect(screen.queryByText("Завантажую з хмари…")).toBeNull();
  });

  it("після першого pull порожній стан повертається", () => {
    markFirstPullSettled();
    render(
      <NutritionDashboard
        onPickMeal={vi.fn()}
        log={{} as never}
        prefs={GOAL_PREFS}
      />,
    );
    expect(
      screen.getByText("Ще немає записів цього тижня"),
    ).toBeInTheDocument();
  });

  it("shows an honest 'записано N із 4' note on an incomplete day (canon §5.2)", () => {
    render(
      <NutritionDashboard
        onPickMeal={vi.fn()}
        log={logWithMealTypes(["lunch"])}
        prefs={GOAL_PREFS}
      />,
    );
    expect(
      screen.getByText("Записано 1 із 4 категорій із калоріями"),
    ).toBeInTheDocument();
  });

  it("показує «Записано N із 4» і без цілі (канон §5.2 від цілі не залежить)", () => {
    render(
      <NutritionDashboard
        onPickMeal={vi.fn()}
        log={logWithMealTypes(["lunch"])}
        prefs={{} as never}
      />,
    );
    expect(
      screen.getByText("Записано 1 із 4 категорій із калоріями"),
    ).toBeInTheDocument();
  });

  it("новачок (жодного прийому за весь час): є «Додай перший прийом», але немає «Записано 0 із 4»", () => {
    render(
      <NutritionDashboard
        onPickMeal={vi.fn()}
        log={{} as never}
        prefs={{} as never}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Додай перший прийом" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Записано \d+ із 4/)).not.toBeInTheDocument();
  });

  it("порожній день: без тире сегментів і «0 г» макросів, одна дія", () => {
    render(
      <NutritionDashboard
        onPickMeal={vi.fn()}
        log={{} as never}
        prefs={{} as never}
      />,
    );
    expect(screen.queryByTestId("meal-strip-bars")).toBeNull();
    expect(screen.queryByText("Білки")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Додай перший прийом" }),
    ).toBeInTheDocument();
  });

  it("є хоч один запис: блок перших кроків не показується щодня", () => {
    render(
      <NutritionDashboard
        onPickMeal={vi.fn()}
        log={logWithMealTypes(["lunch"])}
        prefs={{} as never}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "Додай перший прийом" }),
    ).toBeNull();
  });

  it("hides the incomplete-day note once 3 genuinely distinct meals are logged", () => {
    render(
      <NutritionDashboard
        onPickMeal={vi.fn()}
        log={logWithMealTypes(["breakfast", "lunch", "dinner"])}
        prefs={GOAL_PREFS}
      />,
    );
    expect(screen.queryByText(/Записано \d+ із 4/)).not.toBeInTheDocument();
    expect(screen.getByText(/Сьогодні · 900 ккал/)).toBeInTheDocument();
  });

  it("does NOT clear the incomplete-day note when a photo saves 3 rows of the SAME meal type (nutrition audit PR-N2)", () => {
    // One photo → "суп + хліб + салат" → 3 journal rows, all `mealType:
    // "dinner"`. The day has exactly one meal OCCASION, not three, so it
    // must still read as incomplete — this is the exact symptom PR-N2
    // reported: `mealCount` (row count) used to clear the marker here.
    render(
      <NutritionDashboard
        onPickMeal={vi.fn()}
        log={logWithMealTypes(["dinner", "dinner", "dinner"])}
        prefs={GOAL_PREFS}
      />,
    );
    expect(
      screen.getByText("Записано 1 із 4 категорій із калоріями"),
    ).toBeInTheDocument();
    expect(screen.getByText(/Сьогодні · 900 ккал/)).toBeInTheDocument();
    expect(screen.queryByText(/3 прийом/)).not.toBeInTheDocument();
  });

  it("shows the ≈ badge and caption when photoAI kcal share is above 50% (nutrition audit E-5)", () => {
    render(
      <NutritionDashboard
        onPickMeal={vi.fn()}
        log={logWithSources([
          { kcal: 490, macroSource: "manual" },
          { kcal: 510, macroSource: "photoAI" },
        ])}
        prefs={GOAL_PREFS}
      />,
    );
    expect(screen.getByText("≈")).toBeInTheDocument();
    expect(screen.getByText(/Більшість ккал сьогодні/)).toBeInTheDocument();
  });

  it("hides the ≈ badge when photoAI kcal share is exactly 50% (threshold is strictly >50%)", () => {
    render(
      <NutritionDashboard
        onPickMeal={vi.fn()}
        log={logWithSources([
          { kcal: 500, macroSource: "manual" },
          { kcal: 500, macroSource: "photoAI" },
        ])}
        prefs={GOAL_PREFS}
      />,
    );
    expect(screen.queryByText("≈")).not.toBeInTheDocument();
    expect(
      screen.queryByText(/Більшість ккал сьогодні/),
    ).not.toBeInTheDocument();
  });
});
