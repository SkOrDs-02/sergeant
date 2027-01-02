// @vitest-environment jsdom
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ToastProvider } from "@shared/hooks/useToast";
import type { FizrukData, Workout } from "@sergeant/fizruk-domain";
import { WorkoutTemplatesSection } from "./WorkoutTemplatesSection";
import type { WorkoutTemplate } from "../hooks/useWorkoutTemplates";

afterEach(cleanup);

const EXERCISES = [
  { id: "bench", name: { uk: "Жим лежачи" } },
  { id: "squat", name: { uk: "Присідання" } },
  { id: "row", name: { uk: "Тяга" } },
] as unknown as FizrukData.RawExerciseDef[];
const PLANK = { id: "plank", name: { uk: "Планка" }, primaryGroup: "core" };

function wrap(children: ReactNode) {
  return <ToastProvider>{children}</ToastProvider>;
}

function baseProps(templates: WorkoutTemplate[] = []) {
  return {
    exercises: EXERCISES,
    search: (q: string) =>
      EXERCISES.filter((e) =>
        (e.name?.uk ?? "").toLowerCase().includes(q.toLowerCase()),
      ),
    templates,
    addTemplate: vi.fn(
      (name: string, exerciseIds: string[]) =>
        ({ id: "t-new", name, exerciseIds }) as WorkoutTemplate,
    ),
    updateTemplate: vi.fn(),
    removeTemplate: vi.fn(),
    restoreTemplate: vi.fn(),
    onStartTemplate: vi.fn(),
  };
}

describe("WorkoutTemplatesSection", () => {
  it("shows the empty-state when no templates exist", () => {
    render(wrap(<WorkoutTemplatesSection {...baseProps()} />));
    expect(screen.getByText("Поки немає шаблонів")).toBeInTheDocument();
  });

  it("lists saved templates with exercise counts and a superset badge", () => {
    const templates = [
      {
        id: "t1",
        name: "Push Day",
        exerciseIds: ["bench", "squat"],
        groups: [
          { id: "g1", type: "superset", exerciseIds: ["bench", "squat"] },
        ],
      },
    ] as unknown as WorkoutTemplate[];
    render(wrap(<WorkoutTemplatesSection {...baseProps(templates)} />));
    expect(screen.getByText("Push Day")).toBeInTheDocument();
    expect(screen.getByText(/суперсет/)).toBeInTheDocument();
  });

  it("opens the editor, adds an exercise, and saves a new template", () => {
    const props = baseProps();
    render(wrap(<WorkoutTemplatesSection {...props} />));
    fireEvent.click(screen.getByRole("button", { name: "Новий шаблон" }));
    // name input
    fireEvent.change(screen.getByLabelText("Назва шаблону"), {
      target: { value: "Leg Day" },
    });
    // add an exercise from the catalog pick list
    fireEvent.click(screen.getByText("Жим лежачи"));
    expect(screen.getByText(/Порядок \(1\)/)).toBeInTheDocument();
    fireEvent.click(screen.getByText("Зберегти"));
    expect(props.addTemplate).toHaveBeenCalledWith("Leg Day", ["bench"], {
      groups: [],
    });
  });

  it("does not save when no exercises were added", () => {
    const props = baseProps();
    render(wrap(<WorkoutTemplatesSection {...props} />));
    fireEvent.click(screen.getByRole("button", { name: "Новий шаблон" }));
    // Save button disabled with no exercises
    const save = screen.getByText("Зберегти");
    expect(save).toBeDisabled();
  });

  it("filters the pick list via search", () => {
    const props = baseProps();
    render(wrap(<WorkoutTemplatesSection {...props} />));
    fireEvent.click(screen.getByRole("button", { name: "Новий шаблон" }));
    fireEvent.change(screen.getByLabelText("Пошук вправи для шаблону"), {
      target: { value: "присід" },
    });
    expect(screen.getByText("Присідання")).toBeInTheDocument();
    expect(screen.queryByText("Жим лежачи")).not.toBeInTheDocument();
  });

  it("«Почати» називає свій шаблон і лишається текстовою кнопкою", () => {
    const templates = [
      { id: "t1", name: "A", exerciseIds: ["bench"], groups: [] },
    ] as unknown as WorkoutTemplate[];
    render(wrap(<WorkoutTemplatesSection {...baseProps(templates)} />));
    expect(
      screen.getByRole("button", { name: "Почати: A" }).className,
    ).not.toMatch(/bg-text|text-bg/);
  });

  it("starts a template via the Почати button", () => {
    const templates = [
      { id: "t1", name: "A", exerciseIds: ["bench"], groups: [] },
    ] as unknown as WorkoutTemplate[];
    const props = baseProps(templates);
    render(wrap(<WorkoutTemplatesSection {...props} />));
    fireEvent.click(screen.getByText("Почати"));
    expect(props.onStartTemplate).toHaveBeenCalledWith(templates[0]);
  });

  it("edits an existing template via Змінити", () => {
    const templates = [
      { id: "t1", name: "Edit Me", exerciseIds: ["bench"], groups: [] },
    ] as unknown as WorkoutTemplate[];
    const props = baseProps(templates);
    render(wrap(<WorkoutTemplatesSection {...props} />));
    fireEvent.click(screen.getByText("Змінити"));
    expect(screen.getByLabelText("Назва шаблону")).toHaveValue("Edit Me");
    expect(screen.getByText(/Порядок \(1\)/)).toBeInTheDocument();
  });

  it("saves edits to an existing template", () => {
    const templates = [
      { id: "t1", name: "Edit Me", exerciseIds: ["bench"], groups: [] },
    ] as unknown as WorkoutTemplate[];
    const props = baseProps(templates);
    render(wrap(<WorkoutTemplatesSection {...props} />));

    fireEvent.click(screen.getByText("Змінити"));
    fireEvent.change(screen.getByLabelText("Назва шаблону"), {
      target: { value: "Edited" },
    });
    fireEvent.click(screen.getByText("Зберегти"));

    expect(props.updateTemplate).toHaveBeenCalledWith("t1", {
      name: "Edited",
      exerciseIds: ["bench"],
      groups: [],
    });
  });

  it("uses the default template name when a new template name is blank", () => {
    const props = baseProps();
    render(wrap(<WorkoutTemplatesSection {...props} />));

    fireEvent.click(screen.getByRole("button", { name: "Новий шаблон" }));
    fireEvent.click(screen.getByText("Жим лежачи"));
    fireEvent.click(screen.getByText("Зберегти"));

    expect(props.addTemplate).toHaveBeenCalledWith("Мій шаблон", ["bench"], {
      groups: [],
    });
  });

  it("does not add the same exercise twice and shows the empty pick-list state", () => {
    const props = baseProps();
    render(wrap(<WorkoutTemplatesSection {...props} />));

    fireEvent.click(screen.getByRole("button", { name: "Новий шаблон" }));
    fireEvent.click(screen.getByText("Жим лежачи"));
    fireEvent.click(screen.getAllByText("Жим лежачи")[0]!);
    expect(screen.getByText(/Порядок \(1\)/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Пошук вправи для шаблону"), {
      target: { value: "немає збігу" },
    });
    expect(screen.getByText("Нічого не знайшов")).toBeInTheDocument();
  });

  it("reorders and removes exercises in the editor", () => {
    const props = baseProps();
    render(wrap(<WorkoutTemplatesSection {...props} />));
    fireEvent.click(screen.getByRole("button", { name: "Новий шаблон" }));
    fireEvent.click(screen.getByText("Жим лежачи"));
    fireEvent.click(screen.getByText("Присідання"));
    expect(screen.getByText(/Порядок \(2\)/)).toBeInTheDocument();
    // Move the first item down.
    fireEvent.click(screen.getAllByLabelText("Нижче")[0]!);
    // Remove an item.
    fireEvent.click(screen.getAllByLabelText("Прибрати з шаблону")[0]!);
    expect(screen.getByText(/Порядок \(1\)/)).toBeInTheDocument();
  });

  it("creates a superset group from two selected exercises", () => {
    const props = baseProps();
    render(wrap(<WorkoutTemplatesSection {...props} />));
    fireEvent.click(screen.getByRole("button", { name: "Новий шаблон" }));
    fireEvent.click(screen.getByText("Жим лежачи"));
    fireEvent.click(screen.getByText("Присідання"));
    // Enter superset select mode.
    fireEvent.click(screen.getByText("Суперсет"));
    // Select both items.
    const checkboxes = screen.getAllByRole("checkbox");
    fireEvent.click(checkboxes[0]!);
    fireEvent.click(checkboxes[1]!);
    // Create the superset.
    fireEvent.click(screen.getByText(/Суперсет \(2\/3\)/));
    // Superset pills ("СС") appear on the grouped order-list items.
    expect(screen.getAllByText("СС").length).toBeGreaterThanOrEqual(1);
  });

  it("creates and removes a circuit group from selected exercises", () => {
    const props = baseProps();
    render(wrap(<WorkoutTemplatesSection {...props} />));
    fireEvent.click(screen.getByRole("button", { name: "Новий шаблон" }));
    fireEvent.click(screen.getByText("Жим лежачи"));
    fireEvent.click(screen.getByText("Присідання"));
    fireEvent.click(screen.getByText("Суперсет"));
    const checkboxes = screen.getAllByRole("checkbox");
    fireEvent.click(checkboxes[0]!);
    fireEvent.click(checkboxes[1]!);

    fireEvent.click(screen.getByText(/Коло \(2\/3\)/));
    expect(screen.getAllByText("Коло").length).toBeGreaterThanOrEqual(1);

    fireEvent.click(
      screen.getAllByRole("button", { name: "Розпустити групу" })[0]!,
    );
    expect(screen.queryByText("Коло")).not.toBeInTheDocument();
  });

  it.each([
    { grouped: ["bench", "squat", "row"], remaining: ["squat", "row"] },
    { grouped: ["bench", "squat"], remaining: [] },
  ])(
    "moves one exercise to a new group with $remaining left in the original circuit",
    ({ grouped, remaining }) => {
      const circuit = {
        id: "circuit",
        type: "circuit",
        exerciseIds: grouped,
        restSec: 90,
      };
      const props = baseProps([
        {
          id: "t1",
          name: "Змішане тренування",
          exerciseIds: ["bench", "squat", "row", "plank"],
          groups: [circuit],
        },
      ]);
      const exercises = [...EXERCISES, PLANK];
      render(
        wrap(<WorkoutTemplatesSection {...props} exercises={exercises} />),
      );

      fireEvent.click(
        screen.getByRole("button", { name: /^Змішане тренування/ }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Змінити" }));
      fireEvent.click(screen.getByRole("button", { name: "Суперсет" }));
      fireEvent.click(screen.getByRole("checkbox", { name: "Жим лежачи" }));
      fireEvent.click(screen.getByRole("checkbox", { name: "Планка" }));
      fireEvent.click(screen.getByRole("button", { name: "Суперсет (2/3)" }));
      fireEvent.click(screen.getByRole("button", { name: "Зберегти" }));

      expect(props.updateTemplate).toHaveBeenCalledWith("t1", {
        name: "Змішане тренування",
        exerciseIds: ["bench", "squat", "row", "plank"],
        groups: [
          ...(remaining.length ? [{ ...circuit, exerciseIds: remaining }] : []),
          {
            id: expect.any(String),
            type: "superset",
            restSec: 60,
            exerciseIds: ["bench", "plank"],
          },
        ],
      });
    },
  );

  it("limits a group to three exercises and clears the selection when grouping is cancelled", () => {
    const exercises = [...EXERCISES, PLANK];
    const props = baseProps();
    render(
      wrap(
        <WorkoutTemplatesSection
          {...props}
          exercises={exercises}
          search={() => exercises}
        />,
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: "Новий шаблон" }));
    for (const exercise of exercises) {
      fireEvent.click(screen.getByRole("button", { name: exercise.name.uk }));
    }
    fireEvent.click(screen.getByRole("button", { name: "Суперсет" }));

    const checkboxes = screen.getAllByRole("checkbox");
    for (const checkbox of checkboxes) fireEvent.click(checkbox);
    expect(
      screen.getByRole("button", { name: "Суперсет (4/3)" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "Коло (4/3)" })).toBeDisabled();

    fireEvent.click(checkboxes[0]!);
    expect(screen.getByRole("button", { name: "Коло (3/3)" })).toBeEnabled();
    fireEvent.click(
      screen.getByRole("button", { name: "Скасувати групування" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Суперсет" }));

    expect(screen.getAllByRole("checkbox", { checked: false })).toHaveLength(4);
    expect(screen.getByRole("button", { name: "Коло (0/3)" })).toBeDisabled();
  });

  it("cancels the editor", () => {
    const props = baseProps();
    render(wrap(<WorkoutTemplatesSection {...props} />));
    fireEvent.click(screen.getByRole("button", { name: "Новий шаблон" }));
    fireEvent.click(screen.getByText("Скасувати"));
    expect(
      screen.getByRole("button", { name: "Новий шаблон" }),
    ).toBeInTheDocument();
  });

  it("confirms deletion and fires the remove + undo restore", () => {
    const templates = [
      { id: "t1", name: "Bye", exerciseIds: ["bench"], groups: [] },
    ] as unknown as WorkoutTemplate[];
    const props = baseProps(templates);
    render(wrap(<WorkoutTemplatesSection {...props} />));
    fireEvent.click(screen.getByRole("button", { name: /^Bye/ }));
    const deleteBtn = screen.getByRole("button", {
      name: "Видалити шаблон Bye",
    });
    fireEvent.click(deleteBtn);
    // ConfirmDialog appears.
    fireEvent.click(screen.getByRole("button", { name: "Видалити" }));
    expect(props.removeTemplate).toHaveBeenCalledWith("t1");
  });

  it("cancels template deletion without removing it", () => {
    const templates = [
      { id: "t1", name: "Keep", exerciseIds: ["bench"], groups: [] },
    ] as unknown as WorkoutTemplate[];
    const props = baseProps(templates);
    render(wrap(<WorkoutTemplatesSection {...props} />));

    fireEvent.click(screen.getByRole("button", { name: /^Keep/ }));
    fireEvent.click(
      screen.getByRole("button", { name: "Видалити шаблон Keep" }),
    );
    fireEvent.click(screen.getByText("Скасувати"));

    expect(props.removeTemplate).not.toHaveBeenCalled();
  });

  describe("план з останнього виконання (F5)", () => {
    const tpl = [
      {
        id: "t1",
        name: "Push Day",
        exerciseIds: ["bench", "squat"],
        groups: [],
      },
    ] as unknown as WorkoutTemplate[];

    const history = [
      {
        id: "w1",
        startedAt: "2026-11-01T10:00:00.000Z",
        endedAt: "2026-11-01T11:00:00.000Z",
        items: [
          {
            id: "i1",
            exerciseId: "bench",
            nameUk: "Жим лежачи",
            type: "strength",
            sets: [
              { weightKg: 40, reps: 10, setType: "warmup" },
              { weightKg: 80, reps: 8 },
              { weightKg: 80, reps: 8 },
              { weightKg: 80, reps: 8 },
            ],
          },
        ],
        groups: [],
        warmup: null,
        cooldown: null,
        note: "",
      },
    ] as unknown as Workout[];

    it("показує план праворуч від вправи й підпис, звідки він", () => {
      render(
        wrap(
          <WorkoutTemplatesSection {...baseProps(tpl)} workouts={history} />,
        ),
      );
      expect(screen.queryByRole("list", { name: "Вправи шаблону" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: /^Push Day/ }));
      const list = screen.getByRole("list", { name: "Вправи шаблону" });
      expect(list).toHaveTextContent("Жим лежачи");
      expect(list).toHaveTextContent("3 × 8 · 80 кг");
      // Вправа без історії лишається без плану.
      expect(list).toHaveTextContent("Присідання");
      expect(screen.getByText("План з останнього виконання")).toBeVisible();
    });

    it("шаблон без історії: підпису про план немає", () => {
      render(
        wrap(<WorkoutTemplatesSection {...baseProps(tpl)} workouts={[]} />),
      );
      fireEvent.click(screen.getByRole("button", { name: /^Push Day/ }));
      expect(screen.queryByText("План з останнього виконання")).toBeNull();
      expect(screen.getByText("Push Day")).toBeInTheDocument();
    });

    it("вправа на час: «3 × 45 с»", () => {
      const timed = [
        { id: "t2", name: "Core", exerciseIds: ["plank"], groups: [] },
      ] as unknown as WorkoutTemplate[];
      const w = [
        {
          id: "w2",
          startedAt: "2026-11-01T10:00:00.000Z",
          endedAt: "2026-11-01T10:30:00.000Z",
          items: [
            {
              id: "i2",
              exerciseId: "plank",
              type: "time",
              measure: "time",
              sets: [45, 45, 45].map((durationSec) => ({
                weightKg: 0,
                reps: 0,
                durationSec,
              })),
            },
          ],
        },
      ] as unknown as Workout[];
      const named = [
        ...EXERCISES,
        { id: "plank", name: { uk: "Планка" } },
      ] as unknown as FizrukData.RawExerciseDef[];
      render(
        wrap(
          <WorkoutTemplatesSection
            {...baseProps(timed)}
            exercises={named}
            workouts={w}
          />,
        ),
      );
      fireEvent.click(screen.getByRole("button", { name: /^Core/ }));
      expect(
        screen.getByRole("list", { name: "Вправи шаблону" }),
      ).toHaveTextContent("Планка3 × 45 с");
    });
  });
});
