// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { MeasureRecordsBoard } from "./MeasureRecordsBoard";
import type { MeasureRecordRow } from "../../lib/measureRecordRows";

const base = {
  weightKg: 0,
  bestPaceSecPerKm: null,
  bestPaceAt: null,
  bestPaceDistanceM: null,
};
const ROWS: MeasureRecordRow[] = [
  {
    id: "run",
    name: "Біг",
    record: {
      ...base,
      measure: "distance_time",
      dimension: "distance",
      value: 8200,
      at: "2026-11-10T08:00:00Z",
      bestPaceSecPerKm: 330,
      bestPaceAt: "2026-11-10T08:00:00Z",
      bestPaceDistanceM: 8200,
    },
  },
  {
    id: "plank",
    name: "Планка",
    record: {
      ...base,
      measure: "time",
      dimension: "time",
      value: 2700,
      at: "2026-11-01T08:00:00Z",
    },
  },
  {
    id: "pushup",
    name: "Віджимання",
    record: {
      ...base,
      measure: "reps",
      dimension: "reps",
      value: 25,
      at: "2026-10-20T08:00:00Z",
    },
  },
];

afterEach(cleanup);

describe("MeasureRecordsBoard", () => {
  it("порожня група не рендериться взагалі", () => {
    const { container } = render(
      <MeasureRecordsBoard rows={[]} onSelect={vi.fn()} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("рядки: назва, значення, темп; тап веде на вправу", () => {
    const onSelect = vi.fn();
    render(<MeasureRecordsBoard rows={ROWS} onSelect={onSelect} />);
    expect(
      screen.getByRole("heading", { name: "Час і дистанція" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/^8,2\sкм$/)).toBeInTheDocument();
    expect(screen.getByText("45:00")).toBeInTheDocument();
    expect(screen.getByText(/^25\sповт\.$/)).toBeInTheDocument();
    expect(screen.getByText(/темп 5:30\s\/км/)).toBeInTheDocument();
    fireEvent.click(screen.getByText("Планка"));
    expect(onSelect).toHaveBeenCalledWith("plank");
  });
});
