import { describe, expect, it } from "vitest";
import { sessionExtraCopy } from "../../lib/sessionExtraCopy";
import {
  FINISH_UNDO_WINDOW_MS,
  buildFinishConfirmSummary,
  countUnmarkedFilledSets,
  isEmptyWorkoutForFinish,
  markFilledSetsDone,
} from "./finishConfirm";

describe("buildFinishConfirmSummary (Фз-2)", () => {
  it("collects duration, exercises, done sets and volume in one line", () => {
    expect(
      buildFinishConfirmSummary({
        durationSec: 30 * 60 + 6,
        items: 1,
        doneItems: 1,
        sets: 2,
        tonnageKg: 870,
      }),
    ).toBe("30 хв · 1 вправа · 2 підходи · 870 кг×повт");
  });

  it("каже зроблені з усіх, як плитка «Вправ N з M» підсумку (рішення 2026-11-18)", () => {
    expect(
      buildFinishConfirmSummary({
        durationSec: 26,
        items: 2,
        doneItems: 1,
        sets: 1,
        tonnageKg: 336,
      }),
    ).toBe("26 с · 1 з 2 вправ · 1 підхід · 336 кг×повт");
  });

  it("drops volume when there is none and keeps seconds for a sub-minute session", () => {
    expect(
      buildFinishConfirmSummary({
        durationSec: 42,
        items: 0,
        doneItems: 0,
        sets: 0,
        tonnageKg: 0,
      }),
    ).toBe("42 с · 0 вправ · 0 підходів");
  });

  it("the undo window is the founder's ten seconds", () => {
    expect(FINISH_UNDO_WINDOW_MS).toBe(10_000);
  });
});

describe("рядки без ✓ у діалозі завершення", () => {
  const item = (sets: Array<Record<string, unknown>>) =>
    ({
      id: "i1",
      exerciseId: "bench",
      nameUk: "Жим",
      type: "strength",
      primaryGroup: "chest",
      musclesPrimary: [],
      musclesSecondary: [],
      sets,
    }) as never;

  it("рахує лише рядки зі значеннями й done:false, порожні планові — ні", () => {
    const w = {
      items: [
        item([
          { weightKg: 80.5, reps: 8, done: true },
          { weightKg: 80.5, reps: 8, done: false },
          { weightKg: 0, reps: 0, done: false },
        ]),
      ],
    } as never;
    expect(countUnmarkedFilledSets(w)).toBe(1);
    const items = markFilledSetsDone(w);
    expect(items).toHaveLength(1);
    expect(items?.[0]?.sets?.map((s) => s.done)).toEqual([true, true, false]);
  });

  it("порожнє тренування: нічого зробленого й нічого без ✓", () => {
    expect(isEmptyWorkoutForFinish({ items: [] } as never, 0)).toBe(true);
    const w = {
      items: [item([{ weightKg: 50, reps: 5, done: false }])],
    } as never;
    expect(isEmptyWorkoutForFinish(w, 0)).toBe(false);
  });

  it("розминка без ✓ не в числі попередження, але «позначити» її теж позначає", () => {
    const w = {
      items: [
        item([
          { weightKg: 20, reps: 10, done: false, setType: "warmup" },
          { weightKg: 60, reps: 5, done: false },
        ]),
      ],
    } as never;
    expect(countUnmarkedFilledSets(w)).toBe(1);
    expect(markFilledSetsDone(w)?.[0]?.sets?.map((s) => s.done)).toEqual([
      true,
      true,
    ]);
  });

  it("позначена розминка робить тренування непорожнім", () => {
    const w = {
      items: [
        item([{ weightKg: 20, reps: 10, done: true, setType: "warmup" }]),
      ],
    } as never;
    expect(isEmptyWorkoutForFinish(w, 0)).toBe(false);
  });
});

describe("копія попередження", () => {
  it("форма one несе {n}: для 21 не вийде «1 підхід»", () => {
    expect(sessionExtraCopy.unmarked.one).toContain("{n}");
  });
});
