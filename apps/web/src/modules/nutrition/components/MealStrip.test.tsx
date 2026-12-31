// @vitest-environment jsdom
/**
 * Last validated: 2026-09-01
 * Status: Active
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MealStrip, macroOverage } from "./MealStrip";

const MACROS = [
  { label: "Білки", consumed: 62, goal: 140, unit: "г" },
  { label: "Жири", consumed: 41, goal: 70, unit: "г" },
  { label: "Вугл.", consumed: 150, goal: 240, unit: "г" },
];

describe("MealStrip", () => {
  it("без цілі показує зʼїдене поруч із «Задати ціль»", () => {
    render(
      <MealStrip
        totalKcal={1790}
        goalKcal={null}
        macros={MACROS}
        onSetGoal={vi.fn()}
      />,
    );
    expect(screen.getByText(/^1\s790/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Задати ціль" })).toBeVisible();
    expect(screen.queryByText(/лишилось/)).toBeNull();
  });

  it.each([
    ["порожній день", 0, /^2\s290/, "Лишилось 2290 ккал на сьогодні"],
    ["після прийому", 500, /^1\s790/, "Лишилось 1790 ккал на сьогодні"],
  ])(
    "підписує залишок як денний, без назви прийому: %s",
    (_, totalKcal, shown, ariaLabel) => {
      render(
        <MealStrip totalKcal={totalKcal} goalKcal={2290} macros={MACROS} />,
      );
      expect(screen.getByText(shown)).toBeInTheDocument();
      expect(screen.getByText("ккал · лишилось на сьогодні")).toBeVisible();
      expect(screen.getByRole("img", { name: ariaLabel })).toBeVisible();
      expect(screen.queryByText(/сніданок|обід|вечерю|перекус/)).toBeNull();
    },
  );

  it("shows the set-goal CTA and calls onSetGoal when there is no norm", () => {
    const onSetGoal = vi.fn();
    render(
      <MealStrip
        totalKcal={0}
        goalKcal={null}
        macros={MACROS}
        onSetGoal={onSetGoal}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Задати ціль" }));
    expect(onSetGoal).toHaveBeenCalledTimes(1);
  });

  it("hides the CTA when there is no norm and no navigation handler", () => {
    // Увімкнена кнопка без обробника — це «мертвий» елемент: виглядає
    // клікабельною і нічого не робить. Порожній стан лишається чесним.
    render(<MealStrip totalKcal={0} goalKcal={null} macros={MACROS} />);
    expect(
      screen.queryByRole("button", { name: "Задати ціль" }),
    ).not.toBeInTheDocument();
  });

  it("does not render the CTA when a goal is set", () => {
    render(<MealStrip totalKcal={500} goalKcal={2000} macros={MACROS} />);
    expect(
      screen.queryByRole("button", { name: "Задати ціль" }),
    ).not.toBeInTheDocument();
  });

  it("shows the overshoot headline honestly when consumption exceeds the goal", () => {
    render(<MealStrip totalKcal={2300} goalKcal={2000} macros={MACROS} />);
    expect(screen.getByText("300")).toBeInTheDocument();
    expect(screen.getByText("ккал понад ціль")).toBeInTheDocument();
    // the "on-track" remaining caption must not also render
    expect(screen.queryByText(/лишилось/)).not.toBeInTheDocument();
  });

  it("не малює макро-смугу повною, коли цілі немає", () => {
    const { container } = render(
      <MealStrip
        totalKcal={0}
        goalKcal={null}
        macros={[
          { label: "Білки", consumed: 12, goal: 0, unit: "г" },
          { label: "Жири", consumed: 0, goal: 0, unit: "г" },
          { label: "Вугл.", consumed: 30, goal: 0, unit: "г" },
        ]}
      />,
    );
    const bars = Array.from(
      container.querySelectorAll(
        '[role="img"][aria-label^="Білки"], [role="img"][aria-label^="Жири"], [role="img"][aria-label^="Вугл."]',
      ),
    );
    expect(bars).toHaveLength(0);
    // Саме число нікуди не дівається — його несе підпис, а не смуга.
    expect(screen.getByText(/12/)).toBeInTheDocument();
  });

  it("макро-смуга з ціллю рахує частку як і раніше", () => {
    const { container } = render(
      <MealStrip
        totalKcal={0}
        goalKcal={2000}
        macros={[{ label: "Білки", consumed: 70, goal: 140, unit: "г" }]}
      />,
    );
    const bar = container.querySelector('[role="img"][aria-label^="Білки"]');
    const fill = bar?.firstElementChild as HTMLElement;
    expect(fill.style.width).toBe("50%");
  });
});

describe("macroOverage", () => {
  it("0 рівно на нормі, +1 над нормою, 0 без норми", () => {
    expect(macroOverage(124, 124)).toBe(0);
    expect(macroOverage(125, 124)).toBe(1);
    expect(macroOverage(129, 124)).toBe(5);
    expect(macroOverage(50, 0)).toBe(0);
  });

  it("показує «+5 г» біля макро над нормою і не показує на нормі", () => {
    const { rerender } = render(
      <MealStrip
        totalKcal={0}
        goalKcal={2000}
        macros={[{ label: "Білки", consumed: 129, goal: 124, unit: "г" }]}
      />,
    );
    expect(screen.getByText(/\+5\s*г/)).toBeInTheDocument();
    rerender(
      <MealStrip
        totalKcal={0}
        goalKcal={2000}
        macros={[{ label: "Білки", consumed: 124, goal: 124, unit: "г" }]}
      />,
    );
    expect(screen.queryByText(/\+\d/)).toBeNull();
  });
});
