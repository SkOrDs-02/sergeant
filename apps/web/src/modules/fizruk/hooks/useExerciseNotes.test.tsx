// @vitest-environment jsdom
/**
 * `useExerciseNotes`: постійна нотатка до вправи (спека
 * `fizruk-warmup-notes-program-weeks.md`, § 2). Мокається лише межа dual-write,
 * diff справжній (`diffFizrukDualWriteOps`), як у `useInjuries.test.tsx`.
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/sqliteWriter/index", () => ({
  triggerFizrukDualWrite: vi.fn(),
  isFizrukDualWriteRegistered: () => true,
}));

import { triggerFizrukDualWrite } from "../lib/sqliteWriter/index";
import { diffFizrukDualWriteOps } from "../lib/sqliteWriter/diff/index";
import {
  __setFizrukSqliteCacheForTests,
  clearFizrukSqliteCache,
} from "../lib/sqliteReader";
import { __resetFizrukSqliteReadGateForTests } from "../lib/sqliteReadGate";
import { useExerciseNotes } from "./useExerciseNotes";

beforeEach(() => {
  vi.mocked(triggerFizrukDualWrite).mockClear();
  __resetFizrukSqliteReadGateForTests();
  __setFizrukSqliteCacheForTests({ exerciseNotes: {} });
});
afterEach(() => {
  clearFizrukSqliteCache();
  __resetFizrukSqliteReadGateForTests();
});

function allOps() {
  return vi
    .mocked(triggerFizrukDualWrite)
    .mock.calls.flatMap(([prev, next]) => diffFizrukDualWriteOps(prev, next));
}

describe("useExerciseNotes", () => {
  it("нова нотатка пише рядок без зайвих пробілів", () => {
    const { result } = renderHook(() => useExerciseNotes());
    act(() => result.current.saveNote("plank", "  Лікті на килимку "));
    expect(result.current.notes).toEqual({ plank: "Лікті на килимку" });
    expect(allOps()).toEqual([
      {
        kind: "exercise-note-upsert",
        note: { id: "plank", note: "Лікті на килимку" },
      },
    ]);
  });

  it("порожній текст прибирає нотатку, сусідні лишаються", () => {
    __setFizrukSqliteCacheForTests({
      exerciseNotes: { plank: "Стара", squat: "Сидіння на 4" },
    });
    const { result } = renderHook(() => useExerciseNotes());
    act(() => result.current.saveNote("plank", "   "));
    expect(result.current.notes).toEqual({ squat: "Сидіння на 4" });
    expect(allOps()).toEqual([
      { kind: "exercise-note-delete", exerciseId: "plank" },
    ]);
  });

  it("той самий текст нічого не пише", () => {
    __setFizrukSqliteCacheForTests({ exerciseNotes: { plank: "Стара" } });
    const { result } = renderHook(() => useExerciseNotes());
    act(() => result.current.saveNote("plank", "Стара "));
    expect(triggerFizrukDualWrite).not.toHaveBeenCalled();
  });
});
