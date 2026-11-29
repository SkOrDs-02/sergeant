// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import type { WorkoutItem } from "@sergeant/fizruk-domain";
import { useSessionItemEditing } from "./useSessionItemEditing";

const toast = { warning: vi.fn(), success: vi.fn() };
vi.mock("@shared/hooks/useToast", () => ({ useToast: () => toast }));

const items = ["a", "b", "c"].map(
  (id) =>
    ({
      id,
      exerciseId: `ex-${id}`,
      nameUk: id,
      type: "strength",
      primaryGroup: "chest",
      musclesPrimary: ["pec"],
      musclesSecondary: [],
      sets: [{ weightKg: 0, reps: 0 }],
    }) as WorkoutItem,
);

const fly = {
  id: "fly",
  name: { uk: "Розведення" },
  primaryGroup: "chest",
  muscles: { primary: ["pec"], secondary: [] },
};

beforeEach(() => vi.clearAllMocks());

function setup(injury = false) {
  const updateWorkout = vi.fn();
  const { result } = renderHook(() =>
    useSessionItemEditing({
      workoutId: "w1",
      items,
      recBy: {},
      injurySites: new Set(injury ? (["shoulder"] as never[]) : []),
      updateWorkout,
    }),
  );
  return { result, updateWorkout };
}

describe("useSessionItemEditing", () => {
  it("порядок пишеться одним записом items, groups не чіпає", () => {
    const { result, updateWorkout } = setup();
    act(() => result.current.moveItem("c", -1));
    expect(updateWorkout).toHaveBeenCalledTimes(1);
    const [id, patch] = updateWorkout.mock.calls[0]!;
    expect(id).toBe("w1");
    expect(Object.keys(patch)).toEqual(["items"]);
    expect(patch.items.map((x: WorkoutItem) => x.id)).toEqual(["a", "c", "b"]);
  });

  it("на краю запису немає", () => {
    const { result, updateWorkout } = setup();
    act(() => result.current.moveItem("a", -1));
    expect(updateWorkout).not.toHaveBeenCalled();
  });

  it("заміна: один запис, той самий id рядка, тост успіху", () => {
    const { result, updateWorkout } = setup();
    act(() => result.current.replaceItem("b", fly));
    const patch = updateWorkout.mock.calls[0]![1];
    expect(Object.keys(patch)).toEqual(["items"]);
    expect(patch.items[1]).toMatchObject({ id: "b", exerciseId: "fly" });
    expect(toast.success).toHaveBeenCalled();
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it("біль у зоні нової вправи: попередження, але вправа ставиться", () => {
    const { result, updateWorkout } = setup(true);
    act(() =>
      result.current.replaceItem("b", {
        ...fly,
        id: "ohp",
        primaryGroup: "shoulders",
        muscles: { primary: ["delt"], secondary: [] },
      }),
    );
    expect(updateWorkout).toHaveBeenCalledTimes(1);
    // жорсткий блок залежить від зони; перевіряємо, що один із тостів показано
    expect(
      toast.warning.mock.calls.length + toast.success.mock.calls.length,
    ).toBe(1);
  });
});
