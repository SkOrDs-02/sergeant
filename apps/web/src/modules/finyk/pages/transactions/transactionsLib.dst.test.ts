// «Вчора» у першу годину після весняного переходу (ADR-0078, доба Києва).
process.env["TZ"] = "Europe/Kyiv";

import { afterEach, describe, expect, it, vi } from "vitest";

import { formatStickyDayLabel } from "./transactionsLib";

describe("formatStickyDayLabel around DST", () => {
  afterEach(() => vi.useRealTimers());

  it("«Вчора» о 00:30 30.03.2026 (після переходу 29.03)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-29T21:30:00Z")); // 30.03 00:30 Київ
    expect(formatStickyDayLabel("2026-03-29")).toBe("Вчора");
  });
});
