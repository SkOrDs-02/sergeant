import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Workout } from "@sergeant/fizruk-domain";
import {
  __setFizrukSqliteCacheForTests,
  clearFizrukSqliteCache,
} from "../../../../modules/fizruk/lib/sqliteReader";

vi.mock("@shared/lib/storage/storage", () => ({
  safeReadStringLS: vi.fn(() => null),
  safeRemoveLS: vi.fn(),
}));
vi.mock("../../hubChatUtils", () => ({ lsSet: vi.fn() }));
vi.mock("./shared", () => ({
  readFizrukWorkouts: vi.fn(() => []),
  readFizrukTemplates: vi.fn(() => []),
  readFizrukInjuries: vi.fn(() => []),
  persistFizrukWorkouts: vi.fn(),
  persistFizrukTemplates: vi.fn(),
  deleteFizrukWorkout: vi.fn(),
}));

import { safeReadStringLS } from "@shared/lib/storage/storage";
import { lsSet } from "../../hubChatUtils";
import {
  persistFizrukTemplates,
  persistFizrukWorkouts,
  readFizrukInjuries,
  readFizrukTemplates,
  readFizrukWorkouts,
} from "./shared";
import {
  saveWorkoutTemplate,
  startWorkoutFromTemplate,
} from "./workoutTemplates";
import type { ChatActionUndoableResult } from "../types";

const src = {
  id: "w1",
  startedAt: "2026-12-03T10:00:00.000Z",
  endedAt: "2026-12-03T11:00:00.000Z",
  groups: [],
  warmup: null,
  items: [
    { id: "it1", exerciseId: "deadlift", nameUk: "Станова тяга", sets: [] },
  ],
} as unknown as Workout;

const tpl = {
  id: "tpl1",
  name: "Тяга",
  exerciseIds: ["deadlift"],
  groups: [],
  updatedAt: "2026-12-01T00:00:00.000Z",
  lastUsedAt: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  clearFizrukSqliteCache();
  __setFizrukSqliteCacheForTests({});
});
afterEach(() => clearFizrukSqliteCache());

describe("saveWorkoutTemplate", () => {
  it("зберігає шаблон із вправ тренування і дає undo", () => {
    vi.mocked(readFizrukWorkouts).mockReturnValue([src]);
    const out = saveWorkoutTemplate({
      name: "save_workout_template",
      input: { workout_id: "w1", name: "Тяга" },
    }) as ChatActionUndoableResult;
    const saved = vi.mocked(persistFizrukTemplates).mock.calls[0]![0];
    expect(saved[0]).toMatchObject({ name: "Тяга", exerciseIds: ["deadlift"] });
    expect(out.result).toContain("збережено");
    expect(typeof out.undo).toBe("function");
  });

  it("відмови: немає id, назви чи тренування", () => {
    const run = (input: Record<string, unknown>) =>
      saveWorkoutTemplate({ name: "save_workout_template", input } as never);
    expect(run({ name: "x" })).toContain("workout_id");
    expect(run({ workout_id: "w1" })).toContain("назва");
    expect(run({ workout_id: "zzz", name: "x" })).toContain("не знайдено");
    expect(persistFizrukTemplates).not.toHaveBeenCalled();
  });
});

describe("startWorkoutFromTemplate", () => {
  const run = (input: Record<string, unknown>) =>
    startWorkoutFromTemplate({ name: "start_workout", input } as never);

  it("невідомий шаблон не вигадується", () => {
    expect(run({ template_id: "nope" })).toContain("Шаблон не знайдено");
    expect(persistFizrukWorkouts).not.toHaveBeenCalled();
  });

  it("стартує тренування, робить активним і оновлює lastUsedAt", () => {
    vi.mocked(readFizrukTemplates).mockReturnValue([tpl] as never);
    const out = run({ template_id: "tpl1" }) as ChatActionUndoableResult;
    expect(out.result).toContain("розпочато");
    const w = vi.mocked(persistFizrukWorkouts).mock.calls[0]![0][0]!;
    expect(w.endedAt ?? null).toBeNull();
    expect(lsSet).toHaveBeenCalled();
    const upd = vi.mocked(persistFizrukTemplates).mock.calls[0]![0][0]!;
    expect(upd.lastUsedAt).not.toBeNull();
  });

  it("не стартує, якщо вже є активне тренування", () => {
    vi.mocked(readFizrukTemplates).mockReturnValue([tpl] as never);
    vi.mocked(readFizrukWorkouts).mockReturnValue([
      { ...src, id: "act", endedAt: null },
    ]);
    vi.mocked(safeReadStringLS).mockReturnValue("act");
    expect(run({ template_id: "tpl1" })).toContain("Вже є активне");
    expect(persistFizrukWorkouts).not.toHaveBeenCalled();
  });

  it("називає вправу шаблону на зону з активною травмою", () => {
    vi.mocked(safeReadStringLS).mockReturnValue(null);
    vi.mocked(readFizrukWorkouts).mockReturnValue([]);
    vi.mocked(readFizrukTemplates).mockReturnValue([tpl] as never);
    vi.mocked(readFizrukInjuries).mockReturnValue([
      {
        id: "inj1",
        site: "spine-lumbar",
        startedAt: "2026-12-01T10:00:00.000Z",
        clearedAt: null,
      },
    ] as never);
    const out = run({ template_id: "tpl1" }) as ChatActionUndoableResult;
    expect(out.result).toContain(
      "Вправи на зони з активною травмою: Станова тяга (поперек)",
    );
  });
});
