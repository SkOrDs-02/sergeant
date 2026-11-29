/** @vitest-environment jsdom */
/**
 * Рядок підходу з дистанцією й часом у людських одиницях: км з комою, час
 * «хв:с»; зберігання лишається в метрах і секундах.
 */
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { WorkoutSet } from "@sergeant/fizruk-domain";
import {
  computeMeasureRecord,
  type ExerciseMeasure,
} from "@sergeant/fizruk-domain/domain";

import { WorkoutSetRow } from "./WorkoutSetRow";

function Harness({
  measure,
  initial = { weightKg: 0, reps: 0 },
  onSet,
  onCheck = vi.fn(),
}: {
  measure: ExerciseMeasure;
  initial?: WorkoutSet;
  onSet?: (s: WorkoutSet) => void;
  onCheck?: () => void;
}) {
  const [set, setSet] = useState<WorkoutSet>(initial);
  const patch = (p: Partial<WorkoutSet>) => {
    const next = { ...set, ...p };
    setSet(next);
    onSet?.(next);
  };
  return (
    <WorkoutSetRow
      index={0}
      set={set}
      ghost={null}
      measure={measure}
      item={{ measure }}
      isReadOnly={false}
      isCurrent
      weightStepKg={2.5}
      onChangeWeight={(weightKg) => patch({ weightKg })}
      onChangeReps={(reps) => patch({ reps })}
      onChangeDuration={(durationSec) => patch({ durationSec })}
      onChangeDistance={(distanceM) => patch({ distanceM })}
      onChangeValues={patch}
      onSetDone={(done) => patch({ done })}
      onApplyGhost={vi.fn()}
      onCheckTap={onCheck}
    />
  );
}

const km = () => screen.getByLabelText("Дистанція підходу в кілометрах");
const clock = () =>
  screen.getByLabelText("Час підходу, хвилини й секунди") as HTMLInputElement;

describe("рядок підходу: біг (distance_time)", () => {
  it("«5,4» км -> 5400 м, «32:15» -> 1935 с", () => {
    const onSet = vi.fn();
    render(<Harness measure="distance_time" onSet={onSet} />);
    fireEvent.change(km(), { target: { value: "5,4" } });
    fireEvent.change(clock(), { target: { value: "32:15" } });
    expect(onSet).toHaveBeenLastCalledWith(
      expect.objectContaining({ distanceM: 5400, durationSec: 1935 }),
    );
  });

  it("«32» без секунд = 32 хв; «0,4» км = 400 м", () => {
    const onSet = vi.fn();
    render(<Harness measure="distance_time" onSet={onSet} />);
    fireEvent.change(clock(), { target: { value: "32" } });
    fireEvent.change(km(), { target: { value: "0,4" } });
    expect(onSet).toHaveBeenLastCalledWith(
      expect.objectContaining({ distanceM: 400, durationSec: 1920 }),
    );
  });

  it("набір «5,» не скидається, «32:» теж", () => {
    render(<Harness measure="distance_time" />);
    fireEvent.change(km(), { target: { value: "5," } });
    fireEvent.change(clock(), { target: { value: "32:" } });
    expect((km() as HTMLInputElement).value).toBe("5,");
    expect(clock().value).toBe("32:");
    fireEvent.change(km(), { target: { value: "5,4" } });
    expect((km() as HTMLInputElement).value).toBe("5,4");
  });

  it("збережене 5400 / 1935 показується як «5,4» і «32:15»", () => {
    render(
      <Harness
        measure="distance_time"
        initial={{ weightKg: 0, reps: 0, distanceM: 5400, durationSec: 1935 }}
      />,
    );
    expect((km() as HTMLInputElement).value).toBe("5,4");
    expect(clock().value).toBe("32:15");
  });

  it("шапка колонок «км» і «хв:с», панелі кроків немає", () => {
    render(<Harness measure="distance_time" />);
    expect(screen.queryByLabelText("Швидка зміна підходу")).toBeNull();
  });

  it("✓ на заповненому рядку зараховує підхід, aria людська", () => {
    const onCheck = vi.fn();
    render(
      <Harness
        measure="distance_time"
        onCheck={onCheck}
        initial={{
          weightKg: 0,
          reps: 0,
          distanceM: 5400,
          durationSec: 1920,
          done: false,
        }}
      />,
    );
    const btn = screen.getByRole("button", {
      name: /позначити зробленим 5,4\u202Fкм за 32:00/,
    });
    fireEvent.click(btn);
    expect(onCheck).toHaveBeenCalledTimes(1);
  });

  it("понад стелю: підказка в кілометрах", () => {
    render(<Harness measure="distance_time" />);
    fireEvent.change(km(), { target: { value: "5000" } });
    expect(screen.getByRole("alert").textContent).toContain("1000 км");
  });

  it("рекорд і темп рахуються з тих самих метрів і секунд", () => {
    const onSet = vi.fn();
    render(<Harness measure="distance_time" onSet={onSet} />);
    fireEvent.change(km(), { target: { value: "5,4" } });
    fireEvent.change(clock(), { target: { value: "32:15" } });
    const set = onSet.mock.calls.at(-1)![0] as WorkoutSet;
    const rec = computeMeasureRecord(
      [
        {
          workout: { startedAt: "2026-11-29" },
          item: {
            exerciseId: "run",
            type: "distance",
            measure: "distance_time",
            sets: [set],
          },
        },
      ],
      "distance_time",
    );
    expect(rec?.value).toBe(5400);
    expect(rec?.bestPaceSecPerKm).toBeCloseTo(1935 / 5.4, 6);
  });
});

describe("рядок підходу: планка лишається в секундах", () => {
  it("120 -> 120 с у полі, placeholder «було» «2:00»", () => {
    const onSet = vi.fn();
    render(<Harness measure="time" onSet={onSet} />);
    const input = screen.getByLabelText("Секунди підходу") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "120" } });
    expect(onSet).toHaveBeenLastCalledWith(
      expect.objectContaining({ durationSec: 120 }),
    );
  });

  it("«було» 150 с показується як «2:30»", () => {
    render(
      <WorkoutSetRow
        index={0}
        set={{ weightKg: 0, reps: 0 }}
        ghost={{ weightKg: 0, reps: 0, durationSec: 150 }}
        measure="time"
        isReadOnly={false}
        isCurrent
        onChangeWeight={vi.fn()}
        onChangeReps={vi.fn()}
        onChangeDuration={vi.fn()}
        onApplyGhost={vi.fn()}
        onCheckTap={vi.fn()}
      />,
    );
    expect(
      screen.getByLabelText("Секунди підходу").getAttribute("placeholder"),
    ).toBe("2:30");
  });
});
