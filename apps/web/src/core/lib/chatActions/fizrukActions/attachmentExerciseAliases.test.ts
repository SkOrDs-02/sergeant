import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AttachmentWorkout } from "@sergeant/shared";

const state = vi.hoisted(() => ({
  aliases: {} as Record<string, string>,
  refreshedAt: "2026-12-13T00:00:00.000Z" as string | null,
}));

vi.mock("../../../../modules/fizruk/lib/sqliteReader", () => ({
  getCachedFizrukSqliteState: () => ({
    refreshedAt: state.refreshedAt,
    exerciseAliases: state.aliases,
  }),
}));
vi.mock("../../../../modules/fizruk/lib/sqliteWriter/index", () => ({
  triggerFizrukDualWrite: vi.fn(),
}));
vi.mock(
  "../../../../modules/fizruk/lib/fizrukDualWriteState",
  async (orig) => ({
    ...(await orig<object>()),
    peekFizrukDualWriteState: () => null,
  }),
);

import { triggerFizrukDualWrite } from "../../../../modules/fizruk/lib/sqliteWriter/index";
import {
  exerciseAliasKey,
  rememberExerciseAliases,
  withExerciseAliases,
} from "./attachmentExerciseAliases";

const trigger = vi.mocked(triggerFizrukDualWrite);

function workout(names: string[]): AttachmentWorkout {
  return {
    date: "2026-11-30",
    startTime: null,
    durationMin: null,
    exercises: names.map((nameSource) => ({
      nameSource,
      catalogId: null,
      matchConfidence: 0.3,
      sets: [],
    })),
  } as unknown as AttachmentWorkout;
}

beforeEach(() => {
  state.aliases = {};
  state.refreshedAt = "2026-12-13T00:00:00.000Z";
  trigger.mockReset();
});

describe("exerciseAliasKey", () => {
  it("нижній регістр, один апостроф, стиснуті пробіли", () => {
    expect(exerciseAliasKey("  Тяга   ВЕРХНЬОГО блоку ")).toBe(
      "тяга верхнього блоку",
    );
    expect(exerciseAliasKey("Обʼєм")).toBe(exerciseAliasKey("Об'єм"));
  });
});

describe("withExerciseAliases", () => {
  it("скидає отриманий від розпізнавання маркер ручного створення", () => {
    const w = workout(["Жим лежа"]);
    w.exercises[0]!.catalogId = "__new__";
    w.exercises[0]!.matchConfidence = 1;
    const out = withExerciseAliases(w, new Set());
    expect(out.exercises[0]).toMatchObject({
      catalogId: null,
      matchConfidence: 0,
    });
  });

  it("підставляє вправу з памʼяті, якщо вона є в каталозі", () => {
    state.aliases = { "тяга верхнего блока": "lat-pulldown-wide" };
    const out = withExerciseAliases(
      workout(["Тяга верхнего блока", "Жим лежа"]),
      new Set(["lat-pulldown-wide"]),
    );
    expect(out.exercises[0]).toMatchObject({
      catalogId: "lat-pulldown-wide",
      matchConfidence: 1,
    });
    expect(out.exercises[1]!.catalogId).toBeNull();
  });

  it("пропускає вправу, якої більше немає в каталозі", () => {
    state.aliases = { "жим лежа": "gone" };
    const w = workout(["Жим лежа"]);
    expect(withExerciseAliases(w, new Set(["bench"]))).toBe(w);
  });
});

describe("rememberExerciseAliases", () => {
  it("пише нові пари через dual-write", () => {
    state.aliases = { "жим лежа": "bench" };
    rememberExerciseAliases([
      { nameSource: "Жим лежа", exerciseId: "bench" },
      { nameSource: "Тяга верхнего блока", exerciseId: "lat-pulldown-wide" },
    ]);
    expect(trigger).toHaveBeenCalledTimes(1);
    const [prev, next] = trigger.mock.calls[0]!;
    expect(prev.exerciseAliases).toEqual([]);
    expect(next.exerciseAliases).toEqual([
      { id: "жим лежа", exerciseId: "bench" },
      { id: "тяга верхнего блока", exerciseId: "lat-pulldown-wide" },
    ]);
  });

  it("нічого не пише, коли памʼять уже така сама", () => {
    state.aliases = { "жим лежа": "bench" };
    rememberExerciseAliases([{ nameSource: "Жим  лежа", exerciseId: "bench" }]);
    expect(trigger).not.toHaveBeenCalled();
  });
});
