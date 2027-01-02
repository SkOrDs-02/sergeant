// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Workout, WorkoutItem } from "@sergeant/fizruk-domain";
import { SessionExerciseFocus } from "./SessionExerciseFocus";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const updateItem = vi.fn();

function renderFocus(reps: number) {
  const item = {
    id: "it-1",
    exerciseId: "bench_press_barbell",
    nameUk: "Жим штанги лежачи",
    type: "strength",
    primaryGroup: "chest",
    musclesPrimary: [],
    musclesSecondary: [],
    sets: [{ weightKg: 60, reps }],
  } as unknown as WorkoutItem;
  render(
    <SessionExerciseFocus
      activeWorkout={
        {
          id: "w1",
          startedAt: "2027-01-02T10:00:00Z",
          endedAt: null,
          items: [item],
          groups: [],
        } as unknown as Workout
      }
      it={item}
      items={[item]}
      group={null}
      isReadOnly={false}
      lastByExerciseId={{}}
      recBy={{}}
      injurySites={new Set<never>()}
      updateItem={updateItem}
      setRestTimer={vi.fn()}
      getDefaultForGroup={() => 90}
      onDeleteSet={vi.fn()}
      onOpenItem={vi.fn()}
      onRemoveItem={vi.fn()}
      onUngroup={null}
      onOpenInfo={null}
      onOpenStats={null}
    />,
  );
  fireEvent.click(
    screen.getByRole("button", { name: /Ще дії з тренуванням: Жим/ }),
  );
}

describe("SessionExerciseFocus · спосіб запису", () => {
  it("вправа каталогу: вибір типу живе в меню, доки немає зробленого підходу", () => {
    renderFocus(0);
    expect(screen.queryByRole("radiogroup", { name: "Тип вправи" })).toBeNull();
    fireEvent.click(screen.getByRole("menuitem", { name: "Спосіб запису" }));
    fireEvent.click(screen.getByRole("radio", { name: /Час: секунди/ }));
    expect(updateItem).toHaveBeenCalledWith(
      "w1",
      "it-1",
      expect.objectContaining({ measure: "time" }),
    );
  });

  it("після зробленого підходу пункту немає", () => {
    renderFocus(8);
    expect(
      screen.queryByRole("menuitem", { name: "Спосіб запису" }),
    ).toBeNull();
  });
});
