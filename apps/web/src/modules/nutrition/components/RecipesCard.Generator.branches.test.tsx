// @vitest-environment jsdom
/**
 * Last validated: 2026-07-10
 * Status: Active
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { SetStateAction } from "react";
import type { NutritionPrefs } from "@sergeant/nutrition-domain";
import { describeRecipeRequest, GeneratorCard } from "./RecipesCard.Generator";
import { setAiRequestActive } from "../lib/aiRequestActivity";

const PREFS = {
  goal: "balanced",
  servings: 2,
  timeMinutes: 30,
  exclude: "",
  recipeMealType: "any",
  recipePantryMode: "prefer",
} as NutritionPrefs;

describe("GeneratorCard", () => {
  it("речення під дією каже, що буде враховано", () => {
    expect(
      describeRecipeRequest({ ...PREFS, servings: 1, timeMinutes: 25 }),
    ).toBe("1 порція, до 25 хв, переважно з комори.");
    expect(
      describeRecipeRequest({
        ...PREFS,
        timeMinutes: 0,
        recipeMealType: "dinner",
        recipePantryMode: "ignore",
        goal: "high_protein",
        exclude: " арахіс ",
      }),
    ).toBe(
      "2 порції, на вечерю, без огляду на комору, більше білка, не використовувати: арахіс.",
    );
  });

  it("підказка про зміну техніки: лише в порожньому стані до генерації", () => {
    const common = {
      prefs: PREFS,
      setPrefs: vi.fn(),
      recommendRecipes: vi.fn(),
      fmtMacro: (v: unknown) => String(v),
      onSave: vi.fn(),
      onAddToLog: vi.fn(),
    };
    const hint = "Техніка змінилась. Згенеруй добірку під неї.";
    const { rerender } = render(
      <GeneratorCard {...common} recipes={[]} equipmentChanged />,
    );
    expect(screen.getByText(hint)).toBeInTheDocument();
    rerender(
      <GeneratorCard {...common} recipes={[]} equipmentChanged recipesTried />,
    );
    expect(screen.queryByText(hint)).toBeNull();
    rerender(<GeneratorCard {...common} recipes={[]} />);
    expect(screen.queryByText(hint)).toBeNull();
  });

  it("renders recipes and invokes callbacks", () => {
    const onSave = vi.fn();
    const onAddToLog = vi.fn();
    render(
      <GeneratorCard
        prefs={PREFS}
        setPrefs={vi.fn()}
        recommendRecipes={vi.fn()}
        recipes={[
          {
            id: "gen-1",
            title: "Салат",
            timeMinutes: 15,
            macros: {
              kcal: 180,
              protein_g: 5,
              fat_g: 10,
              carbs_g: 20,
            },
            ingredients: ["огірок"],
          },
        ]}
        fmtMacro={(v) => String(v)}
        onSave={onSave}
        onAddToLog={onAddToLog}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Зберегти" }));
    expect(onSave).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "У журнал" }));
    expect(onAddToLog).toHaveBeenCalled();
  });

  it("підписує ккал згенерованого рецепта як «на порцію»", () => {
    // Макроси рецепта - на ОДНУ порцію (рішення власника 2026-10-01), а
    // «У журнал» на згенерованій картці пише рівно одну порцію.
    render(
      <GeneratorCard
        prefs={PREFS}
        setPrefs={vi.fn()}
        recommendRecipes={vi.fn()}
        recipes={[
          {
            id: "gen-1",
            title: "Салат",
            servings: 2,
            macros: { kcal: 180, protein_g: 5, fat_g: 10, carbs_g: 20 },
          },
        ]}
        fmtMacro={(v) => String(v)}
        onSave={vi.fn()}
        onAddToLog={vi.fn()}
      />,
    );
    expect(screen.getByText("≈ ккал / порція")).toBeInTheDocument();
    expect(screen.getByText("180")).toBeInTheDocument();
  });

  it("shows empty-state after tried with no recipes", () => {
    render(
      <GeneratorCard
        prefs={PREFS}
        setPrefs={vi.fn()}
        recommendRecipes={vi.fn()}
        recipes={[]}
        recipesTried
        fmtMacro={(v) => String(v)}
        onSave={vi.fn()}
        onAddToLog={vi.fn()}
      />,
    );
    expect(screen.getByText(/Рецептів не повернулося/)).toBeInTheDocument();
  });

  it("updates recommendation preferences and calls the generator CTA", () => {
    let currentPrefs = PREFS;
    const setPrefs = vi.fn((update: SetStateAction<NutritionPrefs>) => {
      currentPrefs =
        typeof update === "function" ? update(currentPrefs) : update;
    });
    const recommendRecipes = vi.fn();

    render(
      <GeneratorCard
        prefs={PREFS}
        setPrefs={setPrefs}
        recommendRecipes={recommendRecipes}
        recipes={[]}
        fmtMacro={(v) => String(v)}
        onSave={vi.fn()}
        onAddToLog={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText("Ціль"), {
      target: { value: "high_protein" },
    });
    expect(currentPrefs).toMatchObject({ goal: "high_protein" });

    const servings = screen.getByLabelText("Порції");
    fireEvent.change(servings, { target: { value: "0" } });
    fireEvent.blur(servings);
    expect(currentPrefs).toMatchObject({ servings: 1 });

    const minutes = screen.getByLabelText("Хвилин");
    fireEvent.change(minutes, { target: { value: "-5" } });
    fireEvent.blur(minutes);
    // «-» відкидається, лишається «5».
    expect(currentPrefs).toMatchObject({ timeMinutes: 5 });

    fireEvent.change(screen.getByLabelText("Не використовувати"), {
      target: { value: "арахіс" },
    });
    expect(currentPrefs).toMatchObject({ exclude: "арахіс" });

    fireEvent.change(screen.getByLabelText("Прийом їжі"), {
      target: { value: "lunch" },
    });
    expect(currentPrefs).toMatchObject({ recipeMealType: "lunch" });

    fireEvent.change(screen.getByLabelText("Комора"), {
      target: { value: "only" },
    });
    expect(currentPrefs).toMatchObject({ recipePantryMode: "only" });

    fireEvent.click(
      screen.getByRole("button", { name: "Запропонувати рецепти" }),
    );
    expect(recommendRecipes).toHaveBeenCalledTimes(1);
  });

  it("renders generated recipe fallbacks, steps, tips and fallback log key", () => {
    const onAddToLog = vi.fn();
    render(
      <GeneratorCard
        prefs={PREFS}
        setPrefs={vi.fn()}
        recommendRecipes={vi.fn()}
        recipes={[
          {
            title: "",
            timeMinutes: 0,
            servings: 0,
            ingredients: ["гречка", "яйце"],
            steps: Array.from({ length: 12 }, (_, i) => `Крок ${i + 1}`),
            tips: Array.from({ length: 8 }, (_, i) => `Порада ${i + 1}`),
          },
        ]}
        fmtMacro={(v) => String(v)}
        onSave={vi.fn()}
        onAddToLog={onAddToLog}
      />,
    );

    expect(screen.getByText("Рецепт 1")).toBeInTheDocument();
    expect(screen.getByText("— · —")).toBeInTheDocument();
    expect(screen.getByText("гречка, яйце")).toBeInTheDocument();
    expect(screen.getByText("Крок 10")).toBeInTheDocument();
    expect(screen.queryByText("Крок 11")).toBeNull();
    expect(screen.getByText("Порада 6")).toBeInTheDocument();
    expect(screen.queryByText("Порада 7")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "У журнал" }));
    expect(onAddToLog).toHaveBeenCalledWith(expect.any(Object), "0");
  });

  it("shows raw diagnostics in the empty recipe state", () => {
    render(
      <GeneratorCard
        prefs={PREFS}
        setPrefs={vi.fn()}
        recommendRecipes={vi.fn()}
        recipes={[]}
        recipesTried
        recipesRaw="raw ai payload"
        fmtMacro={(v) => String(v)}
        onSave={vi.fn()}
        onAddToLog={vi.fn()}
      />,
    );

    expect(
      screen.getByText("Показати діагностику (сира відповідь ШІ)"),
    ).toBeInTheDocument();
    expect(screen.getByText("raw ai payload")).toBeInTheDocument();
  });

  // Regression PR-N8 (аудит 2026-09-13): сира відповідь моделі була видима
  // КОЖНОМУ в проді. Перевірка вище цього не ловила, бо під Vitest
  // `import.meta.env.DEV` і так `true` — вона описувала лише dev-гілку.
  it("ховає сиру діагностику в прод-збірці", () => {
    vi.stubEnv("DEV", false);
    try {
      render(
        <GeneratorCard
          prefs={PREFS}
          setPrefs={vi.fn()}
          recommendRecipes={vi.fn()}
          recipes={[]}
          recipesTried
          recipesRaw="raw ai payload"
          fmtMacro={(v) => String(v)}
          onSave={vi.fn()}
          onAddToLog={vi.fn()}
        />,
      );
      expect(
        screen.queryByText("Показати діагностику (сира відповідь ШІ)"),
      ).toBeNull();
      expect(screen.queryByText("raw ai payload")).toBeNull();
      // Сам порожній стан лишається — ховаємо діагностику, не підказку.
      expect(screen.getByText(/Рецептів не повернулося/)).toBeInTheDocument();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("порожнє поле порцій не стає 1 одразу: «4» поверх дає 4, а не 14", () => {
    const setPrefs = vi.fn();
    render(
      <GeneratorCard
        prefs={PREFS}
        setPrefs={setPrefs}
        recommendRecipes={vi.fn()}
        recipes={[]}
        fmtMacro={(v) => String(v)}
        onSave={vi.fn()}
        onAddToLog={vi.fn()}
      />,
    );
    const servings = screen.getByLabelText("Порції");
    fireEvent.change(servings, { target: { value: "" } });
    expect(setPrefs).not.toHaveBeenCalled();
    expect((servings as HTMLInputElement).value).toBe("");
    fireEvent.change(servings, { target: { value: "4" } });
    fireEvent.blur(servings);
    expect(setPrefs).toHaveBeenCalledTimes(1);
    const update = setPrefs.mock.calls[0]![0] as (
      p: NutritionPrefs,
    ) => NutritionPrefs;
    expect(update(PREFS).servings).toBe(4);
  });

  it("«1.5» округлюється, а не склеюється в «15», межі: порції ≤ 20, хвилини ≤ 600", () => {
    let current = PREFS;
    const setPrefs = vi.fn((u: SetStateAction<NutritionPrefs>) => {
      current = typeof u === "function" ? u(current) : u;
    });
    render(
      <GeneratorCard
        prefs={PREFS}
        setPrefs={setPrefs}
        recommendRecipes={vi.fn()}
        recipes={[]}
        fmtMacro={(v) => String(v)}
        onSave={vi.fn()}
        onAddToLog={vi.fn()}
      />,
    );
    const servings = screen.getByLabelText("Порції");
    fireEvent.change(servings, { target: { value: "1.5" } });
    fireEvent.keyDown(servings, { key: "Enter" });
    expect(current.servings).toBe(2);
    fireEvent.change(servings, { target: { value: "99" } });
    fireEvent.blur(servings);
    expect(current.servings).toBe(20);
    const minutes = screen.getByLabelText("Хвилин");
    fireEvent.change(minutes, { target: { value: "9999" } });
    fireEvent.blur(minutes);
    expect(current.timeMinutes).toBe(600);
  });
});

describe("BoundedIntField — розмонтування і власний статус рецептів", () => {
  it("розмонтування посеред набору комітить чернетку", () => {
    const setPrefs = vi.fn();
    const { unmount } = render(
      <GeneratorCard
        prefs={PREFS}
        setPrefs={setPrefs}
        recommendRecipes={vi.fn()}
        recipes={[]}
        fmtMacro={(v) => String(v)}
        onSave={vi.fn()}
        onAddToLog={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText("Порції"), {
      target: { value: "6" },
    });
    expect(setPrefs).not.toHaveBeenCalled();
    unmount();
    expect(setPrefs).toHaveBeenCalledTimes(1);
  });

  it("спільний busy (розбір комори) не малює «Генерую рецепти…»", () => {
    render(
      <GeneratorCard
        busy
        prefs={PREFS}
        setPrefs={vi.fn()}
        recommendRecipes={vi.fn()}
        recipes={[]}
        fmtMacro={(v) => String(v)}
        onSave={vi.fn()}
        onAddToLog={vi.fn()}
      />,
    );
    expect(screen.queryByText("Генерую рецепти…")).toBeNull();
  });

  it("власна активність рецептів малює статус зі «Скасувати»", () => {
    act(() => setAiRequestActive("recipes", true));
    render(
      <GeneratorCard
        prefs={PREFS}
        setPrefs={vi.fn()}
        recommendRecipes={vi.fn()}
        recipes={[]}
        fmtMacro={(v) => String(v)}
        onSave={vi.fn()}
        onAddToLog={vi.fn()}
      />,
    );
    expect(screen.getByText("Генерую рецепти…")).toBeInTheDocument();
    act(() => setAiRequestActive("recipes", false));
  });

  describe("кухонна техніка", () => {
    const EQ_PREFS = {
      ...PREFS,
      kitchenEquipment: ["airfryer"],
      kitchenEquipmentCustom: [],
    } as unknown as NutritionPrefs;
    const baseProps = {
      setPrefs: vi.fn(),
      recommendRecipes: vi.fn(),
      fmtMacro: (v: unknown) => String(v),
      onSave: vi.fn(),
      onAddToLog: vi.fn(),
    };

    it("порожня техніка: разового вибору й чипів приладу немає", () => {
      render(
        <GeneratorCard
          {...baseProps}
          prefs={PREFS}
          onPreferredEquipmentChange={vi.fn()}
          recipes={[{ id: "r", title: "Салат" }]}
        />,
      );
      expect(screen.queryByText("Сьогодні готую в")).toBeNull();
      expect(
        screen.getByRole("button", { name: "Кухонна техніка: не вказано" }),
      ).toBeInTheDocument();
    });

    it("непорожня техніка: показує «Сьогодні готую в» і підсумок", () => {
      render(
        <GeneratorCard
          {...baseProps}
          prefs={EQ_PREFS}
          onPreferredEquipmentChange={vi.fn()}
          recipes={[]}
        />,
      );
      expect(screen.getByText("Сьогодні готую в")).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Кухонна техніка: 1" }),
      ).toBeInTheDocument();
    });

    it("рецепт: чип приладу, рядок режиму й чип-попередження за missing", () => {
      render(
        <GeneratorCard
          {...baseProps}
          prefs={EQ_PREFS}
          recipes={[
            {
              id: "r1",
              title: "Курка",
              equipment: {
                id: "oven",
                label: null,
                mode: null,
                temperatureC: 200,
                minutes: 40,
                missing: true,
              },
            },
            {
              id: "r2",
              title: "Картопля",
              equipment: {
                id: "airfryer",
                label: null,
                mode: null,
                temperatureC: 180,
                minutes: 15,
                missing: false,
              },
            },
            { id: "r3", title: "Салат", equipment: null },
          ]}
        />,
      );
      expect(screen.getByText("Потрібна духовка")).toBeInTheDocument();
      expect(screen.getAllByText(/^Потріб/)).toHaveLength(1);
      expect(
        screen.getByText("Аерогриль · 180 °C · 15 хв"),
      ).toBeInTheDocument();
      expect(screen.getByText("Духовка · 200 °C · 40 хв")).toBeInTheDocument();
    });

    it("при розмонтуванні разовий вибір скидається", () => {
      const onPreferred = vi.fn();
      const { unmount } = render(
        <GeneratorCard
          {...baseProps}
          prefs={EQ_PREFS}
          preferredEquipment="airfryer"
          onPreferredEquipmentChange={onPreferred}
          recipes={[]}
        />,
      );
      expect(onPreferred).not.toHaveBeenCalled();
      unmount();
      expect(onPreferred).toHaveBeenCalledWith(null);
    });
  });
});
