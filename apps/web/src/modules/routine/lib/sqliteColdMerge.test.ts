/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Явна перестановка порядку в холодному патчі (ревʼю 2026-11-29, N5).
 */
import { describe, expect, it } from "vitest";
import { defaultRoutineState } from "@sergeant/routine-domain";
import {
  applyColdPatchToOrder,
  diffColdPatch,
  emptyColdPatch,
  isColdPatchEmpty,
  mergeColdPatch,
} from "./sqliteColdMerge";

const prefs = defaultRoutineState().prefs;

describe("ColdPatch: перестановка порядку", () => {
  it("диф бачить перестановку тих самих id", () => {
    const patch = diffColdPatch(
      { prefs, habitOrder: ["x", "y"] },
      { prefs, habitOrder: ["y", "x"] },
    );
    expect(patch.orderSeq).toEqual(["y", "x"]);
    expect(isColdPatchEmpty(patch)).toBe(false);
  });

  it("додавання в кінець не є перестановкою", () => {
    const patch = diffColdPatch(
      { prefs, habitOrder: ["x"] },
      { prefs, habitOrder: ["x", "y"] },
    );
    expect(patch.orderSeq).toBeUndefined();
    expect(patch.orderAdded).toEqual(["y"]);
  });

  it("відомі id стають у заданому відносному порядку, дискові лишаються на місцях", () => {
    const patch = {
      ...emptyColdPatch(),
      orderAdded: ["x", "y"],
      orderSeq: ["y", "x"],
    };
    expect(applyColdPatchToOrder(["c", "b", "a"], patch)).toEqual([
      "c",
      "b",
      "a",
      "y",
      "x",
    ]);
    // Дискова звичка між відомими не зсувається.
    const withDisk = { ...emptyColdPatch(), orderSeq: ["a", "c"] };
    expect(applyColdPatchToOrder(["c", "b", "a"], withDisk)).toEqual([
      "a",
      "b",
      "c",
    ]);
  });

  it("id з послідовності, яких на диску немає, ігноруються", () => {
    const patch = { ...emptyColdPatch(), orderSeq: ["ghost", "b", "a"] };
    expect(applyColdPatchToOrder(["a", "b"], patch)).toEqual(["b", "a"]);
  });

  it("новіша послідовність заміщує старішу при злитті", () => {
    const older = { ...emptyColdPatch(), orderSeq: ["x", "y"] };
    const newer = { ...emptyColdPatch(), orderSeq: ["y", "x"] };
    expect(mergeColdPatch(older, newer).orderSeq).toEqual(["y", "x"]);
    expect(mergeColdPatch(older, emptyColdPatch()).orderSeq).toEqual([
      "x",
      "y",
    ]);
  });
  it("Д3: перестановка з сесії 1 не губиться, коли сесія 2 переставила інші id", () => {
    const session1 = {
      ...emptyColdPatch(),
      orderAdded: ["x", "y"],
      orderSeq: ["y", "x"],
    };
    const session2 = {
      ...emptyColdPatch(),
      orderAdded: ["z", "w"],
      orderSeq: ["w", "z"],
    };
    const merged = mergeColdPatch(session1, session2);
    expect(merged.orderSeq).toEqual(["y", "x", "w", "z"]);
    expect(applyColdPatchToOrder(["c", "b", "a"], merged)).toEqual([
      "c",
      "b",
      "a",
      "y",
      "x",
      "w",
      "z",
    ]);
  });

  it("Д3: для спільних id виграє новіша, решта старішої лишається попереду", () => {
    const older = { ...emptyColdPatch(), orderSeq: ["a", "b", "c"] };
    const newer = { ...emptyColdPatch(), orderSeq: ["c", "a"] };
    expect(mergeColdPatch(older, newer).orderSeq).toEqual(["b", "c", "a"]);
  });
});
