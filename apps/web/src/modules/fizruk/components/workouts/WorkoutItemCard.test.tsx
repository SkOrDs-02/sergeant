// @vitest-environment jsdom
/**
 * Tests for WorkoutItemCard — the editable body of one exercise inside the
 * session exercise screen (`SessionExerciseFocus` owns the header). Covers
 * the three item types (strength / time / distance), the per-row "було"
 * ghost as a field placeholder, the always-visible ✓ control and its
 * three states, the set-add / set-delete flows, the type switcher that
 * hides once a set is logged, the superset rest rule, the recovery chip
 * and the read-only mode. Every mutation flows through a prop, so we
 * assert on the spy callbacks.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import type {
  Workout,
  WorkoutItem,
  WorkoutGroup,
} from "@sergeant/fizruk-domain";
import { WorkoutItemCard, restSecAfterCheck } from "./WorkoutItemCard";

import { collectLastByExerciseId } from "../../pages/Workouts.helpers";
const updateItem = vi.fn();
const setRestTimer = vi.fn();
const onDeleteSet = vi.fn();
const getDefaultForGroup = vi.fn(() => 90);

function makeItem(over: Partial<WorkoutItem> = {}): WorkoutItem {
  return {
    id: "it-1",
    exerciseId: "bench",
    nameUk: "Жим лежачи",
    type: "strength",
    primaryGroup: "chest",
    musclesPrimary: ["pec"],
    musclesSecondary: [],
    sets: [{ weightKg: 50, reps: 8 }],
    ...over,
  } as WorkoutItem;
}

function makeWorkout(over: Partial<Workout> = {}): Workout {
  return {
    id: "w1",
    startedAt: "2026-06-22T10:00:00Z",
    endedAt: null,
    note: "",
    items: [],
    groups: [],
    ...over,
  } as Workout;
}

function renderCard(
  props: Partial<React.ComponentProps<typeof WorkoutItemCard>> = {},
) {
  const item = props.it ?? makeItem();
  const activeWorkout = props.activeWorkout ?? makeWorkout();
  return render(
    <WorkoutItemCard
      it={item}
      activeWorkout={activeWorkout}
      group={props.group ?? null}
      isReadOnly={props.isReadOnly ?? false}
      lastByExerciseId={props.lastByExerciseId ?? {}}
      recBy={props.recBy ?? {}}
      injurySites={new Set<never>()}
      updateItem={updateItem}
      setRestTimer={setRestTimer}
      getDefaultForGroup={getDefaultForGroup}
      getDefaultForExercise={props.getDefaultForExercise}
      setDefaultForExercise={props.setDefaultForExercise}
      onDeleteSet={onDeleteSet}
      isRetro={props.isRetro}
    />,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("WorkoutItemCard — strength set rows", () => {
  it("renders a 4-column row: ordinal, weight, reps, ✓ — no per-row trash except the last", () => {
    renderCard({
      it: makeItem({
        sets: [
          { weightKg: 50, reps: 8 },
          { weightKg: 50, reps: 0 },
        ],
      }),
    });
    expect(
      screen.getAllByRole("textbox", { name: "Вага в кілограмах" }),
    ).toHaveLength(2);
    expect(
      screen.getAllByRole("spinbutton", { name: "Кількість повторень" }),
    ).toHaveLength(2);
    expect(
      screen.getByRole("button", { name: /Підхід 1: зроблено/ }),
    ).toBeInTheDocument();
    // Одна дія під рядками й лише для останнього підходу (рішення
    // founder-а 2026-11-18): у самих рядках кошика немає.
    expect(
      screen.queryByRole("button", { name: /^Видалити підхід 1/ }),
    ).toBeNull();
    const del = screen.getByRole("button", { name: /^Видалити підхід 2: / });
    expect(del).toHaveTextContent("Видалити підхід 2");
    expect(del.closest("[data-set-row]")).toBeNull();
  });

  it("marks the first undone row as the current one", () => {
    const { container } = renderCard({
      it: makeItem({
        sets: [
          { weightKg: 50, reps: 8 },
          { weightKg: 0, reps: 0 },
          { weightKg: 0, reps: 0 },
        ],
      }),
    });
    const current = container.querySelectorAll('[data-current="true"]');
    expect(current).toHaveLength(1);
    expect(current[0]?.textContent).toContain("2");
  });

  it("editing the weight input calls updateItem with the new sets array", () => {
    renderCard();
    fireEvent.change(
      screen.getByRole("textbox", { name: "Вага в кілограмах" }),
      {
        target: { value: "60" },
      },
    );
    expect(updateItem).toHaveBeenCalledWith("w1", "it-1", {
      sets: [{ weightKg: 60, reps: 8 }],
    });
  });

  it("tapping ✓ on a completed row starts the rest timer with the default seconds", () => {
    renderCard();
    fireEvent.click(screen.getByRole("button", { name: /Підхід 1: зроблено/ }));
    expect(setRestTimer).toHaveBeenCalledWith({
      remaining: 90,
      total: 90,
      endsAt: expect.any(Number),
    });
  });

  it("✓ stays enabled on an empty row without a ghost and focuses the reps field instead of starting the timer", () => {
    renderCard({ it: makeItem({ sets: [{ weightKg: 0, reps: 0 }] }) });
    const check = screen.getByRole("button", {
      name: /Підхід 1: ще не заповнено/,
    });
    expect(check).toBeEnabled();
    fireEvent.click(check);
    expect(setRestTimer).not.toHaveBeenCalled();
    expect(
      screen.getByRole("spinbutton", { name: "Кількість повторень" }),
    ).toHaveFocus();
  });

  it("shows the previous-session ghost as field placeholders and ✓ = «повторити» applies it and starts the timer", () => {
    renderCard({
      it: makeItem({ sets: [{ weightKg: 0, reps: 0 }] }),
      lastByExerciseId: {
        bench: {
          id: "prev",
          exerciseId: "bench",
          nameUk: "Жим лежачи",
          type: "strength",
          primaryGroup: "chest",
          musclesPrimary: [],
          musclesSecondary: [],
          sets: [{ weightKg: 80, reps: 8 }],
        },
      },
    });
    expect(
      screen.getByRole("textbox", { name: "Вага в кілограмах" }),
    ).toHaveAttribute("placeholder", "80");
    expect(
      screen.getByRole("spinbutton", { name: "Кількість повторень" }),
    ).toHaveAttribute("placeholder", "8");
    fireEvent.click(
      screen.getByRole("button", { name: /Підхід 1: повторити 80×8/ }),
    );
    expect(updateItem).toHaveBeenCalledWith("w1", "it-1", {
      sets: [{ done: true, weightKg: 80, reps: 8 }],
    });
    expect(setRestTimer).toHaveBeenCalledWith({
      remaining: 90,
      total: 90,
      endsAt: expect.any(Number),
    });
  });

  it("✓ on a planned program row keeps the plan weight and takes only reps from «було» (Фз-4, П-9)", () => {
    renderCard({
      it: makeItem({ sets: [{ weightKg: 85, reps: 0 }] }),
      lastByExerciseId: {
        bench: {
          id: "prev",
          exerciseId: "bench",
          nameUk: "Жим лежачи",
          type: "strength",
          primaryGroup: "chest",
          musclesPrimary: [],
          musclesSecondary: [],
          sets: [{ weightKg: 80, reps: 8 }],
        },
      },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /Підхід 1: повторити 85×8/ }),
    );
    expect(updateItem).toHaveBeenCalledWith("w1", "it-1", {
      sets: [{ done: true, weightKg: 85, reps: 8 }],
    });
  });

  it("treats a bodyweight set (0 кг × N) as done", () => {
    renderCard({ it: makeItem({ sets: [{ weightKg: 0, reps: 12 }] }) });
    fireEvent.click(screen.getByRole("button", { name: /Підхід 1: зроблено/ }));
    expect(setRestTimer).toHaveBeenCalledWith({
      remaining: 90,
      total: 90,
      endsAt: expect.any(Number),
    });
  });

  it("editing reps does not auto-start the rest timer", () => {
    renderCard({ it: makeItem({ sets: [{ weightKg: 50, reps: 0 }] }) });
    fireEvent.change(
      screen.getByRole("spinbutton", { name: "Кількість повторень" }),
      { target: { value: "8" } },
    );
    expect(setRestTimer).not.toHaveBeenCalled();
  });

  it("'+ Підхід' copies the previous set but marks it NOT done (П-Фз3-4, Б)", () => {
    renderCard();
    fireEvent.click(screen.getByRole("button", { name: "+ Підхід" }));
    expect(updateItem).toHaveBeenCalledWith("w1", "it-1", {
      sets: [
        { weightKg: 50, reps: 8 },
        { weightKg: 50, reps: 8, done: false },
      ],
    });
  });

  it("an empty row after a done set shows that set as placeholders, is current, and ✓ applies it", () => {
    const { container } = renderCard({
      it: makeItem({
        sets: [
          { weightKg: 60, reps: 8 },
          { weightKg: 65, reps: 6 },
          { weightKg: 0, reps: 0 },
        ],
      }),
    });
    const weights = screen.getAllByRole("textbox", {
      name: "Вага в кілограмах",
    });
    const reps = screen.getAllByRole("spinbutton", {
      name: "Кількість повторень",
    });
    expect(weights[2]).toHaveAttribute("placeholder", "65");
    expect(weights[2]).toHaveValue("");
    expect(reps[2]).toHaveAttribute("placeholder", "6");
    const current = container.querySelectorAll('[data-current="true"]');
    expect(current).toHaveLength(1);
    expect(current[0]?.textContent).toContain("3");
    fireEvent.click(
      screen.getByRole("button", { name: /Підхід 3: повторити 65×6/ }),
    );
    expect(updateItem).toHaveBeenCalledWith("w1", "it-1", {
      sets: [
        { weightKg: 60, reps: 8 },
        { weightKg: 65, reps: 6 },
        { done: true, weightKg: 65, reps: 6 },
      ],
    });
    expect(setRestTimer).toHaveBeenCalled();
  });

  it("an untouched program row from last session ({вага, 0}) is not a «було» ghost", () => {
    renderCard({
      it: makeItem({ sets: [{ weightKg: 0, reps: 0 }] }),
      lastByExerciseId: {
        bench: {
          id: "prev",
          exerciseId: "bench",
          nameUk: "Жим лежачи",
          type: "strength",
          primaryGroup: "chest",
          musclesPrimary: [],
          musclesSecondary: [],
          sets: [{ weightKg: 60, reps: 0 }],
        },
      },
    });
    expect(
      screen.getByRole("textbox", { name: "Вага в кілограмах" }),
    ).toHaveAttribute("placeholder", "");
    expect(
      screen.getByRole("button", { name: /Підхід 1: ще не заповнено/ }),
    ).toBeInTheDocument();
  });

  it("the same-position ghost from the last session wins over the previous set in this session", () => {
    renderCard({
      it: makeItem({
        sets: [
          { weightKg: 60, reps: 8 },
          { weightKg: 0, reps: 0 },
        ],
      }),
      lastByExerciseId: {
        bench: {
          id: "prev",
          exerciseId: "bench",
          nameUk: "Жим лежачи",
          type: "strength",
          primaryGroup: "chest",
          musclesPrimary: [],
          musclesSecondary: [],
          sets: [
            { weightKg: 60, reps: 8 },
            { weightKg: 70, reps: 5 },
          ],
        },
      },
    });
    const weights = screen.getAllByRole("textbox", {
      name: "Вага в кілограмах",
    });
    expect(weights[1]).toHaveAttribute("placeholder", "70");
  });

  it("'+ Підхід' seeds an empty row when there is no completed set and no ghost", () => {
    renderCard({ it: makeItem({ sets: [{ weightKg: 0, reps: 0 }] }) });
    fireEvent.click(screen.getByRole("button", { name: "+ Підхід" }));
    expect(updateItem).toHaveBeenCalledWith("w1", "it-1", {
      sets: [
        { weightKg: 0, reps: 0 },
        { weightKg: 0, reps: 0, done: false },
      ],
    });
  });

  it("deleting the last set snapshots and calls onDeleteSet", () => {
    renderCard();
    fireEvent.click(
      screen.getByRole("button", { name: /^Видалити підхід 1: / }),
    );
    expect(updateItem).toHaveBeenCalledWith("w1", "it-1", { sets: [] });
    expect(onDeleteSet).toHaveBeenCalledWith("w1", "it-1", [
      { weightKg: 50, reps: 8 },
    ]);
  });

  it("does not start the rest timer when the workout has already ended", () => {
    renderCard({
      activeWorkout: makeWorkout({ endedAt: "2026-06-22T11:00:00Z" }),
      isReadOnly: false,
    });
    fireEvent.click(screen.getByRole("button", { name: /Підхід 1: зроблено/ }));
    expect(setRestTimer).not.toHaveBeenCalled();
  });

  it("'+ Підхід' is the filled next step once every row is done, outline while a row is open", () => {
    const { unmount } = renderCard();
    expect(
      screen.getByRole("button", { name: "+ Підхід" }).dataset["emphasis"],
    ).toBe("next");
    unmount();
    renderCard({ it: makeItem({ sets: [{ weightKg: 50, reps: 0 }] }) });
    expect(
      screen.getByRole("button", { name: "+ Підхід" }).dataset["emphasis"],
    ).toBeUndefined();
  });
});

// Фідбек власника 2026-11-19: тренування, внесене заднім числом, — не живе.
// ✓ у ньому стартувала таймер відпочинку посеред вечора.
describe("WorkoutItemCard — retro (logged after the fact)", () => {
  it("hides ✓ and the rest preset, so nothing can start a rest timer", () => {
    renderCard({ isRetro: true });
    expect(
      screen.queryByRole("button", { name: /Підхід 1: зроблено/ }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: /відпоч/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /^\d+ с$/ })).toBeNull();
    expect(setRestTimer).not.toHaveBeenCalled();
  });

  it("keeps editing and '+ Підхід' working", () => {
    renderCard({ isRetro: true });
    fireEvent.click(screen.getByRole("button", { name: "+ Підхід" }));
    // Рішення власника 2026-11-19: у ретро ✓ немає, тож новий рядок одразу
    // несе значення останнього підходу, лишається поправити відмінне.
    expect(updateItem).toHaveBeenCalledWith("w1", "it-1", {
      sets: [
        { weightKg: 50, reps: 8 },
        { weightKg: 50, reps: 8 },
      ],
    });
    expect(setRestTimer).not.toHaveBeenCalled();
  });

  it("'+ Підхід' copies the LAST completed set, skipping an open row and RPE", () => {
    renderCard({
      isRetro: true,
      it: makeItem({
        sets: [
          { weightKg: 50, reps: 8 },
          { weightKg: 60, reps: 6, rpe: 9 },
          { weightKg: 0, reps: 0 },
        ],
      }),
    });
    fireEvent.click(screen.getByRole("button", { name: "+ Підхід" }));
    expect(updateItem).toHaveBeenCalledWith("w1", "it-1", {
      sets: [
        { weightKg: 50, reps: 8 },
        { weightKg: 60, reps: 6, rpe: 9 },
        { weightKg: 0, reps: 0 },
        { weightKg: 60, reps: 6 },
      ],
    });
  });

  it("'+ Підхід' on a time exercise copies the seconds of the last set", () => {
    renderCard({
      isRetro: true,
      it: makeItem({
        exerciseId: "plank",
        type: "strength",
        measure: "time",
        sets: [{ weightKg: 0, reps: 0, durationSec: 45 }],
      } as Partial<WorkoutItem>),
    });
    fireEvent.click(screen.getByRole("button", { name: "+ Підхід" }));
    expect(updateItem).toHaveBeenCalledWith("w1", "it-1", {
      sets: [
        { weightKg: 0, reps: 0, durationSec: 45 },
        { weightKg: 0, reps: 0, durationSec: 45 },
      ],
    });
  });

  it("'+ Підхід' with no set yet copies the same-position set of the last session (as main)", () => {
    renderCard({
      isRetro: true,
      it: makeItem({ sets: [] }),
      lastByExerciseId: {
        bench: makeItem({
          id: "prev",
          sets: [{ weightKg: 70, reps: 5, rpe: 8 }],
        }),
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "+ Підхід" }));
    expect(updateItem).toHaveBeenCalledWith("w1", "it-1", {
      sets: [{ weightKg: 70, reps: 5 }],
    });
  });

  it("'+ Підхід' with no set and no last session seeds an empty row", () => {
    renderCard({ isRetro: true, it: makeItem({ sets: [] }) });
    fireEvent.click(screen.getByRole("button", { name: "+ Підхід" }));
    expect(updateItem).toHaveBeenCalledWith("w1", "it-1", {
      sets: [{ weightKg: 0, reps: 0 }],
    });
  });

  it("live session copies the seconds with done: false on a time exercise too", () => {
    renderCard({
      it: makeItem({
        exerciseId: "plank",
        type: "strength",
        measure: "time",
        sets: [{ weightKg: 0, reps: 0, durationSec: 45 }],
      } as Partial<WorkoutItem>),
    });
    fireEvent.click(screen.getByRole("button", { name: "+ Підхід" }));
    expect(updateItem).toHaveBeenCalledWith("w1", "it-1", {
      sets: [
        { weightKg: 0, reps: 0, durationSec: 45 },
        { weightKg: 0, reps: 0, durationSec: 45, done: false },
      ],
    });
  });
});

// RPE (Borg 1..10) — optional per-set effort rating (`WorkoutSetRpeMenu`).
// Closes the drift where the landing page promised "оцінка зусилля за
// Боргом" but neither the field nor the word existed in the app.
describe("WorkoutItemCard — RPE (Borg 1..10)", () => {
  it("labels the empty trigger «RPE» so the column is discoverable", () => {
    renderCard();
    const trigger = screen.getByRole("button", {
      name: "Підхід 1: оцінка зусилля, не вказано",
    });
    expect(trigger).toHaveTextContent("RPE");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
  });

  it("picking a value from the picker writes it onto that set only", () => {
    renderCard({
      it: makeItem({
        sets: [
          { weightKg: 50, reps: 8 },
          { weightKg: 60, reps: 5 },
        ],
      }),
    });
    fireEvent.click(
      screen.getByRole("button", {
        name: "Підхід 2: оцінка зусилля, не вказано",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "RPE 8" }));
    expect(updateItem).toHaveBeenCalledWith("w1", "it-1", {
      sets: [
        { weightKg: 50, reps: 8 },
        { weightKg: 60, reps: 5, rpe: 8 },
      ],
    });
  });

  it("shows the saved value on the trigger and clears it back to null via 'Прибрати'", () => {
    renderCard({ it: makeItem({ sets: [{ weightKg: 50, reps: 8, rpe: 6 }] }) });
    const trigger = screen.getByRole("button", {
      name: "Підхід 1: оцінка зусилля 6",
    });
    expect(trigger).toHaveTextContent("6");
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("button", { name: "Прибрати" }));
    expect(updateItem).toHaveBeenCalledWith("w1", "it-1", {
      sets: [{ weightKg: 50, reps: 8, rpe: null }],
    });
  });

  it("hides the interactive picker (static badge only) once the workout is read-only", () => {
    renderCard({
      it: makeItem({ sets: [{ weightKg: 50, reps: 8, rpe: 6 }] }),
      isReadOnly: true,
    });
    expect(screen.queryByRole("button", { name: /оцінка зусилля/ })).toBeNull();
    expect(screen.getByText("6")).toBeInTheDocument();
  });
});

describe("WorkoutItemCard — superset rest rule", () => {
  const group: WorkoutGroup = {
    id: "g1",
    type: "superset",
    itemIds: ["it-1", "it-2"],
    restSec: 45,
  };

  it("does not start a timer for a non-last superset member", () => {
    renderCard({ group });
    fireEvent.click(screen.getByRole("button", { name: /Підхід 1: зроблено/ }));
    expect(setRestTimer).not.toHaveBeenCalled();
  });

  it("starts the group rest timer from the last superset member", () => {
    renderCard({ it: makeItem({ id: "it-2" }), group });
    fireEvent.click(screen.getByRole("button", { name: /Підхід 1: зроблено/ }));
    expect(setRestTimer).toHaveBeenCalledWith({
      remaining: 45,
      total: 45,
      endsAt: expect.any(Number),
    });
  });

  it("restSecAfterCheck: default outside a group, group seconds on the last member, null otherwise", () => {
    expect(restSecAfterCheck(makeItem(), null, 90)).toBe(90);
    expect(restSecAfterCheck(makeItem(), group, 90)).toBeNull();
    expect(restSecAfterCheck(makeItem({ id: "it-2" }), group, 90)).toBe(45);
  });
});

describe("WorkoutItemCard — type switcher", () => {
  it("shows the compact switcher while no set is logged and hides it after", () => {
    const { unmount } = renderCard({
      it: makeItem({ sets: [{ weightKg: 0, reps: 0 }] }),
    });
    expect(
      screen.getByRole("radiogroup", { name: /Тип вправи/ }),
    ).toBeInTheDocument();
    unmount();
    renderCard();
    expect(screen.queryByRole("radiogroup", { name: /Тип вправи/ })).toBeNull();
  });

  it("ховає плитки для вправи каталогу й вправи з історією", () => {
    const empty = { sets: [{ weightKg: 0, reps: 0 }] };
    renderCard({
      it: makeItem({ ...empty, exerciseId: "bench_press_barbell" }),
    });
    expect(screen.queryByRole("radiogroup", { name: /Тип вправи/ })).toBeNull();
    cleanup();
    renderCard({
      it: makeItem(empty),
      lastByExerciseId: { bench: makeItem({ id: "prev" }) },
    });
    expect(screen.queryByRole("radiogroup", { name: /Тип вправи/ })).toBeNull();
  });

  it("switches the item to time type, seeding durationSec", () => {
    renderCard({ it: makeItem({ sets: [{ weightKg: 0, reps: 0 }] }) });
    fireEvent.click(screen.getByRole("radio", { name: /Час: секунди/ }));
    expect(updateItem).toHaveBeenCalledWith(
      "w1",
      "it-1",
      expect.objectContaining({ type: "time" }),
    );
  });

  it("hides the switcher entirely in read-only mode", () => {
    renderCard({
      it: makeItem({ sets: [{ weightKg: 0, reps: 0 }] }),
      isReadOnly: true,
    });
    expect(screen.queryByRole("radiogroup", { name: /Тип вправи/ })).toBeNull();
  });
});

describe("WorkoutItemCard — time / distance", () => {
  it("утримання з програми показує план підходів × секунд і що вписати", () => {
    renderCard({
      it: makeItem({
        exerciseId: "plank",
        type: "time",
        sets: [],
        durationSec: 0,
      }),
      activeWorkout: makeWorkout({
        programRef: { programId: "home_bodyweight", slot: 0 },
      }),
    });
    expect(
      screen.getByText(
        "План програми: 3×20–40 с, у поле впиши сумарний час усіх підходів",
      ),
    ).toBeInTheDocument();
  });

  it("time item: хвилини й секунди пишуть durationSec у секундах", () => {
    renderCard({ it: makeItem({ type: "time", durationSec: 30 }) });
    const sec = screen.getByRole("spinbutton", {
      name: "Тривалість, секунди",
    });
    fireEvent.change(sec, { target: { value: "45" } });
    expect(updateItem).toHaveBeenCalledWith("w1", "it-1", { durationSec: 45 });
    fireEvent.change(
      screen.getByRole("spinbutton", { name: "Тривалість, хвилини" }),
      { target: { value: "45" } },
    );
    // 45 хв + 30 с, що вже стояли в полі секунд.
    expect(updateItem).toHaveBeenCalledWith("w1", "it-1", {
      durationSec: 2730,
    });
  });

  it("секунди понад 59 переносяться в хвилини", () => {
    renderCard({ it: makeItem({ type: "time", durationSec: 0 }) });
    fireEvent.change(
      screen.getByRole("spinbutton", { name: "Тривалість, секунди" }),
      { target: { value: "90" } },
    );
    expect(updateItem).toHaveBeenCalledWith("w1", "it-1", { durationSec: 90 });
  });

  it("renders distance + duration inputs and cardio metrics for a distance item", () => {
    renderCard({
      it: makeItem({ type: "distance", distanceM: 1000, durationSec: 300 }),
    });
    // Кілометри з комою (і з крапкою) → метри в сховищі.
    const km = screen.getByRole("textbox", { name: "Дистанція в кілометрах" });
    expect(km).toHaveValue("1");
    fireEvent.change(km, { target: { value: "5,2" } });
    expect(updateItem).toHaveBeenCalledWith("w1", "it-1", { distanceM: 5200 });
    fireEvent.change(km, { target: { value: "1.2" } });
    expect(updateItem).toHaveBeenCalledWith("w1", "it-1", { distanceM: 1200 });
    expect(screen.getByText(/Темп/)).toBeInTheDocument();
  });

  it("D2: «0» поверх 5 км не стирається, «5,2555» не стрибає, на blur канонічний вигляд", () => {
    renderCard({ it: makeItem({ type: "distance", distanceM: 5000 }) });
    const km = screen.getByRole("textbox", { name: "Дистанція в кілометрах" });
    fireEvent.change(km, { target: { value: "0" } });
    expect(km).toHaveValue("0");
    fireEvent.change(km, { target: { value: "5,2555" } });
    expect(km).toHaveValue("5,2555");
    fireEvent.blur(km);
    expect(km).toHaveValue("5,256");
  });

  it("renders the last-time hint for a time entry", () => {
    renderCard({
      it: makeItem({ type: "time", durationSec: 0 }),
      lastByExerciseId: {
        bench: {
          id: "prev",
          exerciseId: "bench",
          nameUk: "Планка",
          type: "time",
          primaryGroup: "core",
          musclesPrimary: [],
          musclesSecondary: [],
          durationSec: 60,
        },
      },
    });
    expect(screen.getByText(/Минулого разу/)).toHaveTextContent("60 с");
  });
});

describe("WorkoutItemCard — recovery chip and read-only", () => {
  it("shows a labeled recovery chip when a primary muscle is red in recBy", () => {
    renderCard({
      recBy: { pec: { status: "red", label: "Груди", daysSince: 1 } },
    });
    expect(screen.getByText("Ще рано: Груди")).toBeInTheDocument();
  });

  it("renders no recovery chip when there is no conflict", () => {
    renderCard();
    expect(screen.queryByLabelText("Попередження про відновлення")).toBeNull();
  });

  it("read-only mode disables set editing and hides + Підхід and the trash", () => {
    renderCard({ isReadOnly: true });
    expect(
      screen.getByRole("textbox", { name: "Вага в кілограмах" }),
    ).toHaveAttribute("readonly");
    expect(screen.queryByRole("button", { name: "+ Підхід" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: /^Видалити підхід/ }),
    ).toBeNull();
  });
});

it("довідка за днем програми змінює тільки підказки", () => {
  const active = makeWorkout({ programRef: { programId: "p", slot: 0 } });
  const previous = (id: string, slot: number, reps: number) =>
    makeWorkout({
      id,
      startedAt: "2026-06-" + id + "T10:00:00Z",
      endedAt: "2026-06-" + id + "T11:00:00Z",
      programRef: { programId: "p", slot },
      items: [makeItem({ sets: [{ weightKg: 60, reps }] })],
    });
  const lastByExerciseId = collectLastByExerciseId(
    [
      active,
      previous("19", 0, 12),
      previous("21", 1, 8),
      previous("17", 0, 15),
    ],
    active.id,
    [],
  );
  renderCard({
    activeWorkout: active,
    it: makeItem({ sets: [{ weightKg: 55, reps: 0 }] }),
    lastByExerciseId,
  });
  const reps = screen.getByRole("spinbutton", { name: "Кількість повторень" });
  expect(reps).toHaveAttribute("placeholder", "8");
  fireEvent.click(screen.getByRole("button", { name: "Цей день програми" }));
  expect(reps).toHaveAttribute("placeholder", "12");
  expect(
    screen.getByRole("textbox", { name: "Вага в кілограмах" }),
  ).toHaveValue("55");
  expect(updateItem).not.toHaveBeenCalled();
});
