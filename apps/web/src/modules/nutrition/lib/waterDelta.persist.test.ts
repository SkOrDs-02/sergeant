/**
 * Дельти води: `noteNutritionWaterDelta` накопичує намір «додав / відняв N мл»,
 * а один `persistNutritionWaterLog` споживає його і віддає у dual-write як
 * `waterDeltas` (звідти diff робить `water-log-set` з `deltaMl`).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const triggerSpy = vi.fn();

vi.mock("./sqliteWriter/index", async () => {
  const actual = await vi.importActual<typeof import("./sqliteWriter/index")>(
    "./sqliteWriter/index",
  );
  return {
    ...actual,
    triggerNutritionDualWrite: (...args: unknown[]) => triggerSpy(...args),
  };
});

import {
  __resetNutritionWaterDeltasForTests,
  noteNutritionWaterDelta,
  persistNutritionWaterLog,
} from "./nutritionStorage";
import {
  __setNutritionSqliteCacheForTests,
  clearNutritionSqliteCache,
} from "./sqliteReader";
import {
  __resetInitialPullStateForTests,
  markInitialPullComplete,
} from "../../../core/syncEngine/initialPullState";
import type { NutritionDualWriteState } from "./sqliteWriter/diff";

const DAY = "2026-11-29";
const nextOf = (i = -1) =>
  triggerSpy.mock.calls.at(i)![1] as NutritionDualWriteState;

beforeEach(() => {
  triggerSpy.mockReset();
  clearNutritionSqliteCache();
  __resetInitialPullStateForTests();
  __resetNutritionWaterDeltasForTests();
  __setNutritionSqliteCacheForTests({});
  markInitialPullComplete("user-1", {});
});

describe("persistNutritionWaterLog: дельти", () => {
  it("накопичує кілька швидких дій за день в одну дельту", () => {
    noteNutritionWaterDelta(DAY, 250);
    noteNutritionWaterDelta(DAY, 250);
    noteNutritionWaterDelta(DAY, -100);
    expect(persistNutritionWaterLog({ [DAY]: 400 })).toBe(true);
    expect(nextOf().waterDeltas).toEqual({ [DAY]: 400 });
    expect(nextOf().waterLog).toEqual({ [DAY]: 400 });
  });

  it("підказка споживається одним записом: наступна правка без підказки - абсолютний set", () => {
    noteNutritionWaterDelta(DAY, 250);
    persistNutritionWaterLog({ [DAY]: 250 });
    persistNutritionWaterLog({ [DAY]: 0 });
    expect(nextOf(0).waterDeltas).toEqual({ [DAY]: 250 });
    expect(nextOf(1).waterDeltas).toBeUndefined();
  });

  it("додав і відняв те саме - дельти немає", () => {
    noteNutritionWaterDelta(DAY, 250);
    noteNutritionWaterDelta(DAY, -250);
    persistNutritionWaterLog({ [DAY]: 0 });
    expect(nextOf().waterDeltas).toBeUndefined();
  });

  it("ігнорує нуль і нецілі значення", () => {
    noteNutritionWaterDelta(DAY, 0);
    noteNutritionWaterDelta(DAY, 1.5);
    persistNutritionWaterLog({ [DAY]: 10 });
    expect(nextOf().waterDeltas).toBeUndefined();
  });

  it("запис, відкинутий гейтом (кеш не прогрітий), скидає підказку, а не віддає її чужому запису", () => {
    clearNutritionSqliteCache();
    noteNutritionWaterDelta(DAY, 250);
    expect(persistNutritionWaterLog({ [DAY]: 250 })).toBe(false);
    expect(triggerSpy).not.toHaveBeenCalled();

    __setNutritionSqliteCacheForTests({});
    persistNutritionWaterLog({ [DAY]: 900 });
    expect(nextOf().waterDeltas).toBeUndefined();
  });
});
