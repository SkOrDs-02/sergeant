/** Status: Active. Спільний контракт сигналів Хаба й тижневого звіту. */
import { describe, expect, it } from "vitest";
import {
  countModuleSignals,
  hasEnoughModuleSignals,
} from "./weeklyDigestSignals";

describe("сигнали модулів за тиждень", () => {
  it.each([
    {},
    {
      finyk: undefined,
      fizruk: undefined,
      nutrition: undefined,
      routine: undefined,
    },
    { finyk: null, fizruk: null, nutrition: null, routine: null },
    { finyk: {}, fizruk: {}, nutrition: {}, routine: {} },
    {
      finyk: { txCount: -1 },
      fizruk: { workoutsCount: 0 },
      nutrition: { daysLogged: null },
      routine: { habitCount: Number.NaN },
    },
  ])("лишає звіт без сигналу для %o", (input) => {
    expect(countModuleSignals(input)).toBe(0);
    expect(hasEnoughModuleSignals(input)).toBe(false);
  });

  it.each([
    { finyk: { txCount: 2 } },
    { fizruk: { workoutsCount: 3 } },
    { nutrition: { daysLogged: 4 } },
    { routine: { habitCount: 5 } },
  ])("рахує кожен модуль один раз для %o", (input) => {
    expect(countModuleSignals(input)).toBe(1);
    expect(hasEnoughModuleSignals(input)).toBe(true);
    expect(hasEnoughModuleSignals(input, 2)).toBe(false);
  });

  it("приймає точний поріг з кількох незалежних модулів", () => {
    const input = {
      finyk: { txCount: 12 },
      fizruk: { workoutsCount: 2 },
      nutrition: { daysLogged: 5 },
      routine: { habitCount: 8 },
    };
    expect(countModuleSignals(input)).toBe(4);
    expect(hasEnoughModuleSignals(input, 4)).toBe(true);
    expect(hasEnoughModuleSignals(input, 5)).toBe(false);
  });
});
