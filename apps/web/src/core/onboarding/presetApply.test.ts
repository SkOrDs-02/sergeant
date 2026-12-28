/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const routineState = { current: null as Record<string, unknown> | null };
/** Чи підтвердив SQLite запис. Кейс `false` — недоступний dual-write. */
const durable = { ok: true };

vi.mock("@routine/lib/routineStorage", () => ({
  loadRoutineState: () => routineState.current,
  saveRoutineStateDurable: (next: Record<string, unknown>) => {
    routineState.current = next;
    return Promise.resolve(durable.ok);
  },
}));

import { anchoredTodayKey } from "@routine/lib/dayAnchor";
import { applyPreset } from "./presetApply";

describe("applyPreset", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-23T10:00:00Z"));
    routineState.current = null;
    durable.ok = true;
    vi.stubGlobal("crypto", {
      randomUUID: () => "00000000-0000-0000-0000-000000000000",
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("ignores an unknown module id", async () => {
    // @ts-expect-error invalid module id intentionally
    await expect(applyPreset("unknown", { name: "x" })).resolves.toBe(false);
    expect(routineState.current).toBeNull();
  });

  it("is a no-op for finyk / nutrition / fizruk (PresetSheet config.action path)", async () => {
    // `false` тут не помилка, а «цей модуль не пише напряму» — реальний
    // запис станеться пізніше в add-sheet-і модуля, тож СТАРТ-блок не
    // можна вважати витраченим уже зараз.
    await expect(
      applyPreset("finyk", { description: "Coffee", amount: 5000 }),
    ).resolves.toBe(false);
    await expect(
      applyPreset("nutrition", { name: "Apple", kcal: 100 }),
    ).resolves.toBe(false);
    await expect(
      applyPreset("fizruk", { name: "Run", durationMin: 30 }),
    ).resolves.toBe(false);
    expect(routineState.current).toBeNull();
  });

  it("reports failure when SQLite did not confirm the write", async () => {
    durable.ok = false;
    await expect(
      applyPreset("routine", { name: "Stretch", emoji: "run" }),
    ).resolves.toBe(false);
  });

  it("повтор після часткового запису зберігає одну звичку з тим самим id", async () => {
    const draft = { name: "Читати", habitId: "hab-retry" };
    durable.ok = false;
    expect(await applyPreset("routine", draft)).toBe(false);
    // Між спробами в кеш повернувся рядок з диска, але порядок не зберігся.
    routineState.current = { ...routineState.current, habitOrder: [] };
    durable.ok = true;
    expect(await applyPreset("routine", draft)).toBe(true);
    expect(routineState.current).toMatchObject({
      habits: [{ id: draft.habitId, name: draft.name }],
      habitOrder: [draft.habitId],
    });
  });

  it("creates a routine habit via saveRoutineStateDurable", async () => {
    await expect(
      applyPreset("routine", { name: "Stretch", emoji: "run" }),
    ).resolves.toBe(true);
    const state = routineState.current as {
      habits: Array<{ name: string; emoji: string; demo: boolean }>;
      habitOrder: string[];
      schemaVersion: number;
    };
    expect(state.habits).toHaveLength(1);
    expect(state.habits[0]).toMatchObject({
      name: "Stretch",
      emoji: "run",
      demo: false,
      recurrence: "daily",
    });
    expect(state.habitOrder).toHaveLength(1);
    expect(state.schemaVersion).toBe(3);
  });

  it("startDate звички з пресету — день ПРИСТРОЮ, а не київський (ADR-0078)", async () => {
    // 22:30 UTC: на пристрої (TZ=UTC у vitest.config.js) ще 2026-06-23, а в
    // Києві (UTC+3 влітку) уже 01:30 наступної доби — 2026-06-24. Звичка зі
    // startDate «завтра» відхиляється `dateKeyWithinHabitBounds` для сьогодні
    // і не відмічається до наступної доби пристрою.
    vi.setSystemTime(new Date("2026-06-23T22:30:00Z"));
    await expect(
      applyPreset("routine", { name: "Stretch", emoji: "run" }),
    ).resolves.toBe(true);
    const state = routineState.current as {
      habits: Array<{ startDate: string }>;
    };
    expect(state.habits[0]!.startDate).toBe("2026-06-23");
    expect(state.habits[0]!.startDate).toBe(anchoredTodayKey());
  });

  it("falls back to the default glyph and appends to existing routine habits", async () => {
    routineState.current = {
      habits: [{ id: "h0" }],
      habitOrder: ["h0"],
      prefs: { custom: true },
    };
    await applyPreset("routine", { name: "Walk" });
    const state = routineState.current as {
      habits: Array<{ emoji: string }>;
      habitOrder: string[];
      prefs: { custom: boolean };
    };
    expect(state.habits).toHaveLength(2);
    expect(state.habits[1]!.emoji).toBe("check");
    expect(state.habitOrder).toHaveLength(2);
    expect(state.prefs).toEqual({ custom: true });
  });
});
