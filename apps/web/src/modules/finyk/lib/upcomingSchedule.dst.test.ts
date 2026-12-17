// «Завтра» у тиждень осіннього переходу: 25.10 -> 26.10 це 1 день, не 2.
process.env["TZ"] = "Europe/Kyiv";

import { describe, expect, it } from "vitest";

import { formatRelativeDue } from "./upcomingSchedule";

describe("formatRelativeDue around DST", () => {
  it("26.10 відносно 25.10 = «завтра»", () => {
    expect(
      formatRelativeDue(new Date(2026, 9, 26), new Date(2026, 9, 25)),
    ).toBe("завтра");
  });
});
