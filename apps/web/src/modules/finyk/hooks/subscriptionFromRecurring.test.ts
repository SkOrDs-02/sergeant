// @vitest-environment node
import { describe, expect, it } from "vitest";
import { buildSubscriptionFromRecurring } from "./subscriptionFromRecurring";

describe("buildSubscriptionFromRecurring", () => {
  it("місячний кандидат не пише period і billingMonth", () => {
    const sub = buildSubscriptionFromRecurring(
      {
        key: "netflix",
        displayName: "Netflix",
        billingDay: 5,
        avgAmount: 399,
        currency: "UAH",
        sampleTxIds: ["t1"],
      },
      "auto_1",
    );
    expect(sub).toMatchObject({
      id: "auto_1",
      billingDay: 5,
      expectedAmount: 39900,
      linkedTxId: "t1",
    });
    expect("period" in sub).toBe(false);
    expect("billingMonth" in sub).toBe(false);
  });

  it("рідкий кандидат несе період і місяць", () => {
    const sub = buildSubscriptionFromRecurring(
      {
        key: "domain",
        billingDay: 14,
        period: "yearly",
        billingMonth: 3,
        avgAmount: 599,
      },
      "auto_2",
    );
    expect(sub["period"]).toBe("yearly");
    expect(sub["billingMonth"]).toBe(3);
  });
});
