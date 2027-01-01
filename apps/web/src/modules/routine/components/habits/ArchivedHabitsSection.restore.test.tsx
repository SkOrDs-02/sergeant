/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { defaultRoutineState } from "@sergeant/routine-domain";
import { ToastContainer } from "@shared/components/ui/Toast";
import { ToastProvider } from "@shared/hooks/useToast";
import { RoutineHabitsPanel } from "../RoutineHabitsPanel";
import {
  createHabit,
  loadRoutineState,
  setHabitArchived,
} from "../../lib/routineStorage";
import {
  clearSqliteCompletionsCache,
  clearSqliteRoutineStateCache,
} from "../../lib/sqliteReader";

function Owner() {
  const [routine, setRoutine] = useState(() => loadRoutineState());
  return (
    <ToastProvider>
      <RoutineHabitsPanel routine={routine} setRoutine={setRoutine} />
      <ToastContainer />
    </ToastProvider>
  );
}

const button = (name: string) => screen.getByRole("button", { name });

describe("відновлення звички з Архіву", () => {
  beforeEach(() => {
    localStorage.clear();
    clearSqliteCompletionsCache();
    clearSqliteRoutineStateCache();
    let state = defaultRoutineState();
    for (const [id, name] of [
      ["a", "Вода"],
      ["b", "Сон"],
      ["c", "Книжка"],
    ] as const)
      state = createHabit(state, { id, name });
    state = setHabitArchived(state, "a", true);
    setHabitArchived(state, "b", true);
  });
  afterEach(cleanup);

  it("повертає на місце, тримає фокус і дає скасувати", () => {
    render(<Owner />);
    button("Відновити: Сон").focus();
    fireEvent.click(button("Відновити: Сон"));

    expect(loadRoutineState().habitOrder).toEqual(["a", "b", "c"]);
    expect(button("Відновити: Вода")).toHaveFocus();
    expect(screen.getByText("«Сон» відновлено")).toBeInTheDocument();

    fireEvent.click(button("Відновити: Вода"));
    expect(screen.getByRole("heading", { name: "3 звички" })).toHaveFocus();

    const undo = screen.getAllByRole("button", { name: /Повернути/ });
    fireEvent.click(undo[undo.length - 1]!);
    expect(button("Відновити: Вода")).toBeInTheDocument();
  });
});
