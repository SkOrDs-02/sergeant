// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import type { WorkoutItem } from "@sergeant/fizruk-domain";
import { SessionExerciseList } from "./SessionExerciseList";

vi.mock("../../hooks/useExerciseCatalog", () => ({
  useExerciseCatalog: () => ({
    exercises: [
      {
        id: "fly",
        name: { uk: "Розведення гантелей" },
        primaryGroup: "chest",
        muscles: { primary: ["pec"], secondary: [] },
      },
      {
        id: "dip",
        name: { uk: "Віджимання на брусах" },
        primaryGroup: "chest",
        muscles: { primary: ["pec"], secondary: [] },
      },
      {
        id: "squat",
        name: { uk: "Присідання" },
        primaryGroup: "legs",
        muscles: { primary: ["quad"], secondary: [] },
      },
    ],
    musclesUk: { pec: "Груди", quad: "Квадріцепси" },
  }),
}));

function item(id: string, name: string, done = false): WorkoutItem {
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

const onMoveItem = vi.fn();
const onReplaceItem = vi.fn();
const onBrowse = vi.fn();

function renderList(
  props: Partial<React.ComponentProps<typeof SessionExerciseList>> = {},
) {
  return render(
    <SessionExerciseList
      items={
        props.items ?? [
          item("a", "Жим лежачи", true),
          item("b", "Жим гантелей"),
          item("c", "Тяга"),
        ]
      }
      groupOf={props.groupOf ?? new Map()}
      isReadOnly={props.isReadOnly ?? false}
      lastByExerciseId={props.lastByExerciseId ?? { dip: {} }}
      recBy={props.recBy ?? {}}
      injurySites={new Set<never>()}
      onOpenItem={vi.fn()}
      onAddExercise={vi.fn()}
      selectMode={props.selectMode ?? false}
      selected={new Set()}
      onToggleSelect={vi.fn()}
      onMoveItem={onMoveItem}
      onReplaceItem={onReplaceItem}
      onBrowseCatalogForReplace={onBrowse}
    />,
  );
}

function openMenu(name: string) {
  fireEvent.click(
    screen.getByRole("button", { name: `Ще дії з вправою: ${name}` }),
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("SessionExerciseList: порядок і заміна", () => {
  it("«Нижче» кличе onMoveItem(+1); «Вище» на першій вправі вимкнене", () => {
    renderList();
    openMenu("Жим лежачи");
    expect(
      screen.getByRole("menuitem", { name: "Перемістити вище: Жим лежачи" }),
    ).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Перемістити нижче: Жим лежачи" }),
    );
    expect(onMoveItem).toHaveBeenCalledWith("a", 1, []);
  });

  it("назва вправи в пункті меню лише для скрінрідера (sr-only), видимий текст без неї", () => {
    renderList();
    openMenu("Жим лежачи");
    const item = screen.getByRole("menuitem", {
      name: "Перемістити нижче: Жим лежачи",
    });
    const hidden = item.querySelector(".sr-only");
    expect(hidden?.textContent).toBe(": Жим лежачи");
    expect(item.textContent?.replace(hidden?.textContent ?? "", "")).toContain(
      "Перемістити нижче",
    );
    expect(
      item.textContent?.replace(hidden?.textContent ?? "", ""),
    ).not.toContain("Жим лежачи");
  });

  it("«Нижче» на останній вправі вимкнене", () => {
    renderList();
    openMenu("Тяга");
    expect(
      screen.getByRole("menuitem", { name: "Перемістити нижче: Тяга" }),
    ).toHaveAttribute("aria-disabled", "true");
  });

  it("єдина вправа: пунктів порядку немає, лишається лише заміна", () => {
    renderList({ items: [item("a", "Жим лежачи")] });
    openMenu("Жим лежачи");
    expect(screen.queryByRole("menuitem", { name: /Перемістити/ })).toBeNull();
    expect(
      screen.getByRole("menuitem", { name: /Замінити вправу/ }),
    ).toBeInTheDocument();
  });

  it("край блоку суперсету: пункт вимкнений із поясненням", () => {
    const g = {
      id: "g",
      type: "superset" as const,
      itemIds: ["b", "c"],
      restSec: 60,
    };
    renderList({
      groupOf: new Map([
        ["b", g],
        ["c", g],
      ]),
    });
    openMenu("Жим гантелей");
    expect(
      screen.getByRole("menuitem", { name: /Перемістити вище: Жим гантелей/ }),
    ).toHaveAttribute("aria-disabled", "true");
    expect(
      screen.getByText("Вправа в суперсеті: спершу розпусти групу"),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Перемістити нижче: Жим гантелей" }),
    );
    expect(onMoveItem).toHaveBeenCalledWith("b", 1, [g]);
  });

  it("заміна заблокована з поясненням, коли є зараховані підходи", () => {
    renderList();
    openMenu("Жим лежачи");
    const rep = screen.getByRole("menuitem", {
      name: /Замінити вправу: Жим лежачи/,
    });
    expect(rep).toHaveAttribute("aria-disabled", "true");
    expect(
      screen.getByText("Є зараховані підходи: додай нову вправу"),
    ).toBeInTheDocument();
  });

  it("аркуш показує схожі вправи з історією першими, без чужих мʼязів", () => {
    renderList();
    openMenu("Жим гантелей");
    fireEvent.click(screen.getByRole("menuitem", { name: /Замінити вправу/ }));
    const rows = screen.getAllByRole("button", { name: /^Замінити вправу: / });
    expect(rows.map((r) => r.getAttribute("aria-label"))).toEqual([
      "Замінити вправу: Віджимання на брусах",
      "Замінити вправу: Розведення гантелей",
    ]);
    expect(screen.getByText(/Є в історії тренувань/)).toBeInTheDocument();
  });

  it("вибір кличе onReplaceItem з id рядка і закриває аркуш", () => {
    renderList();
    openMenu("Жим гантелей");
    fireEvent.click(screen.getByRole("menuitem", { name: /Замінити вправу/ }));
    fireEvent.click(
      screen.getByRole("button", {
        name: "Замінити вправу: Розведення гантелей",
      }),
    );
    expect(onReplaceItem).toHaveBeenCalledWith(
      "b",
      expect.objectContaining({ id: "fly" }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("«Обрати з каталогу» веде в каталог", () => {
    renderList();
    openMenu("Жим гантелей");
    fireEvent.click(screen.getByRole("menuitem", { name: /Замінити вправу/ }));
    fireEvent.click(screen.getByRole("button", { name: "Обрати з каталогу" }));
    expect(onBrowse).toHaveBeenCalledWith("b");
  });

  it("меню немає в режимі вибору суперсету і в read-only", () => {
    renderList({ selectMode: true });
    expect(
      screen.queryByRole("button", { name: /Ще дії з вправою/ }),
    ).toBeNull();
    cleanup();
    renderList({ isReadOnly: true });
    expect(
      screen.queryByRole("button", { name: /Ще дії з вправою/ }),
    ).toBeNull();
  });
});
