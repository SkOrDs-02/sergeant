// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  describeNextCharge,
  formatFarDate,
  isPriceChangeFresh,
  priceChangeDismissKey,
  readSubscriptionCadence,
  subscriptionCadencePatch,
} from "./subscriptionDisplay";

describe("subscriptionDisplay", () => {
  it("відсутні поля = щомісяця", () => {
    expect(readSubscriptionCadence({})).toEqual({
      period: "monthly",
      billingMonth: undefined,
    });
    expect(
      readSubscriptionCadence({ period: "yearly", billingMonth: 3 }),
    ).toEqual({ period: "yearly", billingMonth: 3 });
  });

  it("місячна не пише нових полів, річна пише період і місяць", () => {
    expect(subscriptionCadencePatch("monthly", 5)).toEqual({});
    expect(subscriptionCadencePatch("yearly", 3)).toEqual({
      period: "yearly",
      billingMonth: 3,
    });
    expect(subscriptionCadencePatch("quarterly", undefined)).toEqual({
      period: "quarterly",
    });
  });

  it("далі за 45 днів показує дату з роком, ближче поблизький підпис", () => {
    const due = new Date(2027, 2, 12);
    expect(describeNextCharge(100, due, () => "rel")).toBe(formatFarDate(due));
    expect(formatFarDate(due)).toMatch(/^12 березня 2027/);
    expect(describeNextCharge(45, due, (n) => `через ${n}`)).toBe("через 45");
  });

  it("зміна ціни свіжа 60 діб, ключ містить підписку й момент списання", () => {
    const nowMs = Date.UTC(2026, 10, 29);
    const nowSec = nowMs / 1000;
    expect(isPriceChangeFresh(nowSec - 59 * 86400, nowMs)).toBe(true);
    expect(isPriceChangeFresh(nowSec - 61 * 86400, nowMs)).toBe(false);
    expect(isPriceChangeFresh(0, nowMs)).toBe(false);
    expect(priceChangeDismissKey("s1", 123)).toBe(
      "finyk:sub-price-change:s1:123",
    );
  });
});
