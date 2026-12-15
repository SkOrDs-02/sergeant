import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { computeNextSetAging } from "./nextSetAging.js";
import { computeOneRmAging } from "./oneRmAging.js";

const RUNS = { numRuns: 60 };
const NOW = Date.UTC(2026, 10, 25, 12);
const DAY_MS = 86_400_000;

const wildNum = fc.oneof(
  fc.double({ min: -1e12, max: 1e12 }),
  fc.integer({ min: -1000, max: 1000 }),
  fc.constantFrom(Number.NaN, Infinity, -Infinity, 0, -0, 1e12, -1e12),
  // SQLite і сервер віддають числа й рядками: «80», «», « ».
  fc.constantFrom(
    "80",
    "",
    " ",
    "-3",
    "abc",
  ) as unknown as fc.Arbitrary<number>,
);

const isoArb = fc.oneof(
  fc
    .integer({ min: NOW - 400 * DAY_MS, max: NOW + 5 * DAY_MS })
    .map((ms) => new Date(ms).toISOString()),
  fc.constantFrom("", "garbage"),
);

const sessionsArb = fc.array(fc.record({ at: isoArb, best1rm: wildNum }), {
  maxLength: 40,
});

const finiteNonNeg = (n: number) => Number.isFinite(n) && n >= 0;

describe("старіння 1ПМ на довільних входах", () => {
  it("орієнтир скінченний, не вищий за пік, зниження 0..100%", () => {
    fc.assert(
      fc.property(
        wildNum,
        fc.option(isoArb),
        fc.option(isoArb),
        sessionsArb,
        fc.option(wildNum, { nil: undefined }),
        (peak1rm, lastSessionAt, injuryClearedAt, sessions, staleAfterDays) => {
          const before = structuredClone(sessions);
          const a = computeOneRmAging({
            peak1rm,
            lastSessionAt,
            injuryClearedAt,
            sessions,
            now: NOW,
            staleAfterDays,
          });
          expect(finiteNonNeg(a.peak1rm)).toBe(true);
          expect(finiteNonNeg(a.reference1rm)).toBe(true);
          expect(a.reference1rm).toBeLessThanOrEqual(a.peak1rm + 1e-9);
          expect(a.reductionPct).toBeGreaterThanOrEqual(0);
          expect(a.reductionPct).toBeLessThanOrEqual(100);
          if (a.daysSinceLastSession !== null) {
            expect(finiteNonNeg(a.daysSinceLastSession)).toBe(true);
          }
          expect(a.returnMode).toBe(a.returnReason !== null);
          expect(sessions).toEqual(before);
        },
      ),
      RUNS,
    );
  });

  it("підказка наступного підходу: зниження 0..100%, орієнтир скінченний", () => {
    fc.assert(
      fc.property(
        wildNum,
        fc.option(isoArb),
        sessionsArb,
        fc.option(isoArb),
        (lastBest1rm, lastSessionAt, sessions, injuryClearedAt) => {
          const a = computeNextSetAging({
            lastBest1rm,
            lastSessionAt,
            sessions,
            injuryClearedAt,
            now: NOW,
          });
          expect(a.reductionPct).toBeGreaterThanOrEqual(0);
          expect(a.reductionPct).toBeLessThanOrEqual(100);
          if (a.reference1rm !== undefined) {
            expect(finiteNonNeg(a.reference1rm)).toBe(true);
          }
          expect(a.returnMode).toBe(a.returnReason !== null);
        },
      ),
      RUNS,
    );
  });

  it("10 000 сесій: не кидає, зниження 0..100%", () => {
    const sessions = Array.from({ length: 10_000 }, (_, i) => ({
      at: new Date(NOW - (10_000 - i) * 3 * DAY_MS).toISOString(),
      best1rm: 50 + (i % 37),
    }));
    const a = computeNextSetAging({
      lastBest1rm: 80,
      lastSessionAt: sessions.at(-1)!.at,
      sessions,
      now: NOW,
    });
    expect(a.reductionPct).toBeGreaterThanOrEqual(0);
    expect(a.reductionPct).toBeLessThanOrEqual(100);
  });
});
