// @vitest-environment jsdom
/**
 * Last validated: 2026-07-10
 * Status: Active
 * Component-level tests for DailyPlanCard covering rendering branches not
 * exercised by the pure-function tests in DailyPlanCard.test.tsx:
 *   • Basic render structure
 *   • Macro input onChange (protein → auto kcal recalc)
 *   • "Скинути" targets button
 *   • "Скласти на сьогодні" button
 *   • weekPlan days section
 *   • weekPlanRaw diagnostic details
 *   • dayPlan meals section with progress bar
 *   • Empty pantry hint
 */
import { describe, it, expect, vi, afterEach } from "vitest";

// Гейт тижневого плану тягне `usePlan` → react-query; поведінку гейта
// покриває `core/billing/useFeatureGate.test.tsx`.
vi.mock("../../../core/billing", () => ({
  useFeatureGate: () => ({ requireAccess: () => true, paywallOpen: false }),
  PaywallModal: () => null,
}));
import { flatMatch } from "@shared/testing/numberText";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  within,
} from "@testing-library/react";
import {
  markFirstPullPending,
  markFirstPullSettled,
} from "../../../core/syncEngine/initialPullState";
import { registerAiCanceller } from "../lib/aiRequestControl";
import type { NutritionPrefs } from "@sergeant/nutrition-domain";

// ─── Stub heavy sub-components ────────────────────────────────────────────

// `Card` не мокаємо (бюджет vi.mock) — чиста презентаційна обгортка без
// мережі/сторедж-побічних ефектів, жоден тест тут не читає її testid.

vi.mock("@shared/components/ui/Input", () => ({
  FIELD_LABEL: "",
  fieldFocus: () => "",
  Input: ({
    "aria-label": ariaLabel,
    value,
    onChange,
    onBlur,
    onKeyDown,
    disabled,
    placeholder,
  }: {
    "aria-label"?: string;
    value: string;
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
    onBlur?: () => void;
    onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
    disabled?: boolean;
    placeholder?: string;
  }) => (
    <input
      aria-label={ariaLabel}
      value={value}
      onChange={onChange}
      onBlur={onBlur}
      onKeyDown={onKeyDown}
      disabled={disabled}
      placeholder={placeholder}
      data-testid={`input-${ariaLabel}`}
    />
  ),
}));

vi.mock("./DailyPlanWarnings", () => ({
  GoalRangeWarning: () => <div data-testid="goal-range-warning" />,
  MacroKcalWarning: () => <div data-testid="macro-kcal-warning" />,
  MissingMacrosHint: () => <div data-testid="missing-macros-hint" />,
}));

vi.mock("./DailyPlanMacros", () => ({
  MacroRatioBar: () => <div data-testid="macro-ratio-bar" />,
}));

vi.mock("./DailyPlanMealRow", () => ({
  DailyPlanMealRow: ({
    meal,
    onAddToLog,
    onRegen,
  }: {
    meal: { type: string; name: string };
    onAddToLog: (m: unknown) => void;
    onRegen: (t: string) => void;
  }) => (
    <div data-testid={`meal-row-${meal.type}`}>
      <span>{meal.name}</span>
      <button type="button" onClick={() => onAddToLog(meal)}>
        Додати
      </button>
      <button type="button" onClick={() => onRegen(meal.type)}>
        Регенерувати
      </button>
    </div>
  ),
  MEAL_TYPE_ORDER: ["breakfast", "lunch", "dinner"],
}));

vi.mock("./DailyPlanGoalSelectors", () => ({
  DailyPlanGoalSelectors: () => <div data-testid="goal-selectors" />,
}));

// ─── Import under test (after all mocks) ──────────────────────────────────

import { DailyPlanCard } from "./DailyPlanCard";

// ─── Helpers ──────────────────────────────────────────────────────────────

const EMPTY_PREFS: NutritionPrefs = {
  goal: "balanced",
  servings: 2,
  timeMinutes: 30,
  exclude: [],
} as unknown as NutritionPrefs;

function withPrefs(patch: Partial<NutritionPrefs>): NutritionPrefs {
  return { ...EMPTY_PREFS, ...patch } as NutritionPrefs;
}

const defaultHandlers = {
  setPrefs: vi.fn(),
  fetchDayPlan: vi.fn(),
  regenMeal: vi.fn(),
  addMealToLog: vi.fn(),
  fetchWeekPlan: vi.fn(),
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

// ─── Tests ────────────────────────────────────────────────────────────────

const openGoal = () =>
  fireEvent.click(screen.getByRole("button", { name: /^Ціль/ }));

describe("DailyPlanCard — basic render", () => {
  it("без заголовка-повтору вкладки «Меню на день»", () => {
    render(<DailyPlanCard prefs={EMPTY_PREFS} {...defaultHandlers} />);
    expect(screen.queryByText("Денний план")).toBeNull();
    expect(screen.getByRole("region", { name: "Меню на день" })).toBeTruthy();
  });

  it("без пояснювального абзацу; автокалібрування - тиха кнопка в Налаштування", () => {
    const onOpen = vi.fn();
    window.addEventListener("hub:open-settings", onOpen);
    render(<DailyPlanCard prefs={EMPTY_PREFS} {...defaultHandlers} />);
    expect(screen.queryByText(/Складу план прийомів їжі/i)).toBeNull();
    expect(screen.queryByText(/вмикається в Налаштуваннях/)).toBeNull();
    openGoal();
    fireEvent.click(
      screen.getByRole("button", { name: "Коригувати норму за вагою" }),
    );
    window.removeEventListener("hub:open-settings", onOpen);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("renders the 'Скласти на сьогодні' button and calls fetchDayPlan on click", () => {
    render(<DailyPlanCard prefs={EMPTY_PREFS} {...defaultHandlers} />);
    fireEvent.click(
      screen.getByRole("button", { name: /Скласти на сьогодні/ }),
    );
    expect(defaultHandlers.fetchDayPlan).toHaveBeenCalledTimes(1);
  });

  it("renders 'Складаю меню…' label when dayPlanBusy=true", () => {
    render(
      <DailyPlanCard prefs={EMPTY_PREFS} {...defaultHandlers} dayPlanBusy />,
    );
    expect(screen.getByText("Складаю меню…")).toBeInTheDocument();
  });

  it("renders the 'Скласти на тиждень' button", () => {
    render(<DailyPlanCard prefs={EMPTY_PREFS} {...defaultHandlers} />);
    fireEvent.click(screen.getByRole("button", { name: /Скласти на тиждень/ }));
    expect(defaultHandlers.fetchWeekPlan).toHaveBeenCalledTimes(1);
  });

  it("shows the empty pantry hint when pantryItems is empty", () => {
    render(
      <DailyPlanCard
        prefs={EMPTY_PREFS}
        {...defaultHandlers}
        pantryItems={[]}
      />,
    );
    expect(screen.getByText(/Додай продукти в комору/i)).toBeInTheDocument();
  });

  it("дає керувати коморою прямо з картки плану", () => {
    // Пікер «Як враховувати комору» жив тільки в під-вкладці «Рецепти»,
    // тож із «Плану на день» вибір був недосяжний — а тепер ще й впливає
    // на цю картку, отже мусить бути тут.
    render(<DailyPlanCard prefs={EMPTY_PREFS} {...defaultHandlers} />);
    expect(
      screen.getByRole("combobox", { name: "Комора" }),
    ).toBeInTheDocument();
  });

  it("не обіцяє врахувати комору, коли обрано «не враховувати»", () => {
    render(
      <DailyPlanCard
        prefs={withPrefs({ recipePantryMode: "ignore" })}
        {...defaultHandlers}
        pantryItems={[]}
      />,
    );
    // Режим комори показує сам пікер; підзаголовок-обіцянку знято (v3.2, 10).
    expect(screen.getByRole("combobox", { name: "Комора" })).toHaveValue(
      "ignore",
    );
    expect(screen.queryByText(/Додай продукти в комору/i)).toBeNull();
  });
});

describe("DailyPlanCard — macro inputs and kcal recalc", () => {
  it("renders four macro inputs", () => {
    render(<DailyPlanCard prefs={EMPTY_PREFS} {...defaultHandlers} />);
    expect(screen.getByLabelText("Ккал/день")).toBeInTheDocument();
    expect(screen.getByLabelText("Білки (г)")).toBeInTheDocument();
    expect(screen.getByLabelText("Жири (г)")).toBeInTheDocument();
    expect(screen.getByLabelText("Вуглеводи (г)")).toBeInTheDocument();
  });

  it("changing protein input alone does NOT derive kcal (only all three macros do)", () => {
    const setPrefs = vi.fn();
    render(
      <DailyPlanCard
        prefs={withPrefs({
          dailyTargetProtein_g: 0,
          dailyTargetFat_g: 0,
          dailyTargetCarbs_g: 0,
          dailyTargetKcal: null,
        })}
        {...defaultHandlers}
        setPrefs={setPrefs}
      />,
    );
    fireEvent.change(screen.getByLabelText("Білки (г)"), {
      target: { value: "100" },
    });
    // Значення завершене лише на blur (FULL-20261126-UX-1, п. 2).
    fireEvent.blur(screen.getByLabelText("Білки (г)"));
    expect(setPrefs).toHaveBeenCalled();
    // Рішення власника 2026-11-29: один макро не породжує ккал (раніше 400).
    const updater = setPrefs.mock.calls[0]![0] as (
      p: NutritionPrefs,
    ) => NutritionPrefs;
    const result = updater(
      withPrefs({
        dailyTargetKcal: null,
        dailyTargetProtein_g: 0,
        dailyTargetFat_g: 0,
        dailyTargetCarbs_g: 0,
      }),
    );
    expect(result.dailyTargetProtein_g).toBe(100);
    expect(result.dailyTargetKcal).toBeNull();
  });

  it("changing protein to empty string sets value to null", () => {
    const setPrefs = vi.fn();
    render(
      <DailyPlanCard
        prefs={withPrefs({ dailyTargetProtein_g: 100 })}
        {...defaultHandlers}
        setPrefs={setPrefs}
      />,
    );
    fireEvent.change(screen.getByLabelText("Білки (г)"), {
      target: { value: "" },
    });
    fireEvent.blur(screen.getByLabelText("Білки (г)"));
    expect(setPrefs).toHaveBeenCalled();
    const updater = setPrefs.mock.calls[0]![0] as (
      p: NutritionPrefs,
    ) => NutritionPrefs;
    const result = updater(withPrefs({ dailyTargetProtein_g: 100 }));
    expect(result.dailyTargetProtein_g).toBeNull();
  });
});

describe("DailyPlanCard: комора вгорі, умови рядками", () => {
  const items = ["Куряче філе", "Рис", "Броколі", "Молоко"].map((name) => ({
    name,
  })) as never;

  it("називає кількість і три продукти, поки меню не складено", () => {
    render(
      <DailyPlanCard
        prefs={EMPTY_PREFS}
        {...defaultHandlers}
        pantryItems={items}
      />,
    );
    expect(
      screen.getByText(
        "У коморі 4 продукти, зокрема куряче філе, рис і броколі.",
      ),
    ).toBeInTheDocument();
  });

  it("не обіцяє комору, коли її вимкнено", () => {
    render(
      <DailyPlanCard
        prefs={withPrefs({ recipePantryMode: "ignore" })}
        {...defaultHandlers}
        pantryItems={items}
      />,
    );
    expect(screen.queryByText("Меню з того, що є вдома")).toBeNull();
    expect(screen.queryByText(/У коморі/)).toBeNull();
    expect(screen.getByText(/Комору не враховую/)).toBeInTheDocument();
  });

  it("складене меню стоїть замість запрошення, кнопка пропонує скласти заново", () => {
    render(
      <DailyPlanCard
        prefs={EMPTY_PREFS}
        {...defaultHandlers}
        pantryItems={items}
        dayPlan={{ meals: [{ type: "lunch", name: "Суп" }] } as never}
      />,
    );
    expect(screen.queryByText("Меню з того, що є вдома")).toBeNull();
    const again = screen.getByRole("button", { name: "Скласти заново" });
    expect(
      screen.getByText("Суп").compareDocumentPosition(again) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("згорнутий рядок «Ціль» показує число", () => {
    render(
      <DailyPlanCard
        prefs={withPrefs({ dailyTargetKcal: 2000 })}
        {...defaultHandlers}
      />,
    );
    const row = screen.getByRole("button", { name: /^Ціль/ });
    expect(row).toHaveAttribute("aria-expanded", "false");
    expect(row).toHaveTextContent(/2\s000 ккал/);
  });
});

describe("DailyPlanCard — targets row and Скинути", () => {
  it("не повторює цілі під полями, лишає лише «Скинути цілі»", () => {
    render(
      <DailyPlanCard
        prefs={withPrefs({ dailyTargetKcal: 2000, dailyTargetProtein_g: 150 })}
        {...defaultHandlers}
      />,
    );
    openGoal();
    expect(screen.queryByText(flatMatch(/Б: 150 г/))).toBeNull();
    expect(
      screen.getByRole("button", { name: "Скинути цілі" }),
    ).toBeInTheDocument();
  });

  it("'Скинути' button clears all target fields", () => {
    const setPrefs = vi.fn();
    render(
      <DailyPlanCard
        prefs={withPrefs({
          dailyTargetKcal: 2000,
          dailyTargetProtein_g: 150,
          dailyTargetFat_g: 70,
          dailyTargetCarbs_g: 200,
        })}
        {...defaultHandlers}
        setPrefs={setPrefs}
      />,
    );
    openGoal();
    fireEvent.click(screen.getByRole("button", { name: /Скинути/ }));
    expect(setPrefs).toHaveBeenCalled();
    const updater = setPrefs.mock.calls[0]![0] as (
      p: NutritionPrefs,
    ) => NutritionPrefs;
    const result = updater(
      withPrefs({ dailyTargetKcal: 2000, dailyTargetProtein_g: 150 }),
    );
    expect(result.dailyTargetKcal).toBeNull();
    expect(result.dailyTargetProtein_g).toBeNull();
    expect(result.dailyTargetFat_g).toBeNull();
    expect(result.dailyTargetCarbs_g).toBeNull();
  });
});

describe("DailyPlanCard — weekPlan section", () => {
  const weekPlanWithDays = {
    days: [
      {
        label: "Понеділок",
        note: "Легка прогулянка",
        meals: ["Вівсянка", "Куряча грудка"],
      },
      { label: "Вівторок", meals: ["Омлет"] },
    ],
    shoppingList: ["Молоко", "Яйця"],
  } as unknown as import("../hooks/useNutritionUiState").NutritionWeekPlan;

  it("renders weekly plan days when weekPlan.days is populated", () => {
    render(
      <DailyPlanCard
        prefs={EMPTY_PREFS}
        {...defaultHandlers}
        weekPlan={weekPlanWithDays}
      />,
    );
    expect(screen.getByText("Тижневий план")).toBeInTheDocument();
    expect(screen.getByText("Понеділок")).toBeInTheDocument();
    expect(screen.getByText("Вівторок")).toBeInTheDocument();
    expect(screen.getByText("Вівсянка")).toBeInTheDocument();
  });

  it("тижневий план: чипи приладу за mealEquipment за індексом", () => {
    const plan = {
      days: [
        {
          label: "Понеділок",
          meals: ["Вівсянка", "Курка"],
          mealEquipment: [null, { id: "oven", label: null, missing: true }],
        },
      ],
    } as unknown as import("../hooks/useNutritionUiState").NutritionWeekPlan;
    render(
      <DailyPlanCard
        prefs={{ ...EMPTY_PREFS, kitchenEquipment: ["stove"] }}
        {...defaultHandlers}
        weekPlan={plan}
      />,
    );
    const chicken = screen.getByText("Курка").closest("li")!;
    expect(within(chicken).queryByText("Духовка")).toBeNull();
    expect(within(chicken).getByText("Потрібна духовка")).toBeInTheDocument();
    const oats = screen.getByText("Вівсянка").closest("li")!;
    expect(within(oats).queryByText("Духовка")).toBeNull();
  });

  it("тижневий план: missing перераховується за поточною технікою", () => {
    const plan = {
      days: [
        {
          label: "Понеділок",
          meals: ["Курка"],
          mealEquipment: [{ id: "oven", label: null, missing: true }],
        },
      ],
    } as unknown as import("../hooks/useNutritionUiState").NutritionWeekPlan;
    const { rerender } = render(
      <DailyPlanCard
        prefs={{ ...EMPTY_PREFS, kitchenEquipment: ["oven"] }}
        {...defaultHandlers}
        weekPlan={plan}
      />,
    );
    expect(screen.queryByText("Потрібна духовка")).toBeNull();
    rerender(
      <DailyPlanCard
        prefs={EMPTY_PREFS}
        {...defaultHandlers}
        weekPlan={plan}
      />,
    );
    expect(screen.queryByText("Потрібна духовка")).toBeNull();
  });

  it("тижневий план: довжини meals і mealEquipment розійшлись, чипів немає", () => {
    const plan = {
      days: [
        {
          label: "Понеділок",
          meals: ["Вівсянка", "Курка", "Суп"],
          mealEquipment: [{ id: "oven", label: null, missing: true }],
        },
      ],
    } as unknown as import("../hooks/useNutritionUiState").NutritionWeekPlan;
    render(
      <DailyPlanCard
        prefs={EMPTY_PREFS}
        {...defaultHandlers}
        weekPlan={plan}
      />,
    );
    expect(screen.queryByText("Духовка")).toBeNull();
    expect(screen.queryByText("Потрібна духовка")).toBeNull();
  });

  it("does not duplicate shopping inside the weekly meal plan", () => {
    render(
      <DailyPlanCard
        prefs={EMPTY_PREFS}
        {...defaultHandlers}
        weekPlan={weekPlanWithDays}
      />,
    );
    expect(screen.queryByText("Список покупок")).not.toBeInTheDocument();
    expect(screen.queryByText("Молоко")).not.toBeInTheDocument();
    expect(screen.queryByText("Яйця")).not.toBeInTheDocument();
  });

  it("renders weekPlanRaw diagnostic section when weekPlan has no days", () => {
    render(
      <DailyPlanCard
        prefs={EMPTY_PREFS}
        {...defaultHandlers}
        weekPlanRaw="raw diagnostic text"
        weekPlan={null}
      />,
    );
    expect(screen.getByText("Діагностика плану (raw)")).toBeInTheDocument();
    expect(screen.getByText("raw diagnostic text")).toBeInTheDocument();
  });

  // Regression PR-N8 (аудит 2026-09-13): сира відповідь моделі була видима
  // КОЖНОМУ в проді — жодного гейта, крім стану даних. Перевірка вище цього
  // не ловила, бо під Vitest `import.meta.env.DEV` і так `true`: вона
  // описувала лише dev-гілку, не знаючи про це.
  it("ховає сиру діагностику в прод-збірці", () => {
    vi.stubEnv("DEV", false);
    try {
      render(
        <DailyPlanCard
          prefs={EMPTY_PREFS}
          {...defaultHandlers}
          weekPlanRaw="raw diagnostic text"
          weekPlan={null}
        />,
      );
      expect(screen.queryByText("Діагностика плану (raw)")).toBeNull();
      expect(screen.queryByText("raw diagnostic text")).toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("DailyPlanCard — dayPlan meals section", () => {
  const dayPlanWithMeals = {
    meals: [
      { type: "lunch", name: "Курятина з рисом", kcal: 500 },
      { type: "breakfast", name: "Вівсянка", kcal: 300 },
    ],
    totalKcal: 800,
    note: "Збалансований план",
  } as unknown as import("../hooks/useNutritionUiState").NutritionDayPlan;

  it("renders sorted meal rows when dayPlan has meals", () => {
    render(
      <DailyPlanCard
        prefs={EMPTY_PREFS}
        {...defaultHandlers}
        dayPlan={dayPlanWithMeals}
      />,
    );
    expect(screen.getByText("Твій план на сьогодні")).toBeInTheDocument();
    // Both meal rows should appear
    expect(screen.getByTestId("meal-row-breakfast")).toBeInTheDocument();
    expect(screen.getByTestId("meal-row-lunch")).toBeInTheDocument();
  });

  it("renders totalKcal summary when dayPlan has totalKcal", () => {
    render(
      <DailyPlanCard
        prefs={EMPTY_PREFS}
        {...defaultHandlers}
        dayPlan={dayPlanWithMeals}
      />,
    );
    expect(screen.getByText(flatMatch(/~800 ккал разом/))).toBeInTheDocument();
  });

  it("renders progress bar when both totalKcal and dailyTargetKcal are set", () => {
    render(
      <DailyPlanCard
        prefs={withPrefs({ dailyTargetKcal: 2000 })}
        {...defaultHandlers}
        dayPlan={dayPlanWithMeals}
      />,
    );
    expect(screen.getByText("Прогрес до цілі")).toBeInTheDocument();
    expect(
      screen.getByText(flatMatch(/800 \/ 2 000 ккал/)),
    ).toBeInTheDocument();
  });

  it("renders the dayPlan note when present", () => {
    render(
      <DailyPlanCard
        prefs={EMPTY_PREFS}
        {...defaultHandlers}
        dayPlan={dayPlanWithMeals}
      />,
    );
    expect(screen.getByText("Збалансований план")).toBeInTheDocument();
  });

  it("calls addMealToLog when a meal row Додати button is clicked", () => {
    render(
      <DailyPlanCard
        prefs={EMPTY_PREFS}
        {...defaultHandlers}
        dayPlan={dayPlanWithMeals}
      />,
    );
    const addButtons = screen.getAllByRole("button", { name: "Додати" });
    fireEvent.click(addButtons[0]!);
    expect(defaultHandlers.addMealToLog).toHaveBeenCalledTimes(1);
  });

  it("calls regenMeal when a meal row Регенерувати button is clicked", () => {
    render(
      <DailyPlanCard
        prefs={EMPTY_PREFS}
        {...defaultHandlers}
        dayPlan={dayPlanWithMeals}
      />,
    );
    const regenButtons = screen.getAllByRole("button", {
      name: "Регенерувати",
    });
    fireEvent.click(regenButtons[0]!);
    expect(defaultHandlers.regenMeal).toHaveBeenCalledTimes(1);
  });
});

describe("DailyPlanCard — холодний старт (data-59/60)", () => {
  it.each([
    {
      name: "режим комори",
      control: () => screen.getByRole("combobox", { name: "Комора" }),
    },
    {
      name: "кухонна техніка",
      control: () => screen.getByRole("button", { name: "Мікрохвильовка" }),
    },
  ])("$name чекає на готовність локального запису", ({ control }) => {
    const { rerender } = render(
      <DailyPlanCard
        prefs={EMPTY_PREFS}
        prefsWritable={false}
        {...defaultHandlers}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Кухонна техніка/ }));
    expect(control()).toBeDisabled();

    rerender(
      <DailyPlanCard prefs={EMPTY_PREFS} prefsWritable {...defaultHandlers} />,
    );
    expect(control()).toBeEnabled();
  });

  it("гостьові поля цілей стають доступними лише після готовності локального запису", () => {
    const { rerender } = render(
      <DailyPlanCard
        prefs={EMPTY_PREFS}
        prefsWritable={false}
        {...defaultHandlers}
      />,
    );
    const calories = screen.getByLabelText("Ккал/день");
    expect(calories).toBeDisabled();
    expect(screen.getByText("Завантаження…")).toHaveAttribute("role", "status");

    rerender(
      <DailyPlanCard prefs={EMPTY_PREFS} prefsWritable {...defaultHandlers} />,
    );
    expect(calories).toBeEnabled();
    expect(screen.queryByText("Завантаження…")).toBeNull();
  });

  it("поки перший pull іде, поля цілей не приймають ввід", async () => {
    const { markFirstPullPending, markFirstPullSettled } =
      await import("../../../core/syncEngine/initialPullState");
    markFirstPullPending();
    try {
      render(<DailyPlanCard prefs={EMPTY_PREFS} {...defaultHandlers} />);
      expect(screen.getByLabelText("Ккал/день")).toBeDisabled();
      expect(screen.getByLabelText("Білки (г)")).toBeDisabled();
    } finally {
      markFirstPullSettled();
    }
  });
});

describe("DailyPlanCard під час першого pull (prod-2026-11-30)", () => {
  afterEach(() => markFirstPullSettled());

  it("біля заблокованих полів цілей стоїть підпис завантаження", () => {
    markFirstPullPending();
    render(<DailyPlanCard prefs={EMPTY_PREFS} {...defaultHandlers} />);
    expect(screen.getByText("Завантажую з хмари…")).toHaveAttribute(
      "role",
      "status",
    );
    expect(screen.getByTestId("input-Білки (г)")).toBeDisabled();
  });

  it("після pull підпису немає, поля доступні", () => {
    markFirstPullSettled();
    render(<DailyPlanCard prefs={EMPTY_PREFS} {...defaultHandlers} />);
    expect(screen.queryByText("Завантажую з хмари…")).toBeNull();
    expect(screen.getByTestId("input-Білки (г)")).not.toBeDisabled();
  });
});

describe("DailyPlanCard — заміна однієї страви і скасування", () => {
  const plan = {
    meals: [
      { type: "breakfast", name: "Омлет", kcal: 300 },
      { type: "lunch", name: "Суп", kcal: 400 },
    ],
    totalKcal: 700,
  } as never;

  it("під час заміни страви лишок плану видимий, скелетон лише на її місці", () => {
    const { rerender } = render(
      <DailyPlanCard
        prefs={EMPTY_PREFS}
        {...defaultHandlers}
        dayPlan={plan}
        dayPlanBusy={false}
      />,
    );
    fireEvent.click(
      within(screen.getByTestId("meal-row-lunch")).getByRole("button", {
        name: "Регенерувати",
      }),
    );
    expect(defaultHandlers.regenMeal).toHaveBeenCalledWith("lunch", 1, "Суп");
    rerender(
      <DailyPlanCard
        prefs={EMPTY_PREFS}
        {...defaultHandlers}
        dayPlan={plan}
        dayPlanBusy
      />,
    );
    expect(screen.getByTestId("meal-row-breakfast")).toBeInTheDocument();
    expect(screen.queryByTestId("meal-row-lunch")).toBeNull();
    expect(screen.getByLabelText("Підбираю нову страву")).toBeInTheDocument();
  });

  it("«Скасувати» біля «Складаю меню…» викликає скасування денного плану", () => {
    const cancel = vi.fn();
    const off = registerAiCanceller("dayPlan", cancel);
    render(
      <DailyPlanCard
        prefs={EMPTY_PREFS}
        {...defaultHandlers}
        dayPlan={plan}
        dayPlanBusy
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Скасувати" }));
    expect(cancel).toHaveBeenCalledTimes(1);
    off();
  });
});
