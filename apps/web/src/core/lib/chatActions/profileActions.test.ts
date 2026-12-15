// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const prefs = vi.hoisted(() => ({ reminderEnabled: false, ready: true }));

vi.mock("../../../modules/nutrition/lib/nutritionStorage", () => ({
  loadNutritionPrefs: vi.fn(() => ({})),
  loadNutritionLog: vi.fn(() => ({})),
  loadLatestNutritionPrefs: vi.fn(() => ({
    reminderEnabled: prefs.reminderEnabled,
  })),
  patchNutritionPrefs: vi.fn((p: { reminderEnabled?: boolean }) => {
    if (!prefs.ready) return false;
    prefs.reminderEnabled = p.reminderEnabled === true;
    return true;
  }),
}));
vi.mock("../../profile/profileWriteThrough", () => ({
  pushBiometricsToServer: vi.fn(async () => {}),
}));

import { readBiometrics, writeBiometricsPatch } from "../../profile/biometrics";
import { loadRoutineState } from "../../../modules/routine/lib/routineStorage";
import {
  clearSqliteCompletionsCache,
  clearSqliteRoutineStateCache,
} from "../../../modules/routine/lib/sqliteReader";
import { handleCrossAction } from "./crossActions";
import { biometricsProfile } from "./profileActions";
import { suggestMealText, planMealsText } from "./nutritionAdvice";
import type { ChatAction, ChatActionResult } from "./types";

function run(action: ChatAction): { result: string; undo?: () => void } {
  const out: ChatActionResult | undefined = handleCrossAction(action);
  if (out == null) throw new Error("handler returned undefined");
  return typeof out === "string" ? { result: out } : out;
}

function setPermission(value: string | undefined) {
  if (value === undefined) {
    // @ts-expect-error прибираємо стаб між тестами
    delete globalThis.Notification;
  } else {
    Object.defineProperty(globalThis, "Notification", {
      value: { permission: value },
      configurable: true,
    });
  }
}

beforeEach(() => {
  localStorage.clear();
  clearSqliteCompletionsCache();
  clearSqliteRoutineStateCache();
  prefs.reminderEnabled = false;
  prefs.ready = true;
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-04-22T12:00:00"));
});
afterEach(() => {
  setPermission(undefined);
  vi.useRealTimers();
});

describe("set_profile", () => {
  it("пише названі поля й повертає їх undo, решту не чіпає", () => {
    writeBiometricsPatch({ sex: "male" });
    const out = run({
      name: "set_profile",
      input: {
        height_cm: 182,
        birth_date: "1990-05-03",
        activity_level: "moderate",
      },
    });
    expect(out.result).toContain("зріст 182 см");
    expect(out.result).toContain("35 р.");
    expect(readBiometrics()).toMatchObject({
      heightCm: 182,
      birthDate: "1990-05-03",
      sex: "male",
      activityLevel: "moderate",
    });
    out.undo?.();
    expect(readBiometrics()).toMatchObject({
      heightCm: null,
      birthDate: null,
      sex: "male",
      activityLevel: null,
    });
  });

  it.each([
    [{ height_cm: 20 }, "Зріст"],
    [{ birth_date: "2099-01-01" }, "Дата народження"],
    [{ birth_date: "1990-13-45" }, "Дата народження"],
    [{ sex: "other" }, "Стать"],
    [{ activity_level: "extreme" }, "активності"],
    [{}, "Немає що записати"],
  ])("відхиляє %j без змін", (input, text) => {
    const out = run({ name: "set_profile", input });
    expect(out.result).toContain(text);
    expect(out.undo).toBeUndefined();
    expect(readBiometrics().heightCm).toBeNull();
  });
});

describe("my_profile: біометрія", () => {
  it("порожній профіль називає, чого бракує, і не вигадує значень", () => {
    const bio = biometricsProfile();
    expect(bio.anySet).toBe(false);
    expect(bio.lines).toEqual([]);
    expect(bio.note).toContain("зріст");
    expect(bio.note).toContain("set_profile");
  });

  it("задані поля йдуть рядками з міткою здоровʼя (для healthGate)", () => {
    writeBiometricsPatch({
      heightCm: 180,
      birthDate: "1990-05-03",
      sex: "female",
      activityLevel: "light",
      weightKg: 70,
    });
    const bio = biometricsProfile();
    expect(bio.anySet).toBe(true);
    expect(bio.lines.every((l) => l.startsWith("  - [Здоровʼя] "))).toBe(true);
    expect(bio.lines.join("\n")).toContain("Зріст: 180 см");
    expect(bio.lines.join("\n")).toContain("Стать: жіноча");
    // Модель бачить вік, а не дату народження (аудит 2026-12-15, M7).
    expect(bio.lines.join("\n")).toMatch(/Вік: \d+ р\.$/m);
    expect(bio.lines.join("\n")).not.toContain("1990");
    expect(bio.note).toBe("");
  });
});

describe("поради з їжі беруть норму з профілю", () => {
  it("без цілі й без профілю не вигадують норму та кажуть, чого бракує", () => {
    const text = suggestMealText({});
    expect(text).toContain("Ціль не задана");
    expect(text).toContain("У профілі бракує");
    expect(planMealsText({})).toContain("У профілі бракує");
  });

  it("без цілі, але з повним профілем дають позначену оцінку", () => {
    writeBiometricsPatch({
      heightCm: 180,
      birthDate: "1990-05-03",
      sex: "male",
      activityLevel: "moderate",
      weightKg: 80,
    });
    const suggest = suggestMealText({});
    expect(suggest).toContain("оцінка норми за профілем");
    expect(suggest).toContain("не ціль людини");
    const plan = planMealsText({ meals_count: 3 });
    expect(plan).toContain("оцінка норми за профілем, не ціль людини");
    expect(plan).toMatch(/2\s720 ккал\/день/);
  });
});

describe("notification_settings", () => {
  it("без enabled показує стан тумблерів і дозвіл", () => {
    setPermission("default");
    const { result } = run({ name: "notification_settings", input: {} });
    expect(result).toContain("нагадування про звички: вимкнено");
    expect(result).toContain("попередження про серію під загрозою: увімкнено");
    expect(result).toContain("Дозвіл браузера на сповіщення: default");
  });

  it("вмикання без дозволу браузера відмовляє й нічого не пише", () => {
    setPermission("denied");
    const out = run({
      name: "notification_settings",
      input: { setting: "routine_reminders", enabled: true },
    });
    expect(out.result).toContain("Не вмикаю");
    expect(loadRoutineState().prefs.routineRemindersEnabled).not.toBe(true);
  });

  it("вмикає й вимикає з дозволом, undo повертає попереднє", () => {
    setPermission("granted");
    const on = run({
      name: "notification_settings",
      input: { setting: "routine_reminders", enabled: true },
    });
    expect(loadRoutineState().prefs.routineRemindersEnabled).toBe(true);
    on.undo?.();
    expect(loadRoutineState().prefs.routineRemindersEnabled).toBe(false);
    const nutrition = run({
      name: "notification_settings",
      input: { setting: "nutrition_reminder", enabled: true },
    });
    expect(prefs.reminderEnabled).toBe(true);
    nutrition.undo?.();
    expect(prefs.reminderEnabled).toBe(false);
  });

  it("вимикання дозволу не потребує; повтор каже «уже»", () => {
    setPermission("denied");
    const off = run({
      name: "notification_settings",
      input: { setting: "streak_alert", enabled: false },
    });
    expect(loadRoutineState().prefs.routineStreakAtRiskEnabled).toBe(false);
    expect(off.undo).toBeTypeOf("function");
    const again = run({
      name: "notification_settings",
      input: { setting: "streak_alert", enabled: false },
    });
    expect(again.result).toContain("уже вимкнено");
  });

  it("невідомий тумблер і enabled без тумблера не пишуть нічого", () => {
    expect(
      run({ name: "notification_settings", input: { setting: "x" } }).result,
    ).toContain("Невідомий");
    expect(
      run({ name: "notification_settings", input: { enabled: true } }).result,
    ).toContain("який тумблер");
  });

  it("Їжа ще вантажиться: не рапортує успіх", () => {
    setPermission("granted");
    prefs.ready = false;
    const out = run({
      name: "notification_settings",
      input: { setting: "nutrition_reminder", enabled: true },
    });
    expect(out.undo).toBeUndefined();
    expect(prefs.reminderEnabled).toBe(false);
  });
});
