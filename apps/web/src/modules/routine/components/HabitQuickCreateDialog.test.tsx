/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { useEffect, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import {
  render,
  screen,
  fireEvent,
  cleanup,
  waitFor,
  within,
  act,
} from "@testing-library/react";
import { defaultRoutineState } from "@sergeant/routine-domain";
import { ToastProvider } from "@shared/hooks/useToast";
import { ToastContainer } from "@shared/components/ui/Toast";
import type { Habit, RoutineState } from "../lib/types";
import { HabitQuickCreateDialog } from "./HabitQuickCreateDialog";
import { loadRoutineState } from "../lib/routineStorage";
import {
  __setRoutineSqliteStateCacheForTests,
  clearSqliteRoutineStateCache,
} from "../lib/sqliteReader";

// Silence routineStorage persistence (localStorage write-through).
vi.mock("@shared/lib/storage/storage", async () => {
  const actual = await vi.importActual<
    typeof import("@shared/lib/storage/storage")
  >("@shared/lib/storage/storage");
  return {
    ...actual,
    safeWriteLS: () => true,
    safeReadLS: () => null,
    safeReadStringLS: () => null,
  };
});

vi.mock("@shared/lib/adapters/haptic", () => ({
  hapticSuccess: vi.fn(),
  hapticTap: vi.fn(),
}));

interface HarnessProps {
  initial?: RoutineState;
  editingId?: string | null;
  onClose?: () => void;
}

function Harness({
  initial = defaultRoutineState(),
  editingId = null,
  onClose = vi.fn(),
}: HarnessProps) {
  const [routine, setRoutine] = useState(initial);
  return (
    <ToastProvider>
      <HabitQuickCreateDialog
        open
        routine={routine}
        setRoutine={setRoutine}
        onClose={onClose}
        editingId={editingId}
      />
      <ToastContainer />
    </ToastProvider>
  );
}

function makeHabit(id: string, name: string): Habit {
  return {
    id,
    name,
    emoji: "💧",
    tagIds: [],
    categoryId: null,
    recurrence: "daily",
    startDate: "2026-01-01",
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    archived: false,
  } as unknown as Habit;
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  clearSqliteRoutineStateCache();
  vi.clearAllMocks();
});

describe("HabitQuickCreateDialog", () => {
  it("renders nothing when closed", () => {
    const { container } = render(
      <ToastProvider>
        <HabitQuickCreateDialog
          open={false}
          routine={defaultRoutineState()}
          setRoutine={vi.fn()}
          onClose={vi.fn()}
        />
      </ToastProvider>,
    );
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });

  it("renders the create title and dialog chrome when open", () => {
    render(<Harness />);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("Нова звичка")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Додати звичку" }),
    ).toBeInTheDocument();
  });

  it("renders the edit title and seeds the form from the habit in edit mode", () => {
    const initial: RoutineState = {
      ...defaultRoutineState(),
      habits: [makeHabit("h1", "Пити воду")],
    };
    render(<Harness initial={initial} editingId="h1" />);
    expect(screen.getByText("Редагувати звичку")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Зберегти зміни" }),
    ).toBeInTheDocument();
    // The name field is pre-filled with the habit name.
    expect(screen.getByDisplayValue("Пити воду")).toBeInTheDocument();
  });

  /**
   * Регресія: `prevOpenKey` не скидався на закритті, тож повторне
   * відкриття для ТІЄЇ САМОЇ звички з тим самим `focusTick`
   * (`HabitDetailSheet` його взагалі не передає) не переcіювало
   * чернетку — форма показувала старий драфт, а не поточні поля звички.
   */
  it("перевідкриття для тієї самої звички перечитує її поточні поля", () => {
    const habit = makeHabit("h1", "Пити воду");
    const initial: RoutineState = {
      ...defaultRoutineState(),
      habits: [habit],
    };

    function ReopenHarness({
      routine,
      open,
    }: {
      routine: RoutineState;
      open: boolean;
    }) {
      return (
        <ToastProvider>
          <HabitQuickCreateDialog
            open={open}
            routine={routine}
            setRoutine={vi.fn()}
            onClose={vi.fn()}
            editingId="h1"
          />
        </ToastProvider>
      );
    }

    const { rerender } = render(<ReopenHarness routine={initial} open />);
    expect(screen.getByDisplayValue("Пити воду")).toBeInTheDocument();

    // Людина щось набрала і закрила аркуш, не зберігаючи.
    fireEvent.change(screen.getByDisplayValue("Пити воду"), {
      target: { value: "Чернетка, яку не зберегли" },
    });
    rerender(<ReopenHarness routine={initial} open={false} />);

    // Тим часом звичка змінилась деінде — дату переставили на завтра.
    const updated: RoutineState = {
      ...defaultRoutineState(),
      habits: [{ ...habit, startDate: "2026-08-25" }],
    };
    rerender(<ReopenHarness routine={updated} open />);

    expect(screen.queryByDisplayValue("Чернетка, яку не зберегли")).toBeNull();
    expect(screen.getByDisplayValue("Пити воду")).toBeInTheDocument();
    expect(screen.getByDisplayValue("2026-08-25")).toBeInTheDocument();
  });

  it("blocks save with an empty name and surfaces a name error", async () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Додати звичку" }));
    await waitFor(() => {
      expect(screen.getByText("Додай назву звички.")).toBeInTheDocument();
    });
  });

  it("creates a habit on save and closes the dialog", async () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    const nameInput = screen.getByLabelText("Назва звички");
    fireEvent.change(nameInput, { target: { value: "Медитація" } });
    fireEvent.click(screen.getByRole("button", { name: "Додати звичку" }));
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByText("Звичку створено.")).toBeInTheDocument();
  });

  it("«Щомісяця» з невалідним числом блокує збереження і не зберігає старе мовчки", async () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    fireEvent.change(screen.getByLabelText("Назва звички"), {
      target: { value: "Звіт" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Інший розклад" }));
    fireEvent.click(screen.getByRole("radio", { name: "Щомісяця" }));
    fireEvent.change(screen.getByLabelText("Число місяця"), {
      target: { value: "0" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Додати звичку" }));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText("Вкажи число від 1 до 31.")).toBeInTheDocument();
  });

  it("правило endDate < startDate береться з доменної валідації", async () => {
    render(<Harness />);
    fireEvent.change(screen.getByLabelText("Назва звички"), {
      target: { value: "Тест" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Більше опцій/ }));
    fireEvent.change(screen.getByLabelText(/Початок/), {
      target: { value: "2026-05-10" },
    });
    fireEvent.change(screen.getByLabelText(/Кінець/), {
      target: { value: "2026-05-01" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Додати звичку" }));
    await waitFor(() => {
      expect(
        screen.getByText("Кінець не може бути раніше за початок."),
      ).toBeInTheDocument();
    });
  });

  it("close button (✕) calls onClose", () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /закрити/i }));
    expect(onClose).toHaveBeenCalled();
  });

  it("backdrop click calls onClose", () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    const dialog = screen.getByRole("dialog");
    const backdrop = screen
      .getAllByRole("button", { name: /закрити/i })
      .find((button) => !dialog.contains(button));
    expect(backdrop).toBeDefined();
    fireEvent.click(backdrop!);
    expect(onClose).toHaveBeenCalled();
  });

  it("edit mode shows a cancel button alongside save", () => {
    const initial: RoutineState = {
      ...defaultRoutineState(),
      habits: [makeHabit("h1", "Пити воду")],
    };
    const onClose = vi.fn();
    render(<Harness initial={initial} editingId="h1" onClose={onClose} />);
    const cancel = screen.getByRole("button", { name: "Скасувати" });
    fireEvent.click(cancel);
    expect(onClose).toHaveBeenCalled();
  });
});

/**
 * Регресія data-61: форма редагування засівається на відкритті й не бачить
 * змін під собою. Повний патч на сабміті відкочував правки з іншого пристрою,
 * що приїхали pull-ом, поки аркуш був відкритий.
 */
describe("HabitQuickCreateDialog — застаріла форма (data-61)", () => {
  it("зберігає лише змінені поля і не затирає свіжі правки з іншого пристрою", async () => {
    const habit = {
      ...makeHabit("h1", "Пошта"),
      reminderTimes: [],
      endDate: null,
    } as unknown as Habit;
    const initial: RoutineState = {
      ...defaultRoutineState(),
      habits: [habit],
    };
    const states: RoutineState[] = [];
    const setters: Array<Dispatch<SetStateAction<RoutineState>>> = [];

    // Зберігання читає живе сховище (кеш), а не пропс: засіваємо його.
    __setRoutineSqliteStateCacheForTests({ habits: initial.habits });

    function StaleHarness() {
      const [routine, setRoutine] = useState(initial);
      useEffect(() => {
        setters.push(setRoutine);
      }, []);
      useEffect(() => {
        states.push(routine);
      }, [routine]);
      return (
        <ToastProvider>
          <HabitQuickCreateDialog
            open
            routine={routine}
            setRoutine={setRoutine}
            onClose={vi.fn()}
            editingId="h1"
          />
        </ToastProvider>
      );
    }

    render(<StaleHarness />);
    expect(screen.getByDisplayValue("Пошта")).toBeInTheDocument();

    // Pull приніс правки іншого пристрою: нагадування і дату кінця.
    __setRoutineSqliteStateCacheForTests({
      habits: initial.habits.map((h) =>
        h.id === "h1"
          ? { ...h, reminderTimes: ["08:00"], endDate: "2026-12-31" }
          : h,
      ),
    });
    act(() => {
      setters[0]!(loadRoutineState());
    });

    // Тут людина змінює лише назву і зберігає.
    fireEvent.change(screen.getByDisplayValue("Пошта"), {
      target: { value: "Пошта і листи" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Зберегти зміни" }));

    await waitFor(() => {
      expect(states.at(-1)?.habits[0]?.name).toBe("Пошта і листи");
    });
    const saved = states.at(-1)!.habits[0]!;
    expect(saved.reminderTimes).toEqual(["08:00"]);
    expect(saved.endDate).toBe("2026-12-31");
  });

  it("перевірка «вже видалено» йде за кешем сховища, а не за React-станом", async () => {
    const onClose = vi.fn();
    const h1 = makeHabit("h1", "Пошта");
    // Кеш сховища уже без звички, а React-стан ще тримає її (запізнілий рендер).
    __setRoutineSqliteStateCacheForTests({ habits: [] });
    render(
      <Harness
        initial={{ ...defaultRoutineState(), habits: [h1] }}
        editingId="h1"
        onClose={onClose}
      />,
    );
    fireEvent.change(screen.getByDisplayValue("Пошта"), {
      target: { value: "Пошта 2" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Зберегти зміни" }));
    expect(
      await screen.findByText("Цю звичку вже видалено, зміни не збережено."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Звичку оновлено.")).toBeNull();
    expect(onClose).toHaveBeenCalled();
  });

  it("не каже «оновлено», якщо звичку тим часом видалено", async () => {
    const onClose = vi.fn();
    __setRoutineSqliteStateCacheForTests({
      habits: [makeHabit("h1", "Пошта")],
    });
    function DeletedHarness() {
      const [routine, setRoutine] = useState<RoutineState>({
        ...defaultRoutineState(),
        habits: [makeHabit("h1", "Пошта")],
      });
      return (
        <ToastProvider>
          <button
            type="button"
            onClick={() => {
              // Видалення доходить у кеш сховища (pull), а потім у React-стан.
              __setRoutineSqliteStateCacheForTests({ habits: [] });
              setRoutine((s) => ({ ...s, habits: [] }));
            }}
          >
            видалити з іншого пристрою
          </button>
          <HabitQuickCreateDialog
            open
            routine={routine}
            setRoutine={setRoutine}
            onClose={onClose}
            editingId="h1"
          />
          <ToastContainer />
        </ToastProvider>
      );
    }
    render(<DeletedHarness />);
    fireEvent.click(
      screen.getByRole("button", {
        name: "видалити з іншого пристрою",
        hidden: true,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Зберегти зміни" }));

    expect(
      await screen.findByText("Цю звичку вже видалено, зміни не збережено."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Звичку оновлено.")).toBeNull();
    expect(onClose).toHaveBeenCalled();
  });
});
