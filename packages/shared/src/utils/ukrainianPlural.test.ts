import { describe, it, expect } from "vitest";
import {
  formatRetryWait,
  pluralDays,
  pluralExercises,
  pluralHabits,
  pluralMinutes,
  pluralSeconds,
  pluralTimes,
  pluralUa,
} from "./ukrainianPlural";

describe("pluralDays", () => {
  it("one: 1, 21, 31, 101", () => {
    expect(pluralDays(1)).toBe("день");
    expect(pluralDays(21)).toBe("день");
    expect(pluralDays(31)).toBe("день");
    expect(pluralDays(101)).toBe("день");
  });

  it("few: 2-4, 22-24, 32-34", () => {
    expect(pluralDays(2)).toBe("дні");
    expect(pluralDays(3)).toBe("дні");
    expect(pluralDays(4)).toBe("дні");
    expect(pluralDays(22)).toBe("дні");
    expect(pluralDays(34)).toBe("дні");
  });

  it("many: 5-20, 25-30, 100, 111-114", () => {
    expect(pluralDays(0)).toBe("днів");
    expect(pluralDays(5)).toBe("днів");
    expect(pluralDays(10)).toBe("днів");
    expect(pluralDays(11)).toBe("днів");
    expect(pluralDays(12)).toBe("днів");
    expect(pluralDays(13)).toBe("днів");
    expect(pluralDays(14)).toBe("днів");
    expect(pluralDays(20)).toBe("днів");
    expect(pluralDays(25)).toBe("днів");
    expect(pluralDays(100)).toBe("днів");
    expect(pluralDays(111)).toBe("днів");
    expect(pluralDays(114)).toBe("днів");
  });

  it("симетрично для негативних значень", () => {
    expect(pluralDays(-1)).toBe("день");
    expect(pluralDays(-3)).toBe("дні");
    expect(pluralDays(-11)).toBe("днів");
  });

  it("pluralTimes: 1 раз / 2-4 рази / 5+ разів", () => {
    expect(pluralTimes(1)).toBe("раз");
    expect(pluralTimes(21)).toBe("раз");
    expect(pluralTimes(2)).toBe("рази");
    expect(pluralTimes(3)).toBe("рази");
    expect(pluralTimes(4)).toBe("рази");
    expect(pluralTimes(22)).toBe("рази");
    expect(pluralTimes(0)).toBe("разів");
    expect(pluralTimes(5)).toBe("разів");
    expect(pluralTimes(11)).toBe("разів");
    expect(pluralTimes(14)).toBe("разів");
    expect(pluralTimes(25)).toBe("разів");
  });

  it("pluralExercises: 1 вправа / 2-4 вправи / 5+ вправ", () => {
    expect(pluralExercises(1)).toBe("вправа");
    expect(pluralExercises(21)).toBe("вправа");
    expect(pluralExercises(2)).toBe("вправи");
    expect(pluralExercises(4)).toBe("вправи");
    expect(pluralExercises(0)).toBe("вправ");
    expect(pluralExercises(5)).toBe("вправ");
    expect(pluralExercises(11)).toBe("вправ");
  });

  it("pluralHabits: 1 звичка / 2-4 звички / 5+ звичок", () => {
    expect(pluralHabits(1)).toBe("звичка");
    expect(pluralHabits(21)).toBe("звичка");
    expect(pluralHabits(2)).toBe("звички");
    expect(pluralHabits(4)).toBe("звички");
    expect(pluralHabits(0)).toBe("звичок");
    expect(pluralHabits(5)).toBe("звичок");
    expect(pluralHabits(13)).toBe("звичок");
  });

  it("pluralSeconds: 1 секунду / 2-4 секунди / 5+ секунд (rate-limit retry copy)", () => {
    expect(pluralSeconds(1)).toBe("секунду");
    expect(pluralSeconds(21)).toBe("секунду");
    expect(pluralSeconds(2)).toBe("секунди");
    expect(pluralSeconds(4)).toBe("секунди");
    expect(pluralSeconds(0)).toBe("секунд");
    expect(pluralSeconds(5)).toBe("секунд");
    expect(pluralSeconds(11)).toBe("секунд");
    expect(pluralSeconds(60)).toBe("секунд");
  });

  it("pluralMinutes: 1 хвилину / 2-4 хвилини / 5+ хвилин", () => {
    expect(pluralMinutes(1)).toBe("хвилину");
    expect(pluralMinutes(21)).toBe("хвилину");
    expect(pluralMinutes(2)).toBe("хвилини");
    expect(pluralMinutes(15)).toBe("хвилин");
    expect(pluralMinutes(11)).toBe("хвилин");
  });

  it("працює як загальний helper на інших формах", () => {
    const forms = { one: "година", few: "години", many: "годин" };
    expect(pluralUa(1, forms)).toBe("година");
    expect(pluralUa(3, forms)).toBe("години");
    expect(pluralUa(7, forms)).toBe("годин");
    expect(pluralUa(12, forms)).toBe("годин");
  });
});

describe("formatRetryWait", () => {
  it.each([
    [1, "1 секунду"],
    [3, "3 секунди"],
    [45, "45 секунд"],
    [59, "59 секунд"],
    [60, "1 хвилину"],
    [61, "2 хвилини"],
    [120, "2 хвилини"],
    [300, "5 хвилин"],
    [890, "15 хвилин"],
    [891, "15 хвилин"],
    [1260, "21 хвилину"],
  ])("%i с → «через %s»", (sec, expected) => {
    expect(formatRetryWait(sec)).toBe(expected);
  });

  it("дробові й нульові секунди не обіцяють менше за секунду", () => {
    expect(formatRetryWait(0)).toBe("1 секунду");
    expect(formatRetryWait(44.2)).toBe("45 секунд");
  });
});
