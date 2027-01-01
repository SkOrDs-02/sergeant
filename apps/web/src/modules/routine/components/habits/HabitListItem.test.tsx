// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import type { Habit } from "../../lib/types";
import { HabitListItem, type HabitListItemProps } from "./HabitListItem";

function makeHabit(): Habit {
  return {
    id: "h1",
    name: "Вода",
    emoji: "💧",
    tagIds: [],
    categoryId: null,
    recurrence: "daily",
    timeOfDay: "08:00",
    startDate: "2026-01-01",
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    archived: false,
  } as Habit;
}

function renderItem(over: Partial<HabitListItemProps> = {}) {
  const props: HabitListItemProps = {
    habit: makeHabit(),
    score: { value: "27 із 30 днів", period: "за 30 днів" },
    reordering: false,
    dragging: false,
    onDragStart: vi.fn(),
    onDragEnd: vi.fn(),
    onDragOver: vi.fn(),
    onDrop: vi.fn(),
    onMoveUp: vi.fn(),
    onMoveDown: vi.fn(),
    onOpen: vi.fn(),
    ...over,
  };
  render(<HabitListItem {...props} />);
  return props;
}

describe("HabitListItem", () => {
  afterEach(cleanup);

  it("гнучка звичка називає свою ціль, а не «N разів»", () => {
    renderItem({
      habit: {
        ...makeHabit(),
        recurrence: "flexible",
        weeklyTargetHistory: [{ from: "2026-01-01", target: 3 }],
      } as Habit,
    });
    expect(screen.getByText(/3 рази на тиждень/)).toBeInTheDocument();
    expect(screen.queryByText(/N разів/)).toBeNull();
  });

  it("показує розклад, відмітки за 30 днів і відкриває картку звички", () => {
    const { onOpen } = renderItem();
    const row = screen.getByRole("button", { name: /Вода/ });
    expect(row).toHaveTextContent("Щодня · 08:00 · за 30 днів");
    expect(row).toHaveTextContent("27 із 30 днів");
    fireEvent.click(row);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("не має в рядку інших дій", () => {
    renderItem();
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });

  it("у режимі порядку дає стрілки замість переходу", () => {
    const { onMoveUp, onMoveDown, onOpen } = renderItem({ reordering: true });
    expect(screen.queryByText(/за 30 днів/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Вище: Вода" }));
    fireEvent.click(screen.getByRole("button", { name: "Нижче: Вода" }));
    fireEvent.click(screen.getByText("Вода"));
    expect(onMoveUp).toHaveBeenCalledTimes(1);
    expect(onMoveDown).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
  });
});
