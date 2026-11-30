/** @vitest-environment jsdom */
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TrainingDayProteinNote } from "./TrainingDayProteinNote";

describe("TrainingDayProteinNote", () => {
  it("показує підпис із надбавкою", () => {
    render(<TrainingDayProteinNote bonusG={25} />);
    expect(screen.getByTestId("training-day-protein-note").textContent).toMatch(
      /Тренувальний день: \+25\s+г білка/,
    );
  });
  it("мовчить без надбавки", () => {
    const { container } = render(<TrainingDayProteinNote bonusG={0} />);
    expect(container.firstChild).toBeNull();
  });
});
