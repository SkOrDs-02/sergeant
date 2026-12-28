// @vitest-environment jsdom
/** Status: Active. Відновлення тренування після виходу на хаб. */
import type { Workout } from "@sergeant/fizruk-domain";
import { restoreWorkoutDetached } from "../lib/restoreWorkoutDetached";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import { useWorkouts } from "./useWorkouts";
import {
  createTestSqlite,
  type TestSqliteHandle,
} from "../lib/sqliteWriter/__tests__/testSqlite";
import {
  afterFizrukWrites,
  registerFizrukDualWriteContext,
} from "../lib/sqliteWriter/index";
import {
  clearFizrukSqliteCache,
  getCachedFizrukSqliteState,
} from "../lib/sqliteReader";

let owner: string;
let db: TestSqliteHandle;
let teardown: () => void;
const notes = () =>
  getCachedFizrukSqliteState()
    .workouts.map((m) => m.note)
    .sort();
const drain = async () => {
  await afterFizrukWrites(() => {});
};
beforeEach(async () => {
  owner = "user-a";
  db = await createTestSqlite();
  let tick = 0;
  teardown = registerFizrukDualWriteContext({
    getMigrationClient: async () => db.client,
    getUserId: () => owner,
    getNow: () => new Date(1800000000000 + tick++).toISOString(),
  });
});
afterEach(() => {
  teardown();
  clearFizrukSqliteCache();
  db.close();
});

const workout: Workout = {
  id: "w_753",
  startedAt: "2026-12-27T08:00:00Z",
  endedAt: "2026-12-27T09:00:00Z",
  items: [],
  groups: [],
  warmup: null,
  cooldown: null,
  note: "A",
};
it.each(["history", "summary", "edited", "immediate"])(
  "повернення тренування з хаба (%s)",
  async (mode) => {
    const first = renderHook(() => useWorkouts());
    await act(async () => {
      first.result.current.restoreWorkout(workout);
      await drain();
    });
    expect(notes()).toEqual(["A"]);
    const restore =
      mode === "history"
        ? first.result.current.restoreWorkout
        : restoreWorkoutDetached;
    act(() => first.result.current.deleteWorkout(workout.id));
    first.unmount();
    if (mode !== "immediate") {
      await drain();
      expect(notes()).toEqual([]);
      const second = renderHook(() => useWorkouts());
      await act(async () => {
        second.result.current.restoreWorkout({
          ...workout,
          id: mode === "edited" ? workout.id : "w_second",
          note: "B",
        });
        await drain();
      });
      expect(notes()).toEqual(["B"]);
      second.unmount();
    }
    restore(workout);
    await drain();
    expect(notes()).toEqual(
      mode === "edited" ? ["B"] : mode === "immediate" ? ["A"] : ["A", "B"],
    );
  },
);

it.each(["none", "active", "ended", "long"])(
  "скасування активного тренування, наступне %s",
  async (mode) => {
    const a = { ...workout, endedAt: null };
    const first = renderHook(() => useWorkouts());
    await act(async () => {
      first.result.current.restoreWorkout(a);
      await drain();
    });
    expect(notes()).toEqual(["A"]);
    act(() => first.result.current.deleteWorkout(a.id));
    first.unmount();
    await drain();
    expect(notes()).toEqual([]);
    if (mode !== "none") {
      const second = renderHook(() => useWorkouts());
      await act(async () => {
        second.result.current.restoreWorkout({
          ...workout,
          id: "w_B",
          endedAt:
            mode === "active" || mode === "long" ? null : workout.endedAt,
          note: "B",
        });
        await drain();
      });
      second.unmount();
    }
    let notified = 0;
    const discardedAt = Date.parse(
      mode === "long" ? "2026-12-28T09:00:00Z" : "2026-12-27T09:00:00Z",
    );
    restoreWorkoutDetached(a, {
      discardedAt,
      onFinished: () => {
        notified++;
      },
    });
    await drain();
    expect(notes()).toEqual(mode === "none" ? ["A"] : ["A", "B"]);
    expect(
      getCachedFizrukSqliteState()
        .workouts.filter((w) => !w.endedAt)
        .map((w) => w.note),
    ).toEqual([mode === "active" || mode === "long" ? "B" : "A"]);
    const conflict = mode === "active" || mode === "long";
    expect(notified).toBe(conflict ? 1 : 0);
    if (conflict)
      expect(
        getCachedFizrukSqliteState().workouts.find((w) => w.id === a.id)
          ?.endedAt,
      ).toBe(
        mode === "long"
          ? "2026-12-27T20:00:00.000Z"
          : "2026-12-27T09:00:00.000Z",
      );
  },
);
