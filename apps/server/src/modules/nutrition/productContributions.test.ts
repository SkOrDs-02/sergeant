import { describe, expect, it, vi, beforeEach } from "vitest";

const queryMock = vi.hoisted(() => vi.fn());
vi.mock("../../db.js", () => ({ query: queryMock }));

const {
  checkContributionQuality,
  contributionVersionKey,
  lookupContribution,
  reportCurrentVersion,
  withdrawContribution,
  REPORT_HIDE_THRESHOLD,
} = await import("./productContributions.js");

const MILK = {
  name: "Молоко 2,5%",
  brand: "Галичина",
  kcal_100g: 53,
  protein_100g: 2.8,
  fat_100g: 2.5,
  carbs_100g: 4.7,
};

describe("contributionVersionKey", () => {
  it("округлює як етикетка: ккал до цілого, макроси до 0,1 г", () => {
    expect(contributionVersionKey(MILK)).toBe("53|2.8|2.5|4.7");
    expect(
      contributionVersionKey({ ...MILK, kcal_100g: 53.4, protein_100g: 2.84 }),
    ).toBe("53|2.8|2.5|4.7");
  });
  it("порожні значення не зливаються з нулем", () => {
    expect(contributionVersionKey({ ...MILK, fat_100g: null })).toBe(
      "53|2.8|-|4.7",
    );
    expect(contributionVersionKey({ ...MILK, fat_100g: 0 })).toBe(
      "53|2.8|0.0|4.7",
    );
  });
});

describe("checkContributionQuality", () => {
  it("справжня етикетка проходить", () => {
    expect(checkContributionQuality(MILK)).toEqual({ ok: true });
  });
  it("без жодного макроса не проходить", () => {
    expect(
      checkContributionQuality({
        ...MILK,
        kcal_100g: null,
        protein_100g: null,
        fat_100g: null,
        carbs_100g: null,
      }),
    ).toEqual({ ok: false, reason: "no_macros" });
  });
  it("5 ккал при макросах на 210 не проходить", () => {
    expect(
      checkContributionQuality({
        ...MILK,
        kcal_100g: 5,
        protein_100g: 10,
        fat_100g: 10,
        carbs_100g: 20,
      }),
    ).toEqual({ ok: false, reason: "atwater" });
  });
  it("без одного з чотирьох чисел Атвотер не рахується", () => {
    expect(
      checkContributionQuality({ ...MILK, kcal_100g: 999, fat_100g: null }),
    ).toEqual({
      ok: true,
    });
  });
});

describe("lookupContribution", () => {
  beforeEach(() => queryMock.mockReset());

  it("віддає версію як джерело user без автора", async () => {
    queryMock.mockResolvedValue({
      rows: [
        {
          ...MILK,
          fiber_100g: null,
          sugars_100g: 4.7,
          saturated_fat_100g: null,
          salt_100g: null,
          version_key: "53|2.8|2.5|4.7",
          user_id: "u_secret",
        },
      ],
    });
    const product = await lookupContribution("4820222760249");
    expect(product?.source).toBe("user");
    expect(product?.nutrients?.sugars_100g).toBe(4.7);
    expect(JSON.stringify(product)).not.toContain("u_secret");
    expect(product).not.toHaveProperty("user_id");
  });

  it("запит голосує за кількістю авторів, нічия на першого, ховає за порогом скарг", async () => {
    queryMock.mockResolvedValue({ rows: [] });
    expect(await lookupContribution("4820222760249")).toBeNull();
    const [sql, params] = queryMock.mock.calls[0]!;
    expect(String(sql)).toContain("ORDER BY votes DESC, first_at ASC");
    expect(String(sql)).toContain("withdrawn_at IS NULL");
    expect(String(sql)).toContain("HAVING count(*) >= $2");
    expect(params).toEqual(["4820222760249", REPORT_HIDE_THRESHOLD]);
    expect(REPORT_HIDE_THRESHOLD).toBe(3);
  });
});

describe("withdrawContribution", () => {
  beforeEach(() => queryMock.mockReset());
  it("чіпає лише рядок цього автора", async () => {
    queryMock.mockResolvedValue({ rows: [] });
    await withdrawContribution("u1", "4820222760249");
    const [sql, params] = queryMock.mock.calls[0]!;
    expect(String(sql)).toContain("user_id = $2");
    expect(params).toEqual(["4820222760249", "u1"]);
  });
});

describe("reportCurrentVersion", () => {
  beforeEach(() => queryMock.mockReset());
  it("нема версії: null, скарга не пишеться", async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });
    expect(await reportCurrentVersion("u1", "4820222760249")).toBeNull();
    expect(queryMock).toHaveBeenCalledOnce();
  });
  it("третя скарга ховає версію", async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [{ ...MILK, version_key: "k" }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ n: 3 }] });
    expect(await reportCurrentVersion("u1", "4820222760249")).toEqual({
      hidden: true,
    });
    const insert = queryMock.mock.calls[1]!;
    expect(String(insert[0])).toContain("ON CONFLICT DO NOTHING");
    expect(insert[1]).toEqual(["4820222760249", "k", "u1"]);
  });
});
