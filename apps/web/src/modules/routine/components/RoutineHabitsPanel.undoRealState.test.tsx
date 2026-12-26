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

const toast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
}));
vi.mock("@shared/hooks/useToast", () => ({ useToast: () => toast }));
const showUndoToast = vi.hoisted(() => vi.fn());
vi.mock("@shared/lib/ui/undoToast", () => ({ showUndoToast }));

type DeleteCb = (p: { id: string; name: string; archived?: boolean }) => void;
const childCbs = vi.hoisted(() => ({
  archivedDelete: undefined as DeleteCb | undefined,
}));
vi.mock("./habits/ArchivedHabitsSection", () => ({
  ArchivedHabitsSection: (props: { onRequestDelete: DeleteCb }) => {
    childCbs.archivedDelete = props.onRequestDelete;
    return <div />;
  },
}));
vi.mock("./HabitDetailSheet", () => ({ HabitDetailSheet: () => <div /> }));
vi.mock("./HabitQuickCreateDialog", () => ({
  HabitQuickCreateDialog: () => <div />,
}));

import { RoutineHabitsPanel } from "./RoutineHabitsPanel";
import {
  ROUTINE_EVENT,
  createHabit,
  setHabitArchived,
  updateHabit,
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
    const initial = createHabit(defaultRoutineState(), {
      name: "Читання",
      id: "h2",
    });
    setHabitArchived(initial, "h2", true);
  });
  afterEach(() => cleanup());

  it.each([
    { archived: false, name: "Читання" },
    { archived: true, name: "Нова назва" },
    { archived: false, name: "Нова назва" },
  ])(
    "береже змінену в іншій вкладці звичку $name, archived=$archived",
    (patch) => {
      render(<Owner />);
      act(() =>
        childCbs.archivedDelete?.({
          id: "h2",
          name: "Читання",
          archived: true,
        }),
      );
      act(() => {
        updateHabit(loadRoutineState(), "h2", patch);
      });
      confirm();
      expect(loadRoutineState().habits).toMatchObject([{ id: "h2", ...patch }]);
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(showUndoToast).not.toHaveBeenCalled();
      expect(toast.warning).toHaveBeenCalledOnce();
    },
  );

  function confirm() {
    const dialog = screen.getByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Видалити" }));
  }

  it("базовий шлях: діалог, підтвердження, тост із «Повернути»", () => {
    render(<Owner />);
    act(() =>
      childCbs.archivedDelete?.({ id: "h2", name: "Читання", archived: true }),
    );
    confirm();
    expect(showUndoToast).toHaveBeenCalledTimes(1);
    expect(loadRoutineState().habits).toHaveLength(0);
  });

  it("ROUTINE_EVENT під час відкритого діалогу не губить тост «Повернути»", () => {
    render(<Owner />);
    act(() =>
      childCbs.archivedDelete?.({ id: "h2", name: "Читання", archived: true }),
    );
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
