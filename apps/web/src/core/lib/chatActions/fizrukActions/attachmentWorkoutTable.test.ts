import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AttachmentWorkout } from "@sergeant/shared";
import type { Workout } from "@sergeant/fizruk-domain";
import {
  __setFizrukSqliteCacheForTests,
  clearFizrukSqliteCache,
} from "../../../../modules/fizruk/lib/sqliteReader";

vi.mock("./shared", () => ({
  readFizrukWorkouts: vi.fn(() => []),
  persistFizrukWorkouts: vi.fn(),
  persistFizrukCustomExercises: vi.fn(),
  deleteFizrukWorkout: vi.fn(),
}));

import {
  persistFizrukCustomExercises,
  persistFizrukWorkouts,
  readFizrukWorkouts,
} from "./shared";
import { __resetPendingChatExercisesForTests } from "./exerciseResolve";
import {
  countTableDuplicates,
  recordAttachmentWorkoutTable,
} from "./attachmentWorkoutTable";

const persist = vi.mocked(persistFizrukWorkouts);
const read = vi.mocked(readFizrukWorkouts);

function workout(date: string, name = "Bench Press"): AttachmentWorkout {
  return {
    date,
    startTime: "18:00",
    durationSec: 3600,
    shownTotals: null,
    exercises: [
      {
        nameSource: name,
        catalogId: "bench_press_barbell",
        matchConfidence: 1,
        shownTotals: null,
        sets: [
          {
            weight: 60,
            reps: 10,
            durationSec: null,
            distanceM: null,
            setType: null,
            rpe: null,
            file: null,
          },
        ],
      },
    ],
  };
}

const NOW = new Date(2026, 11, 13, 10, 0).getTime();

beforeEach(() => {
  vi.clearAllMocks();
  read.mockReturnValue([]);
  __resetPendingChatExercisesForTests();
  clearFizrukSqliteCache();
  __setFizrukSqliteCacheForTests({});
});

describe("recordAttachmentWorkoutTable", () => {
  it("honors explicit creation even for an exact catalog name and shares the new ID across the table", () => {
    const workouts = [workout("2026-12-01"), workout("2026-12-03")];
    for (const w of workouts) w.exercises[0]!.catalogId = "__new__";
    recordAttachmentWorkoutTable({ workouts, skippedRows: 0 }, NOW);

    const created = vi.mocked(persistFizrukCustomExercises).mock.lastCall?.[0];
    expect(created).toHaveLength(1);
    const id = created?.[0]?.id;
    expect(id).toMatch(/^custom_/);
    expect(
      persist.mock.lastCall?.[0].map((w) => w.items[0]?.exerciseId),
    ).toEqual([id, id]);
  });

  it("пише всі тренування одним збереженням, новіші першими", () => {
    const r = recordAttachmentWorkoutTable(
      {
        workouts: [workout("2026-12-01"), workout("2026-12-03")],
        skippedRows: 0,
      },
      NOW,
    );
    expect(r).toEqual({ written: 2, duplicates: 0, sets: 2 });
    expect(persist).toHaveBeenCalledTimes(1);
    const saved = persist.mock.calls[0]![0] as Workout[];
    expect(saved.map((w) => w.startedAt.slice(0, 10))).toEqual([
      "2026-12-03",
      "2026-12-01",
    ]);
    expect(saved[0]!.endedAt).not.toBeNull();
  });

  it("день, за який уже є тренування, пропускається", () => {
    const existing = {
      id: "w_old",
      startedAt: new Date(2026, 11, 1, 9, 0).toISOString(),
      endedAt: new Date(2026, 11, 1, 10, 0).toISOString(),
      items: [],
    } as unknown as Workout;
    read.mockReturnValue([existing]);
    const table = {
      workouts: [workout("2026-12-01"), workout("2026-12-02")],
      skippedRows: 0,
    };
    expect(countTableDuplicates(table, NOW)).toBe(1);
    const r = recordAttachmentWorkoutTable(table, NOW);
    expect(r.written).toBe(1);
    expect(r.duplicates).toBe(1);
    const saved = persist.mock.calls[0]![0] as Workout[];
    expect(saved).toHaveLength(2);
    expect(saved.some((w) => w.id === "w_old")).toBe(true);
  });

  it("повтор того самого файлу нічого не пише", () => {
    read.mockReturnValue([
      {
        id: "w1",
        startedAt: new Date(2026, 11, 1, 18, 0).toISOString(),
        items: [],
      } as unknown as Workout,
    ]);
    const r = recordAttachmentWorkoutTable(
      { workouts: [workout("2026-12-01")], skippedRows: 0 },
      NOW,
    );
    expect(r).toEqual({ written: 0, duplicates: 1, sets: 0 });
    expect(persist).not.toHaveBeenCalled();
    expect(persistFizrukCustomExercises).not.toHaveBeenCalled();
  });

  it("нова назва вправи стає власною вправою до тренувань", () => {
    const w = workout("2026-12-02", "Жим гантелей на лаві під кутом 30");
    w.exercises[0]!.catalogId = null;
    recordAttachmentWorkoutTable({ workouts: [w], skippedRows: 0 }, NOW);
    const order = [
      vi.mocked(persistFizrukCustomExercises).mock.invocationCallOrder[0]!,
      persist.mock.invocationCallOrder[0]!,
    ];
    expect(order[0]).toBeLessThan(order[1]!);
  });
});
