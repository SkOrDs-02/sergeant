// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import {
  ExerciseProgressChart,
  type ProgressPoint,
} from "./ExerciseProgressChart";

afterEach(cleanup);

function pts(values: number[]): ProgressPoint[] {
  return values.map((v, i) => ({ value: v, dateLabel: `${i + 1}.01` }));
}

describe("ExerciseProgressChart", () => {
  it("shows the too-few-points hint for < 2 points", () => {
    render(
      <ExerciseProgressChart
        points={pts([50])}
        label="Жим"
        unit="кг"
        color="#f00"
      />,
    );
    expect(
      screen.getByText("Потрібно щонайменше 2 тренування для графіка"),
    ).toBeInTheDocument();
  });

  it("показує обидві метрики одного тижня і лише одну підказку", () => {
    const points = [{ value: 72, dateLabel: "21–27 грудня" }];
    render(
      <>
        <ExerciseProgressChart
          weeklyMetric="strength"
          points={points}
          label="1RM"
          unit="кг"
          color="currentColor"
        />
        <ExerciseProgressChart
          weeklyMetric="volume"
          points={[{ value: 2880, dateLabel: "21–27 грудня" }]}
          label="Обʼєм"
          unit="кг×повт"
          color="currentColor"
        />
      </>,
    );
    expect(screen.getByText("72 кг")).toBeInTheDocument();
    expect(screen.getByText("2 880 кг×повт")).toBeInTheDocument();
    expect(screen.getAllByText("21–27 грудня")).toHaveLength(2);
    expect(screen.getByText(/після другого тижня/)).toBeInTheDocument();
  });

  it("renders the SVG chart and a positive delta", () => {
    render(
      <ExerciseProgressChart
        points={pts([50, 55, 60])}
        label="Жим"
        unit="кг"
        color="#0f0"
      />,
    );
    expect(screen.getByLabelText("Графік Жим")).toBeInTheDocument();
    expect(screen.getByLabelText("Графік Жим")).toHaveAttribute(
      "aria-describedby",
      "fizruk-exercise-progress-Жим",
    );
    expect(document.getElementById("fizruk-exercise-progress-Жим")).toHaveClass(
      "sr-only",
    );
    expect(screen.getAllByText(/\+10,0 кг/).length).toBeGreaterThanOrEqual(1);
  });

  it("renders a negative delta", () => {
    render(
      <ExerciseProgressChart
        points={pts([60, 50])}
        label="Тяга"
        unit="кг"
        color="#00f"
      />,
    );
    const deltas = screen.getAllByText(/−10,0 кг/);
    expect(deltas.length).toBeGreaterThanOrEqual(1);
  });

  it("renders mid-point label for long series (n > 3)", () => {
    render(
      <ExerciseProgressChart
        points={pts([10, 20, 30, 40, 50])}
        label="Присід"
        unit="кг"
        color="#abc"
      />,
    );
    expect(screen.getByLabelText("Графік Присід")).toBeInTheDocument();
  });

  it("uses the surface token (not a static white) for the point-dot halo (#4)", () => {
    const { container } = render(
      <ExerciseProgressChart
        points={pts([50, 55, 60])}
        label="Жим"
        unit="кг"
        color="#0f0"
      />,
    );
    const dots = container.querySelectorAll("circle[stroke]");
    expect(dots.length).toBeGreaterThan(0);
    dots.forEach((dot) => {
      expect(dot.getAttribute("stroke")).toBe("rgb(var(--c-panel))");
    });
  });
});
