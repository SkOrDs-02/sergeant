import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AttachmentTrainingPlan } from "@sergeant/shared";

vi.mock("./shared", () => ({
  readFizrukTemplates: vi.fn(() => [{ id: "old", name: "Старий" }]),
  persistFizrukTemplates: vi.fn(),
  persistFizrukCustomExercises: vi.fn(),
}));

import { persistFizrukCustomExercises, persistFizrukTemplates } from "./shared";
import { __resetPendingChatExercisesForTests } from "./exerciseResolve";
import {
  recordAttachmentTrainingPlan,
  trainingPlanTemplateName,
} from "./attachmentTrainingPlan";

const ex = (nameSource: string, catalogId: string | null) => ({
  nameSource,
  catalogId,
  matchConfidence: catalogId ? 0.9 : 0.3,
  sets: 3,
  reps: "8-12",
  weight: null,
  notes: null,
});

const PLAN: AttachmentTrainingPlan = {
  title: "Фулбаді",
  days: [
    {
      label: "День 1",
      exercises: [
        ex("Жим лежачи", "bench_press_barbell"),
        ex("Жим лежачи", "bench_press_barbell"),
        ex("Вправа-невидимка", null),
      ],
    },
    { label: "Відпочинок", exercises: [] },
    { label: "День 2", exercises: [ex("Присід", "squat_barbell")] },
  ],
};

beforeEach(() => {
  vi.mocked(persistFizrukTemplates).mockClear();
  vi.mocked(persistFizrukCustomExercises).mockClear();
  __resetPendingChatExercisesForTests();
});

describe("trainingPlanTemplateName", () => {
  it("назва плану й мітка дня, обрізано до 60", () => {
    expect(trainingPlanTemplateName("Фулбаді", "День 1")).toBe(
      "Фулбаді: День 1",
    );
    expect(trainingPlanTemplateName(null, "День 2")).toBe("День 2");
    expect(trainingPlanTemplateName("x".repeat(80), "Д").length).toBe(60);
  });
});

describe("recordAttachmentTrainingPlan", () => {
  it("шаблон на кожен день з вправами, нові спереду", () => {
    const res = recordAttachmentTrainingPlan(PLAN, 1_700_000_000_000);
    expect(res).toEqual({ templates: 2, exercises: 3 });
    const saved = vi.mocked(persistFizrukTemplates).mock.calls[0]![0];
    expect(saved.map((t) => t.name)).toEqual([
      "Фулбаді: День 1",
      "Фулбаді: День 2",
      "Старий",
    ]);
    // Дубль вправи в дні не множиться.
    expect(saved[0]!.exerciseIds[0]).toBe("bench_press_barbell");
    expect(saved[0]!.exerciseIds).toHaveLength(2);
    expect(saved[1]!.exerciseIds).toEqual(["squat_barbell"]);
    // Невідома вправа стала власною й записана раніше за шаблони.
    expect(persistFizrukCustomExercises).toHaveBeenCalledTimes(1);
    expect(
      vi.mocked(persistFizrukCustomExercises).mock.invocationCallOrder[0],
    ).toBeLessThan(
      vi.mocked(persistFizrukTemplates).mock.invocationCallOrder[0]!,
    );
  });

  it("план без вправ: помилка, нічого не записано", () => {
    expect(() =>
      recordAttachmentTrainingPlan({
        title: null,
        days: [{ label: "Д", exercises: [] }],
      }),
    ).toThrow();
    expect(persistFizrukTemplates).not.toHaveBeenCalled();
  });
});
