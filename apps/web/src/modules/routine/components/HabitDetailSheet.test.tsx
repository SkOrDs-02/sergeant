/** @vitest-environment jsdom */
/**
 * Render + interaction tests for HabitDetailSheet.
 *
 * The sheet derives all of its statistics from the pure-domain
 * `streaks` / `hubCalendarAggregate` helpers, so we let those run for
 * real and only stub the destructive `routineStorage` mutators (which
 * touch localStorage) plus the heavy `HabitQuickCreateDialog` editor.
 * "Today" is pinned with fake timers so the device-local (ADR-0078)
 * calendar / completion-% are deterministic.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  cleanup,
  within,
} from "@testing-library/react";
import { defaultRoutineState } from "@sergeant/routine-domain";
import { UNDO_TOAST_DEFAULT_LABEL } from "@sergeant/shared";
import { messages } from "@shared/i18n/uk";
import type { RoutineState } from "../lib/types";

const {
  loadRoutineStateMock,
  warningMock,
  deleteHabitMock,
  restoreHabitMock,
  snapshotHabitMock,
  showUndoToastMock,
} = vi.hoisted(() => ({
  loadRoutineStateMock: vi.fn(),
  warningMock: vi.fn(),
  deleteHabitMock: vi.fn(),
  restoreHabitMock: vi.fn(),
  snapshotHabitMock: vi.fn(),
  showUndoToastMock: vi.fn(),
}));

vi.mock("../lib/routineStorage", () => ({
  deleteHabit: deleteHabitMock,
  restoreHabit: restoreHabitMock,
  snapshotHabit: snapshotHabitMock,
  // Обробники беруть базу з живого сховища, а не з updater-а `setRoutine`.
  loadRoutineState: loadRoutineStateMock,
  setHabitArchived: (s: unknown) => s,
}));

vi.mock("@shared/lib/ui/undoToast", () => ({
  showUndoToast: showUndoToastMock,
}));

vi.mock("@shared/hooks/useToast", () => ({
  useToast: () => ({ error: vi.fn(), success: vi.fn(), warning: warningMock }),
}));

// Heavy edit dialog → lightweight marker that exposes its open state.
vi.mock("./HabitQuickCreateDialog", () => ({
  HabitQuickCreateDialog: ({
    open,
    editingId,
  }: {
    open: boolean;
    editingId?: string;
  }) =>
    open ? <div data-testid="edit-dialog" data-editing={editingId} /> : null,
}));

import { HabitDetailSheet } from "./HabitDetailSheet";

// 2026-06-16T09:00Z → device-local day 2026-06-16 (TZ=UTC in vitest.config.js).
const FIXED_NOW = new Date("2026-06-16T09:00:00Z");

function makeRoutine(over: Partial<RoutineState> = {}): RoutineState {
  return {
    ...defaultRoutineState(),
    tags: [{ id: "t1", name: "Ранок" }],
    categories: [{ id: "c1", name: "Здоровʼя" }],
    habits: [
      {
        id: "h1",
        name: "Випити воду",
        emoji: "💧",
        recurrence: "daily",
        tagIds: ["t1"],
        categoryId: "c1",
        timeOfDay: "08:00",
        startDate: "2026-01-01",
      },
    ],
    completions: { h1: ["2026-06-16", "2026-06-15", "2026-06-14"] },
    completionNotes: {},
    ...over,
  };
}

describe("HabitDetailSheet", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    loadRoutineStateMock.mockReturnValue(makeRoutine());
    deleteHabitMock.mockReset().mockImplementation((s: RoutineState) => s);
    restoreHabitMock.mockReset().mockImplementation((s: RoutineState) => s);
    snapshotHabitMock.mockReset().mockReturnValue({ habit: { id: "h1" } });
    showUndoToastMock.mockReset();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("не підтверджує архівування після видалення на іншому пристрої", () => {
    const onClose = vi.fn();
    const setRoutine = vi.fn();
    const props = { habitId: "h1", onClose, setRoutine };
    const { rerender } = render(
      <HabitDetailSheet {...props} routine={makeRoutine()} />,
    );
    const missing = makeRoutine({ habits: [] });
    loadRoutineStateMock.mockReturnValue(missing);
    rerender(<HabitDetailSheet {...props} routine={missing} />);
    fireEvent.click(screen.getByRole("button", { name: "В архів" }));
    expect(showUndoToastMock).not.toHaveBeenCalled();
    expect(setRoutine).not.toHaveBeenCalled();
    expect(warningMock).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("не видаляє звичку після перейменування в іншій вкладці під час підтвердження", () => {
    const props = { habitId: "h1", onClose: vi.fn(), setRoutine: vi.fn() };
    const { rerender } = render(
      <HabitDetailSheet {...props} routine={makeRoutine()} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Видалити" }));
    const changed = makeRoutine();
    changed.habits[0]!.name = "Нова назва";
    loadRoutineStateMock.mockReturnValue(changed);
    rerender(<HabitDetailSheet {...props} routine={changed} />);
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Видалити",
      }),
    );
    expect(deleteHabitMock).not.toHaveBeenCalled();
    expect(showUndoToastMock).not.toHaveBeenCalled();
    expect(warningMock).toHaveBeenCalledOnce();
  });

  it("returns null when the habit does not exist", () => {
    const { container } = render(
      <HabitDetailSheet
        habitId="missing"
        routine={makeRoutine()}
        onClose={vi.fn()}
      />,
    );
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });

  it("гнучку звичку міряє тижнями, а не днями", () => {
    // 2026-06-16 — вівторок. Ціль 3/тиждень: у цьому тижні дві відмітки
    // (пн, вт), у попередньому три (пн, ср, пт) — один повний тиждень
    // поспіль плюс поточний, ще не закритий.
    //
    // Без правки сюди приїжджав `flexibleStreakBreakdown` — поденна серія
    // з бюджетом прощень, ІНША «гнучкість». Вона рахувала пропуском кожен
    // день, у який людина нічого й не мала робити.
    render(
      <HabitDetailSheet
        habitId="h1"
        routine={makeRoutine({
          habits: [
            {
              id: "h1",
              name: "Спорт",
              emoji: "check",
              recurrence: "flexible",
              startDate: "2026-01-01",
              weeklyTargetHistory: [{ from: "2026-01-01", target: 3 }],
            },
          ],
          completions: {
            h1: [
              "2026-06-15",
              "2026-06-16",
              "2026-06-08",
              "2026-06-10",
              "2026-06-12",
            ],
          },
        })}
        onClose={vi.fn()}
        setRoutine={vi.fn()}
      />,
    );
    expect(screen.getByText("тиждень поспіль")).toBeInTheDocument();
    expect(screen.getByText("Цього тижня 2 з 3")).toBeInTheDocument();
  });

  it("bridges a transient miss of the same habit id instead of unmounting (sync-race hardening)", () => {
    // Regression for the routine critical-flow flake (2026-08-04): a
    // mid-flight sync refresh can momentarily drop the just-opened habit
    // from `routine.habits` before its own write has landed. The sheet
    // must keep rendering the last-known habit (footer actions included)
    // rather than unmount, or a stable click target never settles.
    const { rerender } = render(
      <HabitDetailSheet
        habitId="h1"
        routine={makeRoutine()}
        onClose={vi.fn()}
        setRoutine={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("button", { name: /редагувати/i }),
    ).toBeInTheDocument();

    // Simulate the transient sync-refresh blip: `h1` momentarily absent.
    rerender(
      <HabitDetailSheet
        habitId="h1"
        routine={makeRoutine({ habits: [] })}
        onClose={vi.fn()}
        setRoutine={vi.fn()}
      />,
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /редагувати/i }),
    ).toBeInTheDocument();
  });

  it("renders the habit name, recurrence + time and the tag/category chips", () => {
    render(
      <HabitDetailSheet
        habitId="h1"
        routine={makeRoutine()}
        onClose={vi.fn()}
      />,
    );
    // Гліф тепер окремий <svg>, тож назва живе у власному <span>. Матчимо
    // лише листовий вузол — обгортка з іконкою має той самий textContent.
    expect(
      screen.getByText(
        (_t, el) =>
          el?.tagName === "SPAN" &&
          el.children.length === 0 &&
          el.textContent === "Випити воду",
      ),
    ).toBeInTheDocument();
    // Розклад, час, тег і категорія стоять одним рядком під назвою.
    expect(
      screen.getByText(/^Щодня з .* · 08:00 · Ранок · Здоровʼя$/),
    ).toBeInTheDocument();
  });

  it("shows streak, total and grace stock in the hero, calendar right below", () => {
    render(
      <HabitDetailSheet
        habitId="h1"
        routine={makeRoutine()}
        onClose={vi.fn()}
        setRoutine={vi.fn()}
      />,
    );
    const hero = screen.getByRole("region", { name: "Серія" });
    expect(hero.textContent).toContain("Усього 3 рази");
    expect(hero.textContent).toMatch(/заморо\S+ з 4/);
    expect(hero.nextElementSibling).toBe(
      screen.getByRole("region", { name: "Календар виконань" }),
    );
  });

  it("keeps pause and marks legend collapsed until asked", () => {
    render(
      <HabitDetailSheet
        habitId="h1"
        routine={makeRoutine()}
        onClose={vi.fn()}
        setRoutine={vi.fn()}
      />,
    );
    const legend = screen.getByRole("button", {
      name: "Що означають позначки",
    });
    expect(legend).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("Не зміг, із причиною")).not.toBeVisible();
    fireEvent.click(legend);
    expect(screen.getByText("Не зміг, із причиною")).toBeVisible();
    expect(screen.getByRole("button", { name: /^Пауза/ })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("navigates the calendar cursor across a month boundary", () => {
    render(
      <HabitDetailSheet
        habitId="h1"
        routine={makeRoutine()}
        onClose={vi.fn()}
      />,
    );
    // Starts on the current device-local month (ADR-0078; червень 2026).
    expect(screen.getByText(/червень 2026/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Наступний місяць" }));
    expect(screen.getByText(/липень 2026/i)).toBeInTheDocument();
    // back twice → May 2026
    fireEvent.click(screen.getByRole("button", { name: "Попередній місяць" }));
    fireEvent.click(screen.getByRole("button", { name: "Попередній місяць" }));
    expect(screen.getByText(/травень 2026/i)).toBeInTheDocument();
  });

  it("wraps the year backwards from January to December", () => {
    render(
      <HabitDetailSheet
        habitId="h1"
        routine={makeRoutine()}
        onClose={vi.fn()}
      />,
    );
    // червень(5) → back 6 times lands on грудень 2025
    for (let i = 0; i < 6; i++) {
      fireEvent.click(
        screen.getByRole("button", { name: "Попередній місяць" }),
      );
    }
    expect(screen.getByText(/грудень 2025/i)).toBeInTheDocument();
  });

  it("renders the recent-notes section only when notes exist", () => {
    const withNote = makeRoutine();
    // completionNoteKey(h1, 2026-06-16) — let the real impl build the key by
    // rendering once without notes and confirming absence first.
    render(
      <HabitDetailSheet habitId="h1" routine={withNote} onClose={vi.fn()} />,
    );
    expect(screen.queryByText("Останні нотатки")).not.toBeInTheDocument();
  });

  it("renders notes when completionNotes contains a matching key", async () => {
    const { completionNoteKey } = await import("@sergeant/routine-domain");
    const key = completionNoteKey("h1", "2026-06-16");
    const routine = makeRoutine({
      completionNotes: { [key]: "Пив повний стакан" },
    });
    render(
      <HabitDetailSheet habitId="h1" routine={routine} onClose={vi.fn()} />,
    );
    expect(screen.getByText("Останні нотатки")).toBeInTheDocument();
    expect(screen.getByText("Пив повний стакан")).toBeInTheDocument();
  });

  it("renders read-only (no footer actions) when setRoutine is omitted", () => {
    render(
      <HabitDetailSheet
        habitId="h1"
        routine={makeRoutine()}
        onClose={vi.fn()}
      />,
    );
    expect(
      screen.queryByRole("button", { name: /редагувати/i }),
    ).not.toBeInTheDocument();
  });

  it("opens the edit dialog from the footer when mutable", () => {
    render(
      <HabitDetailSheet
        habitId="h1"
        routine={makeRoutine()}
        onClose={vi.fn()}
        setRoutine={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /редагувати/i }));
    expect(screen.getByTestId("edit-dialog")).toHaveAttribute(
      "data-editing",
      "h1",
    );
  });

  it("carries the habit's declared skips into its month calendar", () => {
    render(
      <HabitDetailSheet
        habitId="h1"
        routine={makeRoutine({
          skips: {
            h1: {
              "2026-06-13": { reason: "travel", at: "2026-06-13T12:00:00Z" },
            },
          },
        })}
        onClose={vi.fn()}
      />,
    );
    const calendar = screen.getByRole("region", { name: "Календар виконань" });
    expect(
      within(calendar).getByTitle("2026-06-13: не зміг, У дорозі"),
    ).toBeInTheDocument();
    expect(
      within(calendar).queryByTitle("2026-06-13: заплановано"),
    ).not.toBeInTheDocument();
  });

  it("points to the archive action in details instead of the removed Settings path", () => {
    render(
      <HabitDetailSheet
        habitId="h1"
        routine={makeRoutine()}
        onClose={vi.fn()}
        setRoutine={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("button", {
        name: messages.routine.habitsTab.archiveAction,
      }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Видалити" }));

    const dialog = screen.getByRole("alertdialog");
    expect(dialog).toHaveTextContent(
      `«${messages.routine.habitsTab.archiveAction}» у деталях звички`,
    );
    expect(dialog).not.toHaveTextContent("через Налаштування");
    expect(dialog).toHaveTextContent(`кнопка «${UNDO_TOAST_DEFAULT_LABEL}»`);
  });

  it("deletes via confirm dialog, snapshots, shows undo toast and closes", () => {
    const onClose = vi.fn();
    const setRoutine = vi.fn(
      (value: RoutineState | ((s: RoutineState) => RoutineState)) => {
        // exercise the functional updater so snapshot/delete mocks fire
        if (typeof value === "function") value(makeRoutine());
      },
    );
    render(
      <HabitDetailSheet
        habitId="h1"
        routine={makeRoutine()}
        onClose={onClose}
        setRoutine={setRoutine}
      />,
    );
    // Footer "Видалити" opens the confirm dialog.
    fireEvent.click(screen.getByRole("button", { name: /^видалити$/i }));
    // ConfirmDialog (role=alertdialog) is now mounted — confirm inside it.
    const dialog = screen.getByRole("alertdialog");
    const confirm = within(dialog).getByRole("button", {
      name: /^видалити$/i,
    });
    fireEvent.click(confirm);
    expect(snapshotHabitMock).toHaveBeenCalledWith(expect.anything(), "h1");
    expect(deleteHabitMock).toHaveBeenCalledWith(expect.anything(), "h1");
    expect(showUndoToastMock).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows weekday labels for a weekly habit", () => {
    const routine = makeRoutine({
      habits: [
        {
          id: "h1",
          name: "Зал",
          recurrence: "weekly",
          weekdays: [0, 2, 4],
        },
      ],
      completions: { h1: [] },
    });
    render(
      <HabitDetailSheet habitId="h1" routine={routine} onClose={vi.fn()} />,
    );
    // WEEKDAY_LABELS[0/2/4] joined with ", "
    expect(screen.getByText(/Пн.*Ср.*Пт/)).toBeInTheDocument();
  });

  it("shows only the recurrence when the habit has neither start nor end date", () => {
    const routine = makeRoutine({
      habits: [{ id: "h1", name: "Тест", recurrence: "daily" }],
      completions: { h1: [] },
    });
    render(
      <HabitDetailSheet habitId="h1" routine={routine} onClose={vi.fn()} />,
    );
    expect(screen.getByText("Щодня")).toBeInTheDocument();
  });
});
