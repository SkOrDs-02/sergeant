import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  fizrukRoutePath,
  parseFizrukSegments,
  type FizrukPage,
} from "./fizrukRouter";

const RUNS = { numRuns: 200 };

const idArb = fc.oneof(
  fc.string({ minLength: 1 }),
  fc.fullUnicodeString({ minLength: 1 }),
  fc.constantFrom(
    "a/b",
    "50%",
    "%E0%A4%A",
    "a?b=1",
    "a#b",
    "з пробілом",
    "custom_3f2a-uuid",
    "..",
    "%2F",
  ),
);

function pathToSegments(path: string): string[] {
  return path
    .replace(/^\/fizruk\/?/, "")
    .split("/")
    .filter(Boolean);
}

describe("fizrukRoutePath ↔ parseFizrukSegments на довільному id", () => {
  it("сторінка й id повертаються без змін", () => {
    fc.assert(
      fc.property(
        fc.constantFrom<FizrukPage>("exercise", "atlas", "workout"),
        idArb,
        (page, id) => {
          const path = fizrukRoutePath(page, id);
          expect(path.includes("?") || path.includes("#")).toBe(false);
          expect(parseFizrukSegments(pathToSegments(path))).toEqual({
            page,
            segment: id,
          });
        },
      ),
      RUNS,
    );
  });

  it("workout/<id>/<itemId> повертає обидва сегменти", () => {
    fc.assert(
      fc.property(idArb, idArb, (id, itemId) => {
        const path = fizrukRoutePath("workout", id, itemId);
        expect(parseFizrukSegments(pathToSegments(path))).toEqual({
          page: "workout",
          segment: id,
          subSegment: itemId,
        });
      }),
      RUNS,
    );
  });

  it("сміттєві сегменти з адреси не кидають", () => {
    fc.assert(
      fc.property(fc.array(fc.string(), { maxLength: 5 }), (segments) => {
        const parsed = parseFizrukSegments(segments);
        expect(typeof parsed.page).toBe("string");
      }),
      RUNS,
    );
  });
});
