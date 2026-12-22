// @vitest-environment jsdom
/** Status: Active */
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MuscleVolumeBlock } from "./MuscleWeekMatrix";
import type { MuscleWeekMatrix } from "../lib/muscleWeekMatrix";

function matrix(
  weekly: number[],
  weeksWithData: number,
  label = "Груди",
): MuscleWeekMatrix {
  return {
    weekStarts: [1, 2, 3, 4],
    rows: [
      {
        id: "chest",
        label,
        weekly,
        latest: weekly[3] ?? 0,
        total: weekly.reduce((s, v) => s + v, 0),
      },
    ],
    max: Math.max(...weekly, 1),
    weeksWithData,
    currentWeekHasSets: Boolean(weekly[3]),
  };
}

describe("MuscleVolumeBlock", () => {
  const cells = () =>
    screen.getAllByRole("cell").map((cell) => cell.textContent);

  it("показує три останні тижні, поточний включно, з нулем за тиждень відпочинку", () => {
    render(<MuscleVolumeBlock matrix={matrix([1, 0, 2, 4], 3)} />);
    expect(cells()).toEqual(["0", "2", "4"]);
    expect(screen.queryByText("Цього тижня підходів ще немає")).toBeNull();
  });

  it("поточний тиждень порожній: стовпчика немає, про це каже підпис", () => {
    render(<MuscleVolumeBlock matrix={matrix([1, 3, 2, 0], 3)} />);
    expect(cells()).toEqual(["1", "3", "2"]);
    expect(
      screen.getByText("Цього тижня підходів ще немає"),
    ).toBeInTheDocument();
  });

  it("тижнів до першого запису не показує", () => {
    render(<MuscleVolumeBlock matrix={matrix([0, 0, 0, 2.5], 1)} />);
    expect(cells()).toEqual(["2,5"]);
  });

  it("понад пʼять мʼязів ховає за «Усі N мʼязів»", () => {
    const base = matrix([1, 1, 1, 1], 4);
    const rows = Array.from({ length: 6 }, (_, i) => ({
      ...base.rows[0]!,
      id: `m${i}`,
      label: `Мʼяз ${i}`,
    }));
    render(<MuscleVolumeBlock matrix={{ ...base, rows }} />);
    expect(screen.queryByText("Мʼяз 5")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Усі 6 мʼязів" }));
    expect(screen.getByText("Мʼяз 5")).toBeInTheDocument();
    expect(screen.getByText(/пів підходу/)).toBeInTheDocument();
  });
});
