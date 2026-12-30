// @vitest-environment jsdom
/**
 * Диски на бік і розминкові підходи (спека
 * `fizruk-warmup-notes-program-weeks.md`, частина 1).
 */
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import type { Workout, WorkoutItem } from "@sergeant/fizruk-domain";
import { STORAGE_KEYS } from "@sergeant/shared";
import { WorkoutItemCard } from "./WorkoutItemCard";

function item(over: Partial<WorkoutItem> = {}): WorkoutItem {
  return {
    id: "it-1",
    exerciseId: "bench_press_barbell",
    nameUk: "Жим штанги лежачи",
    type: "strength",
    primaryGroup: "chest",
    musclesPrimary: [],
    musclesSecondary: [],
    sets: [
      { weightKg: 80, reps: 8, done: false },
      { weightKg: 80, reps: 8, done: false },
    ],
    ...over,
  } as WorkoutItem;
}

const workout = {
  id: "w1",
  startedAt: "2026-12-30T10:00:00Z",
  endedAt: null,
  items: [],
  groups: [],
} as unknown as Workout;

let current: WorkoutItem;

function Harness({
  initial,
  isRetro = false,
  last,
}: {
  initial: WorkoutItem;
  isRetro?: boolean;
  last?: unknown;
}) {
  const [it, setIt] = useState(initial);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    current = it;
  }, [it]);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        меню
      </button>
      <WorkoutItemCard
        it={it}
        activeWorkout={workout}
        group={null}
        isReadOnly={false}
        lastByExerciseId={last ? { [String(it.exerciseId)]: last } : {}}
        recBy={{}}
        injurySites={new Set<never>()}
        updateItem={(_w, _i, patch) =>
          setIt((prev) => ({ ...prev, ...patch }) as WorkoutItem)
        }
        setRestTimer={vi.fn()}
        getDefaultForGroup={() => 90}
        onDeleteSet={vi.fn()}
        isRetro={isRetro}
        platesOpen={open}
        onPlatesOpenChange={setOpen}
      />
    </>
  );
}

const rows = () =>
  (current.sets ?? []).map(
    (s) => `${s.setType === "warmup" ? "Р " : ""}${s.weightKg}×${s.reps}`,
  );
const openWarmup = () =>
  fireEvent.click(screen.getByRole("button", { name: "Розминкові підходи" }));
const dialog = () => screen.getByRole("dialog");
const press = (name: string) =>
  fireEvent.click(within(dialog()).getByRole("button", { name }));

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe("диски на бік", () => {
  it("80 кг: 25 + 5 біля поточного підходу", () => {
    render(<Harness initial={item()} />);
    expect(screen.getAllByText("На бік: 25 + 5")).toHaveLength(1);
  });

  it("вагу, яку не зібрати, не міняє, а називає найближчі", () => {
    render(
      <Harness
        initial={item({ sets: [{ weightKg: 81, reps: 8, done: false }] })}
      />,
    );
    expect(
      screen.getByText(/Цю вагу не зібрати\. Найближча: 80 або 82,5/),
    ).toBeInTheDocument();
    expect(rows()).toEqual(["81×8"]);
  });

  it("бере вагу з «було», коли рядок порожній", () => {
    const last = {
      ...item(),
      sets: [{ weightKg: 100, reps: 5 }],
      _startedAt: "2026-12-23T10:00:00Z",
    };
    render(
      <Harness
        initial={item({ sets: [{ weightKg: 0, reps: 0 }] })}
        last={last}
      />,
    );
    expect(screen.getByText("На бік: 25 + 15")).toBeInTheDocument();
  });

  it.each([
    ["bench_press_dumbbell", false],
    ["romanian_deadlift", false],
    ["bench_press_barbell", true],
  ])("немає рядка: %s, ретро %s", (exerciseId, isRetro) => {
    render(<Harness initial={item({ exerciseId })} isRetro={isRetro} />);
    expect(screen.queryByText(/На бік/)).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Розминкові підходи" }),
    ).toBeNull();
  });
});

describe("розминкові підходи", () => {
  it("«Додати» ставить кроки перед робочими, закриття нічого не міняє", () => {
    render(<Harness initial={item()} />);
    openWarmup();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(rows()).toEqual(["80×8", "80×8"]);

    openWarmup();
    expect(within(dialog()).getByText("Лише гриф")).toBeInTheDocument();
    press("Додати");
    expect(rows()).toEqual([
      "Р 20×10",
      "Р 30×5",
      "Р 50×3",
      "Р 65×2",
      "80×8",
      "80×8",
    ]);
    expect(screen.queryByRole("dialog")).toBeNull();
    // Рядок дисків перейшов до першого розминкового.
    expect(screen.getByText("Лише гриф")).toBeInTheDocument();
  });

  it("памʼятає лишені кроки для вправи", () => {
    const { unmount } = render(<Harness initial={item()} />);
    openWarmup();
    for (const name of [/^20.кг × 10/, /^30.кг × 5/, /^65.кг × 2/]) {
      fireEvent.click(within(dialog()).getByRole("checkbox", { name }));
    }
    press("Додати");
    expect(rows()).toEqual(["Р 50×3", "80×8", "80×8"]);
    unmount();

    render(<Harness initial={item()} />);
    openWarmup();
    press("Додати");
    expect(rows()).toEqual(["Р 50×3", "80×8", "80×8"]);
  });

  it("прибирає додане, не забуваючи вибір", () => {
    render(<Harness initial={item()} />);
    openWarmup();
    press("Додати");
    fireEvent.click(screen.getByRole("button", { name: "меню" }));
    expect(
      within(dialog()).getByRole("button", { name: "Оновити" }),
    ).toBeInTheDocument();
    for (const box of within(dialog()).getAllByRole("checkbox")) {
      if (/×/.test(box.textContent ?? "")) fireEvent.click(box);
    }
    press("Прибрати");
    expect(rows()).toEqual(["80×8", "80×8"]);
    openWarmup();
    press("Додати");
    expect(rows()).toHaveLength(6);
  });

  it("гриф і диски зберігаються на пристрої та міняють розрахунок", () => {
    render(<Harness initial={item()} />);
    openWarmup();
    fireEvent.click(
      within(dialog()).getByRole("button", { name: /^Гриф і диски/ }),
    );
    fireEvent.click(within(dialog()).getByRole("radio", { name: /^10.кг$/ }));
    fireEvent.click(
      within(dialog()).getByRole("checkbox", { name: /^25.кг$/ }),
    );
    expect(within(dialog()).getByText("На бік: 20 + 15")).toBeInTheDocument();
    expect(
      JSON.parse(
        localStorage.getItem(STORAGE_KEYS.FIZRUK_BARBELL_SETTINGS) ?? "{}",
      ),
    ).toEqual({ barKg: 10, missingPlates: [25] });
  });

  it("зроблена розминка не стає зразком для порожнього робочого рядка", () => {
    render(
      <Harness
        initial={item({
          sets: [
            { weightKg: 65, reps: 2, done: true, setType: "warmup" },
            { weightKg: 80, reps: 0, done: false },
          ],
        })}
      />,
    );
    const reps = screen.getAllByLabelText("Кількість повторень");
    expect(reps[1]).not.toHaveAttribute("placeholder", "2");
  });

  it("без ваги каже, що вписати", () => {
    render(
      <Harness
        initial={item({ sets: [{ weightKg: 0, reps: 0, done: false }] })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "меню" }));
    expect(
      within(dialog()).getByText(/Впиши вагу робочого підходу/),
    ).toBeInTheDocument();
    expect(
      within(dialog()).queryByRole("button", { name: "Додати" }),
    ).toBeNull();
  });
});
