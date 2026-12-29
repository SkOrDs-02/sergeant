// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import type { Workout } from "@sergeant/fizruk-domain";
import type { RawExerciseDef } from "@sergeant/fizruk-domain/data";
import { ToastProvider, useToast } from "@shared/hooks/useToast";
import { SaveWorkoutAsTemplate } from "./SaveWorkoutAsTemplate";

const exercises = [{ id: "a" }, { id: "b" }] as RawExerciseDef[];
const workout = (ids: string[]) =>
  ({
    id: "w1",
    startedAt: "2026-12-20T10:00:00Z",
    endedAt: "2026-12-20T11:00:00Z",
    items: ids.map((id) => ({
      id: `i-${id}`,
      exerciseId: id,
      nameUk: `Вправа ${id}`,
      type: "strength",
      sets: [{ weightKg: 10, reps: 5 }],
    })),
    groups: [],
  }) as unknown as Workout;

function Toasts() {
  return (
    <>
      {useToast().toasts.map((t) => (
        <div key={t.id} role="status">
          {t.msg}
          <button onClick={t.action?.onClick}>{t.action?.label}</button>
        </div>
      ))}
    </>
  );
}

const addTemplate = vi.fn((name: string, exerciseIds: string[]) => ({
  id: "t",
  name,
  exerciseIds,
  groups: [],
}));
const onOpenTemplates = vi.fn();
const show = (ids: string[], templates: never[] = []) =>
  render(
    <ToastProvider>
      <SaveWorkoutAsTemplate
        workout={workout(ids)}
        exercises={exercises}
        templates={templates}
        addTemplate={addTemplate}
        onOpenTemplates={onOpenTemplates}
      />
      <Toasts />
    </ToastProvider>,
  );
const open = () => {
  fireEvent.click(screen.getByRole("button", { name: "Зберегти як шаблон" }));
  return within(screen.getByRole("dialog"));
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("SaveWorkoutAsTemplate", () => {
  it("зберігає під своєю назвою і веде в шаблони", () => {
    show(["a", "b"]);
    const sheet = open();
    const input = sheet.getByLabelText("Назва шаблону");
    expect(input).toHaveValue("Вправа a та ще 1");
    fireEvent.change(input, { target: { value: " Груди " } });
    fireEvent.click(sheet.getByRole("button", { name: "Зберегти" }));
    expect(addTemplate).toHaveBeenCalledWith("Груди", ["a", "b"], {
      groups: [],
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      "Шаблон «Груди» збережено",
    );
    fireEvent.click(screen.getByRole("button", { name: "Відкрити" }));
    expect(onOpenTemplates).toHaveBeenCalled();
  });

  it("порожня назва бере назву тренування", () => {
    show(["a"]);
    const sheet = open();
    fireEvent.change(sheet.getByLabelText("Назва шаблону"), {
      target: { value: "  " },
    });
    fireEvent.click(sheet.getByRole("button", { name: "Зберегти" }));
    expect(addTemplate.mock.calls[0]![0]).toBe("Вправа a");
  });

  it("каже про наявний такий самий шаблон і вправи поза каталогом", () => {
    show(["a", "gone"], [
      { id: "t0", name: "Понеділок", exerciseIds: ["a"], groups: [] },
    ] as never[]);
    const sheet = open();
    expect(sheet.getByText(/уже є в шаблоні «Понеділок»/)).toBeInTheDocument();
    expect(sheet.getByText(/Вправа gone/)).toBeInTheDocument();
  });

  it("без вправ каталогу кнопки немає", () => {
    show(["activity:run"]);
    expect(
      screen.queryByRole("button", { name: "Зберегти як шаблон" }),
    ).not.toBeInTheDocument();
  });
});
