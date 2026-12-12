import { describe, expect, it, vi } from "vitest";

vi.mock("../../../db.js", () => ({ default: { query: vi.fn() } }));

import { serializeRecentImports } from "./recent.js";

describe("serializeRecentImports", () => {
  it("рядок із невалідною датою пропускається, а не кидає RangeError", () => {
    expect(() =>
      serializeRecentImports([
        { source: "bank_statement", created_at: "not-a-date" },
        { source: "bank_statement", created_at: new Date("invalid") },
      ]),
    ).not.toThrow();
    expect(
      serializeRecentImports([
        { source: "bank_statement", created_at: "not-a-date" },
        { source: "bank_statement", created_at: new Date("invalid") },
      ]),
    ).toEqual([]);
  });

  it("валідні рядки лишаються, найновіший першим", () => {
    const out = serializeRecentImports([
      { source: "bank_statement", created_at: "2026-11-01T10:00:00.000Z" },
      { source: "bank_statement", created_at: "bad" },
      {
        source: "bank_statement",
        created_at: new Date("2026-11-10T10:00:00.000Z"),
      },
    ]);
    expect(out).toEqual([
      {
        source: "bank_statement",
        recentAt: ["2026-11-10T10:00:00.000Z", "2026-11-01T10:00:00.000Z"],
      },
    ]);
  });
});
