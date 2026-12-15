import { describe, it, expect, vi, beforeEach } from "vitest";

const state = vi.hoisted(() => ({
  env: {
    ZAKAZ_LOOKUP_ENABLED: true,
    ZAKAZ_STORE_IDS: "48201070",
  } as Record<string, unknown>,
  budget: vi.fn(async () => true),
}));

vi.mock("../../env.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../env.js")>();
  return {
    ...actual,
    env: new Proxy(actual.env, {
      get: (target, prop) =>
        typeof prop === "string" && prop in state.env
          ? state.env[prop]
          : Reflect.get(target, prop),
    }),
  };
});
vi.mock("./upstreamBudget.js", () => ({
  tryConsumeUpstreamBudget: state.budget,
}));

const { lookupZakazBarcode, toGtin14, parseStoreIds } =
  await import("./zakazLookup.js");

const CARD = {
  product: {
    ean: "04820222760249",
    sku: "354304",
    title: "Молоко Галичина 2,5% 950г",
    nutrition_facts: {
      ingredient_energy: "53.00ккал",
      ingredient_protein: "2.80г",
      ingredient_fat: "2.50г",
      ingredient_carbohydrates: "4.70г",
    },
    producer: { trademark: "Галичина" },
  },
};
const PLACEHOLDER = {
  product: { ean: "04820000000001", sku: null, title: "04820000000001" },
};

function ok(body: unknown) {
  return { ok: true, status: 200, json: async () => body } as never;
}

describe("lookupZakazBarcode", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    state.env["ZAKAZ_LOOKUP_ENABLED"] = true;
    state.env["ZAKAZ_STORE_IDS"] = "48201070";
    state.budget.mockReset();
    state.budget.mockResolvedValue(true);
  });

  it("вимкнений прапорець: жодного запиту", async () => {
    state.env["ZAKAZ_LOOKUP_ENABLED"] = false;
    const fetchSpy = vi.spyOn(global, "fetch");
    expect(await lookupZakazBarcode("4820222760249")).toEqual({
      product: null,
      skipped: false,
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("один запит на GTIN-14 з чесним User-Agent", async () => {
    const fetchSpy = vi.spyOn(global, "fetch").mockResolvedValue(ok(CARD));
    const { product, skipped } = await lookupZakazBarcode("4820222760249");
    expect(skipped).toBe(false);
    expect(product?.source).toBe("zakaz");
    expect(product?.kcal_100g).toBe(53);
    expect(fetchSpy).toHaveBeenCalledOnce();
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(String(url)).toBe(
      "https://stores-api.zakaz.ua/stores/48201070/products/04820222760249/",
    );
    expect((init?.headers as Record<string, string>)["User-Agent"]).toMatch(
      /Sergeant/,
    );
  });

  it("магазини по черзі до першого збігу", async () => {
    state.env["ZAKAZ_STORE_IDS"] = "1, 2,3";
    const fetchSpy = vi
      .spyOn(global, "fetch")
      .mockResolvedValueOnce(ok(PLACEHOLDER))
      .mockResolvedValueOnce(ok(CARD));
    expect((await lookupZakazBarcode("4820222760249")).product).not.toBeNull();
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("вичерпаний бюджет: без запиту", async () => {
    state.budget.mockResolvedValue(false);
    const fetchSpy = vi.spyOn(global, "fetch");
    expect(await lookupZakazBarcode("4820222760249")).toEqual({
      product: null,
      skipped: true,
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("мережевий збій не кидає", async () => {
    vi.spyOn(global, "fetch").mockRejectedValue(new Error("ECONNRESET"));
    expect(await lookupZakazBarcode("4820222760249")).toEqual({
      product: null,
      skipped: true,
    });
  });

  it("429 від zakaz.ua: не відповів, а не miss", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue({
      ok: false,
      status: 429,
      json: async () => ({}),
    } as never);
    expect(await lookupZakazBarcode("4820222760249")).toEqual({
      product: null,
      skipped: true,
    });
  });

  it("403 від анти-бота: не відповів, а не miss", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue({
      ok: false,
      status: 403,
      json: async () => ({}),
    } as never);
    expect(await lookupZakazBarcode("4820222760249")).toEqual({
      product: null,
      skipped: true,
    });
  });

  it("заглушка невідомого коду: авторитетний miss", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue(ok(PLACEHOLDER));
    expect(await lookupZakazBarcode("4820000000001")).toEqual({
      product: null,
      skipped: false,
    });
  });

  it("ваговий код магазину (префікс 2) не шукається", async () => {
    const fetchSpy = vi.spyOn(global, "fetch");
    expect((await lookupZakazBarcode("2100123000005")).product).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("toGtin14 / parseStoreIds", () => {
  it("доповнює нулями до 14 цифр", () => {
    expect(toGtin14("4820222760249")).toBe("04820222760249");
    expect(toGtin14("96385074")).toBe("00000096385074");
    expect(toGtin14("123")).toBeNull();
  });
  it("відкидає сміття в списку магазинів", () => {
    expect(parseStoreIds(" 1,abc, 22 ,,../x")).toEqual(["1", "22"]);
  });
});
