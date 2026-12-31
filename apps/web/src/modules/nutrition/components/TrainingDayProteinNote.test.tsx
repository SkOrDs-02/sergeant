/** @vitest-environment jsdom */
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
const openSettings = vi.hoisted(() => vi.fn());
vi.mock("@shared/lib/modules/hubNav", () => ({
  openHubSettingsSection: openSettings,
}));
import { TrainingDayProteinNote } from "./TrainingDayProteinNote";

describe("TrainingDayProteinNote", () => {
  it("називає причину: завершене чи заплановане тренування", () => {
    const { rerender } = render(
      <TrainingDayProteinNote bonusG={25} source="done" />,
    );
    const text = () =>
      screen.getByTestId("training-day-protein-note").textContent;
    expect(text()).toMatch(/Сьогодні тренування: \+25\s+г білка/);
    rerender(<TrainingDayProteinNote bonusG={25} source="planned" />);
    expect(text()).toMatch(/в плані на сьогодні: \+25\s+г білка/);
  });
  it("«Змінити» веде в налаштування Їжі", () => {
    render(<TrainingDayProteinNote bonusG={25} source="done" />);
    fireEvent.click(screen.getByRole("button"));
    expect(openSettings).toHaveBeenCalledWith("nutrition");
  });
  it("мовчить без надбавки", () => {
    const { container } = render(
      <TrainingDayProteinNote bonusG={0} source={null} />,
    );
    expect(container.firstChild).toBeNull();
  });
});
