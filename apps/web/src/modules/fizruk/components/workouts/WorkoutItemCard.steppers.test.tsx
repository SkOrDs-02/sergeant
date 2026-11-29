// @vitest-environment jsdom
/**
 * Панель кроків (`SetSteppers`) під активним рядком: вага ∓крок/∓2 кроки,
 * повтори ∓1, без клавіатури і без забирання фокуса.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import type { Workout, WorkoutItem } from "@sergeant/fizruk-domain";
import { WorkoutItemCard } from "./WorkoutItemCard";
import { stepValue } from "./SetSteppers";
import { kilogramsPhrase } from "../../lib/sessionExtraCopy";

const updateItem = vi.fn();

function item(
  sets: WorkoutItem["sets"],
  over: Partial<WorkoutItem> = {},
): WorkoutItem {
  return {
    id: "it-1",
    exerciseId: "bench",
    nameUk: "Жим лежачи",
    type: "strength",
    primaryGroup: "chest",
    musclesPrimary: ["pec"],
    musclesSecondary: [],
    sets,
    ...over,
  } as WorkoutItem;
}

const workout = {
  id: "w1",
  startedAt: "2026-11-29T10:00:00Z",
  endedAt: null,
  note: "",
  items: [],
  groups: [],
} as unknown as Workout;

function renderCard(
  it: WorkoutItem,
  opts: { isRetro?: boolean; last?: unknown } = {},
) {
  return render(
    <WorkoutItemCard
      it={it}
      activeWorkout={workout}
      group={null}
      isReadOnly={false}
      lastByExerciseId={
        opts.last ? { [it.exerciseId as string]: opts.last } : {}
      }
      recBy={{}}
      injurySites={new Set<never>()}
      updateItem={updateItem}
      setRestTimer={vi.fn()}
      getDefaultForGroup={() => 90}
      onDeleteSet={vi.fn()}
      isRetro={opts.isRetro ?? false}
    />,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("SetSteppers", () => {
  it("показує шість кнопок кроку під активним рядком", () => {
    renderCard(item([{ weightKg: 60, reps: 8, done: false }]));
    const group = screen.getByRole("group", { name: "Швидка зміна підходу 1" });
    expect(group.querySelectorAll("button")).toHaveLength(6);
    for (const name of [
      "Відняти 5 кілограмів",
      "Відняти 2,5 кілограма",
      "Додати 2,5 кілограма",
      "Додати 5 кілограмів",
      "Відняти 1 повторення",
      "Додати 1 повторення",
    ]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
  });

  it("+2,5 кг записує вагу рядка разом із повторами, поки рядок done: false", () => {
    renderCard(item([{ weightKg: 60, reps: 8, done: false }]));
    fireEvent.click(
      screen.getByRole("button", { name: "Додати 2,5 кілограма" }),
    );
    expect(updateItem).toHaveBeenCalledWith("w1", "it-1", {
      sets: [{ weightKg: 62.5, reps: 8, done: false }],
    });
  });

  it("повтори +1 і −1", () => {
    renderCard(item([{ weightKg: 60, reps: 8, done: false }]));
    fireEvent.click(
      screen.getByRole("button", { name: "Додати 1 повторення" }),
    );
    expect(updateItem).toHaveBeenLastCalledWith("w1", "it-1", {
      sets: [{ weightKg: 60, reps: 9, done: false }],
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Відняти 1 повторення" }),
    );
    expect(updateItem).toHaveBeenLastCalledWith("w1", "it-1", {
      sets: [{ weightKg: 60, reps: 7, done: false }],
    });
  });

  it("вага не падає нижче 0, а кнопка мінус на нулі вимкнена", () => {
    renderCard(item([{ weightKg: 2.5, reps: 8, done: false }]));
    fireEvent.click(
      screen.getByRole("button", { name: "Відняти 5 кілограмів" }),
    );
    expect(updateItem).toHaveBeenCalledWith("w1", "it-1", {
      sets: [{ weightKg: 0, reps: 8, done: false }],
    });
    cleanup();
    renderCard(item([{ weightKg: 0, reps: 0, done: false }]));
    expect(
      screen.getByRole("button", { name: "Відняти 2,5 кілограма" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Відняти 1 повторення" }),
    ).toBeDisabled();
  });

  it("крок вправи 5 кг (штанга, ноги): ±5 і ±10, той самий що в підказці", () => {
    renderCard(
      item([{ weightKg: 100, reps: 5, done: false }], {
        exerciseId: "squat_barbell",
        primaryGroup: "quadriceps",
      }),
    );
    expect(
      screen.getByRole("button", { name: "Додати 10 кілограмів" }),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Додати 5 кілограмів" }),
    );
    expect(updateItem).toHaveBeenCalledWith("w1", "it-1", {
      sets: [{ weightKg: 105, reps: 5, done: false }],
    });
  });

  it("порожній рядок крокує від «було» і фіксує обидві величини", () => {
    renderCard(item([{ weightKg: 0, reps: 0, done: false }]), {
      last: {
        type: "strength",
        sets: [{ weightKg: 80, reps: 8 }],
        _startedAt: "2026-11-27T10:00:00Z",
      },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Додати 2,5 кілограма" }),
    );
    expect(updateItem).toHaveBeenCalledWith("w1", "it-1", {
      sets: [{ weightKg: 82.5, reps: 8, done: false }],
    });
  });

  it("кнопки не забирають фокус: mousedown скасовано", () => {
    renderCard(item([{ weightKg: 60, reps: 8, done: false }]));
    const btn = screen.getByRole("button", { name: "Додати 2,5 кілограма" });
    expect(fireEvent.mouseDown(btn)).toBe(false);
  });

  it("не показується в ретро, на зарахованому рядку та для вправи на час", () => {
    renderCard(item([{ weightKg: 60, reps: 8, done: false }]), {
      isRetro: true,
    });
    expect(screen.queryByRole("group", { name: /Швидка зміна/ })).toBeNull();
    cleanup();

    renderCard(item([{ weightKg: 60, reps: 8, done: true }]));
    expect(screen.queryByRole("group", { name: /Швидка зміна/ })).toBeNull();
    cleanup();

    renderCard(
      item([{ weightKg: 0, reps: 0, durationSec: 30, done: false }], {
        measure: "time",
      } as Partial<WorkoutItem>),
    );
    expect(screen.queryByRole("group", { name: /Швидка зміна/ })).toBeNull();
  });

  it("лише в першому незарахованому рядку", () => {
    renderCard(
      item([
        { weightKg: 60, reps: 8, done: true },
        { weightKg: 60, reps: 8, done: false },
        { weightKg: 60, reps: 8, done: false },
      ]),
    );
    expect(screen.getAllByRole("group", { name: /Швидка зміна/ })).toHaveLength(
      1,
    );
    expect(
      screen.getByRole("group", { name: "Швидка зміна підходу 2" }),
    ).toBeInTheDocument();
  });
});

describe("хелпери кроку", () => {
  it("stepValue без float-хвостів і в межах", () => {
    expect(stepValue(82.5, 2.5, 1000)).toBe(85);
    expect(stepValue(0.1, 0.2, 1000)).toBe(0.3);
    expect(stepValue(2, -5, 1000)).toBe(0);
    expect(stepValue(999, 5, 1000)).toBe(1000);
  });

  it("kilogramsPhrase відмінює", () => {
    expect(kilogramsPhrase(2.5)).toBe("2,5 кілограма");
    expect(kilogramsPhrase(5)).toBe("5 кілограмів");
    expect(kilogramsPhrase(10)).toBe("10 кілограмів");
    expect(kilogramsPhrase(1)).toBe("1 кілограм");
    expect(kilogramsPhrase(3)).toBe("3 кілограми");
  });
});
