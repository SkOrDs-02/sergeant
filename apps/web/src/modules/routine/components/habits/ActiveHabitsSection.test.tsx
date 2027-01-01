/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { useState } from "react";
import {
  render,
  screen,
  fireEvent,
  cleanup,
  within,
  waitFor,
} from "@testing-library/react";
import { defaultRoutineState } from "@sergeant/routine-domain";
import type { Habit, RoutineState } from "../../lib/types";
import { ActiveHabitsSection, SEARCH_FROM_HABITS } from "./ActiveHabitsSection";
import {
  __setRoutineSqliteStateCacheForTests,
  clearSqliteRoutineStateCache,
} from "../../lib/sqliteReader";

// HabitListItem renders "<emoji> <name>" in one span, so the emoji prefix
// splits the name across text nodes — match on a substring.
const hasText = (needle: string) => (content: string) =>
  content.includes(needle);

// Silence routineStorage persistence (writes through localStorage on every
// mutation). The tests only care about the post-update state + callbacks.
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

function makeHabit(id: string, name: string, _order: number): Habit {
  return {
    id,
    name,
    emoji: "✓",
    tagIds: [],
    categoryId: null,
    recurrence: "daily",
    startDate: "2026-01-01",
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    archived: false,
  } as unknown as Habit & { _order: number };
}

function makeRoutine(habits: Habit[]): RoutineState {
  return {
    ...defaultRoutineState(),
    habits,
    habitOrder: habits.map((h) => h.id),
  };
}

/** Вода, Біг і вісім інших: рівно поріг пошуку. */
function manyHabits(): Habit[] {
  return [
    makeHabit("h1", "Вода", 0),
    makeHabit("h2", "Біг", 1),
    ...Array.from({ length: SEARCH_FROM_HABITS - 2 }, (_, i) =>
      makeHabit(`x${i}`, `Звичка ${i}`, i + 2),
    ),
  ];
}

interface HarnessProps {
  initial: RoutineState;
  onOpenDetails?: (id: string) => void;
  onCreateHabit?: () => void;
}

function Harness({
  initial,
  onOpenDetails = vi.fn(),
  onCreateHabit = vi.fn(),
}: HarnessProps) {
  // Обробники читають живе сховище (кеш), а не пропс: засіваємо його.
  const [routine, setRoutine] = useState(() => {
    __setRoutineSqliteStateCacheForTests(
      initial as Parameters<typeof __setRoutineSqliteStateCacheForTests>[0],
    );
    return initial;
  });
  return (
    <ActiveHabitsSection
      routine={routine}
      setRoutine={setRoutine}
      onOpenDetails={onOpenDetails}
      onCreateHabit={onCreateHabit}
    />
  );
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  clearSqliteRoutineStateCache();
  vi.clearAllMocks();
});

describe("ActiveHabitsSection", () => {
  it("renders the section heading without a search below the threshold", () => {
    render(<Harness initial={makeRoutine([makeHabit("h1", "Вода", 0)])} />);
    expect(
      screen.getByRole("heading", { name: "1 звичка" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByLabelText("Пошук звичок у списку"),
    ).not.toBeInTheDocument();
  });

  it("shows the search from SEARCH_FROM_HABITS habits", () => {
    render(<Harness initial={makeRoutine(manyHabits())} />);
    expect(screen.getByLabelText("Пошук звичок у списку")).toBeInTheDocument();
  });

  it("пояснює, де шукати звички, коли всі в архіві", () => {
    render(
      <Harness
        initial={makeRoutine([
          { ...makeHabit("h1", "Вода", 0), archived: true },
        ])}
      />,
    );
    expect(screen.getByText("Усі звички в архіві")).toBeVisible();
    expect(screen.getByText(/Відновити/)).toBeVisible();
  });

  it("renders an empty state when there are no active habits", () => {
    render(<Harness initial={defaultRoutineState()} />);
    expect(screen.getByText("Звичок ще немає")).toBeInTheDocument();
    expect(
      screen.getByText("Серія починається з першої відмітки."),
    ).toBeVisible();
    expect(
      screen.queryByLabelText("Пошук звичок у списку"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/перетягни картку або скористайся стрілками/i),
    ).not.toBeInTheDocument();
  });

  it("opens habit creation from the empty state", () => {
    const onCreateHabit = vi.fn();
    render(
      <Harness initial={defaultRoutineState()} onCreateHabit={onCreateHabit} />,
    );
    const cta = screen.getByRole("button", { name: "Нова звичка" });
    fireEvent.click(cta);
    expect(onCreateHabit).toHaveBeenCalledTimes(1);
  });

  it("створення доступне біля заповненого списку навіть за порожнього результату пошуку", () => {
    const onCreateHabit = vi.fn();
    render(
      <Harness
        initial={makeRoutine(manyHabits())}
        onCreateHabit={onCreateHabit}
      />,
    );
    const create = screen.getByRole("button", { name: "Нова звичка" });
    fireEvent.change(screen.getByLabelText("Пошук звичок у списку"), {
      target: { value: "немає такого збігу" },
    });
    expect(screen.getByRole("button", { name: "Нова звичка" })).toBe(create);
    fireEvent.click(create);
    expect(onCreateHabit).toHaveBeenCalledOnce();
  });
  it("lists active habits and filters them by the search query", () => {
    const routine = makeRoutine(manyHabits());
    render(<Harness initial={routine} />);
    expect(screen.getByText(hasText("Вода"))).toBeInTheDocument();
    expect(screen.getByText(hasText("Біг"))).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Пошук звичок у списку"), {
      target: { value: "вод" },
    });
    expect(screen.getByText(hasText("Вода"))).toBeInTheDocument();
    expect(screen.queryByText(hasText("Біг"))).not.toBeInTheDocument();
  });

  // Знахідка PR-R13: порожній РЕЗУЛЬТАТ ПОШУКУ — не те саме, що порожній
  // список. Тест вище пінує, що нерелевантні рядки зникають; він же був
  // зеленим і тоді, коли після них не лишалось нічого — ані пояснення, ані
  // виходу. Тому тут перевіряються обидві половини: і що стан зʼявився, і
  // що кнопка справді повертає список.
  it("shows a no-results state when the query matches nothing, and its CTA restores the list", () => {
    const routine = makeRoutine(manyHabits());
    render(<Harness initial={routine} />);

    fireEvent.change(screen.getByLabelText("Пошук звичок у списку"), {
      target: { value: "зззз" },
    });
    expect(screen.getByText("Нічого не знайшов")).toBeInTheDocument();
    expect(screen.getByText(/«зззз»/)).toBeInTheDocument();
    expect(screen.queryByText(hasText("Вода"))).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Скинути пошук" }));
    expect(screen.queryByText("Нічого не знайшов")).not.toBeInTheDocument();
    expect(screen.getByText(hasText("Вода"))).toBeInTheDocument();
    expect(screen.getByText(hasText("Біг"))).toBeInTheDocument();
  });

  // Порожній список і порожній пошук не мають накладатись: коли активних
  // звичок немає взагалі, працює `ModuleEmptyState` «Звичок ще немає», а не цей.
  it("keeps the no-habits empty state without exposing an irrelevant search", () => {
    render(<Harness initial={makeRoutine([])} />);
    expect(screen.getByText("Звичок ще немає")).toBeInTheDocument();
    expect(screen.queryByText("Нічого не знайшов")).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText("Пошук звичок у списку"),
    ).not.toBeInTheDocument();
  });

  it("відкриває картку звички з рядка", () => {
    const onOpenDetails = vi.fn();
    const routine = makeRoutine([makeHabit("h1", "Вода", 0)]);
    render(<Harness initial={routine} onOpenDetails={onOpenDetails} />);
    fireEvent.click(screen.getByRole("button", { name: /Вода/ }));
    expect(onOpenDetails).toHaveBeenCalledWith("h1");
  });

  it("рахує відмітки за 30 днів", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-03-10T12:00:00Z"));
    try {
      render(
        <Harness
          initial={{
            ...makeRoutine([makeHabit("h1", "Вода", 0)]),
            completions: { h1: ["2026-03-10", "2026-03-09", "2026-01-15"] },
          }}
        />,
      );
      expect(screen.getByText("2 із 30 днів")).toBeInTheDocument();
      expect(screen.getByText("Щодня · за 30 днів")).toBeVisible();
      expect(
        screen.queryByText(/Натисни, щоб змінити/),
      ).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("визначає період за початком звички, а не за кількістю днів у плані", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-03-10T12:00:00Z"));
    try {
      const initial = makeRoutine([
        {
          ...makeHabit("a", "Вода", 0),
          startDate: "2026-03-03",
          countTarget: 8,
        },
        { ...makeHabit("b", "Біг", 1), startDate: "2026-03-10" },
        {
          ...makeHabit("c", "Книга", 2),
          startDate: "2026-02-09",
          pauseIntervals: [{ from: "2026-02-09", to: "2026-03-01" }],
        },
        {
          ...makeHabit("d", "Справа", 3),
          recurrence: "once",
          startDate: "2026-03-10",
        },
        {
          ...makeHabit("e", "Плавання", 4),
          recurrence: "flexible",
          weeklyTargetHistory: [{ from: "2026-01-01", target: 2 }],
        },
        { ...makeHabit("f", "Відпочинок", 5), startDate: "2026-03-10" },
      ]);
      initial.skips = {
        c: { "2026-03-07": { reason: "rest", at: "2026-03-07T10:00:00Z" } },
        f: { "2026-03-10": { reason: "busy", at: "2026-03-10T10:00:00Z" } },
      };
      render(<Harness initial={initial} />);
      const row = (name: string) =>
        screen.getByRole("button", { name: new RegExp(name) });
      expect(row("Вода")).toHaveTextContent("Щодня · від початку");
      expect(row("Вода")).toHaveTextContent("0 із 8 днів");
      expect(row("Біг")).toHaveTextContent("0 із 1 дня");
      expect(row("Книга")).toHaveTextContent("Щодня · за 30 днів");
      expect(row("Книга")).toHaveTextContent("0 із 8 днів");
      expect(row("Плавання")).toHaveTextContent(
        "2 рази на тиждень · за 30 днів",
      );
      expect(row("Плавання")).toHaveTextContent("0%");
      expect(row("Справа")).not.toHaveTextContent(/із|за 30 днів|від початку/);
      expect(row("Відпочинок")).not.toHaveTextContent(
        /із|за 30 днів|від початку/,
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("не пропонує міняти порядок однієї звички", () => {
    render(<Harness initial={makeRoutine([makeHabit("h1", "Вода", 0)])} />);
    expect(
      screen.queryByRole("button", { name: "Змінити порядок" }),
    ).not.toBeInTheDocument();
  });

  const startReorder = () =>
    fireEvent.click(screen.getByRole("button", { name: "Змінити порядок" }));

  it("reorders habits with the move-up menu item", async () => {
    const routine = makeRoutine([
      makeHabit("h1", "Вода", 0),
      makeHabit("h2", "Біг", 1),
    ]);
    render(<Harness initial={routine} />);
    const items = () => screen.getAllByRole("listitem");
    expect(within(items()[0]!).getByText(hasText("Вода"))).toBeInTheDocument();

    startReorder();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Вище: Біг",
      }),
    );

    await waitFor(() => {
      expect(
        within(screen.getAllByRole("listitem")[0]!).getByText(hasText("Біг")),
      ).toBeInTheDocument();
    });
  });

  it("reorders habits with the move-down menu item", async () => {
    const routine = makeRoutine([
      makeHabit("h1", "Вода", 0),
      makeHabit("h2", "Біг", 1),
    ]);
    render(<Harness initial={routine} />);
    startReorder();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Нижче: Вода",
      }),
    );
    await waitFor(() => {
      expect(
        within(screen.getAllByRole("listitem")[0]!).getByText(hasText("Біг")),
      ).toBeInTheDocument();
    });
  });

  it("reorders habits via drag and drop", async () => {
    const routine = makeRoutine([
      makeHabit("h1", "Вода", 0),
      makeHabit("h2", "Біг", 1),
    ]);
    render(<Harness initial={routine} />);
    startReorder();
    const waterRow = screen
      .getByText(hasText("Вода"))
      .closest("li") as HTMLElement;
    const bigRow = screen
      .getByText(hasText("Біг"))
      .closest("li") as HTMLElement;

    // Minimal DataTransfer shim for the drag handlers.
    const data: Record<string, string> = {};
    const dataTransfer = {
      setData: (k: string, v: string) => {
        data[k] = v;
      },
      getData: (k: string) => data[k] ?? "",
      effectAllowed: "",
      dropEffect: "",
    };

    fireEvent.dragStart(waterRow, { dataTransfer });
    fireEvent.dragOver(bigRow, { dataTransfer });
    fireEvent.drop(bigRow, { dataTransfer });
    fireEvent.dragEnd(waterRow, { dataTransfer });

    await waitFor(() => {
      expect(
        within(screen.getAllByRole("listitem")[0]!).getByText(hasText("Біг")),
      ).toBeInTheDocument();
    });
  });
});
