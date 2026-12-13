import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AttachmentMealPlan } from "@sergeant/shared";

const h = vi.hoisted(() => ({
  day: null as unknown,
  week: null as unknown,
  savedDay: [] as unknown[],
  savedWeek: [] as unknown[],
}));

vi.mock("../../../modules/nutrition/lib/planStorage", () => ({
  loadDayPlan: () => h.day,
  loadWeekPlan: () => h.week,
  saveDayPlan: (p: unknown) => h.savedDay.push(p),
  saveWeekPlan: (p: unknown) => h.savedWeek.push(p),
}));

import {
  isWeekMealPlan,
  mealPlanWouldReplace,
  planMealType,
  recordAttachmentMealPlan,
} from "./nutritionAttachmentMealPlan";

const meal = (name: string, time: string | null, kcal: number | null) => ({
  name,
  time,
  kcal,
  notes: null,
});

const DAY: AttachmentMealPlan = {
  title: "Сушка",
  days: [
    {
      label: "Понеділок",
      meals: [
        meal("Вівсянка", "08:00", 350),
        meal("Курка з рисом", "13.30", 600),
        meal("Йогурт", null, null),
      ],
    },
  ],
};

const WEEK: AttachmentMealPlan = {
  title: null,
  days: [
    { label: "Пн", meals: [meal("Вівсянка", "08:00", 350)] },
    { label: "Вт", meals: [meal("Омлет", null, 300.4)] },
  ],
};

beforeEach(() => {
  h.day = null;
  h.week = null;
  h.savedDay = [];
  h.savedWeek = [];
});

describe("planMealType", () => {
  it("тип з часу, інакше за порядком", () => {
    expect(planMealType(meal("a", "08:00", null), 2)).toBe("breakfast");
    expect(planMealType(meal("a", "19:15", null), 0)).toBe("dinner");
    expect(planMealType(meal("a", null, null), 1)).toBe("lunch");
    expect(planMealType(meal("a", "вранці", null), 5)).toBe("snack");
  });
});

describe("recordAttachmentMealPlan", () => {
  it("один день стає денним планом", () => {
    expect(isWeekMealPlan(DAY)).toBe(false);
    expect(recordAttachmentMealPlan(DAY)).toEqual({
      kind: "day",
      days: 1,
      meals: 3,
    });
    const plan = h.savedDay[0] as {
      meals: { type: string; name: string }[];
      totalKcal: number;
      note: string;
    };
    expect(plan.meals.map((m) => [m.type, m.name])).toEqual([
      ["breakfast", "Вівсянка"],
      ["lunch", "Курка з рисом"],
      ["dinner", "Йогурт"],
    ]);
    expect(plan.totalKcal).toBe(950);
    expect(plan.note).toBe("Сушка");
    expect(h.savedWeek).toHaveLength(0);
  });

  it("кілька днів стають тижневим планом", () => {
    expect(isWeekMealPlan(WEEK)).toBe(true);
    expect(recordAttachmentMealPlan(WEEK).kind).toBe("week");
    expect(h.savedWeek[0]).toEqual({
      days: [
        { label: "Пн", note: "", meals: ["08:00 Вівсянка, 350 ккал"] },
        { label: "Вт", note: "", meals: ["Омлет, 300 ккал"] },
      ],
      shoppingList: [],
    });
  });

  it("попереджає лише про план того самого виду", () => {
    expect(mealPlanWouldReplace(DAY)).toBe(false);
    h.week = { plan: {} };
    expect(mealPlanWouldReplace(DAY)).toBe(false);
    expect(mealPlanWouldReplace(WEEK)).toBe(true);
  });
});
