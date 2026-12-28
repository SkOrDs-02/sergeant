// @vitest-environment jsdom
/**
 * Last validated: 2026-11-17
 * Status: Active
 *
 * Позначка травми — жорстке застереження на старті шаблону (ADR-0083).
 * Раніше оркестратор питав `recoveryConflictsForExercise(ex, rec.by)` без
 * активних позначок, тож шаблон із жимом при болю в плечі стартував без
 * жодного підтвердження (аудит 2026-11-17, §3.4).
 *
 * Мокаємо лише `useInjuries`: `useRecovery` справжній, тож тест ловить
 * увесь ланцюг «позначка → rec.injurySites → виклик домену».
 */
import { beginInjuryPull } from "../../../core/syncEngine/injuryPullState";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { ToastProvider } from "@shared/hooks/useToast";
import type { InjurySiteId } from "@sergeant/fizruk-domain/data";
import { RestTimerProvider } from "../context/RestTimerProvider";
import { useWorkoutsOrchestrator } from "./useWorkoutsOrchestrator";

const injuryState = vi.hoisted(() => ({
  sites: new Set<string>(),
}));

vi.mock("./useInjuries", () => ({
  useInjuries: () => ({
    all: [],
    active: [],
    activeSites: injuryState.sites as ReadonlySet<InjurySiteId>,
    mark: () => {},
    markMany: () => {},
    clear: () => {},
    remove: () => {},
  }),
}));

function wrapper({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      <RestTimerProvider>{children}</RestTimerProvider>
    </ToastProvider>
  );
}

const BENCH = "bench_press_barbell";

describe("useWorkoutsOrchestrator — позначка травми (ADR-0083)", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    injuryState.sites = new Set();
  });

  const template = {
    id: "tpl-bench",
    name: "Груди",
    exerciseIds: [BENCH],
    groups: [],
  };

  it("закриває конфлікт шаблону, якщо активну сесію замінили", () => {
    const { result } = renderHook(() => useWorkoutsOrchestrator(), { wrapper });
    act(() => result.current.startWorkoutFromTemplate(template));
    const old = result.current.activeWorkoutId!;
    act(() => result.current.startWorkoutFromTemplate(template));
    expect(result.current.activeWorkoutConflictOpen).toBe(true);
    act(() => {
      result.current.endWorkout(old);
      result.current.createWorkout();
    });
    expect(
      result.current.workouts.some((w) => w.id !== old && !w.endedAt),
    ).toBe(true);
    expect(result.current.activeWorkoutConflictOpen).toBe(false);
  });
  it.each(["finish", "discard"])(
    "перевіряє нову позначку після конфлікту (%s)",
    (action) => {
      const { result, rerender } = renderHook(() => useWorkoutsOrchestrator(), {
        wrapper,
      });
      act(() => result.current.startWorkoutFromTemplate(template));
      const previous = result.current.activeWorkoutId;
      act(() => result.current.startWorkoutFromTemplate(template));
      expect(result.current.activeWorkoutConflictOpen).toBe(true);
      injuryState.sites = new Set(["shoulder"]);
      rerender();
      act(() =>
        action === "finish"
          ? result.current.finishActiveAndContinue()
          : result.current.discardActiveAndContinue(),
      );
      expect(result.current.riskyStartConfirm).toMatchObject({
        id: "tpl-bench",
      });
      expect(result.current.activeWorkoutId).toBeNull();
      act(() => result.current.handleRiskyStartConfirm());
      expect(result.current.activeWorkoutId).not.toBeNull();
      expect(result.current.activeWorkoutId).not.toBe(previous);
      expect(result.current.workouts.filter((w) => !w.endedAt)).toHaveLength(1);
    },
  );
  it("чекає на застосування позначок при старті", () => {
    const { result, rerender } = renderHook(() => useWorkoutsOrchestrator(), {
      wrapper,
    });
    const finish = beginInjuryPull();
    try {
      act(() => result.current.startWorkoutFromTemplate(template));
      expect(result.current.activeWorkoutId).toBeNull();
      injuryState.sites = new Set(["shoulder"]);
      rerender();
    } finally {
      act(() => finish());
    }
    expect(result.current.riskyStartConfirm).toMatchObject({ id: "tpl-bench" });
    expect(result.current.activeWorkoutId).toBeNull();
  });

  it("підтверджене плече не запитує вдруге після конфлікту", () => {
    const { result, rerender } = renderHook(() => useWorkoutsOrchestrator(), {
      wrapper,
    });
    act(() => result.current.startWorkoutFromTemplate(template));
    injuryState.sites = new Set(["shoulder"]);
    rerender();
    act(() => result.current.startWorkoutFromTemplate(template));
    act(() => result.current.handleRiskyStartConfirm());
    expect(result.current.activeWorkoutConflictOpen).toBe(true);
    act(() => result.current.discardActiveAndContinue());
    expect(result.current.riskyStartConfirm).toBeNull();
    expect(result.current.activeWorkoutId).not.toBeNull();
  });

  it("початкове підтвердження плеча не охоплює коліно, позначене пізніше", () => {
    const { result, rerender } = renderHook(() => useWorkoutsOrchestrator(), {
      wrapper,
    });
    act(() => result.current.startWorkoutFromTemplate(template));
    injuryState.sites = new Set(["shoulder"]);
    rerender();
    const full = { ...template, exerciseIds: [BENCH, "squat_barbell"] };
    act(() => result.current.startWorkoutFromTemplate(full));
    act(() => result.current.handleRiskyStartConfirm());
    expect(result.current.activeWorkoutConflictOpen).toBe(true);
    injuryState.sites = new Set(["shoulder", "knee"]);
    rerender();
    act(() => result.current.discardActiveAndContinue());
    expect(result.current.riskyStartConfirm).toEqual(full);
    expect(result.current.activeWorkoutId).toBeNull();
    act(() => result.current.handleRiskyStartConfirm());
    expect(result.current.activeWorkoutId).not.toBeNull();
  });
  it("повтор тренування враховує нову позначку під час конфлікту", () => {
    const { result, rerender } = renderHook(() => useWorkoutsOrchestrator(), {
      wrapper,
    });
    act(() => result.current.startWorkoutFromTemplate(template));
    const source = result.current.activeWorkout!;
    act(() => result.current.repeatWorkout(source));
    expect(result.current.activeWorkoutConflictOpen).toBe(true);
    injuryState.sites = new Set(["shoulder"]);
    rerender();
    act(() => result.current.finishActiveAndContinue());
    expect(result.current.riskyStartConfirm).toEqual({ repeat: source });
    act(() => result.current.setRiskyStartConfirm(null));
    expect(result.current.activeWorkoutId).toBeNull();
  });
  it("шаблон із вправою на травмовану зону просить підтвердження", () => {
    injuryState.sites = new Set(["shoulder"]);
    const { result } = renderHook(() => useWorkoutsOrchestrator(), {
      wrapper,
    });
    expect(result.current.exercises.some((e) => e.id === BENCH)).toBe(true);

    act(() =>
      result.current.startWorkoutFromTemplate({
        id: "tpl-bench",
        name: "Груди",
        exerciseIds: [BENCH],
        groups: [],
      } as never),
    );

    expect(result.current.riskyStartConfirm).toMatchObject({
      id: "tpl-bench",
    });
    expect(result.current.activeWorkoutId).toBeNull();
  });

  it("без позначок той самий шаблон стартує одразу", () => {
    const { result } = renderHook(() => useWorkoutsOrchestrator(), {
      wrapper,
    });
    act(() =>
      result.current.startWorkoutFromTemplate({
        id: "tpl-bench",
        name: "Груди",
        exerciseIds: [BENCH],
        groups: [],
      } as never),
    );
    expect(result.current.riskyStartConfirm).toBeNull();
    expect(result.current.activeWorkoutId).not.toBeNull();
  });
});
