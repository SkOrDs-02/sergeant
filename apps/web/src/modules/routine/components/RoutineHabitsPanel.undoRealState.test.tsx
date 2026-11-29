/** @vitest-environment jsdom */
/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Видалення звички: тост «Повернути» зʼявляється й тоді, коли під час діалогу
 * прийшов `ROUTINE_EVENT` (pull, чужа відмітка, реплей). Тест на справжньому
 * `useState`, а не на моку `setRoutine`: знімок брався всередині updater-а, і
 * React міг відкласти його, лишивши `null` на момент читання (ревʼю
 * 2026-11-29, P7).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { defaultRoutineState } from "@sergeant/routine-domain";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@shared/hooks/useToast", () => ({ useToast: () => toast }));
const showUndoToast = vi.hoisted(() => vi.fn());
vi.mock("@shared/lib/ui/undoToast", () => ({ showUndoToast }));

type DeleteCb = (p: { id: string; name: string; archived?: boolean }) => void;
const childCbs = vi.hoisted(() => ({
  activeDelete: undefined as DeleteCb | undefined,
}));
vi.mock("./habits/ActiveHabitsSection", () => ({
  ActiveHabitsSection: (props: { onRequestDelete: DeleteCb }) => {
    childCbs.activeDelete = props.onRequestDelete;
    return <div />;
  },
}));
vi.mock("./habits/ArchivedHabitsSection", () => ({
  ArchivedHabitsSection: () => <div />,
}));
vi.mock("./HabitDetailSheet", () => ({ HabitDetailSheet: () => <div /> }));
vi.mock("./HabitQuickCreateDialog", () => ({
  HabitQuickCreateDialog: () => <div />,
}));

import { RoutineHabitsPanel } from "./RoutineHabitsPanel";
import {
  ROUTINE_EVENT,
  createHabit,
  loadRoutineState,
} from "../lib/routineStorage";
import {
  clearSqliteCompletionsCache,
  clearSqliteRoutineStateCache,
} from "../lib/sqliteReader";

// Власник стану, як у `useRoutineAppState`: справжній useState + ROUTINE_EVENT.
function Owner() {
  const [routine, setRoutine] = React.useState(() => loadRoutineState());
  React.useEffect(() => {
    const sync = () => setRoutine(loadRoutineState());
    window.addEventListener(ROUTINE_EVENT, sync);
    return () => window.removeEventListener(ROUTINE_EVENT, sync);
  }, []);
  return <RoutineHabitsPanel routine={routine} setRoutine={setRoutine} />;
}

describe("undo-тост видалення звички на справжньому useState", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    clearSqliteCompletionsCache();
    clearSqliteRoutineStateCache();
    createHabit(defaultRoutineState(), { name: "Читання", id: "h2" });
  });
  afterEach(() => cleanup());

  function confirm() {
    const dialog = screen.getByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Видалити" }));
  }

  it("базовий шлях: діалог, підтвердження, тост із «Повернути»", () => {
    render(<Owner />);
    act(() => childCbs.activeDelete?.({ id: "h2", name: "Читання" }));
    confirm();
    expect(showUndoToast).toHaveBeenCalledTimes(1);
    expect(loadRoutineState().habits).toHaveLength(0);
  });

  it("ROUTINE_EVENT під час відкритого діалогу не губить тост «Повернути»", () => {
    render(<Owner />);
    act(() => childCbs.activeDelete?.({ id: "h2", name: "Читання" }));
    act(() => {
      window.dispatchEvent(new CustomEvent(ROUTINE_EVENT));
    });
    confirm();
    expect(showUndoToast).toHaveBeenCalledTimes(1);
    expect(loadRoutineState().habits).toHaveLength(0);

    // «Повернути» відновлює звичку з тим самим id.
    const { onUndo } = showUndoToast.mock.calls[0]![1] as {
      onUndo: () => void;
    };
    act(() => onUndo());
    expect(loadRoutineState().habits.map((h) => h.id)).toEqual(["h2"]);
  });
});
