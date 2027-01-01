/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";

const mockUseActive = vi.hoisted(() => vi.fn<() => string | null>());
vi.mock("@shared/hooks/useActiveFizrukWorkout", () => ({
  useActiveFizrukWorkout: () => mockUseActive(),
}));

const openHubModule = vi.hoisted(() => vi.fn());
vi.mock("@shared/lib/modules/hubNav", () => ({ openHubModule }));

// PR-Z2: the elapsed-minutes label reads `workout.startedAt` from the warm
// Fizruk SQLite cache, not the mount time of the banner — mocked here so a
// test can plant a `startedAt` far in the past without waiting real time.
const mockGetCachedFizrukSqliteState = vi.hoisted(() => vi.fn());
vi.mock("@fizruk/lib/sqliteReader", () => ({
  getCachedFizrukSqliteState: () => mockGetCachedFizrukSqliteState(),
}));
// Мінімальний pub-sub замість справжнього гейта: тест холодного кешу
// нижче має «прогріти» кеш після монтування і посигналити тік, як це
// робить бут фізрука в `RootLayout`.
const readTick = vi.hoisted(() => {
  let tick = 0;
  const listeners = new Set<() => void>();
  return {
    subscribe: (cb: () => void) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    get: () => tick,
    notify: () => {
      tick += 1;
      for (const cb of listeners) cb();
    },
  };
});
vi.mock("@fizruk/lib/sqliteReadGate", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useFizrukSqliteReadTick: () =>
      useSyncExternalStore(readTick.subscribe, readTick.get),
  };
});

import { ActiveWorkoutBanner } from "./ActiveWorkoutBanner";

describe("ActiveWorkoutBanner", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseActive.mockReturnValue(null);
    mockGetCachedFizrukSqliteState.mockReturnValue({
      workouts: [],
      refreshedAt: new Date().toISOString(),
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("повідомляє Головній лише про видиму сесію і скидає її при демонтажі", () => {
    const onVisibleChange = vi.fn();
    mockUseActive.mockReturnValue("w-1");
    const { rerender, unmount } = render(
      <ActiveWorkoutBanner onVisibleChange={onVisibleChange} />,
    );
    expect(onVisibleChange).toHaveBeenLastCalledWith("w-1");
    rerender(<ActiveWorkoutBanner hidden onVisibleChange={onVisibleChange} />);
    expect(onVisibleChange).toHaveBeenLastCalledWith(null);
    mockUseActive.mockReturnValue("w-2");
    rerender(<ActiveWorkoutBanner onVisibleChange={onVisibleChange} />);
    expect(onVisibleChange).toHaveBeenLastCalledWith("w-2");
    unmount();
    expect(onVisibleChange).toHaveBeenLastCalledWith(null);
  });

  it("renders nothing when there is no active workout", () => {
    const { container } = render(<ActiveWorkoutBanner />);
    expect(container.firstChild).toBeNull();
  });

  it("renders nothing when hidden even with an active workout", () => {
    mockUseActive.mockReturnValue("w-1");
    const { container } = render(<ActiveWorkoutBanner hidden />);
    expect(container.firstChild).toBeNull();
  });

  it("після пізньої появи показує сфокусовану дію без переходу на плашку", () => {
    const view = (
      <>
        <button type="button">Прогрес</button>
        <ActiveWorkoutBanner />
      </>
    );
    const { rerender } = render(view);
    const action = screen.getByText("Прогрес");
    action.focus();
    const scroll = vi.fn();
    action.scrollIntoView = scroll;
    vi.spyOn(action, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 20, 200, 60),
    );
    mockUseActive.mockReturnValue("w-1");
    rerender(
      <>
        <button type="button">Прогрес</button>
        <ActiveWorkoutBanner />
      </>,
    );
    expect(scroll).toHaveBeenCalledWith(
      expect.objectContaining({ block: "nearest" }),
    );
    expect(action).toHaveFocus();
  });

  it("renders the resume CTA when a workout is active", () => {
    mockUseActive.mockReturnValue("w-1");
    render(<ActiveWorkoutBanner />);
    expect(screen.getByText("Тренування триває")).toBeInTheDocument();
  });

  it("deep-links into the active Fizruk workout on click", () => {
    mockUseActive.mockReturnValue("w-1");
    render(<ActiveWorkoutBanner />);
    fireEvent.click(screen.getByRole("button"));
    expect(openHubModule).toHaveBeenCalledWith("fizruk", "#workout/w-1");
  });

  it("shows the elapsed-minutes label as the timer advances", () => {
    vi.useFakeTimers();
    mockUseActive.mockReturnValue("w-1");
    render(<ActiveWorkoutBanner />);

    expect(screen.getByText("Тренування триває")).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByText("Тренування · 1 хв")).toBeInTheDocument();
  });

  // PR-Z2 (аудит 2026-09-13, хвиля 6): регресія — `useState(() => Date.now())`
  // рахував від моменту монтування банера, не від `workout.startedAt`, тож
  // 50-хвилинне тренування показувало «1 хв» одразу після повернення на
  // хаб (банер живе у двох окремих точках дерева — `HubHomeView` і
  // `ModuleShell` — і перехід між ними знищує один інстанс і монтує інший).
  it("shows elapsed time computed from workout.startedAt immediately, not from banner mount", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-13T12:50:00.000Z"));
    mockUseActive.mockReturnValue("w-1");
    mockGetCachedFizrukSqliteState.mockReturnValue({
      workouts: [
        { id: "w-1", startedAt: "2026-09-13T12:00:00.000Z", endedAt: null },
      ],
      refreshedAt: new Date().toISOString(),
    });

    render(<ActiveWorkoutBanner />);

    // 50 хв уже минуло — жодного `advanceTimersByTime` не знадобилось.
    expect(screen.getByText("Тренування · 50 хв")).toBeInTheDocument();
  });

  it("keeps the real elapsed time across a remount — returning to the hub must not reset the counter to 0", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-13T12:50:00.000Z"));
    mockUseActive.mockReturnValue("w-1");
    mockGetCachedFizrukSqliteState.mockReturnValue({
      workouts: [
        { id: "w-1", startedAt: "2026-09-13T12:00:00.000Z", endedAt: null },
      ],
      refreshedAt: new Date().toISOString(),
    });

    const { unmount } = render(<ActiveWorkoutBanner />);
    expect(screen.getByText("Тренування · 50 хв")).toBeInTheDocument();

    // Simulates leaving the module (this instance is `ModuleShell`'s) and
    // arriving on the hub, where `HubHomeView` mounts a brand-new
    // `ActiveWorkoutBanner` instance 10 real minutes later.
    unmount();
    vi.setSystemTime(new Date("2026-09-13T13:00:00.000Z"));
    render(<ActiveWorkoutBanner />);

    expect(screen.getByText("Тренування · 60 хв")).toBeInTheDocument();
  });

  // Хвиля 6 (ревізія 2026-11-17): після перезапуску PWA на хабі банер
  // монтується раніше, ніж бут фізрука в `RootLayout` прогріє кеш, тож
  // перший рендер іде від запасної точки (мить монтування). Число стає
  // чесним одразу лише тому, що банер підписаний на тік кешу; без підписки
  // 50-хвилинне тренування до першого хвилинного інтервалу показувало б
  // голе «Тренування триває».
  it("re-reads startedAt when the cold Fizruk cache warms up after mount", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-13T12:50:00.000Z"));
    mockUseActive.mockReturnValue("w-1");
    mockGetCachedFizrukSqliteState.mockReturnValue({
      workouts: [],
      refreshedAt: null,
    });

    render(<ActiveWorkoutBanner />);
    expect(screen.getByText("Тренування триває")).toBeInTheDocument();

    mockGetCachedFizrukSqliteState.mockReturnValue({
      workouts: [
        { id: "w-1", startedAt: "2026-09-13T12:00:00.000Z", endedAt: null },
      ],
      refreshedAt: new Date().toISOString(),
    });
    act(() => {
      readTick.notify();
    });

    expect(screen.getByText("Тренування · 50 хв")).toBeInTheDocument();
  });
});
