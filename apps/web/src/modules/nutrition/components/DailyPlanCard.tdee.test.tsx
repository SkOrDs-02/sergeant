// @vitest-environment jsdom
//
// Render-test for the «Підібрати за ціллю» CTA on `DailyPlanCard`.
// The button is the user-visible end of `lib/tdee.ts` — once we know
// the maths is correct (`tdee.test.ts`), all that's left is to assert
// the dropdown:
//
//   - is hidden behind a hint when biometrics is incomplete,
//   - lists three goals with the computed kcal/macros when complete,
//   - calls `setPrefs` with the matching numbers when one is picked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Гейт тижневого плану тягне `usePlan` → react-query; поведінку гейта
// покриває `core/billing/useFeatureGate.test.tsx`.
vi.mock("../../../core/billing", () => ({
  useFeatureGate: () => ({ requireAccess: () => true, paywallOpen: false }),
  PaywallModal: () => null,
}));
import { flatMatch } from "@shared/testing/numberText";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { formatNumberUk, STORAGE_KEYS } from "@sergeant/shared";
import {
  defaultNutritionPrefs,
  type NutritionPrefs,
} from "@sergeant/nutrition-domain";

import type { Biometrics } from "../../../core/profile/biometrics";
import { ToastProvider } from "@shared/hooks/useToast";
import { DailyPlanCard } from "./DailyPlanCard";
import { NUTRITION_GOALS, computeNutritionTargets } from "../lib/tdee";

const completeBiometrics: Biometrics = {
  heightCm: 180,
  birthDate: "1995-01-15",
  sex: "male",
  activityLevel: "moderate",
  weightKg: 80,
  weightUpdatedAt: "2026-01-01T00:00:00.000Z",
  countWorkoutsInGoal: false,
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const openGoal = () =>
  fireEvent.click(screen.getByRole("button", { name: /^Ціль/ }));

function renderCard(overrides: { biometrics?: Biometrics } = {}) {
  if (overrides.biometrics) {
    localStorage.setItem(
      STORAGE_KEYS.HUB_BIOMETRICS,
      JSON.stringify(overrides.biometrics),
    );
  }
  const setPrefs =
    vi.fn<
      (
        updater: NutritionPrefs | ((p: NutritionPrefs) => NutritionPrefs),
      ) => void
    >();
  const prefs = defaultNutritionPrefs();
  render(
    <MemoryRouter>
      <ToastProvider>
        <DailyPlanCard
          prefs={prefs}
          setPrefs={setPrefs}
          pantryItems={[]}
          busy={false}
          dayPlan={null}
          dayPlanBusy={false}
          fetchDayPlan={() => {}}
          regenMeal={() => {}}
          addMealToLog={() => {}}
          weekPlan={null}
          weekPlanBusy={false}
          fetchWeekPlan={() => {}}
        />
      </ToastProvider>
    </MemoryRouter>,
  );
  openGoal();
  return { setPrefs, prefs };
}

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

// Тригер називається «Підібрати за ціллю»: TDEE-калькулятор і статичний
// пресет-набір злиті в один контрол (див. JSDoc у
// `DailyPlanGoalSelectors.tsx`). Стара назва лишалась тільки в підписах.
describe("DailyPlanCard «Підібрати за ціллю»", () => {
  it("shows the profile hint when biometrics is incomplete", () => {
    renderCard();

    fireEvent.click(
      screen.getByRole("button", { name: /Підібрати за ціллю/u }),
    );

    expect(screen.getByText(/У профілі бракує:/u)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Заповнити в профілі/u }),
    ).toBeInTheDocument();
  });

  // Регресія browser-QA 2026-09-03: людина заповнювала частину профілю
  // (у звіті — «заповнив, повернувся, все одно пише треба заповнити»),
  // а стара статична підказка перелічувала всі пʼять полів незалежно
  // від того, скільки вже було заповнено — та сама фраза для «нуль
  // заповнено» і «чотири з пʼяти» читалась як «нічого не зберіглось».
  it("names ONLY the fields still missing, not the full static list, once some are filled", () => {
    renderCard({
      biometrics: {
        ...completeBiometrics,
        sex: null,
        activityLevel: null,
      },
    });

    fireEvent.click(
      screen.getByRole("button", { name: /Підібрати за ціллю/u }),
    );

    const menu = screen.getByRole("menu");
    expect(
      within(menu).getByText("У профілі бракує: стать, рівень активності."),
    ).toBeInTheDocument();
    // Заповнені height/birthDate/weight не мають зʼявитись у списку —
    // інакше це знову «той самий текст незалежно від прогресу».
    expect(within(menu).queryByText(/зріст/u)).not.toBeInTheDocument();
    expect(within(menu).queryByText(/вага/u)).not.toBeInTheDocument();
  });

  it("lists every goal with computed kcal when biometrics is complete", () => {
    renderCard({ biometrics: completeBiometrics });

    fireEvent.click(
      screen.getByRole("button", { name: /Підібрати за ціллю/u }),
    );

    for (const goal of NUTRITION_GOALS) {
      const targets = computeNutritionTargets(
        {
          weightKg: 80,
          heightCm: 180,
          ageYears: 31,
          sex: "male",
          activityLevel: "moderate",
        },
        goal,
      );
      // Число на екрані згруповане за розрядами (`2 450`, не `2450`) —
      // будуємо очікування тим самим форматом, а не сирим числом.
      const grouped = formatNumberUk(targets.kcal).replace(/\s/g, " ");
      const items = screen.getAllByText(flatMatch(`${grouped} ккал`));
      expect(items.length).toBeGreaterThanOrEqual(1);
    }
  });

  it("applies the picked goal to setPrefs", () => {
    const { setPrefs } = renderCard({ biometrics: completeBiometrics });

    fireEvent.click(
      screen.getByRole("button", { name: /Підібрати за ціллю/u }),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: /Підтримка/u }));

    expect(setPrefs).toHaveBeenCalledTimes(1);
    const updater = setPrefs.mock.calls[0]![0] as (
      p: NutritionPrefs,
    ) => NutritionPrefs;
    const next = updater(defaultNutritionPrefs());

    // The age depends on `Date.now()` at test time — anchor it the
    // same way `computeNutritionTargetsFromBiometrics` does and trust
    // that pure layer (covered exhaustively in `tdee.test.ts`).
    expect(next.dailyTargetKcal).toBeGreaterThan(0);
    expect(next.dailyTargetProtein_g).toBeGreaterThan(0);
    expect(next.dailyTargetFat_g).toBeGreaterThan(0);
    expect(next.dailyTargetCarbs_g).toBeGreaterThan(0);
    // Maintenance keeps protein at 1.6 g/kg of bodyweight (80 kg).
    expect(next.dailyTargetProtein_g).toBe(128);
    expect(next.dailyTargetFat_g).toBe(80);
  });
});

// Рішення власника 2026-11-29: ціль з одного макро не породжує ккал сама.
describe("DailyPlanCard: ккал з макро лише коли задано всі три", () => {
  function StatefulCard() {
    const [prefs, setPrefs] = useState<NutritionPrefs>(defaultNutritionPrefs());
    return (
      <MemoryRouter>
        <ToastProvider>
          <DailyPlanCard
            prefs={prefs}
            setPrefs={setPrefs}
            pantryItems={[]}
            busy={false}
            dayPlan={null}
            dayPlanBusy={false}
            fetchDayPlan={() => {}}
            regenMeal={() => {}}
            addMealToLog={() => {}}
            weekPlan={null}
            weekPlanBusy={false}
            fetchWeekPlan={() => {}}
          />
        </ToastProvider>
      </MemoryRouter>
    );
  }
  const commit = (label: string, value: string) => {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fireEvent.blur(screen.getByLabelText(label));
  };

  it("один макро не пише ккал і не викликає попередження про <800", () => {
    render(<StatefulCard />);
    openGoal();
    commit("Білки (г)", "100");
    expect(screen.getByLabelText("Ккал/день")).toHaveValue(null);
    expect(screen.queryByTestId("goal-range-warning")).toBeNull();
    // Біометрії немає: замість числа підказка, що веде в «Мою норму».
    expect(
      screen.getByTestId("macro-suggestion-needs-norm"),
    ).toBeInTheDocument();
  });

  it("з біометрією показує пропозицію, «Підставити» заповнює порожні поля", () => {
    localStorage.setItem(
      STORAGE_KEYS.HUB_BIOMETRICS,
      JSON.stringify(completeBiometrics),
    );
    render(<StatefulCard />);
    openGoal();
    commit("Білки (г)", "100");
    expect(screen.getByLabelText("Ккал/день")).toHaveValue(null);
    expect(screen.getByTestId("macro-suggestion")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Підставити" }));
    expect(screen.getByLabelText("Білки (г)")).toHaveValue(100);
    expect(
      Number((screen.getByLabelText("Жири (г)") as HTMLInputElement).value),
    ).toBeGreaterThan(0);
    expect(
      Number(
        (screen.getByLabelText("Вуглеводи (г)") as HTMLInputElement).value,
      ),
    ).toBeGreaterThan(0);
    expect(
      Number((screen.getByLabelText("Ккал/день") as HTMLInputElement).value),
    ).toBeGreaterThan(0);
  });

  it("три макро дають ккал як суму, як раніше", () => {
    render(<StatefulCard />);
    openGoal();
    commit("Білки (г)", "100");
    commit("Жири (г)", "50");
    expect(screen.getByLabelText("Ккал/день")).toHaveValue(null);
    commit("Вуглеводи (г)", "200");
    expect(screen.getByLabelText("Ккал/день")).toHaveValue(1650);
  });
});
