/** Status: Active. Календарна арифметика ключів звичок. */
import { expect, it } from "vitest";
import {
  dayNumberFromKey,
  isDateKey,
  keyFromDayNumber,
  mondayDayNumber,
} from "./dayNumbers.js";

it.each(["0100-01-01", "1900-02-28", "2000-02-29", "2024-02-29", "2026-12-31"])(
  "зберігає дату %s у зворотному перетворенні",
  (key) => {
    expect(isDateKey(key)).toBe(true);
    expect(keyFromDayNumber(dayNumberFromKey(key))).toBe(key);
  },
);

it.each([
  null,
  "0099-12-31",
  "2026-2-01",
  "2026-00-01",
  "2026-13-01",
  "2026-01-00",
  "1900-02-29",
  "2026-04-31",
])("відхиляє неіснуючий календарний ключ %j", (key) =>
  expect(isDateKey(key)).toBe(false),
);

it("знаходить понеділок навіть для дат до епохи Unix", () => {
  const wednesday = dayNumberFromKey("1969-12-31");
  expect(keyFromDayNumber(mondayDayNumber(wednesday))).toBe("1969-12-29");
});
