import { describe, expect, it } from "vitest";
import {
  resolveTrainingDayProtein,
  trainingDayProteinBonusG,
} from "./trainingDayGoal.js";

describe("trainingDayProteinBonusG", () => {
  it("0,3 г/кг, округлено до 5 г", () => {
    expect(trainingDayProteinBonusG(80)).toBe(25); // 24 -> 25
    expect(trainingDayProteinBonusG(70)).toBe(20); // 21 -> 20
    expect(trainingDayProteinBonusG(75)).toBe(25); // 22.5 -> 25
  });
  it("тримає межі 10..40", () => {
    expect(trainingDayProteinBonusG(30)).toBe(10); // 9 -> 10
    expect(trainingDayProteinBonusG(200)).toBe(40); // 60 -> 40
  });
  it("без ваги або з сміттям - 20 г", () => {
    expect(trainingDayProteinBonusG(null)).toBe(20);
    expect(trainingDayProteinBonusG(undefined)).toBe(20);
    expect(trainingDayProteinBonusG(0)).toBe(20);
    expect(trainingDayProteinBonusG(Number.NaN)).toBe(20);
  });
});

describe("resolveTrainingDayProtein", () => {
  const on = { enabled: true, isTrainingDay: true, weightKg: 80 };
  it("додає надбавку до базової цілі", () => {
    expect(resolveTrainingDayProtein({ baseProteinG: 120, ...on })).toEqual({
      proteinG: 145,
      bonusG: 25,
    });
  });
  it("без базової цілі нічого не робить", () => {
    expect(resolveTrainingDayProtein({ baseProteinG: null, ...on })).toEqual({
      proteinG: null,
      bonusG: 0,
    });
    expect(resolveTrainingDayProtein({ baseProteinG: 0, ...on })).toEqual({
      proteinG: null,
      bonusG: 0,
    });
  });
  it("вимкнено або не тренувальний день - ціль без змін", () => {
    expect(
      resolveTrainingDayProtein({ baseProteinG: 120, ...on, enabled: false }),
    ).toEqual({ proteinG: 120, bonusG: 0 });
    expect(
      resolveTrainingDayProtein({
        baseProteinG: 120,
        ...on,
        isTrainingDay: false,
      }),
    ).toEqual({ proteinG: 120, bonusG: 0 });
  });
  it("без ваги - 20 г", () => {
    expect(
      resolveTrainingDayProtein({ baseProteinG: 100, ...on, weightKg: null }),
    ).toEqual({ proteinG: 120, bonusG: 20 });
  });
});
