import { describe, expect, it } from "vitest";

import {
  collectMeasureRecords,
  computeMeasureRecord,
  type MeasureHistoryEntry,
} from "./measureRecords.js";

type SetIn = Record<string, unknown>;

const entry = (
  startedAt: string,
  item: Record<string, unknown>,
): MeasureHistoryEntry => ({ workout: { startedAt }, item });

const timeItem = (secs: number[], extra: SetIn = {}) => ({
  exerciseId: "plank",
  type: "time",
  measure: "time",
  sets: secs.map((s) => ({ weightKg: 0, reps: 0, durationSec: s, ...extra })),
});

const runItem = (sets: SetIn[]) => ({
  exerciseId: "run",
  type: "distance",
  measure: "distance_time",
  sets: sets.map((s) => ({ weightKg: 0, reps: 0, ...s })),
});

describe("computeMeasureRecord", () => {
  it("силові (вага × повтори) не мають рекорду тут", () => {
    expect(
      computeMeasureRecord(
        [entry("2026-11-01", { type: "strength", sets: [{ reps: 5 }] })],
        "weight_reps",
      ),
    ).toBeNull();
  });

  it("час: найдовший ОДИН підхід, а не сума", () => {
    const rec = computeMeasureRecord(
      [
        entry("2026-11-01", timeItem([30, 45, 40])),
        entry("2026-11-08", timeItem([44])),
      ],
      "time",
    );
    expect(rec?.value).toBe(45);
    expect(rec?.at).toBe("2026-11-01");
    expect(rec?.bestPaceSecPerKm).toBeNull();
  });

  it("за рівного значення дата — рання (коли рекорд з'явився)", () => {
    const rec = computeMeasureRecord(
      [
        entry("2026-11-08", timeItem([60])),
        entry("2026-11-01", timeItem([60])),
      ],
      "time",
    );
    expect(rec?.at).toBe("2026-11-01");
  });

  it("не зараховані й розминка не рекорд", () => {
    const item = {
      ...timeItem([30]),
      sets: [
        { durationSec: 30 },
        { durationSec: 300, done: false },
        { durationSec: 200, setType: "warmup" },
      ],
    };
    expect(
      computeMeasureRecord([entry("2026-11-01", item)], "time")?.value,
    ).toBe(30);
  });

  it("порожня історія й нульові підходи дають null", () => {
    expect(computeMeasureRecord([], "time")).toBeNull();
    expect(computeMeasureRecord(undefined, "time")).toBeNull();
    expect(
      computeMeasureRecord([entry("2026-11-01", timeItem([0]))], "time"),
    ).toBeNull();
  });

  it("вага × час: рекорд — час, вага лише контекст", () => {
    const item = {
      exerciseId: "carry",
      type: "time",
      measure: "weight_time",
      sets: [
        { weightKg: 20, reps: 0, durationSec: 60 },
        { weightKg: 32, reps: 0, durationSec: 40 },
      ],
    };
    const rec = computeMeasureRecord(
      [entry("2026-11-01", item)],
      "weight_time",
    );
    expect(rec).toMatchObject({ value: 60, weightKg: 20, dimension: "time" });
  });

  it("лише розминка: запасна сума на вправі рекордом не стає", () => {
    const item = {
      exerciseId: "plank",
      type: "time",
      measure: "time",
      durationSec: 120, // дзеркало суми, з розминкою
      sets: [{ weightKg: 0, reps: 0, durationSec: 120, setType: "warmup" }],
    };
    expect(
      computeMeasureRecord([entry("2026-11-01", item)], "time"),
    ).toBeNull();
  });

  it("запис до типу виміру: сума на вправі без підходів", () => {
    const legacy = { exerciseId: "x", type: "time", durationSec: 900 };
    expect(
      computeMeasureRecord([entry("2026-10-01", legacy)], "time")?.value,
    ).toBe(900);
  });

  it("дистанція: найбільша за підхід і найкращий темп від 1 км", () => {
    const rec = computeMeasureRecord(
      [
        entry(
          "2026-11-01",
          runItem([
            { distanceM: 5000, durationSec: 1800 }, // 360 с/км
            { distanceM: 400, durationSec: 60 }, // коротка: темп не береться
          ]),
        ),
        entry("2026-11-10", runItem([{ distanceM: 8200, durationSec: 2460 }])), // 300 с/км
      ],
      "distance_time",
    );
    expect(rec).toMatchObject({
      value: 8200,
      at: "2026-11-10",
      bestPaceSecPerKm: 300,
      bestPaceAt: "2026-11-10",
      bestPaceDistanceM: 8200,
    });
  });

  it("дистанція без часу: темпу немає", () => {
    const rec = computeMeasureRecord(
      [entry("2026-11-01", runItem([{ distanceM: 3000 }]))],
      "distance_time",
    );
    expect(rec?.value).toBe(3000);
    expect(rec?.bestPaceSecPerKm).toBeNull();
  });

  it("дистанція коротша за 1 км не дає темпу", () => {
    const rec = computeMeasureRecord(
      [entry("2026-11-01", runItem([{ distanceM: 999, durationSec: 100 }]))],
      "distance_time",
    );
    expect(rec?.bestPaceSecPerKm).toBeNull();
  });

  it("вага × дистанція: без темпу, вага — контекст", () => {
    const item = {
      exerciseId: "sled",
      type: "distance",
      measure: "weight_distance",
      sets: [{ weightKg: 80, reps: 0, distanceM: 40 }],
    };
    const rec = computeMeasureRecord(
      [entry("2026-11-01", item)],
      "weight_distance",
    );
    expect(rec).toMatchObject({ value: 40, weightKg: 80 });
    expect(rec?.bestPaceSecPerKm).toBeNull();
  });

  it("лише повтори: найбільше повторів в одному підході", () => {
    const item = {
      exerciseId: "pushup",
      type: "strength",
      measure: "reps",
      sets: [{ reps: 20 }, { reps: 25 }, { reps: 22 }],
    };
    const rec = computeMeasureRecord([entry("2026-11-01", item)], "reps");
    expect(rec).toMatchObject({ value: 25, dimension: "reps" });
  });

  it("записи з іншою лічильною величиною (вправу перемкнули) ігноруються", () => {
    const strength = {
      exerciseId: "plank",
      type: "strength",
      sets: [{ weightKg: 0, reps: 50 }],
    };
    const rec = computeMeasureRecord(
      [entry("2026-11-01", strength), entry("2026-11-02", timeItem([30]))],
      "time",
    );
    expect(rec?.value).toBe(30);
  });
});

describe("collectMeasureRecords", () => {
  const workouts = [
    {
      startedAt: "2026-11-01T10:00:00Z",
      items: [
        { ...timeItem([30]), nameUk: "Планка" },
        {
          exerciseId: "bench",
          type: "strength",
          nameUk: "Жим",
          sets: [{ weightKg: 60, reps: 5 }],
        },
      ],
    },
    {
      startedAt: "2026-11-09T10:00:00Z",
      items: [
        { ...runItem([{ distanceM: 5000, durationSec: 1500 }]), nameUk: "Біг" },
      ],
    },
  ];

  it("пропускає силові, найсвіжіший рекорд першим", () => {
    const rows = collectMeasureRecords(workouts);
    expect(rows.map((r) => r.exerciseId)).toEqual(["run", "plank"]);
    expect(rows[0]?.nameUk).toBe("Біг");
    expect(rows[0]?.record.bestPaceSecPerKm).toBe(300);
  });

  it("тип вправи з каталогу/памʼяті має перевагу над типом запису", () => {
    const rows = collectMeasureRecords(workouts, {
      measureOf: (id) => (id === "plank" ? "weight_reps" : undefined),
    });
    expect(rows.map((r) => r.exerciseId)).toEqual(["run"]);
  });

  it("«Заняття й час» (activity:…) не потрапляють на борд", () => {
    const rows = collectMeasureRecords([
      {
        startedAt: "2026-11-01T10:00:00Z",
        items: [
          {
            exerciseId: "activity:yoga",
            type: "time",
            durationSec: 3600,
            nameUk: "Йога",
          },
        ],
      },
    ]);
    expect(rows).toEqual([]);
  });

  it("порожній ввід — порожній список", () => {
    expect(collectMeasureRecords(null)).toEqual([]);
    expect(collectMeasureRecords([])).toEqual([]);
  });
});
