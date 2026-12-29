// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import type { WorkoutItem } from "@sergeant/fizruk-domain";
import { useSessionItemEditing } from "./useSessionItemEditing";

const toast = { dismiss: vi.fn(), warning: vi.fn(), success: vi.fn() };
vi.mock("@shared/hooks/useToast", () => ({ useToast: () => toast }));
const undo = vi.hoisted(() => ({
  last: null as null | { msg: string; onUndo: () => void },
}));
vi.mock("@shared/lib/ui/undoToast", () => ({
  showUndoToast: (_t: unknown, o: { msg: string; onUndo: () => void }) => {
    undo.last = o;
    return 1;
  },
}));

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

beforeEach(() => {
  vi.clearAllMocks();
  undo.last = null;
});

function setup(injury = false, endedAt: string | null = null) {
  const updateWorkout = vi.fn();
  const { result } = renderHook(() =>
    useSessionItemEditing({
      workoutId: "w1",
      items,
      recBy: {},
      injurySites: new Set(injury ? (["shoulder"] as never[]) : []),
      updateWorkout,
      endedAt,
    }),
  );
  return { result, updateWorkout };
}

describe("useSessionItemEditing", () => {
  it("порядок пишеться одним записом items", () => {
    const { result, updateWorkout } = setup();
    act(() => result.current.moveItem("c", -1));
    expect(updateWorkout).toHaveBeenCalledTimes(1);
    const [id, patch] = updateWorkout.mock.calls[0]!;
    expect(id).toBe("w1");
    expect(Object.keys(patch)).toEqual(["items"]);
    expect(patch.items.map((x: WorkoutItem) => x.id)).toEqual(["a", "c", "b"]);
  });

  it("з групами: items і groups одним записом, itemIds за порядком items", () => {
    const { result, updateWorkout } = setup();
    const groups = [
      { id: "g", type: "superset" as const, itemIds: ["b", "c"], restSec: 60 },
    ];
    act(() => result.current.moveItem("b", 1, groups));
    expect(updateWorkout).toHaveBeenCalledTimes(1);
    const patch = updateWorkout.mock.calls[0]![1];
    expect(Object.keys(patch).sort()).toEqual(["groups", "items"]);
    expect(patch.items.map((x: WorkoutItem) => x.id)).toEqual(["a", "c", "b"]);
    expect(patch.groups[0].itemIds).toEqual(["c", "b"]);
  });

  it("край блоку групи: запису немає", () => {
    const { result, updateWorkout } = setup();
    const groups = [
      { id: "g", type: "superset" as const, itemIds: ["b", "c"], restSec: 60 },
    ];
    act(() => result.current.moveItem("b", -1, groups));
    expect(updateWorkout).not.toHaveBeenCalled();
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
    expect(undo.last?.msg).toBe("Вправу замінено");
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it("«Повернути» скасовує лише заміну, зберігаючи новий порядок і повторення", () => {
    const { result, updateWorkout } = setup();
    act(() => result.current.replaceItem("b", fly));
    const replaced = updateWorkout.mock.calls[0]![1].items[1];
    const edited = { ...items[0]!, sets: [{ weightKg: 42, reps: 11 }] };
    const current = { items: [items[2], replaced, edited], endedAt: null };
    updateWorkout.mockClear();
    act(() => undo.last!.onUndo());
    expect(updateWorkout).toHaveBeenCalledTimes(1);
    const patch = updateWorkout.mock.calls[0]![1];
    const next = typeof patch === "function" ? patch(current) : patch;
    expect(next.items).toEqual([items[2], items[1], edited]);
  });

  it("прибирає кнопку лише після зміни самої заміни", () => {
    const updateWorkout = vi.fn();
    const { result, rerender } = renderHook(
      (rows: WorkoutItem[]) =>
        useSessionItemEditing({
          workoutId: "w1",
          items: rows,
          recBy: {},
          injurySites: new Set(),
          updateWorkout,
        }),
      { initialProps: items },
    );
    act(() => result.current.replaceItem("b", fly));
    const replacement = updateWorkout.mock.calls[0]![1].items[1];
    rerender([structuredClone(replacement), items[0]!]);
    expect(toast.dismiss).not.toHaveBeenCalled();
    rerender([
      { ...replacement, sets: [{ weightKg: 42, reps: 8, done: true }] },
    ]);
    expect(toast.dismiss).toHaveBeenCalledWith(1);
  });
  it.each([
    { sets: [{ weightKg: 42, reps: 8, done: true }] },
    { sets: [{ weightKg: 42, reps: 0, done: false }] },
    { durationSec: 15 },
  ])("застаріле скасування не стирає правки заміни %j", (changes) => {
    const { result, updateWorkout } = setup();
    act(() => result.current.replaceItem("b", fly));
    const replaced = updateWorkout.mock.calls[0]![1].items[1];
    act(() => undo.last!.onUndo());
    const restore = updateWorkout.mock.calls[1]![1];
    expect(
      restore({ items: [{ ...replaced, ...changes }], endedAt: null }),
    ).toBeNull();
  });
  it("«Повернути» нічого не пише, коли тренування вже завершено", () => {
    const { result, updateWorkout } = setup(false, "2026-11-29T10:00:00Z");
    act(() => result.current.replaceItem("b", fly));
    updateWorkout.mockClear();
    act(() => undo.last!.onUndo());
    expect(updateWorkout).not.toHaveBeenCalled();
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
    // жорсткий блок залежить від зони; «Повернути»-тост є в будь-якому разі
    expect(undo.last).not.toBeNull();
  });
});
