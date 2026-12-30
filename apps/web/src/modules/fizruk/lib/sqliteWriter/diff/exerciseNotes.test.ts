import { describe, expect, it } from "vitest";

import { diffExerciseNotesOps } from "./exerciseNotes";

describe("diffExerciseNotesOps", () => {
  it("нова і змінена нотатка: upsert, однакова: нічого, зникла: delete", () => {
    expect(
      diffExerciseNotesOps(
        [
          { id: "a", note: "та сама" },
          { id: "b", note: "стара" },
          { id: "c", note: "прибрана" },
        ],
        [
          { id: "a", note: "та сама" },
          { id: "b", note: "нова" },
          { id: "d", note: "перша" },
        ],
      ),
    ).toEqual(
      expect.arrayContaining([
        { kind: "exercise-note-upsert", note: { id: "b", note: "нова" } },
        { kind: "exercise-note-upsert", note: { id: "d", note: "перша" } },
        { kind: "exercise-note-delete", exerciseId: "c" },
      ]),
    );
    expect(diffExerciseNotesOps(undefined, undefined)).toEqual([]);
  });
});
