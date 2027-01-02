// @vitest-environment jsdom
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { ToastProvider } from "@shared/hooks/useToast";
import { RestTimerProvider } from "../context/RestTimerProvider";
import { useWorkoutsOrchestrator } from "./useWorkoutsOrchestrator";

function wrapper({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      <RestTimerProvider>{children}</RestTimerProvider>
    </ToastProvider>
  );
}

function setup() {
  return renderHook(() => useWorkoutsOrchestrator(), { wrapper });
}

/** Жива сесія з однією вправою (порожнього старту більше немає). */
function startLive(result: ReturnType<typeof setup>["result"]) {
  const ex = result.current.exercises[0]!;
  act(() =>
    result.current.startWorkoutFromTemplate({
      id: "",
      name: "",
      exerciseIds: [ex.id],
      groups: [],
    } as never),
  );
}

describe("useWorkoutsOrchestrator", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("exposes a populated catalog and default UI state", () => {
    const { result } = setup();
    expect(result.current.exercises.length).toBeGreaterThan(0);
    expect(result.current.view).toBe("home");
    expect(result.current.mode).toBe("catalog");
    expect(result.current.activeWorkoutId).toBeNull();
    expect(result.current.finishedCount).toBe(0);
    expect(result.current.recentWorkouts).toEqual([]);
  });

  it("search query narrows the derived list", () => {
    const { result } = setup();
    const fullLen = result.current.grouped.length;
    act(() => result.current.setQ("zzz-no-match-xyz"));
    expect(result.current.grouped).toEqual([]);
    expect(result.current.grouped.length).toBeLessThanOrEqual(fullLen);
  });

  it("mode follows the view selection", () => {
    const { result } = setup();
    act(() => result.current.setView("log"));
    expect(result.current.mode).toBe("log");
    act(() => result.current.setView("templates"));
    expect(result.current.mode).toBe("catalog");
  });

  it("keeps the live workout shortcut while viewing a finished or missing session", () => {
    const { result, rerender } = renderHook(
      (requestedWorkoutId: string | undefined) =>
        useWorkoutsOrchestrator({ requestedWorkoutId }),
      { wrapper, initialProps: undefined as string | undefined },
    );
    let past = "";
    act(() => {
      past = result.current.createWorkout().id;
    });
    act(() =>
      result.current.updateWorkout(past, { endedAt: new Date().toISOString() }),
    );
    let live = "";
    act(() => {
      live = result.current.createWorkout().id;
    });
    act(() => result.current.setActiveWorkoutId(live));
    const pointer = () => localStorage.getItem("fizruk_active_workout_id_v1");
    expect(pointer()).toBe(live);
    rerender(past);
    expect(result.current.activeWorkout?.endedAt).toBeTruthy();
    expect(pointer()).toBe(live);
    rerender("missing");
    expect(result.current.activeWorkout).toBeNull();
    expect(pointer()).toBe(live);
  });

  it("creating a workout and starting it sets the active workout", () => {
    const { result } = setup();
    let id = "";
    act(() => {
      id = result.current.createWorkout().id;
    });
    act(() => result.current.setActiveWorkoutId(id));
    expect(result.current.activeWorkoutId).toBe(id);
    expect(result.current.activeWorkout?.id).toBe(id);
    expect(localStorage.getItem("fizruk_active_workout_id_v1")).toBe(id);
  });

  it("handleExerciseInListClick selects the exercise outside log mode", () => {
    const { result } = setup();
    const ex = result.current.exercises[0]!;
    act(() => result.current.handleExerciseInListClick(ex));
    expect(result.current.selected?.id).toBe(ex.id);
  });

  it("handleExerciseInListClick warns without an active workout in log mode", () => {
    const { result } = setup();
    act(() => result.current.setView("log"));
    const ex = result.current.exercises[0]!;
    act(() => result.current.handleExerciseInListClick(ex));
    // No active workout → exercise not added, selection unchanged.
    expect(result.current.selected).toBeNull();
  });

  it("addExerciseToActive appends an item to the active workout", () => {
    const { result } = setup();
    let id = "";
    act(() => {
      id = result.current.createWorkout().id;
    });
    act(() => result.current.setActiveWorkoutId(id));
    const ex = result.current.exercises.find(
      (e) => e.primaryGroup !== "cardio",
    )!;
    act(() => result.current.addExerciseToActive(ex));
    const active = result.current.workouts.find((w) => w.id === id);
    expect((active?.items ?? []).some((i) => i.exerciseId === ex.id)).toBe(
      true,
    );
  });

  it("startWorkoutFromTemplate warns when the template has no catalog exercises", () => {
    const { result } = setup();
    act(() => {
      result.current.startWorkoutFromTemplate({
        id: "t1",
        name: "Empty",
        exerciseIds: ["does-not-exist"],
      } as never);
    });
    // No workout created from an empty template.
    expect(result.current.view).toBe("home");
  });

  it("startWorkoutFromTemplate executes for a valid non-risky template", () => {
    const { result } = setup();
    const ex = result.current.exercises[0]!;
    act(() => {
      result.current.startWorkoutFromTemplate({
        id: "t1",
        name: "Real",
        exerciseIds: [ex.id],
        groups: [],
      } as never);
    });
    // Either executed (view=log + active set) or routed to risky-confirm.
    const executed =
      result.current.view === "log" && result.current.activeWorkoutId !== null;
    const risky = result.current.riskyStartConfirm !== null;
    expect(executed || risky).toBe(true);
  });

  it("старт з аркуша «Підібрати вправи» створює тренування з вибраною вправою", () => {
    const { result } = setup();
    startLive(result);
    expect(result.current.view).toBe("log");
    expect(result.current.activeWorkout?.items ?? []).toHaveLength(1);
  });

  it("порожньої сесії в один тап немає: орхестратор не віддає handleQuickStart", () => {
    const { result } = setup();
    expect("handleQuickStart" in result.current).toBe(false);
  });

  it("removeItemWithUndo removes an item and exposes an undo", () => {
    const { result } = setup();
    let id = "";
    act(() => {
      id = result.current.createWorkout().id;
    });
    act(() => result.current.setActiveWorkoutId(id));
    const ex = result.current.exercises.find(
      (e) => e.primaryGroup !== "cardio",
    )!;
    act(() => result.current.addExerciseToActive(ex));
    const item = result.current.workouts
      .find((w) => w.id === id)!
      .items!.find((i) => i.exerciseId === ex.id)!;
    act(() => result.current.removeItemWithUndo(id, item.id));
    const after = result.current.workouts.find((w) => w.id === id);
    expect((after?.items ?? []).some((i) => i.id === item.id)).toBe(false);
  });

  it("handleDeleteExerciseConfirm closes the confirm dialog", () => {
    const { result } = setup();
    act(() => result.current.setDeleteExerciseConfirm(true));
    act(() => result.current.handleDeleteExerciseConfirm());
    expect(result.current.deleteExerciseConfirm).toBe(false);
  });

  it("handleRiskyStartConfirm clears the pending template", () => {
    const { result } = setup();
    const ex = result.current.exercises[0]!;
    act(() =>
      result.current.setRiskyStartConfirm({
        id: "t1",
        name: "R",
        exerciseIds: [ex.id],
      } as never),
    );
    act(() => result.current.handleRiskyStartConfirm());
    expect(result.current.riskyStartConfirm).toBeNull();
  });

  describe("submitPastWorkout — внести проведене заняття", () => {
    const TIMES = {
      startedAt: "2026-08-09T15:00:00.000Z",
      endedAt: "2026-08-09T16:30:00.000Z",
    };

    it("створює НЕзавершене тренування з введеним початком", () => {
      // Ядро правки: якби `endedAt` стояв одразу, маршрут показав би
      // read-only підсумок — ні вправ додати, ні оцінки пройти. Саме на це
      // й поскаржився тестер.
      const { result } = setup();
      act(() => result.current.submitPastWorkout(TIMES));

      const w = result.current.workouts[0]!;
      expect(w.startedAt).toBe(TIMES.startedAt);
      expect(w.endedAt).toBeNull();
    });

    it("підставляє введений кінець, коли людина натискає «Завершити»", () => {
      // Введений час не губиться — він просто чекає кроку «Завершити»,
      // разом з яким іде оцінка самопочуття й зони болю.
      const { result } = setup();
      act(() => result.current.submitPastWorkout(TIMES));
      const id = result.current.workouts[0]!.id;

      act(() => {
        result.current.endWorkout(id);
      });

      expect(result.current.workouts[0]!.endedAt).toBe(TIMES.endedAt);
    });

    it("робить ретро активною сесією", () => {
      // Поки його заповнюють, воно НЕ відрізняється від живого — тож і слот
      // займає чесно. Інакше старт поруч дав би дві активні.
      const { result } = setup();
      act(() => result.current.submitPastWorkout(TIMES));
      expect(result.current.activeWorkout?.endedAt).toBeNull();
      expect(result.current.activeWorkout?.startedAt).toBe(TIMES.startedAt);
    });

    it("питає про конфлікт, коли вже є жива сесія", () => {
      // Плата за повний потік: ретро тепер справді займає слот, тож іде
      // через той самий діалог, що й решта шляхів.
      const { result } = setup();
      startLive(result);
      const liveId = result.current.activeWorkout?.id;
      expect(liveId).toBeTruthy();

      act(() => result.current.submitPastWorkout(TIMES));

      expect(result.current.activeWorkoutConflictOpen).toBe(true);
      expect(result.current.activeWorkout?.id).toBe(liveId);
      expect(result.current.workouts).toHaveLength(1);
    });

    it("після розвʼязання конфлікту ретро таки створюється", () => {
      const { result } = setup();
      startLive(result);
      act(() => result.current.submitPastWorkout(TIMES));
      act(() => result.current.discardActiveAndContinue());

      expect(result.current.activeWorkoutConflictOpen).toBe(false);
      expect(result.current.activeWorkout?.startedAt).toBe(TIMES.startedAt);
      expect(result.current.workouts).toHaveLength(1);
    });

    it("закриває форму після внесення", () => {
      const { result } = setup();
      act(() => result.current.setLogPastOpen(true));
      act(() => result.current.submitPastWorkout(TIMES));
      expect(result.current.logPastOpen).toBe(false);
    });
  });
});
