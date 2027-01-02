// Status: Active. Ручні приклади для вимірювання черги й утримання з’єднань.
import { expect, it } from "vitest";
import { maxTimerOverrun, summarizePoolTrace } from "./qa-pool-trace.js";

it("counts overlapping waits once and excludes them from held time", () => {
  // Очікування [1,6] і [8,9], робота з клієнтом [6,8] і [9,11].
  expect(
    summarizePoolTrace(0, 12, [
      { start: 1, end: 6, release: 10 },
      { start: 2, end: 4, release: 7 },
      { start: 8, end: 9, release: 11 },
    ]),
  ).toEqual({
    calls: 3,
    pending: 0,
    heldAtFinish: 0,
    totalMs: 12,
    waitingMs: 6,
    otherMs: 6,
    heldWithoutWaitMs: 4,
    outsidePoolMs: 2,
  });
});

it("clips unreleased clients and reports pending acquisitions separately", () => {
  expect(
    summarizePoolTrace(10, 20, [
      { start: 11, end: 13, release: null },
      { start: 12, end: null, release: null },
      { start: 16, end: 17, release: 18 },
    ]),
  ).toEqual({
    calls: 3,
    pending: 1,
    heldAtFinish: 1,
    totalMs: 10,
    waitingMs: 3,
    otherMs: 7,
    heldWithoutWaitMs: 6,
    outsidePoolMs: 1,
  });
});

it("leaves the full interval outside the pool without acquisitions", () => {
  expect(summarizePoolTrace(2, 9, [])).toMatchObject({
    waitingMs: 0,
    heldWithoutWaitMs: 0,
    outsidePoolMs: 7,
  });
});

it("clips timer gaps to request boundaries, including the unfinished last interval", () => {
  expect(maxTimerOverrun(50, 80, [1, 2, 55, 65, 100], 10)).toBe(5);
  expect(maxTimerOverrun(50, 80, [], 10)).toBe(20);
  expect(maxTimerOverrun(50, 80, [50, 60, 70, 80], 10)).toBe(0);
  expect(maxTimerOverrun(0, 40, [2, 27, 35], 10)).toBe(15);
});
