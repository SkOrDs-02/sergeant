/**
 * Overlay tests for `useFizrukWorkouts` (Stage 8 PR #057f-flag —
 * mobile).
 *
 * Verifies the SQLite read overlay swaps in
 * `getCachedFizrukSqliteState()` once the cache has been refreshed at
 * least once. The `feature.fizruk.sqlite_v2.read_sqlite` flag was
 * dropped — overlay читання тепер unconditional, тому "flag off" кейс
 * прибрано. Cold-cache (`refreshedAt === null`) залишається single
 * gating condition.
 */
import { act, renderHook } from "@testing-library/react-native";

import type { Workout } from "@sergeant/fizruk-domain/domain";

import { _getMMKVInstance } from "@/lib/storage";

import {
  notifyFizrukSqliteCacheRefresh,
  __resetFizrukSqliteReadGateForTests,
} from "../../lib/sqliteReadGate";
import {
  clearFizrukSqliteCache,
  getCachedFizrukSqliteState,
} from "../../lib/sqliteReader";
import { useFizrukWorkouts } from "../useFizrukWorkouts";
import { triggerFizrukDualWrite } from "../../lib/sqliteWriter";
import { diffFizrukDualWriteOps } from "../../lib/sqliteWriter/diff";

jest.mock("../../lib/sqliteWriter", () => ({
  ...jest.requireActual("../../lib/sqliteWriter"),
  isFizrukDualWriteRegistered: () => true,
  triggerFizrukDualWrite: jest.fn(),
}));

const trigger = jest.mocked(triggerFizrukDualWrite);
const operations = () =>
  trigger.mock.calls.flatMap(([prev, next]) =>
    diffFizrukDualWriteOps(prev, next),
  );

/**
 * Force the cache into a "warm" state with the given workouts. We
 * can't call the real `refreshFizrukSqliteState()` here without a
 * SQLite client, but we don't need to — the overlay only reads
 * `getCachedFizrukSqliteState()`. Mutating the underlying object via
 * the live reference keeps `cache.refreshedAt` non-null and exposes
 * the workouts to the next overlay render.
 */
function seedCache(workouts: Workout[]): void {
  const live = getCachedFizrukSqliteState() as {
    workouts: Workout[];
    customExercises: unknown[];
    measurements: unknown[];
    refreshedAt: string | null;
  };
  live.workouts = workouts;
  live.customExercises = [];
  live.measurements = [];
  live.refreshedAt = new Date().toISOString();
}

function makeWorkout(id: string, startedAt: string): Workout {
  return {
    id,
    startedAt,
    endedAt: null,
    note: "",
    items: [],
    groups: [],
    warmup: null,
    cooldown: null,
  };
}

beforeEach(() => {
  trigger.mockReset();
  _getMMKVInstance().clearAll();
  clearFizrukSqliteCache();
  __resetFizrukSqliteReadGateForTests();
});

describe("useFizrukWorkouts — SQLite read overlay (Stage 8 PR #057f-flag)", () => {
  it("keeps an optimistic workout after a failed dispatch and reads zero-valued timing from SQLite", () => {
    const { result } = renderHook(useFizrukWorkouts);
    trigger.mockImplementationOnce(() => {
      throw new Error("SQLite unavailable");
    });
    act(() => {
      result.current.createWorkout({ startedAt: "2026-02-03T09:00:00Z" });
    });
    expect(result.current.workouts[0]?.startedAt).toBe("2026-02-03T09:00:00Z");

    const workout = makeWorkout("timed", "2026-02-02T09:00:00Z");
    const unnamedExercise = {
      exerciseId: "",
      nameUk: "",
      primaryGroup: "",
      musclesPrimary: [],
      musclesSecondary: [],
    };
    seedCache([
      {
        ...workout,
        items: [
          {
            ...unnamedExercise,
            id: "cardio",
            durationSec: 0,
            distanceM: 0,
            type: "distance",
          },
          {
            ...unnamedExercise,
            id: "old-strength",
            type: "strength",
            sets: [{ weightKg: 0, reps: 10 }],
          },
        ],
      },
    ]);
    act(() => notifyFizrukSqliteCacheRefresh());
    expect(result.current.workouts).toMatchObject([
      {
        ...workout,
        items: [
          { id: "cardio", durationSec: 0, distanceM: 0, type: "distance" },
          { id: "old-strength", sets: [{ weightKg: 0, reps: 10 }] },
        ],
      },
    ]);
  });
  it("dispatches deletion even before a newly created workout reaches the cache", () => {
    seedCache([]);
    const { result } = renderHook(useFizrukWorkouts);
    act(() => {
      const workout = result.current.createWorkout();
      result.current.deleteWorkout(workout.id);
    });
    expect(result.current.workouts).toEqual([]);
    expect(operations().map(({ kind }) => kind)).toEqual([
      "workout-upsert",
      "workout-delete",
    ]);
  });

  it("preserves set details and wellbeing when editing a note", () => {
    const recorded: Workout = {
      ...makeWorkout("recorded", "2026-01-01T00:00:00Z"),
      items: [
        {
          id: "squat",
          exerciseId: "squat",
          nameUk: "Присідання",
          primaryGroup: "legs",
          musclesPrimary: ["quads"],
          musclesSecondary: ["glutes"],
          type: "strength" as const,
          measure: "weight_reps",
          sets: [
            { weightKg: 50, reps: 8, rpe: 7, done: false, setType: "warmup" },
          ],
        },
        {
          id: "rower",
          exerciseId: "rower",
          nameUk: "Веслування",
          primaryGroup: "cardio",
          musclesPrimary: [],
          musclesSecondary: [],
          type: "distance",
          measure: "distance_time",
          sets: [
            {
              weightKg: 0,
              reps: 0,
              done: true,
              distanceM: 250,
              durationSec: 60,
            },
          ],
        },
      ],
      wellbeing: { energy: 4, mood: 3 },
    };
    seedCache([recorded, makeWorkout("untouched", "2026-01-02T00:00:00Z")]);
    const { result } = renderHook(useFizrukWorkouts);
    act(() =>
      result.current.updateWorkout(recorded.id, { note: "Ранкове тренування" }),
    );
    expect(operations()).toEqual([
      {
        kind: "workout-upsert",
        workout: expect.objectContaining({
          id: recorded.id,
          note: "Ранкове тренування",
          wellbeing: recorded.wellbeing,
          items: recorded.items.map(({ measure, sets }) =>
            expect.objectContaining({ measure, sets }),
          ),
        }),
      },
    ]);
  });

  it("adds, edits and removes exercises, prunes groups and ends only once", () => {
    const { result } = renderHook(useFizrukWorkouts);
    act(() => {
      const w = result.current.createWorkout({
        startedAt: "2026-01-01T00:00:00Z",
      });
      const row = result.current.addItem(w.id, {
        type: "distance",
        distanceM: 0,
        durationSec: 0,
      });
      expect(row).toMatch(/^i_/);
      result.current.addItem(w.id, { id: "third" });
      result.current.addItem(w.id, { id: "first" });
      result.current.updateWorkout(w.id, {
        groups: [
          { id: "three", itemIds: ["first", row!, "third"] },
          { id: "two", itemIds: ["first", row!] },
        ],
      });
      result.current.updateItem(w.id, row!, {
        distanceM: 500,
        durationSec: 90,
      });
      result.current.removeItem(w.id, "first");
      const ended = result.current.endWorkout(w.id);
      expect(ended).toMatchObject({
        endedAt: expect.any(String),
        groups: [{ id: "three", itemIds: [row, "third"] }],
        items: [
          { id: row, distanceM: 500, durationSec: 90, type: "distance" },
          { id: "third" },
        ],
      });
      const writes = trigger.mock.calls.length;
      expect(result.current.endWorkout(w.id)).toBe(ended);
      expect(trigger).toHaveBeenCalledTimes(writes);
    });
    expect(result.current.workouts).toHaveLength(1);
  });

  it("ignores missing targets and restores a deleted workout once", () => {
    const older = makeWorkout("older", "2026-01-01T00:00:00Z");
    const recent = makeWorkout("recent", "2026-02-01T00:00:00Z");
    seedCache([older, recent]);
    const { result } = renderHook(useFizrukWorkouts);
    const initial = result.current.workouts;
    act(() => {
      result.current.updateWorkout("missing", { note: "Пропущено" });
      result.current.deleteWorkout("missing");
      expect(result.current.endWorkout("missing")).toBeNull();
      expect(result.current.addItem("missing", { id: "new" })).toBeNull();
      result.current.updateItem("missing", "item", {});
      result.current.updateItem(older.id, "missing", {});
      result.current.removeItem("missing", "item");
      result.current.removeItem(older.id, "missing");
      result.current.restoreWorkout(older);
    });
    expect(result.current.workouts).toBe(initial);
    expect(trigger).not.toHaveBeenCalled();

    act(() => {
      result.current.deleteWorkout(recent.id);
      result.current.restoreWorkout(recent);
      result.current.restoreWorkout(recent);
    });
    expect(result.current.workouts.map(({ id }) => id)).toEqual([
      recent.id,
      older.id,
    ]);
    expect(trigger).toHaveBeenCalledTimes(2);
  });
  it("does NOT overlay when the cache is cold (refreshedAt === null)", () => {
    // Cache is cold (default state).
    expect(getCachedFizrukSqliteState().refreshedAt).toBeNull();

    const { result } = renderHook(() => useFizrukWorkouts());
    const emptyWorkouts = result.current.workouts;
    act(() => notifyFizrukSqliteCacheRefresh());

    // Empty MMKV → empty workouts. Overlay refused to swap because
    // `refreshedAt === null` (boot has not run / cache not warm).
    expect(result.current.workouts).toEqual([]);
    expect(result.current.workouts).toBe(emptyWorkouts);
  });

  it("overlays SQLite workouts on render when cache is warm", () => {
    seedCache([
      makeWorkout("w-recent", "2026-01-02T00:00:00Z"),
      makeWorkout("w-older", "2026-01-01T00:00:00Z"),
    ]);

    const { result } = renderHook(() => useFizrukWorkouts());

    const ids = result.current.workouts.map((w) => w.id);
    expect(ids).toEqual(["w-recent", "w-older"]);
  });

  it("re-overlays after notifyFizrukSqliteCacheRefresh fires (cache update)", () => {
    seedCache([makeWorkout("w-1", "2026-01-01T00:00:00Z")]);

    const { result } = renderHook(() => useFizrukWorkouts());
    expect(result.current.workouts.map((w) => w.id)).toEqual(["w-1"]);

    seedCache([
      makeWorkout("w-2", "2026-01-02T00:00:00Z"),
      makeWorkout("w-3", "2026-01-03T00:00:00Z"),
    ]);
    act(() => {
      notifyFizrukSqliteCacheRefresh();
    });

    const ids = result.current.workouts.map((w) => w.id);
    expect(ids.sort()).toEqual(["w-2", "w-3"]);
  });
});
