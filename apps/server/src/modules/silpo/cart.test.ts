import { beforeEach, describe, expect, it } from "vitest";
import { vi } from "vitest";

const mocks = vi.hoisted(() => ({
  callWithFreshAccessToken: vi.fn(),
  callMcpTool: vi.fn(),
  listMcpTools: vi.fn(),
  resolveBranchContext: vi.fn(),
  dbQuery: vi.fn(),
  loggerWarn: vi.fn(),
  loggerInfo: vi.fn(),
}));

vi.mock("./tokenStore.js", () => ({
  callWithFreshAccessToken: mocks.callWithFreshAccessToken,
}));

vi.mock("./mcpClient.js", () => ({
  callMcpTool: mocks.callMcpTool,
  listMcpTools: mocks.listMcpTools,
}));

vi.mock("./branchContext.js", () => ({
  resolveBranchContext: mocks.resolveBranchContext,
}));

vi.mock("../../db.js", () => ({ query: mocks.dbQuery }));

vi.mock("../../obs/logger.js", () => ({
  logger: {
    warn: mocks.loggerWarn,
    info: mocks.loggerInfo,
    error: vi.fn(),
  },
}));

import {
  APPLY_CHUNK_SIZE,
  applyCart,
  buildPreviewResults,
  clearCart,
  emptyPreviewStats,
  getCart,
  previewCart,
} from "./cart.js";
import { decodeLagerId, encodeLagerId } from "./cartNormalize.js";

beforeEach(() => {
  mocks.callWithFreshAccessToken.mockReset();
  mocks.callMcpTool.mockReset();
  mocks.listMcpTools.mockReset();
  mocks.listMcpTools.mockResolvedValue({
    ok: false,
    error: { kind: "upstream_unavailable", message: "x" },
  });
  mocks.resolveBranchContext.mockReset();
  mocks.dbQuery.mockReset();
  mocks.loggerWarn.mockReset();
  mocks.loggerInfo.mockReset();
});

/** Mirrors `foodSource.test.ts`'s helper — makes `callWithFreshAccessToken` actually invoke the passed `fn`. */
function passThroughAccessToken() {
  mocks.callWithFreshAccessToken.mockImplementation(
    async (_userId: string, fn: (token: string) => Promise<unknown>) =>
      fn("fake-access-token"),
  );
}

const BRANCH_CTX = {
  ok: true as const,
  data: {
    branchId: "branch-1",
    deliveryType: "DeliveryHome",
    timeslotStart: "",
    timeslotEnd: "",
  },
};

const REF = {
  productId: "prod-1",
  companyId: "company-1",
  branchId: "branch-1",
};

// ─────────────────────────────── buildPreviewResults ────────────────────────

describe("buildPreviewResults (pure)", () => {
  it("matches queries back to items by exact text, not array index", () => {
    const items = [{ name: "молоко" }, { name: "хліб" }];
    const rawQueries = [
      {
        query: "хліб",
        totalFound: 1,
        products: [
          {
            id: "p1",
            name: "Хліб",
            price: 30,
            companyId: "c1",
            branchId: "b1",
          },
        ],
      },
      {
        query: "молоко",
        totalFound: 1,
        products: [
          {
            id: "p2",
            name: "Молоко",
            price: 45,
            companyId: "c1",
            branchId: "b1",
          },
        ],
      },
    ];

    const results = buildPreviewResults(items, rawQueries);
    expect(results).toHaveLength(2);
    expect(results[0]?.query).toBe("молоко");
    expect(results[0]?.matches[0]?.name).toBe("Молоко");
    expect(results[1]?.query).toBe("хліб");
    expect(results[1]?.matches[0]?.name).toBe("Хліб");
  });

  it("marks unmatched: true when a query has zero usable hits", () => {
    const results = buildPreviewResults(
      [{ name: "неіснуючий товар" }],
      [{ query: "неіснуючий товар", totalFound: 0, products: [] }],
    );
    expect(results).toEqual([
      { query: "неіснуючий товар", matches: [], unmatched: true },
    ]);
  });

  it("degrades (unmatched: true) instead of crashing when the raw response has no matching query entry", () => {
    const results = buildPreviewResults([{ name: "сир" }], []);
    expect(results).toEqual([{ query: "сир", matches: [], unmatched: true }]);
  });

  it("caps matches at 3 (top candidate + up to 2 alternatives) and drops unusable hits", () => {
    const results = buildPreviewResults(
      [{ name: "яблука" }],
      [
        {
          query: "яблука",
          totalFound: 5,
          products: [
            {
              id: "p1",
              name: "Яблука 1",
              price: 10,
              companyId: "c1",
              branchId: "b1",
            },
            {
              id: "p2",
              name: "Яблука 2",
              price: 20,
              companyId: "c1",
              branchId: "b1",
            },
            { name: "Без id — відкидається" }, // unusable, dropped
            {
              id: "p3",
              name: "Яблука 3",
              price: 30,
              companyId: "c1",
              branchId: "b1",
            },
            {
              id: "p4",
              name: "Яблука 4",
              price: 40,
              companyId: "c1",
              branchId: "b1",
            },
          ],
        },
      ],
    );
    expect(results[0]?.matches).toHaveLength(3);
    expect(results[0]?.matches.map((m) => m.name)).toEqual([
      "Яблука 1",
      "Яблука 2",
      "Яблука 3",
    ]);
  });

  describe("«Хліб — Не знайшлось у Сільпо» (регресії)", () => {
    const hit = (n: number, patch: Record<string, unknown> = {}) => ({
      id: `p${n}`,
      name: `Хліб ${n}`,
      price: 20 + n,
      companyId: "c1",
      branchId: "b1",
      ...patch,
    });

    it("зіставляє запит без урахування регістру, зайвих пробілів і Unicode-форм", () => {
      const results = buildPreviewResults(
        [{ name: " Хліб  білий " }],
        [{ query: "хліб БІЛИЙ", totalFound: 1, products: [hit(1)] }],
      );
      expect(results[0]?.unmatched).toBe(false);
      expect(results[0]?.matches).toHaveLength(1);
      // Дослівний текст рядка списку лишається в `query` відповіді.
      expect(results[0]?.query).toBe("Хліб  білий");
    });

    it("поле незнайомої форми не валить хіт: зайвий тип ігнорується, без ціни відпадає з причиною", () => {
      const stats = emptyPreviewStats();
      const results = buildPreviewResults(
        [{ name: "Хліб" }],
        [
          {
            query: "Хліб",
            totalFound: 2,
            products: [
              hit(1, { price: "21.5" }),
              hit(2, { step: null, weighted: null, stock: "5", available: 1 }),
            ],
          },
        ],
        { stats },
      );
      expect(results[0]?.matches.map((m) => m.name)).toEqual(["Хліб 2"]);
      expect(stats).toMatchObject({
        received: 2,
        kept: 1,
        dropped: { no_price: 1 },
        missingQueries: 0,
        queryKeys: ["products", "query", "totalFound"],
      });
      expect(stats.hitKeys).toContain("price");
    });

    it("однакові рядки списку беруть різні записи, а не один двічі", () => {
      const results = buildPreviewResults(
        [{ name: "хліб" }, { name: "Хліб" }],
        [
          { query: "хліб", totalFound: 1, products: [hit(1)] },
          { query: "ХЛІБ", totalFound: 1, products: [hit(2)] },
        ],
      );
      expect(results.map((r) => r.matches[0]?.name)).toEqual([
        "Хліб 1",
        "Хліб 2",
      ]);
    });

    it("лишає перші три ПРИДАТНІ хіти, коли перші непридатні (без companyId)", () => {
      const products = [
        hit(1, { companyId: null }),
        hit(2, { companyId: null }),
        hit(3, { companyId: null }),
        hit(4),
        hit(5),
        hit(6),
        hit(7),
      ];
      const results = buildPreviewResults(
        [{ name: "хліб" }],
        [{ query: "хліб", totalFound: 7, products }],
      );
      expect(results[0]?.matches.map((m) => m.name)).toEqual([
        "Хліб 4",
        "Хліб 5",
        "Хліб 6",
      ]);
    });

    it("добудовує nullable branchId філією пошуку замість того, щоб відкинути хіт", () => {
      const results = buildPreviewResults(
        [{ name: "хліб" }],
        [
          {
            query: "хліб",
            totalFound: 1,
            products: [hit(1, { branchId: null })],
          },
        ],
        { fallbackBranchId: "search-branch" },
      );
      expect(results[0]?.unmatched).toBe(false);
      expect(decodeLagerId(results[0]!.matches[0]!.lagerId)?.branchId).toBe(
        "search-branch",
      );
      // Без філії пошуку той самий хіт відпадає, як і раніше.
      expect(
        buildPreviewResults(
          [{ name: "хліб" }],
          [
            {
              query: "хліб",
              totalFound: 1,
              products: [hit(1, { branchId: null })],
            },
          ],
        )[0]?.unmatched,
      ).toBe(true);
    });

    it("рядок, чий текст у відповіді змінився до невпізнання, добирається за порядком, коли кількість збіглась", () => {
      const results = buildPreviewResults(
        [{ name: "молоко" }, { name: "хліб" }],
        [
          { query: "молоко", totalFound: 1, products: [hit(1)] },
          // Латинська «i» замість української: нормалізація тут безсила.
          { query: "xлiб", totalFound: 1, products: [hit(2)] },
        ],
      );
      expect(results[1]?.unmatched).toBe(false);
      expect(results[1]?.matches[0]?.name).toBe("Хліб 2");
      expect(mocks.loggerWarn).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: "silpo_cart_preview_query_positional_fallback",
          positionalFallbacks: 1,
        }),
      );
    });

    it("порядковий добір не чіпає запис, який рядок уже забрав за текстом", () => {
      // Відповідь переставлена: «хліб» лежить на місці «молоко» і навпаки.
      // «молоко» зіставилось за текстом (запис 0 її), тож добір за порядком
      // віддасть «хлібу» лише єдиний нічийний запис 1.
      const results = buildPreviewResults(
        [{ name: "хліб" }, { name: "молоко" }],
        [
          { query: "молоко", totalFound: 1, products: [hit(1)] },
          { query: "xлiб", totalFound: 1, products: [hit(2)] },
        ],
      );
      expect(results[0]?.matches[0]?.name).toBe("Хліб 2");
      expect(results[1]?.matches[0]?.name).toBe("Хліб 1");
    });

    it("без збігу кількості порядкового добору немає: рядок чесно лишається «не знайдено»", () => {
      const results = buildPreviewResults(
        [{ name: "молоко" }, { name: "хліб" }],
        [{ query: "молоко", totalFound: 1, products: [hit(1)] }],
      );
      expect(results[1]).toEqual({
        query: "хліб",
        matches: [],
        unmatched: true,
      });
      expect(mocks.loggerWarn).not.toHaveBeenCalledWith(
        expect.objectContaining({
          msg: "silpo_cart_preview_query_positional_fallback",
        }),
      );
    });

    it("логує скільки хітів відпало і чому, без назв товарів (Hard Rule #21)", () => {
      buildPreviewResults(
        [{ name: "секретнийтовар" }],
        [
          {
            query: "секретнийтовар",
            totalFound: 4,
            products: [
              hit(1, { companyId: null }),
              hit(2, { companyId: null }),
              hit(3, { price: undefined }),
              "не обʼєкт-хіт",
            ],
          },
        ],
      );
      expect(mocks.loggerWarn).toHaveBeenCalledWith({
        msg: "silpo_cart_preview_hits_dropped",
        itemIndex: 0,
        received: 4,
        examined: 4,
        kept: 0,
        dropped: { no_company_id: 2, no_price: 1, schema: 1 },
        branchFilled: 0,
      });
      const logged = JSON.stringify(mocks.loggerWarn.mock.calls);
      expect(logged).not.toContain("секретнийтовар");
      expect(logged).not.toContain("Хліб");
    });

    it("не шумить у логах, коли жоден хіт не відпав", () => {
      buildPreviewResults(
        [{ name: "хліб" }],
        [{ query: "хліб", totalFound: 1, products: [hit(1)] }],
      );
      expect(mocks.loggerWarn).not.toHaveBeenCalled();
      expect(mocks.loggerInfo).not.toHaveBeenCalled();
    });
  });
});

// ─────────────────────────────── previewCart ─────────────────────────────────

describe("previewCart", () => {
  it("chunks >30 items into multiple silpo_find_products_batch calls", async () => {
    passThroughAccessToken();
    mocks.resolveBranchContext.mockResolvedValue(BRANCH_CTX);
    mocks.callMcpTool.mockImplementation(
      async ({ args }: { args: { products: string[] } }) => ({
        ok: true,
        data: {
          queries: args.products.map((query: string) => ({
            query,
            totalFound: 0,
            products: [],
          })),
        },
      }),
    );

    const items = Array.from({ length: 35 }, (_, i) => ({
      name: `товар-${i}`,
    }));
    const results = await previewCart("user-1", items);

    expect(results).toHaveLength(35);
    expect(mocks.callMcpTool).toHaveBeenCalledTimes(2); // 30 + 5
  });

  it("просить у Сільпо запас хітів (limit 10), а віддає лише перші три придатні, добудувавши branchId філією кошика", async () => {
    // Регресія «Хліб — Не знайшлось у Сільпо»: з `limit: 3` три хіти без
    // companyId/branchId давали порожній рядок, хоча далі йшли придатні.
    passThroughAccessToken();
    mocks.resolveBranchContext.mockResolvedValue(BRANCH_CTX);
    mocks.callMcpTool.mockResolvedValue({
      ok: true,
      data: {
        queries: [
          {
            query: "Хліб",
            totalFound: 10,
            products: [
              {
                id: "p1",
                name: "Х1",
                price: 10,
                companyId: null,
                branchId: null,
              },
              {
                id: "p2",
                name: "Х2",
                price: 10,
                companyId: null,
                branchId: "b",
              },
              // branchId nullable, але companyId є: добудовується з контексту.
              {
                id: "p3",
                name: "Х3",
                price: 10,
                companyId: "c",
                branchId: null,
              },
              {
                id: "p4",
                name: "Х4",
                price: 10,
                companyId: "c",
                branchId: "b",
              },
              {
                id: "p5",
                name: "Х5",
                price: 10,
                companyId: "c",
                branchId: "b",
              },
              {
                id: "p6",
                name: "Х6",
                price: 10,
                companyId: "c",
                branchId: "b",
              },
            ],
          },
        ],
      },
    });

    const [result] = await previewCart("user-1", [{ name: "Хліб" }]);

    const call = mocks.callMcpTool.mock.calls[0]?.[0] as {
      toolName: string;
      args: { limit: number; products: string[] };
    };
    expect(call.toolName).toBe("silpo_find_products_batch");
    expect(call.args.limit).toBe(10);
    expect(call.args.products).toEqual(["Хліб"]);

    expect(result?.unmatched).toBe(false);
    expect(result?.matches.map((m) => m.name)).toEqual(["Х3", "Х4", "Х5"]);
    // branchId для Х3 — філія, по якій шукали (BRANCH_CTX), не вигаданий.
    expect(decodeLagerId(result!.matches[0]!.lagerId)).toEqual({
      productId: "p3",
      companyId: "c",
      branchId: "branch-1",
    });
  });

  it("прев'ю без жодного матчу пише підсумок лічильниками, без назв товарів", async () => {
    passThroughAccessToken();
    mocks.resolveBranchContext.mockResolvedValue(BRANCH_CTX);
    mocks.callMcpTool.mockResolvedValue({
      ok: true,
      data: { queries: [{ query: "Молоко", totalFound: 0, products: [] }] },
    });

    const results = await previewCart("user-1", [
      { name: "Молоко" },
      { name: "Яйця" },
    ]);

    expect(results.every((r) => r.unmatched)).toBe(true);
    const call = mocks.loggerWarn.mock.calls.find(
      ([arg]) => (arg as { msg?: string }).msg === "silpo_cart_preview_empty",
    );
    const ctx = call?.[0] as Record<string, unknown>;
    expect(ctx).toMatchObject({
      items: 2,
      received: 0,
      kept: 0,
      missingQueries: 1,
      queryKeys: ["products", "query", "totalFound"],
    });
    expect(JSON.stringify(ctx)).not.toMatch(/Молоко|Яйця/);
  });

  it("прев'ю з матчами підсумок не пише", async () => {
    passThroughAccessToken();
    mocks.resolveBranchContext.mockResolvedValue(BRANCH_CTX);
    mocks.callMcpTool.mockResolvedValue({
      ok: true,
      data: {
        queries: [
          {
            query: "Хліб",
            totalFound: 1,
            products: [
              { id: "p1", name: "Х", price: 20, companyId: "c", branchId: "b" },
            ],
          },
        ],
      },
    });
    await previewCart("user-1", [{ name: "Хліб" }]);
    expect(mocks.loggerWarn).not.toHaveBeenCalledWith(
      expect.objectContaining({ msg: "silpo_cart_preview_empty" }),
    );
  });

  it("propagates a branch-context resolution failure as a mapped AppError (never crashes)", async () => {
    passThroughAccessToken();
    mocks.resolveBranchContext.mockResolvedValue({
      ok: false,
      error: { kind: "schema_drift", message: "no branch context" },
    });

    await expect(
      previewCart("user-1", [{ name: "молоко" }]),
    ).rejects.toMatchObject({ status: 502, code: "SILPO_SCHEMA_DRIFT" });
  });

  it("maps not_connected to a 409 AppError", async () => {
    mocks.callWithFreshAccessToken.mockResolvedValue({
      ok: false,
      error: { kind: "not_connected", message: "not connected" },
    });

    await expect(
      previewCart("user-1", [{ name: "молоко" }]),
    ).rejects.toMatchObject({ status: 409, code: "SILPO_NOT_CONNECTED" });
  });
});

// ─────────────────────────────── applyCart ───────────────────────────────────

describe("applyCart", () => {
  it("throws a 400 ValidationError for a malformed lagerId — never calls the MCP", async () => {
    await expect(
      applyCart("user-1", [{ lagerId: "not-a-valid-token", quantity: 1 }]),
    ).rejects.toMatchObject({ status: 400, code: "VALIDATION" });
    expect(mocks.callWithFreshAccessToken).not.toHaveBeenCalled();
  });

  it("adds EXACTLY the passed selections (addQuantity: false) and returns the post-write cart", async () => {
    passThroughAccessToken();
    mocks.callMcpTool
      .mockResolvedValueOnce({ ok: true, data: { shoppingCartId: "cart-1" } }) // get_my_shopping_cart
      .mockResolvedValueOnce({ ok: true, data: { success: true } }) // add_or_update
      .mockResolvedValueOnce({
        ok: true,
        data: {
          cart: {
            shipments: [
              {
                products: [
                  { name: "Молоко", price: 45, quantity: 2, subtotal: 90 },
                ],
              },
            ],
            calculation: { totalAfterDiscounts: 90 },
          },
          checkoutWebLink: "https://silpo.ua/checkout/1",
        },
      }); // get_shopping_cart_by_id

    const lagerId = encodeLagerId(REF);
    const cart = await applyCart("user-1", [{ lagerId, quantity: 2 }]);

    expect(cart).toEqual({
      items: [
        { name: "Молоко", quantity: 2, priceKop: 4500, subtotalKop: 9000 },
      ],
      totalKop: 9000,
      cartUrl: "https://silpo.ua/checkout/1",
    });

    const addCall = mocks.callMcpTool.mock.calls[1]?.[0];
    expect(addCall.toolName).toBe("silpo_add_or_update_cart_products");
    expect(addCall.args).toEqual({
      shoppingCartId: "cart-1",
      products: [
        {
          productId: REF.productId,
          companyId: REF.companyId,
          branchId: REF.branchId,
          quantity: 2,
          addQuantity: false,
        },
      ],
    });
  });

  describe("«Tool ? not found» на записі (2026-12-16)", () => {
    function rejectAdd(issues: string) {
      passThroughAccessToken();
      mocks.callMcpTool.mockImplementation(
        async ({ toolName }: { toolName: string }) => {
          if (toolName === "silpo_get_my_shopping_cart") {
            return { ok: true, data: { shoppingCartId: "cart-1" } };
          }
          return {
            ok: false,
            error: {
              kind: "protocol_error",
              message: "Silpo MCP JSON-RPC error -32602",
              rpcCode: -32602,
              tool: toolName,
              step: "tools/call",
              issues,
            },
          };
        },
      );
    }
    const one = [{ lagerId: encodeLagerId(REF), quantity: 1 }];

    it("на «not found» повторює пачку і кладе в помилку список тул", async () => {
      rejectAdd("msg: Tool ? not found");
      await expect(applyCart("user-1", one)).rejects.toThrow();
      expect(mocks.listMcpTools).toHaveBeenCalledTimes(1);
      const adds = mocks.callMcpTool.mock.calls.filter(
        (c) => c[0].toolName === "silpo_add_or_update_cart_products",
      );
      expect(adds).toHaveLength(2);
    });

    it("не повторює звичайну -32602", async () => {
      rejectAdd("too_big@products");
      await expect(applyCart("user-1", one)).rejects.toThrow();
      expect(
        mocks.callMcpTool.mock.calls.filter(
          (c) => c[0].toolName === "silpo_add_or_update_cart_products",
        ),
      ).toHaveLength(1);
    });

    it("повтор через свіжу сесію рятує запис", async () => {
      rejectAdd("msg: Tool ? not found");
      const fail = mocks.callMcpTool.getMockImplementation()!;
      let addCalls = 0;
      mocks.callMcpTool.mockImplementation(
        async (opts: { toolName: string }) => {
          if (opts.toolName === "silpo_add_or_update_cart_products") {
            addCalls += 1;
            if (addCalls > 1) return { ok: true, data: { success: true } };
          }
          if (opts.toolName === "silpo_get_shopping_cart_by_id") {
            return { ok: true, data: { cart: { shipments: [] } } };
          }
          return fail(opts);
        },
      );
      await expect(applyCart("user-1", one)).resolves.toBeDefined();
      expect(addCalls).toBe(2);
    });
  });

  describe("відмова тули запису (tool_error, 2026-12-16)", () => {
    function refuse(refusedIds: string[]) {
      passThroughAccessToken();
      mocks.callMcpTool.mockImplementation(
        async ({
          toolName,
          args,
        }: {
          toolName: string;
          args: { products?: Array<{ productId: string }> };
        }) => {
          if (toolName === "silpo_get_my_shopping_cart") {
            return { ok: true, data: { shoppingCartId: "cart-1" } };
          }
          if (toolName === "silpo_add_or_update_cart_products") {
            const bad = (args.products ?? []).some((p) =>
              refusedIds.includes(p.productId),
            );
            return bad
              ? {
                  ok: false,
                  error: {
                    kind: "tool_error",
                    message: "Товар недоступний: Молоко Галичина",
                  },
                }
              : { ok: true, data: { success: true } };
          }
          return { ok: true, data: { cart: { shipments: [] } } };
        },
      );
    }
    const two = [
      { lagerId: encodeLagerId({ ...REF, productId: "p-ok" }), quantity: 1 },
      { lagerId: encodeLagerId({ ...REF, productId: "p-bad" }), quantity: 1 },
    ];

    it("частину відхилено: решта лягає по одному, запис успішний", async () => {
      refuse(["p-bad"]);
      await expect(applyCart("user-1", two)).resolves.toBeDefined();
      const singles = mocks.callMcpTool.mock.calls
        .map((c) => c[0])
        .filter(
          (a) =>
            a.toolName === "silpo_add_or_update_cart_products" &&
            a.args.products.length === 1,
        );
      expect(singles.map((a) => a.args.products[0].productId)).toEqual([
        "p-ok",
        "p-bad",
      ]);
      expect(mocks.loggerWarn).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: "silpo_cart_apply_partial",
          tool: "silpo_add_or_update_cart_products",
          issues: "msg: Товар недоступний : ?",
        }),
      );
    });

    it("відхилено все: помилка, без назв товарів у логах", async () => {
      refuse(["p-ok", "p-bad"]);
      await expect(applyCart("user-1", two)).rejects.toThrow();
      const logged = JSON.stringify(mocks.loggerWarn.mock.calls);
      expect(logged).not.toContain("Галичина");
    });
  });

  describe("розділені add/update тули (2026-12-16)", () => {
    const one = [{ lagerId: encodeLagerId(REF), quantity: 1 }];
    const itemSchema = (extra: Record<string, unknown> = {}) => ({
      type: "object",
      properties: {
        shoppingCartId: { type: "string" },
        products: {
          type: "array",
          items: {
            type: "object",
            properties: {
              productId: {},
              companyId: {},
              branchId: {},
              quantity: {},
              ...extra,
            },
          },
        },
      },
      required: ["shoppingCartId", "products"],
    });

    it("відхилена пачка частково лягла: повтор такого товару йде в update, не подвоює", async () => {
      passThroughAccessToken();
      mocks.listMcpTools.mockResolvedValue({
        ok: true,
        data: {
          tools: [
            { name: "silpo_add_cart_products", inputSchema: itemSchema() },
            { name: "silpo_update_cart_products", inputSchema: itemSchema() },
          ],
        },
      });
      let cartReads = 0;
      mocks.callMcpTool.mockImplementation(
        async ({
          toolName,
          args,
        }: {
          toolName: string;
          args: { products?: Array<{ productId: string }> };
        }) => {
          if (toolName === "silpo_get_my_shopping_cart") {
            return { ok: true, data: { shoppingCartId: "cart-1" } };
          }
          if (toolName === "silpo_get_shopping_cart_by_id") {
            cartReads += 1;
            const products = cartReads === 1 ? [] : [{ productId: "p-ok" }];
            return { ok: true, data: { cart: { shipments: [{ products }] } } };
          }
          const bad = (args.products ?? []).some(
            (p) => p.productId === "p-bad",
          );
          return bad
            ? {
                ok: false,
                error: { kind: "tool_error", message: "Товар недоступний" },
              }
            : { ok: true, data: { success: true } };
        },
      );
      await applyCart("user-1", [
        { lagerId: encodeLagerId({ ...REF, productId: "p-ok" }), quantity: 1 },
        { lagerId: encodeLagerId({ ...REF, productId: "p-bad" }), quantity: 1 },
      ]);
      const singles = mocks.callMcpTool.mock.calls
        .map((c) => c[0])
        .filter(
          (a) =>
            /_cart_products$/.test(a.toolName) && a.args.products.length === 1,
        )
        .map((a) => [a.toolName, a.args.products[0].productId]);
      expect(singles).toEqual([
        ["silpo_update_cart_products", "p-ok"],
        ["silpo_add_cart_products", "p-bad"],
      ]);
    });

    it("товар із кошика оновлює, новий додає, поля бере зі схеми", async () => {
      passThroughAccessToken();
      mocks.listMcpTools.mockResolvedValue({
        ok: true,
        data: {
          tools: [
            { name: "silpo_add_cart_products", inputSchema: itemSchema() },
            { name: "silpo_update_cart_products", inputSchema: itemSchema() },
          ],
        },
      });
      mocks.callMcpTool.mockImplementation(
        async ({ toolName }: { toolName: string }) => {
          if (toolName === "silpo_get_my_shopping_cart") {
            return { ok: true, data: { shoppingCartId: "cart-1" } };
          }
          if (toolName === "silpo_get_shopping_cart_by_id") {
            return {
              ok: true,
              data: {
                cart: { shipments: [{ products: [{ productId: "p-old" }] }] },
              },
            };
          }
          return { ok: true, data: { success: true } };
        },
      );
      await applyCart("user-1", [
        { lagerId: encodeLagerId({ ...REF, productId: "p-old" }), quantity: 2 },
        { lagerId: encodeLagerId({ ...REF, productId: "p-new" }), quantity: 1 },
      ]);
      const writes = mocks.callMcpTool.mock.calls
        .map((c) => c[0])
        .filter((a) => /_cart_products$/.test(a.toolName));
      expect(writes.map((w) => w.toolName)).toEqual([
        "silpo_update_cart_products",
        "silpo_add_cart_products",
      ]);
      expect(writes[0].args).toEqual({
        shoppingCartId: "cart-1",
        products: [
          {
            productId: "p-old",
            companyId: "company-1",
            branchId: "branch-1",
            quantity: 2,
          },
        ],
      });
      expect(writes[1].args.products[0].productId).toBe("p-new");
      expect(
        mocks.callMcpTool.mock.calls.some(
          (c) => c[0].toolName === "silpo_add_or_update_cart_products",
        ),
      ).toBe(false);
    });

    it("стара тула ще є — пише нею, як раніше", async () => {
      passThroughAccessToken();
      mocks.listMcpTools.mockResolvedValue({
        ok: true,
        data: {
          tools: [
            {
              name: "silpo_add_or_update_cart_products",
              inputSchema: itemSchema({ addQuantity: {} }),
            },
            { name: "silpo_add_cart_products", inputSchema: itemSchema() },
          ],
        },
      });
      mocks.callMcpTool.mockImplementation(
        async ({ toolName }: { toolName: string }) => {
          if (toolName === "silpo_get_my_shopping_cart") {
            return { ok: true, data: { shoppingCartId: "cart-1" } };
          }
          return { ok: true, data: { cart: { shipments: [] } } };
        },
      );
      await applyCart("user-1", one);
      const write = mocks.callMcpTool.mock.calls
        .map((c) => c[0])
        .find((a) => /_cart_products$/.test(a.toolName));
      expect(write.toolName).toBe("silpo_add_or_update_cart_products");
      expect(write.args.products[0].addQuantity).toBe(false);
    });
  });

  it("пише пачками по APPLY_CHUNK_SIZE і зливає однакові товари", async () => {
    passThroughAccessToken();
    mocks.callMcpTool.mockImplementation(
      async ({ toolName }: { toolName: string }) => {
        if (toolName === "silpo_get_my_shopping_cart") {
          return { ok: true, data: { shoppingCartId: "cart-1" } };
        }
        if (toolName === "silpo_add_or_update_cart_products") {
          return { ok: true, data: { success: true } };
        }
        return { ok: true, data: { cart: { shipments: [] } } };
      },
    );

    const selections = Array.from({ length: APPLY_CHUNK_SIZE + 5 }, (_, i) => ({
      lagerId: encodeLagerId({ ...REF, productId: `p-${i}` }),
      quantity: 1,
    }));
    selections.push({
      lagerId: encodeLagerId({ ...REF, productId: "p-0" }),
      quantity: 0.1 + 0.2,
    });
    await applyCart("user-1", selections);

    const adds = mocks.callMcpTool.mock.calls
      .map((c) => c[0])
      .filter((a) => a.toolName === "silpo_add_or_update_cart_products");
    expect(adds.map((a) => a.args.products.length)).toEqual([
      APPLY_CHUNK_SIZE,
      5,
    ]);
    expect(adds[0].args.products[0]).toMatchObject({
      productId: "p-0",
      quantity: 1.3,
    });
  });

  it("maps an upstream MCP failure on add_or_update to a mapped AppError", async () => {
    passThroughAccessToken();
    mocks.callMcpTool
      .mockResolvedValueOnce({ ok: true, data: { shoppingCartId: "cart-1" } })
      .mockResolvedValueOnce({
        ok: false,
        error: { kind: "upstream_unavailable", message: "down" },
      });

    const lagerId = encodeLagerId(REF);
    await expect(
      applyCart("user-1", [{ lagerId, quantity: 1 }]),
    ).rejects.toMatchObject({ status: 502, code: "SILPO_UPSTREAM_ERROR" });
  });

  it("degrades to a mapped AppError (schema_drift) when Silpo returns no shoppingCartId", async () => {
    passThroughAccessToken();
    mocks.callMcpTool.mockResolvedValueOnce({ ok: true, data: {} });

    const lagerId = encodeLagerId(REF);
    await expect(
      applyCart("user-1", [{ lagerId, quantity: 1 }]),
    ).rejects.toMatchObject({ status: 502, code: "SILPO_SCHEMA_DRIFT" });
  });
});

// ─────────────────────────────── getCart ─────────────────────────────────────

describe("getCart", () => {
  it("returns an empty cart when the user has no shoppingCartId yet", async () => {
    passThroughAccessToken();
    mocks.callMcpTool.mockResolvedValueOnce({ ok: true, data: {} });

    const cart = await getCart("user-1");
    expect(cart).toEqual({ items: [], totalKop: 0, cartUrl: null });
  });

  it("normalizes the full cart on a happy path", async () => {
    passThroughAccessToken();
    mocks.callMcpTool
      .mockResolvedValueOnce({ ok: true, data: { shoppingCartId: "cart-1" } })
      .mockResolvedValueOnce({
        ok: true,
        data: {
          cart: {
            shipments: [
              {
                products: [
                  { name: "Сир", price: 120, quantity: 1, subtotal: 120 },
                ],
              },
            ],
            calculation: { total: 150, totalAfterDiscounts: 120 },
          },
          checkoutWebLink: "https://silpo.ua/checkout/2",
        },
      });

    const cart = await getCart("user-1");
    expect(cart).toEqual({
      items: [
        { name: "Сир", quantity: 1, priceKop: 12000, subtotalKop: 12000 },
      ],
      totalKop: 12000,
      cartUrl: "https://silpo.ua/checkout/2",
    });
  });

  it("maps a reauth_required token error to a 409 AppError", async () => {
    mocks.callWithFreshAccessToken.mockResolvedValue({
      ok: false,
      error: { kind: "reauth_required", message: "reauth" },
    });

    await expect(getCart("user-1")).rejects.toMatchObject({
      status: 409,
      code: "SILPO_REAUTH_REQUIRED",
    });
  });
});

// ─────────────────────────────── clearCart ───────────────────────────────────

describe("clearCart", () => {
  it("clears the cart and returns the post-write state", async () => {
    passThroughAccessToken();
    mocks.callMcpTool
      .mockResolvedValueOnce({ ok: true, data: { shoppingCartId: "cart-1" } })
      .mockResolvedValueOnce({ ok: true, data: { success: true } })
      .mockResolvedValueOnce({
        ok: true,
        data: {
          cart: { shipments: [{ products: [] }], calculation: { total: 0 } },
        },
      });

    const cart = await clearCart("user-1");
    expect(cart).toEqual({ items: [], totalKop: 0, cartUrl: null });
    expect(mocks.callMcpTool).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        toolName: "silpo_clear_shopping_cart",
        args: { shoppingCartId: "cart-1" },
      }),
    );
  });

  it("is a no-op success when the account has no cart at all", async () => {
    passThroughAccessToken();
    mocks.callMcpTool.mockResolvedValueOnce({ ok: true, data: {} });

    const cart = await clearCart("user-1");
    expect(cart).toEqual({ items: [], totalKop: 0, cartUrl: null });
    // Нічого не чистимо — другого виклику немає.
    expect(mocks.callMcpTool).toHaveBeenCalledTimes(1);
  });

  it("maps a reauth_required token error to a 409 AppError", async () => {
    mocks.callWithFreshAccessToken.mockResolvedValue({
      ok: false,
      error: { kind: "reauth_required", message: "reauth" },
    });

    await expect(clearCart("user-1")).rejects.toMatchObject({
      status: 409,
      code: "SILPO_REAUTH_REQUIRED",
    });
  });
});
