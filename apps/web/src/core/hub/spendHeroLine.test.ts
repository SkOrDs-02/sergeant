import { describe, expect, it } from "vitest";
import {
  buildSpendLine,
  DAY_FROM,
  DAY_TO,
  LINE_W,
  placeNowLabel,
} from "./spendHeroLine";

describe("buildSpendLine", () => {
  it("starts at 06:00 on the bottom and ends at the now point", () => {
    const line = buildSpendLine([[10 * 60, 100]], 12 * 60, 200);
    expect(line.path.startsWith("M0 ")).toBe(true);
    const nowX = ((12 * 60 - DAY_FROM) / (DAY_TO - DAY_FROM)) * LINE_W;
    expect(line.now.x).toBeCloseTo(nowX);
    // 100 з плану 200 (масштаб 210): точка нижче пунктиру плану.
    expect(line.planY).not.toBeNull();
    expect(line.now.y).toBeGreaterThan(line.planY!);
  });

  it("clamps spends before 06:00 to the line start and skips future points", () => {
    const line = buildSpendLine(
      [
        [60, 50],
        [20 * 60, 70],
      ],
      9 * 60,
      null,
    );
    expect(line.path).toContain("H0.0 V");
    expect(line.planY).toBeNull();
    // Ранкова витрата вже на лінії, вечірня ще ні: точка «зараз» над дном.
    expect(line.path).not.toContain("H233");
    expect(line.now.y).toBeLessThan(54);
  });

  const ys = (path: string) =>
    [...path.matchAll(/V(-?[\d.]+)/g)].map((m) => Number(m[1]));

  it("scales by the cumulative peak when a refund follows a spend", () => {
    const line = buildSpendLine(
      [
        [600, 1000],
        [720, -300],
      ],
      800,
      null,
    );
    for (const y of ys(line.path)) {
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(56);
    }
    // Кінець на 700 нижче піку 1000.
    expect(line.now.y).toBeGreaterThan(ys(line.path)[0]!);
  });

  it("keeps the line inside the box when the refund equals the spend", () => {
    const line = buildSpendLine(
      [
        [600, 1000],
        [720, -1000],
      ],
      800,
      null,
    );
    for (const y of ys(line.path)) {
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(56);
    }
    expect(line.now.y).toBeCloseTo(54, 5);
  });

  it("keeps an overspent day inside the box", () => {
    const line = buildSpendLine([[13 * 60, 900]], 14 * 60, 300);
    expect(line.now.y).toBeGreaterThanOrEqual(0);
    expect(line.planY!).toBeGreaterThan(line.now.y);
  });
});

describe("placeNowLabel", () => {
  const xAt = (minute: number) => buildSpendLine([], minute, null).now.x;

  it("після 23:00 підпис займає місце мітки 23:00, а не стоїть по центру", () => {
    const p = placeNowLabel(xAt(23 * 60 + 11));
    expect(p).toEqual({
      leftPct: 100,
      align: "end",
      showStart: true,
      showEnd: false,
    });
  });

  it("о 20:35 підпис не налазить на 23:00: мітку 23:00 сховано", () => {
    const p = placeNowLabel(xAt(20 * 60 + 35));
    expect(p.align).toBe("center");
    expect(p.showEnd).toBe(false);
    expect(p.showStart).toBe(true);
  });

  it("при шрифті 200% о 17:01 мітку 23:00 сховано, при звичайному обидві видно", () => {
    const x = xAt(17 * 60 + 1);
    expect(placeNowLabel(x)).toMatchObject({ showStart: true, showEnd: true });
    expect(placeNowLabel(x, 2)).toMatchObject({
      align: "center",
      showStart: true,
      showEnd: false,
    });
  });

  it("о 08:30 підпис стоїть під точкою, а мітку 06:00 сховано", () => {
    const x = xAt(8 * 60 + 30);
    const p = placeNowLabel(x);
    expect(p.align).toBe("center");
    expect(p.leftPct).toBeCloseTo((x / LINE_W) * 100, 0);
    expect(p.showStart).toBe(false);
    expect(p.showEnd).toBe(true);
  });

  it("зранку підпис займає місце мітки 06:00", () => {
    const p = placeNowLabel(xAt(6 * 60 + 30));
    expect(p.align).toBe("start");
    expect(p.showStart).toBe(false);
    expect(p.showEnd).toBe(true);
  });

  it("вдень підпис стоїть під точкою, обидві крайні мітки видно", () => {
    const p = placeNowLabel(xAt(14 * 60 + 30));
    expect(p.align).toBe("center");
    expect(p.leftPct).toBeCloseTo(50, 0);
    expect(p.showStart && p.showEnd).toBe(true);
  });
});
