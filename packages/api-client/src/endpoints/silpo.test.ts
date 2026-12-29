/** Status: Active. Контракти очищення кошика та URL підключення. */
import { expect, it, vi } from "vitest";
import { firstCall } from "../__test-utils/firstCall";
import { createHttpClient } from "../httpClient";
import { createSilpoEndpoints, silpoConnectUrl } from "./silpo";

it.each([
  [{}, "/api/v1/silpo/connect"],
  [
    { baseUrl: "https://api.example.test/" },
    "https://api.example.test/api/v1/silpo/connect",
  ],
  [
    { baseUrl: "https://api.example.test", apiPrefix: "/api" },
    "https://api.example.test/api/silpo/connect",
  ],
] as const)("будує URL підключення для %o", (options, expected) => {
  expect(silpoConnectUrl(options)).toBe(expected);
});

it("будує шлях підключення без параметрів", () => {
  expect(silpoConnectUrl()).toBe("/api/v1/silpo/connect");
});

it("очищає кошик і повертає актуальний порожній стан", async () => {
  const empty = { items: [], totalKop: null, cartUrl: null };
  const fetchImpl = vi.fn<typeof fetch>(async () => Response.json(empty));
  const client = createSilpoEndpoints(createHttpClient({ fetchImpl }));
  const signal = new AbortController().signal;
  await expect(client.cartClear({ signal })).resolves.toEqual(empty);
  const [url, init] = firstCall(fetchImpl);
  expect(url).toBe("/api/v1/silpo/cart/clear");
  expect(init).toMatchObject({ method: "POST", signal });
  expect(init).not.toHaveProperty("body");
});

it("очищає кошик без параметрів", async () => {
  const empty = { items: [], totalKop: null, cartUrl: null };
  const fetchImpl = vi.fn<typeof fetch>(async () => Response.json(empty));
  const client = createSilpoEndpoints(createHttpClient({ fetchImpl }));
  await expect(client.cartClear()).resolves.toEqual(empty);
  const [url, init] = firstCall(fetchImpl);
  expect(url).toBe("/api/v1/silpo/cart/clear");
  expect(init).toMatchObject({ method: "POST", signal: null });
  expect(init).not.toHaveProperty("body");
});
