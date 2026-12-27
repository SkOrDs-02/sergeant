/** Статус — Active. */
import { describe, expect, it } from "vitest";
import { getWeekSeason } from "./weekSeason";
describe("calendar cover", () => {
  it.each([
    ["2026-02-23", "winter"],
    ["2026-03-02", "spring"],
    ["2026-06-01", "summer"],
    ["2026-09-07", "autumn"],
    ["2026-12-28", "winter"],
  ])("uses the Monday of %s", (key, season) => {
    expect(getWeekSeason(key)?.season).toBe(season);
  });
  it("does not use today or guess a season", () => {
    expect(getWeekSeason(undefined)).toBeNull();
    expect(getWeekSeason("2026-02-30")).toBeNull();
  });
  it("changes adjacent weeks and puts the sun higher in June", () => {
    expect(getWeekSeason("2026-03-09")?.growth).toBeGreaterThan(
      getWeekSeason("2026-03-02")!.growth,
    );
    expect(getWeekSeason("2026-06-22")?.sunHeight).toBeGreaterThan(
      getWeekSeason("2026-12-21")!.sunHeight,
    );
  });
});
