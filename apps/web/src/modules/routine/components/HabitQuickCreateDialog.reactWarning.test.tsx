/** @vitest-environment jsdom */
/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Регресія React-попередження «Cannot update a component (X) while rendering a
 * different component (Y)» при створенні звички в перші секунди після
 * завантаження (ревʼю 2026-11-29, раунд 2, проба R4). Причина була в
 * updater-і `setRoutine((s) => createHabit(s, …))`: `createHabit` пише у
 * сховище й синхронно емітить `ROUTINE_EVENT`, тож `setState` слухача
 * викликався посеред рендеру. Тепер рахуємо поза updater-ом, у обробнику.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { useEffect, useState } from "react";
import {
  render,
  screen,
  fireEvent,
  cleanup,
  act,
} from "@testing-library/react";
import { ToastProvider } from "@shared/hooks/useToast";
import { ToastContainer } from "@shared/components/ui/Toast";
import { HabitQuickCreateDialog } from "./HabitQuickCreateDialog";
import { loadRoutineState, ROUTINE_EVENT } from "../lib/routineStorage";
import {
  __setRoutineSqliteStateCacheForTests,
  clearSqliteCompletionsCache,
  clearSqliteRoutineStateCache,
} from "../lib/sqliteReader";

vi.mock("@shared/lib/adapters/haptic", () => ({
  hapticSuccess: vi.fn(),
  hapticTap: vi.fn(),
}));

let bump: () => void = () => {};
function Outer({ children }: { children: React.ReactNode }) {
  const [, setN] = useState(0);
  useEffect(() => {
    bump = () => setN((n) => n + 1);
  }, []);
  return <>{children}</>;
}

/** Хост, що слухає `ROUTINE_EVENT` і ставить власний стан (як `RoutineApp`). */
function RoutineAppLike() {
  const [routine, setRoutine] = useState(() => loadRoutineState());
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const sync = () => setRoutine(loadRoutineState());
    window.addEventListener(ROUTINE_EVENT, sync);
    return () => window.removeEventListener(ROUTINE_EVENT, sync);
  }, []);
  return (
    <ToastProvider>
      <button onClick={() => setOpen(true)}>open</button>
      <HabitQuickCreateDialog
        open={open}
        routine={routine}
        setRoutine={setRoutine}
        onClose={() => setOpen(false)}
        editingId={null}
      />
      <ToastContainer />
    </ToastProvider>
  );
}

afterEach(() => {
  cleanup();
  clearSqliteRoutineStateCache();
  clearSqliteCompletionsCache();
});

function renderWarnings(opts: {
  parentRerenderBeforeSave?: boolean;
  warm?: boolean;
  asyncEmit?: boolean;
}): string[] {
  if (opts.warm) __setRoutineSqliteStateCacheForTests({});
  const errors: string[] = [];
  const spy = vi.spyOn(console, "error").mockImplementation((...args) => {
    errors.push(String(args[0]));
  });
  render(
    <Outer>
      <RoutineAppLike />
    </Outer>,
  );
  fireEvent.click(screen.getByText("open"));
  fireEvent.change(screen.getByLabelText("Назва звички"), {
    target: { value: "Вода" },
  });
  if (opts.parentRerenderBeforeSave) act(() => bump());
  // Поза act: оновлення від події лишається в черзі до самого збереження.
  if (opts.asyncEmit) window.dispatchEvent(new CustomEvent(ROUTINE_EVENT));
  fireEvent.click(screen.getByRole("button", { name: "Додати звичку" }));
  spy.mockRestore();
  return errors.filter((e) => e.includes("Cannot update a component"));
}

describe("HabitQuickCreateDialog: без побічних ефектів в updater-і setRoutine", () => {
  it("R4: холодний кеш, ROUTINE_EVENT приходить прямо перед збереженням", () => {
    expect(renderWarnings({ asyncEmit: true })).toEqual([]);
  });
  it("R1: холодний кеш, збереження одразу після відкриття", () => {
    expect(renderWarnings({})).toEqual([]);
  });
  it("R2: холодний кеш, батьківський рендер між відкриттям і збереженням", () => {
    expect(renderWarnings({ parentRerenderBeforeSave: true })).toEqual([]);
  });
  it("R3: теплий кеш", () => {
    expect(renderWarnings({ warm: true })).toEqual([]);
  });
});
