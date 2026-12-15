import { describe, expect, it } from "vitest";
import { parseAnalyticsUrl } from "./analyticsUrlState";

const TODAY = "2026-11-29";
const q = (s: string) => new URLSearchParams(s);

describe("parseAnalyticsUrl", () => {
  it("приймає минулий і поточний періоди", () => {
    expect(
      parseAnalyticsUrl(q("p=year&from=2026-01-01"), TODAY).period,
    ).toMatchObject({
      kind: "year",
      fromKey: "2026-01-01",
    });
    expect(
      parseAnalyticsUrl(q("p=range&from=2026-05-01&to=2026-05-10"), TODAY)
        .period,
    ).toMatchObject({
      kind: "range",
      fromKey: "2026-05-01",
      toKey: "2026-05-10",
    });
  });

  it("відкидає майбутній період (як і «Операції»): поточний місяць", () => {
    for (const s of [
      "p=month&from=2027-05-01",
      "p=week&from=2027-01-04",
      "p=year&from=2027-01-01",
      "p=range&from=2027-05-01&to=2027-05-10",
      "p=range&from=2027-05-10&to=2027-05-01",
    ]) {
      expect(parseAnalyticsUrl(q(s), TODAY).period).toMatchObject({
        kind: "month",
        fromKey: "2026-11-01",
      });
    }
  });

  it("неіснуючий день і дата поза вибором дат дають поточний місяць", () => {
    for (const s of [
      "p=month&from=2026-02-30",
      "p=week&from=2026-02-31",
      "p=range&from=2026-02-30&to=2026-03-05",
      "p=range&from=0001-01-01&to=2026-11-29",
      "p=year&from=1969-01-01",
      "p=range&from=2026-11-01&to=9999-12-31",
    ]) {
      expect(parseAnalyticsUrl(q(s), TODAY).period).toMatchObject({
        kind: "month",
        fromKey: "2026-11-01",
      });
    }
  });
});
