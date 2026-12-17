import { describe, expect, it } from "vitest";
import {
  buildWriteArgs,
  cartProductIds,
  describeSchemaShape,
  looksLikeToolNotFound,
  summarizeTools,
} from "./cartWrite.js";

const REF = { productId: "p-1", companyId: "c-1", branchId: "b-1" };

describe("buildWriteArgs", () => {
  it("без схеми шле стару форму з addQuantity: false", () => {
    expect(
      buildWriteArgs(undefined, "cart-1", [{ ref: REF, quantity: 2 }]),
    ).toEqual({
      shoppingCartId: "cart-1",
      products: [{ ...REF, quantity: 2, addQuantity: false }],
    });
  });

  it("бере імена масиву й id кошика зі схеми, лишає лише відомі поля позиції", () => {
    const schema = {
      properties: {
        cartId: { type: "string" },
        items: {
          type: "array",
          items: { properties: { productId: {}, quantity: {} } },
        },
      },
    };
    expect(
      buildWriteArgs(schema, "cart-1", [{ ref: REF, quantity: 0.5 }]),
    ).toEqual({
      cartId: "cart-1",
      items: [{ productId: "p-1", quantity: 0.5 }],
    });
  });

  it("тула оновлення з полем id отримує id товару (SERGEANT-API-1A)", () => {
    const schema = {
      properties: {
        shoppingCartId: { type: "string" },
        products: {
          type: "array",
          items: {
            properties: { id: {}, quantity: {}, comment: {} },
            required: ["id", "quantity"],
          },
        },
      },
      required: ["shoppingCartId", "products"],
    };
    expect(
      buildWriteArgs(schema, "cart-1", [{ ref: REF, quantity: 3 }]),
    ).toEqual({
      shoppingCartId: "cart-1",
      products: [{ id: "p-1", quantity: 3 }],
    });
  });
});

describe("describeSchemaShape", () => {
  it("лише імена полів і required, без описів і чужих рядків", () => {
    const schema = {
      properties: {
        shoppingCartId: { description: "Cart ID from Олена" },
        products: {
          type: "array",
          items: {
            properties: { productId: {}, "bad name": {} },
            required: ["productId"],
          },
        },
      },
      required: ["shoppingCartId", "products"],
    };
    expect(describeSchemaShape("silpo_add_cart_products", schema)).toBe(
      "tool=silpo_add_cart_products props=shoppingCartId,products req=shoppingCartId,products arr=products item.props=productId item.req=productId",
    );
    expect(describeSchemaShape("t", undefined)).toBe(
      "tool=t props=? req=? arr=? item.props=? item.req=?",
    );
  });
});

describe("summarizeTools", () => {
  it("кількість і лише імена з cart, без чужих рядків", () => {
    expect(
      summarizeTools({
        ok: true,
        data: {
          tools: [
            { name: "silpo_get_my_shopping_cart" },
            { name: "silpo_list_branches" },
            { name: "silpo_clear_shopping_cart" },
            { name: "Cart of Олена +380" },
          ],
          nextCursor: "c2",
        },
      }),
    ).toBe(
      "total=4 more=1 cart=silpo_clear_shopping_cart,silpo_get_my_shopping_cart",
    );
    expect(
      summarizeTools({
        ok: false,
        error: { kind: "upstream_unavailable", message: "x" },
      }),
    ).toBe("list_failed=upstream_unavailable");
  });
});

describe("looksLikeToolNotFound", () => {
  it("лише -32602 «Tool … not found»", () => {
    const base = { kind: "protocol_error" as const, message: "m" };
    expect(
      looksLikeToolNotFound({
        ...base,
        rpcCode: -32602,
        issues: "msg: Tool ? not found",
      }),
    ).toBe(true);
    expect(
      looksLikeToolNotFound({
        ...base,
        rpcCode: -32603,
        issues: "msg: Tool ? not found",
      }),
    ).toBe(false);
    expect(
      looksLikeToolNotFound({
        ...base,
        rpcCode: -32602,
        issues: "too_big@products",
      }),
    ).toBe(false);
  });
});

describe("cartProductIds", () => {
  it("збирає productId або id з усіх відправлень, ігнорує сміття", () => {
    expect(
      cartProductIds({
        cart: {
          shipments: [
            { products: [{ productId: "a" }, { id: "b" }, { id: 7 }, null] },
            { products: "x" },
          ],
        },
      }),
    ).toEqual(new Set(["a", "b"]));
    expect(cartProductIds(null)).toEqual(new Set());
  });
});
