import { describe, expect, it } from "vitest";

import {
  detectRareRecurring,
  detectRecurring,
  type RecurringTx,
} from "./recurringDetect.js";

const DAY = 86_400;
const at = (y: number, m: number, d: number) =>
  Date.UTC(y, m - 1, d, 10) / 1000;

const mk = (
  id: string,
  time: number,
  amount: number,
  description: string,
  extra = {},
): RecurringTx => ({
  id,
  time,
  amount,
  description,
  currencyCode: 980,
  ...extra,
});

describe("detectRareRecurring", () => {
  const yearly = [
    mk("y1", at(2024, 1, 10), -120_000, "Domain Reg", { mcc: 5815 }),
    mk("y2", at(2025, 1, 12), -121_000, "Domain Reg", { mcc: 5815 }),
  ];
  const nowSec = at(2025, 6, 1);

  it("keeps the latest historical yearly charge despite future and corrupted rows", () => {
    const a = mk("a", at(2023, 1, 6), -120_000, "Domain Reg");
    const b = mk("b", at(2024, 1, 6), -120_000, "Domain Reg");
    const c = mk("c", at(2025, 1, 6), -120_000, "Domain Reg");
    const future = mk("future", at(2026, 1, 6), -120_000, "Domain Reg");
    const corrupted = mk("corrupt", at(2025, 2, 6), Number.NaN, "Domain Reg");
    expect(
      detectRareRecurring([future, c, corrupted, b, a], { nowSec }),
    ).toEqual([
      expect.objectContaining({
        period: "yearly",
        occurrences: 3,
        avgAmount: 1200,
        sampleTxIds: ["c", "b", "a"],
        billingMonth: 1,
      }),
    ]);
  });

  it.each([81, 101])("accepts the quarterly band edge at %i days", (gap) => {
    const recent = at(2025, 5, 1);
    const charges = [0, 1, 2].map((index) =>
      mk(`edge-${index}`, recent - index * gap * DAY, -12_000, "Insurance"),
    );
    expect(detectRareRecurring(charges, { nowSec })).toEqual([
      expect.objectContaining({
        period: "quarterly",
        averageGapDays: gap,
        sampleTxIds: ["edge-0", "edge-1", "edge-2"],
      }),
    ]);
  });

  it("сортує рідкі платежі за сумою, а рівні за сумою за свіжістю", () => {
    const candidates = detectRareRecurring(
      [
        ...yearly,
        mk("n1", at(2024, 2, 8), -120_000, "Cloud Backup", { mcc: 5815 }),
        mk("n2", at(2025, 2, 8), -121_000, "Cloud Backup", { mcc: 5815 }),
        mk("a1", at(2024, 2, 9), -180_000, "Design Suite", { mcc: 5815 }),
        mk("a2", at(2025, 2, 9), -180_000, "Design Suite", { mcc: 5815 }),
      ],
      { nowSec },
    );
    expect(candidates.map(({ key }) => key)).toEqual([
      "design suite",
      "cloud backup",
      "domain reg",
    ]);
  });

  it("річний платіж: detectRecurring його не бачить (вікно 120 днів), рідкий прохід бачить", () => {
    expect(detectRecurring(yearly, { nowSec })).toEqual([]);
    const [c] = detectRareRecurring(yearly, { nowSec });
    expect(c).toMatchObject({
      key: "domain reg",
      period: "yearly",
      cadence: "yearly",
      billingDay: 12,
      billingMonth: 1,
      occurrences: 2,
      currency: "UAH",
      currencyIso: "UAH",
      currencyCode: 980,
      avgAmount: 1205,
      weakEvidence: true,
      confidence: "low",
      lastTxTime: at(2025, 1, 12),
    });
    expect(c?.nextExpectedTime).toBe(at(2025, 1, 12) + 368 * DAY);
    expect(c?.sampleTxIds).toEqual(["y2", "y1"]);
  });

  it("дві випадкові покупки через рік не стають підпискою", () => {
    const rozetka = [
      mk("r1", at(2024, 1, 10), -150_000, "Rozetka", { mcc: 5311 }),
      mk("r2", at(2024, 12, 20), -170_000, "Rozetka", { mcc: 5311 }),
    ];
    expect(detectRareRecurring(rozetka, { nowSec: at(2025, 3, 1) })).toEqual(
      [],
    );
    // та сама сума, але роздрібний MCC: усе одно відсікається
    const same = rozetka.map((t) => ({ ...t, amount: -150_000 }));
    expect(detectRareRecurring(same, { nowSec: at(2025, 3, 1) })).toEqual([]);
  });

  it("три річні списання роздрібного мерчанта: кандидат без weakEvidence; два квартальні: ні", () => {
    const three = [
      mk("t1", at(2023, 1, 10), -150_000, "Insurance Co"),
      mk("t2", at(2024, 1, 10), -150_000, "Insurance Co"),
      mk("t3", at(2025, 1, 10), -150_000, "Insurance Co"),
    ];
    const [c] = detectRareRecurring(three, { nowSec: at(2025, 3, 1) });
    expect(c?.period).toBe("yearly");
    expect(c?.weakEvidence).toBeUndefined();
    const twoQ = [
      mk("q1", at(2025, 1, 5), -50_000, "Svc", { mcc: 5815 }),
      mk("q2", at(2025, 4, 6), -50_000, "Svc", { mcc: 5815 }),
    ];
    expect(detectRareRecurring(twoQ, { nowSec: at(2025, 5, 1) })).toEqual([]);
  });

  it("квартальний платіж, якого немає у вікні 120 днів", () => {
    const quarterly = [
      mk("q1", at(2025, 1, 5), -50_000, "Insurance Co"),
      mk("q2", at(2025, 4, 6), -50_000, "Insurance Co"),
      mk("q3", at(2025, 7, 6), -50_000, "Insurance Co"),
    ];
    const now = at(2025, 7, 6) + 70 * DAY;
    expect(detectRecurring(quarterly, { nowSec: now })).toEqual([]);
    const [c] = detectRareRecurring(quarterly, { nowSec: now });
    expect(c).toMatchObject({
      period: "quarterly",
      cadence: "quarterly",
      occurrences: 3,
      confidence: "medium",
    });
  });

  it("мерчант, якого вже знайшов місячний прохід, не дублюється", () => {
    const quarterly = [
      mk("q2", at(2025, 4, 6), -50_000, "Insurance Co"),
      mk("q3", at(2025, 7, 6), -50_000, "Insurance Co"),
    ];
    const now = at(2025, 7, 16);
    expect(detectRecurring(quarterly, { nowSec: now })).toHaveLength(1);
    expect(detectRareRecurring(quarterly, { nowSec: now })).toEqual([]);
  });

  it("стара нерегулярна історія хвіст не псує", () => {
    const list = [
      mk("a", at(2021, 3, 1), -100_000, "Domain Reg"),
      mk("b", at(2023, 2, 1), -100_000, "Domain Reg"),
      ...yearly,
    ];
    const [c] = detectRareRecurring(list, { nowSec });
    expect(c?.occurrences).toBe(2);
  });

  it("відсікає: стрибок суми, інший інтервал, застарілий, покритий підпискою, схований", () => {
    expect(
      detectRareRecurring(
        [yearly[0]!, mk("y2", at(2025, 1, 12), -500_000, "Domain Reg")],
        { nowSec },
      ),
    ).toEqual([]);
    expect(
      detectRareRecurring(
        [yearly[0]!, mk("y2", at(2024, 8, 1), -120_000, "Domain Reg")],
        { nowSec },
      ),
    ).toEqual([]);
    expect(detectRareRecurring(yearly, { nowSec: at(2026, 6, 1) })).toEqual([]);
    expect(
      detectRareRecurring(yearly, {
        nowSec,
        subscriptions: [{ id: "s", keyword: "domain" }],
      }),
    ).toEqual([]);
    expect(
      detectRareRecurring(yearly, { nowSec, dismissedKeys: ["domain reg"] }),
    ).toEqual([]);
    expect(
      detectRareRecurring(yearly, { nowSec, excludedTxIds: ["y1"] }),
    ).toEqual([]);
  });

  it("валюта: currencyIso: EUR лишається EUR, невідома дає порожній рядок (currency лишено вузьким для веба)", () => {
    const eur = yearly.map((t) => ({ ...t, accountCurrencyCode: 978 }));
    expect(detectRareRecurring(eur, { nowSec })[0]).toMatchObject({
      currency: "UAH",
      currencyIso: "EUR",
      currencyCode: 978,
    });
    const unknown = yearly.map((t) => ({
      ...t,
      amount: -999,
      operationAmount: -41500,
    }));
    expect(detectRareRecurring(unknown, { nowSec })[0]).toMatchObject({
      currency: "UAH",
      currencyIso: "",
      currencyCode: null,
    });
  });

  it("порожній вхід і витрати/надходження: flow=income шукає надходження", () => {
    expect(detectRareRecurring([], { nowSec })).toEqual([]);
    const income = yearly.map((t) => ({ ...t, amount: -t.amount }));
    expect(detectRareRecurring(income, { nowSec })).toEqual([]);
    expect(
      detectRareRecurring(income, { nowSec, flow: "income" }),
    ).toHaveLength(1);
  });
});

describe("detectRecurring: місячні кандидати", () => {
  it("несуть currencyCode, period не виставляється", () => {
    const base = at(2025, 1, 10);
    const list = [0, 1, 2].map((i) =>
      mk(`m${i}`, base + i * 30 * DAY, -19_900, "Spotify"),
    );
    const [c] = detectRecurring(list, { nowSec: base + 70 * DAY });
    expect(c).toMatchObject({
      currency: "UAH",
      currencyCode: 980,
      cadence: "monthly",
    });
    expect(c?.period).toBeUndefined();
  });
});
