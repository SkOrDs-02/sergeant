// @vitest-environment jsdom
/**
 * Наскрізно: порядок і заміна вправи через SessionView (меню рядка списку і
 * меню екрана вправи) пишуться одним `updateWorkout({items})`.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import type { Dispatch, SetStateAction } from "react";
import type { Workout, WorkoutItem } from "@sergeant/fizruk-domain";
import { ToastProvider } from "@shared/hooks/useToast";
import { RestTimerContext } from "../../context/RestTimerContext";
import type { RestTimerState } from "../../hooks/useFizrukRestSound";
import { SessionView } from "./SessionView";

vi.mock("@sergeant/shared", async () => {
  const actual =
    await vi.importActual<typeof import("@sergeant/shared")>(
      "@sergeant/shared",
    );
  return { ...actual, useVisualKeyboardInset: () => 0 };
});

vi.mock("../../hooks/useExerciseCatalog", () => ({
  useExerciseCatalog: () => ({
    exercises: [
      {
        id: "fly",
        name: { uk: "Розведення гантелей" },
        primaryGroup: "chest",
        muscles: { primary: ["pec"], secondary: [] },
      },
      ...["ex-a", "ex-b", "ex-c"].map((id) => ({
        id,
        primaryGroup: "chest",
        muscles: { primary: ["pec"], secondary: [] },
      })),
      {
        id: "upper",
        name: { uk: "Жим під кутом" },
        primaryGroup: "chest",
        muscles: { primary: ["upper_pec"], secondary: [] },
      },
    ],
    musclesUk: { pec: "Груди" },
  }),
}));

function item(id: string, name: string, done: boolean): WorkoutItem {
  return {
    id,
    exerciseId: `ex-${id}`,
    nameUk: name,
    type: "strength",
    primaryGroup: "chest",
    musclesPrimary: ["pec"],
    musclesSecondary: [],
    sets: [{ weightKg: done ? 80 : 0, reps: done ? 8 : 0 }],
  } as WorkoutItem;
}

const w: Workout = {
  id: "w1",
  startedAt: "2026-09-11T10:00:00Z",
  endedAt: null,
  note: "",
  warmup: null,
  cooldown: null,
  groups: [{ id: "g", type: "superset", itemIds: ["b", "c"], restSec: 60 }],
  items: [
    item("a", "Жим лежачи", true),
    item("b", "Жим гантелей", false),
    item("c", "Тяга", false),
  ],
} as Workout;

const updateWorkout = vi.fn();
const onBrowse = vi.fn();

function renderView(
  focusItemId?: string,
  overrides: Partial<React.ComponentProps<typeof SessionView>> = {},
) {
  const setRestTimer = vi.fn() as unknown as Dispatch<
    SetStateAction<RestTimerState | null>
  >;
  render(
    <ToastProvider>
      <RestTimerContext.Provider value={{ restTimer: null, setRestTimer }}>
        <SessionView
          activeWorkout={w}
          activeDuration="12:34"
          focusItemId={focusItemId}
          lastByExerciseId={{}}
          recBy={{}}
          injurySites={new Set<never>()}
          removeItem={vi.fn()}
          updateItem={vi.fn()}
          updateWorkout={updateWorkout}
          onFinishClick={vi.fn()}
          onDeleteWorkout={vi.fn()}
          onCollapse={vi.fn()}
          onOpenItem={vi.fn()}
          onAddExercise={vi.fn()}
          onBrowseCatalogForReplace={onBrowse}
          {...overrides}
        />
      </RestTimerContext.Provider>
    </ToastProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("SessionView — порядок і заміна", () => {
  it("«Перемістити нижче» поза групою перестрибує блок суперсету одним записом items+groups", () => {
    renderView();
    fireEvent.click(
      screen.getByRole("button", { name: "Ще дії з вправою: Жим лежачи" }),
    );
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Перемістити нижче: Жим лежачи" }),
    );
    expect(updateWorkout).toHaveBeenCalledTimes(1);
    const [id, patch] = updateWorkout.mock.calls[0]!;
    expect(id).toBe("w1");
    expect(Object.keys(patch).sort()).toEqual(["groups", "items"]);
    expect(patch.items.map((x: WorkoutItem) => x.id)).toEqual(["b", "c", "a"]);
    expect(patch.groups[0].itemIds).toEqual(["b", "c"]);
  });

  it("усередині групи порядок і itemIds міняються разом", () => {
    renderView();
    fireEvent.click(
      screen.getByRole("button", { name: "Ще дії з вправою: Жим гантелей" }),
    );
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Перемістити нижче: Жим гантелей" }),
    );
    const patch = updateWorkout.mock.calls[0]![1];
    expect(patch.items.map((x: WorkoutItem) => x.id)).toEqual(["a", "c", "b"]);
    expect(patch.groups[0].itemIds).toEqual(["c", "b"]);
  });

  it("заміна зі списку: та сама позиція й id, нова вправа з каталогу", () => {
    renderView();
    fireEvent.click(
      screen.getByRole("button", { name: "Ще дії з вправою: Жим гантелей" }),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: /Замінити вправу/ }));
    fireEvent.click(
      screen.getByRole("button", {
        name: "Замінити вправу: Розведення гантелей",
      }),
    );
    expect(updateWorkout).toHaveBeenCalledTimes(1);
    const items = updateWorkout.mock.calls[0]![1].items as WorkoutItem[];
    expect(items.map((x) => x.id)).toEqual(["a", "b", "c"]);
    expect(items[1]).toMatchObject({ id: "b", exerciseId: "fly" });
    expect(updateWorkout.mock.calls[0]![1].groups).toBeUndefined();
    expect(Object.keys(updateWorkout.mock.calls[0]![1])).toEqual(["items"]);
  });

  it("вправа із зарахованим підходом: «Замінити» вимкнено з поясненням", () => {
    renderView();
    fireEvent.click(
      screen.getByRole("button", { name: "Ще дії з вправою: Жим лежачи" }),
    );
    expect(
      screen.getByRole("menuitem", { name: /Замінити вправу/ }),
    ).toHaveAttribute("aria-disabled", "true");
    expect(
      screen.getByText("Є зараховані підходи: додай нову вправу"),
    ).toBeInTheDocument();
  });

  it("екран вправи: меню ⋯ → «Замінити вправу» → вибір замінює вправу", () => {
    renderView("b");
    fireEvent.click(
      screen.getByRole("button", {
        name: "Ще дії з тренуванням: Жим гантелей",
      }),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Замінити вправу" }));
    fireEvent.click(
      screen.getByRole("button", {
        name: "Замінити вправу: Розведення гантелей",
      }),
    );
    const items = updateWorkout.mock.calls[0]![1].items as WorkoutItem[];
    expect(items[1]).toMatchObject({ id: "b", exerciseId: "fly" });
  });

  it("екран вправи із зарахованим підходом: пункт вимкнений", () => {
    renderView("a");
    fireEvent.click(
      screen.getByRole("button", { name: "Ще дії з тренуванням: Жим лежачи" }),
    );
    expect(
      screen.getByRole("menuitem", { name: /Замінити вправу/ }),
    ).toHaveAttribute("aria-disabled", "true");
  });

  it("«Обрати з каталогу» віддає id вправи нагору", () => {
    renderView("b");
    fireEvent.click(
      screen.getByRole("button", {
        name: "Ще дії з тренуванням: Жим гантелей",
      }),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Замінити вправу" }));
    fireEvent.click(screen.getByRole("button", { name: "Обрати з каталогу" }));
    expect(onBrowse).toHaveBeenCalledWith("b");
  });

  describe("свіжа заміна втомленої вправи", () => {
    const program = { programId: "ppl", slot: 0 };
    const tired = { pec: { status: "red", label: "Груди" } };
    const offer = "Замінити «Жим гантелей» на «Жим під кутом»";
    const offers = () => screen.queryAllByText("Свіжіша заміна:");

    it("у сесії програми ставить свіжу вправу на місце втомленої", () => {
      renderView(undefined, {
        activeWorkout: { ...w, programRef: program },
        recBy: tired,
      });
      // «Жим лежачи» має зарахований підхід, для «Тяги» вільної вправи нема.
      expect(offers()).toHaveLength(1);
      fireEvent.click(screen.getByRole("button", { name: offer }));
      const items = updateWorkout.mock.calls[0]![1].items as WorkoutItem[];
      expect(items.map((x) => x.id)).toEqual(["a", "b", "c"]);
      expect(items[1]).toMatchObject({ id: "b", exerciseId: "upper" });
    });

    it("поза програмою пропозиції немає", () => {
      renderView(undefined, { recBy: tired });
      expect(offers()).toHaveLength(0);
    });

    it("без втоми пропозиції немає", () => {
      renderView(undefined, { activeWorkout: { ...w, programRef: program } });
      expect(offers()).toHaveLength(0);
    });
  });
});
