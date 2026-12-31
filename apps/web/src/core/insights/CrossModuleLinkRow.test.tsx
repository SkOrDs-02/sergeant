/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { CrossModuleLinkRow } from "./CrossModuleLinkRow";
import { MIN_N, REPEATING_R } from "./crossModuleLinkTiers";
import { REQUIRED_CONSECUTIVE_CHECKS } from "./crossModuleLinkHistory";

// Ці тести міряють драбину СИЛИ, а не повторюваність: серія перевірок
// передається всюди явно, щоб вони лишились про те, для чого написані.
// Саму повторюваність як умову ступеня перевіряє
// `crossModuleLinkHistory.test.ts`.
const REPEATED = REQUIRED_CONSECUTIVE_CHECKS;

const poleA = {
  module: "finyk" as const,
  metric: "spending" as const,
  label: "Фінік",
  value: "512",
  unit: "₴ за день",
};
const poleB = {
  module: "nutrition" as const,
  metric: "kcal" as const,
  label: "Їжа",
  value: "2 140",
  unit: "ккал за день",
};

describe("CrossModuleLinkRow — згорнутий звʼязок", () => {
  afterEach(cleanup);

  it("показує пару, дні й ступінь, але не середні", () => {
    render(
      <CrossModuleLinkRow
        poleA={poleA}
        poleB={poleB}
        observations={10}
        strength={REPEATING_R}
        checks={REPEATED}
        phrase="Коли витрачено більше, калорій записано більше"
        comparison="У середньому 2 400 ккал, коли витрачено більше, і 1 900 ккал в решту днів"
      />,
    );

    expect(screen.getByText("Витрати й калорії")).toBeInTheDocument();
    expect(
      screen.getByText("10 днів із 60 · повторюється"),
    ).toBeInTheDocument();
    // Згорнутий вигляд — це рядок, а не мініатюра картки: середніх і
    // графіка в ньому немає, інакше він не був би компактним.
    expect(screen.queryByText(/512/)).toBeNull();
  });

  it("тап розгортає рядок у повну картку на місці", async () => {
    const user = userEvent.setup();
    render(
      <CrossModuleLinkRow
        poleA={poleA}
        poleB={poleB}
        observations={10}
        strength={REPEATING_R}
        checks={REPEATED}
        phrase="Коли витрачено більше, калорій записано більше"
        comparison="У середньому 2 400 ккал, коли витрачено більше, і 1 900 ккал в решту днів"
      />,
    );

    const row = screen.getByRole("button");
    expect(row).toHaveAttribute("aria-expanded", "false");
    await user.click(row);

    expect(
      screen.getByText(
        "У середньому 2 400 ккал, коли витрачено більше, і 1 900 ккал в решту днів",
      ),
    ).toBeInTheDocument();
    // Напрямок каже речення.
    expect(
      screen.getByText("Коли витрачено більше, калорій записано більше"),
    ).toBeInTheDocument();
  });

  it("нижче порога мовчання не стверджує ступеня", () => {
    render(
      <CrossModuleLinkRow
        poleA={poleA}
        poleB={poleB}
        observations={MIN_N - 3}
        strength={0.9}
        checks={REPEATED}
        phrase="Коли витрачено більше, калорій записано більше"
        comparison="У середньому 2 400 ккал, коли витрачено більше, і 1 900 ккал в решту днів"
      />,
    );

    // `gradeCrossModuleLink` → null: пара видно, а от впевненості немає, і
    // рядок про неї мовчить замість того, щоб вигадати слово.
    expect(screen.getByText("Витрати й калорії")).toBeInTheDocument();
    expect(screen.queryByText(/поки що збіг/)).toBeNull();
    expect(screen.queryByText(/повторюється/)).toBeNull();
  });
});
