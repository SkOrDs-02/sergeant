// @vitest-environment jsdom
/**
 * Last validated: 2026-08-08
 * Status: Active
 *
 * Branch-coverage for `WorkoutJournalSection.tsx`'s three route-owned
 * branches (02-A): not-found, read-only summary for an ended workout,
 * and the editable active panel. The "Останні тренування" list this
 * component used to render in a `!activeOnly` mode moved to
 * `WorkoutHistoryList.test.tsx` (03-A) — see that file for row/badge/
 * swipe-delete/virtualization coverage. The dead `retroOpen` form (never
 * wired to a trigger button in the live app) moved with it.
 */
import React from "react";
import { coreMessages } from "@shared/i18n/uk.core";
import {
  __resetInitialPullStateForTests,
  markFirstPullPending,
  noteFirstPullFailure,
} from "../../../../core/syncEngine/initialPullState";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import type { Workout } from "@sergeant/fizruk-domain/domain";
import { ToastProvider, useToast } from "@shared/hooks/useToast";

vi.mock("../session/SessionView", () => ({
  SessionView: ({
    onFinishClick,
    onDeleteWorkout,
  }: {
    onFinishClick: () => void;
    onDeleteWorkout: () => void;
  }) => (
    <div data-testid="active-panel">
      <button type="button" onClick={onFinishClick}>
        Завершити
      </button>
      <button type="button" onClick={onDeleteWorkout}>
        Видалити тренування
      </button>
    </div>
  ),
}));

vi.mock("../workouts/WorkoutSummaryView", () => ({
  WorkoutSummaryView: ({
    workout,
    onRepeat,
    onDelete,
    onUpdateItemSets,
    onDeleteSet,
  }: {
    workout: Workout;
    onRepeat: () => void;
    onDelete: () => void;
    onUpdateItemSets?: (
      itemId: string,
      sets: { weightKg: number; reps: number }[],
    ) => void;
    onDeleteSet?: (
      itemId: string,
      snapshot: { weightKg: number; reps: number }[],
    ) => void;
  }) => (
    <div data-testid="summary-view">
      <span data-testid="summary-workout-id">{workout.id}</span>
      <button
        type="button"
        onClick={() => onUpdateItemSets?.("i1", [{ weightKg: 50, reps: 6 }])}
      >
        Виправити підхід
      </button>
      <button
        type="button"
        onClick={() =>
          onDeleteSet?.("i1", [
            { weightKg: 40, reps: 8 },
            { weightKg: 50, reps: 5 },
          ])
        }
      >
        Видалити підхід
      </button>
      <button type="button" onClick={onRepeat}>
        Повторити це тренування
      </button>
      <button type="button" onClick={onDelete}>
        Видалити завершене
      </button>
    </div>
  ),
}));

// Undo не залежить від хука сесії (він розмонтується разом з `onClose()`),
// тож компонент кличе модульний restore, а не проп.
vi.mock("../../lib/restoreWorkoutDetached", () => ({
  restoreWorkoutDetached: vi.fn(),
}));

import { restoreWorkoutDetached } from "../../lib/restoreWorkoutDetached";
import { WorkoutJournalSection } from "./WorkoutJournalSection";

// ToastProvider сам тости не малює (це робить ToastContainer) — мінімальний
// рендер живих тостів, щоб перевіряти undo-тост видалення.
function ToastProbe() {
  const { toasts } = useToast();
  return (
    <div>
      {toasts.map((t) => (
        <div key={t.id} role="status">
          <span>{t.msg}</span>
          {t.action ? (
            <button type="button" onClick={t.action.onClick}>
              {t.action.label}
            </button>
          ) : null}
        </div>
      ))}
    </div>
  );
}

function renderWithToast(ui: React.ReactElement) {
  return render(
    <ToastProvider>
      {ui}
      <ToastProbe />
    </ToastProvider>,
  );
}

function makeWorkout(override: Partial<Workout> = {}): Workout {
  return {
    id: "w1",
    startedAt: new Date("2025-03-10T10:00:00Z").toISOString(),
    endedAt: null,
    items: [],
    groups: [],
    warmup: null,
    cooldown: null,
    note: "",
    ...override,
  };
}

function baseProps(overrides: Record<string, unknown> = {}) {
  return {
    activeWorkout: null,
    activeDuration: null,
    onOpenItem: vi.fn(),
    onAddExercise: vi.fn(),
    recBy: {},
    injurySites: new Set<never>(),
    lastByExerciseId: {},
    setRestTimer: vi.fn(),
    updateWorkout: vi.fn(),
    updateItem: vi.fn(),
    removeItem: vi.fn(),
    setFinishFlash: vi.fn(),
    endWorkout: vi.fn(),
    summarizeWorkoutForFinish: vi.fn(() => null),
    deleteWorkout: vi.fn(),
    onRepeatWorkout: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
  __resetInitialPullStateForTests();
  vi.restoreAllMocks();
});

describe("WorkoutJournalSection – not found", () => {
  it.each(["loading", "failed"])(
    "keeps the back action without claiming deletion while first pull is %s",
    (phase) => {
      markFirstPullPending();
      if (phase === "failed") noteFirstPullFailure(0);
      const onClose = vi.fn();
      renderWithToast(<WorkoutJournalSection {...baseProps({ onClose })} />);
      expect(screen.queryByText(/тренування не знайдено/i)).toBeNull();
      const copy = coreMessages.firstCloudPull;
      expect(
        screen.getByText(
          phase === "loading" ? copy.loadingTitle : copy.failedTitle,
        ),
      ).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "До тренувань" }));
      expect(onClose).toHaveBeenCalledOnce();
    },
  );
  it("shows the not-found card when the routed workout is missing, no editable panel or summary", () => {
    renderWithToast(<WorkoutJournalSection {...baseProps()} />);
    expect(screen.getByText(/тренування не знайдено/i)).toBeTruthy();
    expect(screen.queryByTestId("active-panel")).toBeNull();
    expect(screen.queryByTestId("summary-view")).toBeNull();
  });

  it("navigates back to workouts via the not-found CTA", () => {
    const onClose = vi.fn();
    renderWithToast(<WorkoutJournalSection {...baseProps({ onClose })} />);
    fireEvent.click(screen.getByRole("button", { name: /до тренувань/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("WorkoutJournalSection – правка підходів завершеного (Фз-2 (б))", () => {
  it("пише лише підходи вправи через updateItem, час тренування не чіпає", () => {
    const updateItem = vi.fn();
    const updateWorkout = vi.fn();
    const ended = makeWorkout({ endedAt: "2025-03-10T11:00:00.000Z" });
    renderWithToast(
      <WorkoutJournalSection
        {...baseProps({ activeWorkout: ended, updateItem, updateWorkout })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Виправити підхід" }));
    expect(updateItem).toHaveBeenCalledWith("w1", "i1", {
      sets: [{ weightKg: 50, reps: 6 }],
    });
    expect(updateWorkout).not.toHaveBeenCalled();
  });

  it("повернення підходу не скидає виправлені повторення в завершеному тренуванні", () => {
    const updateItem = vi.fn();
    const original: Workout["items"][number] = {
      id: "i1",
      exerciseId: "bench",
      nameUk: "Жим",
      type: "strength",
      primaryGroup: "chest",
      musclesPrimary: [],
      musclesSecondary: [],
      sets: [
        { weightKg: 40, reps: 8 },
        { weightKg: 50, reps: 5 },
      ],
    };
    const ended = makeWorkout({
      endedAt: "2025-03-10T11:00:00.000Z",
      items: [original],
    });
    renderWithToast(
      <WorkoutJournalSection
        {...baseProps({ activeWorkout: ended, updateItem })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Видалити підхід" }));
    expect(screen.getByText("Підхід видалено")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Повернути" }));
    expect(updateItem).toHaveBeenCalledWith("w1", "i1", expect.any(Function));
    const restore = updateItem.mock.calls.at(-1)?.[2];
    expect(
      restore({ ...original, sets: [{ weightKg: 40, reps: 11 }] }),
    ).toEqual({
      sets: [
        { weightKg: 40, reps: 11 },
        { weightKg: 50, reps: 5 },
      ],
    });
  });
});

describe("WorkoutJournalSection – ended workout renders the read-only summary", () => {
  it("renders WorkoutSummaryView instead of the editable panel", () => {
    const ended = makeWorkout({
      id: "w-ended",
      endedAt: new Date().toISOString(),
    });
    renderWithToast(
      <WorkoutJournalSection {...baseProps({ activeWorkout: ended })} />,
    );
    expect(screen.getByTestId("summary-view")).toBeTruthy();
    expect(screen.getByTestId("summary-workout-id")).toHaveTextContent(
      "w-ended",
    );
    expect(screen.queryByTestId("active-panel")).toBeNull();
  });

  it("wires onRepeat to onRepeatWorkout with the ended workout", () => {
    const ended = makeWorkout({
      id: "w-ended",
      endedAt: new Date().toISOString(),
    });
    const onRepeatWorkout = vi.fn();
    renderWithToast(
      <WorkoutJournalSection
        {...baseProps({ activeWorkout: ended, onRepeatWorkout })}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: /повторити це тренування/i }),
    );
    expect(onRepeatWorkout).toHaveBeenCalledWith(ended);
  });

  // ux-11: видалення завершеного тренування зі сторінки підсумку — той самий
  // шлях, що й свайп в історії (deleteWorkout + undo-тост), далі назад до списку.
  it("wires onDelete to deleteWorkout, shows the undo toast, restores on undo and closes the page", () => {
    const ended = makeWorkout({
      id: "w-ended",
      endedAt: new Date().toISOString(),
    });
    const deleteWorkout = vi.fn();
    const onClose = vi.fn();
    navigator.vibrate = vi.fn();
    renderWithToast(
      <WorkoutJournalSection
        {...baseProps({
          activeWorkout: ended,
          deleteWorkout,
          onClose,
        })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Видалити завершене" }));

    expect(deleteWorkout).toHaveBeenCalledWith("w-ended");
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Тренування видалено")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Повернути" }));
    expect(restoreWorkoutDetached).toHaveBeenCalledWith(ended);
  });
});

describe("WorkoutJournalSection – in-flight workout renders the editable panel", () => {
  it("renders SessionView for a non-ended workout", () => {
    const active = makeWorkout({ id: "w-active" });
    renderWithToast(
      <WorkoutJournalSection {...baseProps({ activeWorkout: active })} />,
    );
    expect(screen.getByTestId("active-panel")).toBeTruthy();
    expect(screen.queryByTestId("summary-view")).toBeNull();
  });

  // Той самий розмонтований-хук ризик, що й у підсумку: скасування сесії
  // веде на список, тож «Повернути» мусить іти модульним restore.
  it("discarding the active session undoes through the detached restore", () => {
    const active = makeWorkout({ id: "w-active" });
    const deleteWorkout = vi.fn();
    navigator.vibrate = vi.fn();
    renderWithToast(
      <WorkoutJournalSection
        {...baseProps({ activeWorkout: active, deleteWorkout })}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Видалити тренування" }),
    );
    expect(deleteWorkout).toHaveBeenCalledWith("w-active");

    fireEvent.click(screen.getByRole("button", { name: "Повернути" }));
    expect(restoreWorkoutDetached).toHaveBeenCalledWith(
      active,
      expect.objectContaining({
        discardedAt: expect.any(Number),
        onFinished: expect.any(Function),
      }),
    );
  });
});
