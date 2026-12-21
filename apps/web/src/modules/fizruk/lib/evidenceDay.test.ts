// Status: Active
import { expect, it } from "vitest";
import { evidenceDay, entriesForDay } from "./evidenceDay";
it("відкидає неіснуючу дату", () =>
  expect(evidenceDay("?date=2026-02-29")).toBeUndefined());
it("показує записи від опівночі до наступної опівночі за пристроєм", () => {
  const times = [
    new Date(2026, 11, 19, 23, 59),
    new Date(2026, 11, 20, 0, 0),
    new Date(2026, 11, 20, 23, 59),
    new Date(2026, 11, 21),
  ].map((d) => d.toISOString());
  expect(entriesForDay(times, "2026-12-20", (t) => t)).toEqual(
    times.slice(1, 3),
  );
});
