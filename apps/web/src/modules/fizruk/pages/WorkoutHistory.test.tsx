// @vitest-environment jsdom
/**
 * Last validated: 2026-08-08
 * Status: Active
 *
 * `WorkoutHistory` — the dedicated `/fizruk/history` route page (03-A).
 * Verifies: the empty-state route to the canonical start surface, back
 * navigation, and row navigation into the route-owned single-workout view. The list itself
 * (badges, swipe-delete, virtualization) is covered by
 * `WorkoutHistoryList.test.tsx`.
 */
import type { ReactElement, ReactNode } from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { ToastProvider } from "@shared/hooks/useToast";
import type { Workout } from "@sergeant/fizruk-domain";

const mockWorkouts: Workout[] = [];
let mockReadFailed = false;
let mockLoading = false;
const mockDeleteWorkout = vi.fn();
const mockRestoreWorkout = vi.fn();

vi.mock("../hooks/useWorkouts", () => ({
  useWorkouts: () => ({
    workouts: mockWorkouts,
    loaded: !mockReadFailed && !mockLoading,
    readFailed: mockReadFailed,
    deleteWorkout: mockDeleteWorkout,
    restoreWorkout: mockRestoreWorkout,
  }),
}));

// The real `@tanstack/react-virtual`-backed `VirtualList` needs
// `ResizeObserver`/layout machinery jsdom doesn't provide — swap in a
// synchronous flat-render stub (same pattern as `WorkoutHistoryList.test.tsx`)
// so rows are actually queryable here.
vi.mock("@shared/components/ui/VirtualList", () => ({
  VirtualList: ({
    items,
    children,
  }: {
    items: unknown[];
    children: (item: unknown, index: number) => ReactNode;
  }) => (
    <div data-testid="virtual-list">
      {items.map((item, i) => (
        <div key={i}>{children(item, i)}</div>
      ))}
    </div>
  ),
}));

import { WorkoutHistory } from "./WorkoutHistory";

function renderWithToast(ui: ReactElement) {
  return render(<ToastProvider>{ui}</ToastProvider>);
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  mockWorkouts.length = 0;
  mockReadFailed = false;
  mockLoading = false;
});

function makeWorkout(override: Partial<Workout> = {}): Workout {
  return {
    id: "w1",
    startedAt: new Date("2025-03-10T10:00:00Z").toISOString(),
    endedAt: new Date("2025-03-10T11:00:00Z").toISOString(),
    items: [],
    groups: [],
    warmup: null,
    cooldown: null,
    note: "",
    ...override,
  };
}

describe("WorkoutHistory page", () => {
  it("не показує кількість до завершення читання", () => {
    mockLoading = true;
    renderWithToast(<WorkoutHistory onNavigate={vi.fn()} />);
    expect(
      screen.getByRole("status", { name: "Завантажую тренування" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Завершено:/)).toBeNull();
  });

  it("не показує нуль завершених занять при помилці читання", () => {
    mockReadFailed = true;
    const navigate = vi.fn();
    renderWithToast(<WorkoutHistory onNavigate={navigate} />);
    expect(screen.queryByText(/Завершено:/)).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Не вдалося відкрити журнал",
    );
    fireEvent.click(screen.getByRole("button", { name: "До тренувань" }));
    expect(navigate).toHaveBeenCalledWith("workouts");
  });

  it("does not duplicate the filled-state start controls", () => {
    mockWorkouts.push(makeWorkout());
    renderWithToast(<WorkoutHistory onNavigate={vi.fn()} />);
    expect(screen.queryByText(/^\+ ?Нове$/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^Шаблони$/)).not.toBeInTheDocument();
  });

  it("routes the empty-state action to the Workouts home", () => {
    const onNavigate = vi.fn();
    renderWithToast(<WorkoutHistory onNavigate={onNavigate} />);
    fireEvent.click(screen.getByRole("button", { name: "Почати тренування" }));
    expect(onNavigate).toHaveBeenCalledWith("workouts");
  });

  it("НЕ малює власної стрілки назад — вихід один і належить шапці модуля", () => {
    // Перевернуто 2026-09-14 (PR-Z7). Раніше тут стверджувалось, що
    // сторінка має власну стрілку — і це була правда, але поруч із нею
    // шапка модуля малювала ще пару «Назад» + «На хаб»: три виходи на
    // одному екрані, кожен зі своєю обіцянкою. Тепер вихід один
    // (`FizrukHeader` контекстний back для `history` → Огляд), а ця
    // сторінка своєї стрілки не має.
    renderWithToast(<WorkoutHistory onNavigate={vi.fn()} />);
    expect(
      screen.queryByLabelText(/повернутись до тренувань/i),
    ).not.toBeInTheDocument();
  });

  it("navigates to the routed single-workout view when a row is tapped", () => {
    mockWorkouts.push(makeWorkout({ id: "w-42" }));
    const onNavigate = vi.fn();
    renderWithToast(<WorkoutHistory onNavigate={onNavigate} />);
    fireEvent.click(screen.getByRole("button", { name: /1 год/ }));
    expect(onNavigate).toHaveBeenCalledWith("workout/w-42");
  });

  it("shows the finished count next to the page title", () => {
    mockWorkouts.push(
      makeWorkout({ id: "w1" }),
      makeWorkout({ id: "w2", endedAt: null }),
    );
    renderWithToast(<WorkoutHistory onNavigate={vi.fn()} />);
    expect(screen.getByLabelText(/Завершено:\s*1/)).toBeInTheDocument();
  });
});
