import { describe, expect, it } from "vitest";
import { formatPaceMinKm } from "./paceFormat";

describe("formatPaceMinKm", () => {
  it("показує хвилини й секунди, а не десяткове число", () => {
    expect(formatPaceMinKm(5.5)).toBe("5:30");
    expect(formatPaceMinKm(6)).toBe("6:00");
    expect(formatPaceMinKm(4.1)).toBe("4:06");
  });
  it("переносить 60 секунд у хвилину", () => {
    expect(formatPaceMinKm(5.9999)).toBe("6:00");
  });
  it("невалідне -> тире", () => {
    expect(formatPaceMinKm(0)).toBe("—");
    expect(formatPaceMinKm(Number.NaN)).toBe("—");
  });
});
