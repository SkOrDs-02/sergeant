// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createHttpClient, parseRetryAfterMs } from "./httpClient";
import { ApiError } from "./ApiError";
import { firstCall } from "./__test-utils/firstCall";

// Test fixture — minimal client that uses default fetch and relative URLs,
// matching the legacy `http` module export so the assertions below stay
// untouched. Real consumers (apps/web/src/shared/api) build their own client
// via `createApiClient({ baseUrl: apiUrl("") })`.
const http = createHttpClient();
const request = http.request;

type FetchMock = ReturnType<typeof vi.fn>;

function mockFetchOnce(res: Response | Error | DOMException): FetchMock {
  const fn = vi.fn(async () => {
    if (res instanceof Response) return res;
    throw res;
  });
  globalThis.fetch = fn as unknown as typeof fetch;
  return fn;
}

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
    ...init,
  });
}

function textResponse(text: string, init: ResponseInit = {}): Response {
  return new Response(text, {
    status: 200,
    headers: { "content-type": "text/html" },
    ...init,
  });
}

function responseWithFailingText(): Response {
  const res = jsonResponse({ ok: true });
  vi.spyOn(res, "text").mockRejectedValue(new TypeError("body stream lost"));
  return res;
}

let originalFetch: typeof fetch;

beforeEach(() => {
  originalFetch = globalThis.fetch;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("httpClient — успішні запити", () => {
  it("GET: парсить JSON і повертає тіло", async () => {
    mockFetchOnce(jsonResponse({ hello: "world" }));
    const data = await http.get<{ hello: string }>("/api/ping");
    expect(data).toEqual({ hello: "world" });
  });

  it("за замовчуванням credentials: 'include' та Accept: application/json", async () => {
    const fn = mockFetchOnce(jsonResponse({ ok: true }));
    await http.get("/api/ping");
    const init = firstCall(fn)[1] as RequestInit;
    expect(init.credentials).toBe("include");
    const headers = init.headers as Headers;
    expect(headers.get("Accept")).toBe("application/json");
  });

  it("POST: автоматично серіалізує plain-обʼєкт і ставить Content-Type", async () => {
    const fn = mockFetchOnce(jsonResponse({ ok: true }));
    await http.post("/api/x", { a: 1 });
    const init = firstCall(fn)[1] as RequestInit;
    expect(init.method).toBe("POST");
    expect(init.body).toBe(JSON.stringify({ a: 1 }));
    const headers = init.headers as Headers;
    expect(headers.get("Content-Type")).toBe("application/json");
  });

  it("мерджить кастомні заголовки поверх дефолтів (X-Token)", async () => {
    const fn = mockFetchOnce(jsonResponse({ ok: true }));
    await http.get("/api/mono", { headers: { "X-Token": "secret" } });
    const headers = (firstCall(fn)[1] as RequestInit).headers as Headers;
    expect(headers.get("X-Token")).toBe("secret");
    expect(headers.get("Accept")).toBe("application/json");
  });

  it("додає query-параметри до URL", async () => {
    const fn = mockFetchOnce(jsonResponse({ ok: true }));
    await http.get("/api/search", {
      query: { q: "hello world", limit: 10, skip: undefined },
    });
    const url = firstCall(fn)[0] as string;
    expect(url).toContain("q=hello+world");
    expect(url).toContain("limit=10");
    expect(url).not.toContain("skip=");
  });

  it("для FormData не встановлює Content-Type і не серіалізує", async () => {
    const fn = mockFetchOnce(jsonResponse({ ok: true }));
    const fd = new FormData();
    fd.append("file", new Blob(["x"]), "f.txt");
    await http.post("/api/upload", fd);
    const init = firstCall(fn)[1] as RequestInit;
    expect(init.body).toBe(fd);
    const headers = init.headers as Headers;
    expect(headers.get("Content-Type")).toBeNull();
  });

  it("parse: 'raw' повертає Response без читання body", async () => {
    const res = jsonResponse({ should: "not-be-read" });
    mockFetchOnce(res);
    const out = await http.raw("/api/stream");
    expect(out).toBe(res);
    expect(out.bodyUsed).toBe(false);
  });

  it("parse: 'text' повертає сирий текст", async () => {
    mockFetchOnce(textResponse("<!doctype html><html></html>"));
    const out = await request<string>("/api/x", { parse: "text" });
    expect(out).toContain("<html>");
  });

  it("повертає null для порожнього тіла на 2xx", async () => {
    mockFetchOnce(new Response(null, { status: 204 }));
    const out = await http.get("/api/noop");
    expect(out).toBeNull();
  });

  it("ізолює помилки onResponseHeaders від основного request flow", async () => {
    const client = createHttpClient({
      onResponseHeaders: () => {
        throw new Error("tracker failed");
      },
    });
    mockFetchOnce(jsonResponse({ ok: true }));

    await expect(client.get("/api/ping")).resolves.toEqual({ ok: true });
  });

  it("ігнорує помилку getToken і не ставить Authorization", async () => {
    const client = createHttpClient({
      getToken: () => {
        throw new Error("secure storage unavailable");
      },
    });
    const fn = mockFetchOnce(jsonResponse({ ok: true }));

    await expect(client.get("/api/ping")).resolves.toEqual({ ok: true });
    const headers = (firstCall(fn)[1] as RequestInit).headers as Headers;
    expect(headers.get("Authorization")).toBeNull();
  });

  it("додає defaultHeaders до кожного запиту", async () => {
    const client = createHttpClient({
      defaultHeaders: { "X-Client": "api-client-test" },
    });
    const fn = mockFetchOnce(jsonResponse({ ok: true }));

    await expect(client.get("/api/ping")).resolves.toEqual({ ok: true });
    const headers = (firstCall(fn)[1] as RequestInit).headers as Headers;
    expect(headers.get("X-Client")).toBe("api-client-test");
  });

  it("PUT серіалізує body і виставляє method", async () => {
    const fn = mockFetchOnce(jsonResponse({ ok: true }));

    await http.put("/api/x", { value: 1 });

    const init = firstCall(fn)[1] as RequestInit;
    expect(init.method).toBe("PUT");
    expect(init.body).toBe(JSON.stringify({ value: 1 }));
  });
});

describe("httpClient — помилки", () => {
  it("HTTP-помилка: ApiError.kind='http', .status, .serverMessage", async () => {
    mockFetchOnce(
      jsonResponse(
        { error: "bad thing", requestId: "req_body_1" },
        { status: 400, headers: { "X-Request-Id": "req_hdr_1" } },
      ),
    );
    await expect(http.get("/api/x")).rejects.toMatchObject({
      name: "ApiError",
      kind: "http",
      status: 400,
      serverMessage: "bad thing",
      requestId: "req_hdr_1",
    });
  });

  it("HTTP-помилка без JSON-body: message = 'HTTP N'", async () => {
    mockFetchOnce(new Response("boom", { status: 500 }));
    const err = await http.get("/api/x").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(500);
    expect((err as ApiError).message).toBe("HTTP 500");
    expect((err as ApiError).bodyText).toBe("boom");
  });

  it("network-помилка: ApiError.kind='network', status=0", async () => {
    mockFetchOnce(new TypeError("failed to fetch"));
    const err = await http.get("/api/x").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).kind).toBe("network");
    expect((err as ApiError).status).toBe(0);
  });

  it("abort-помилка: ApiError.kind='aborted'", async () => {
    const abortErr = new DOMException("aborted", "AbortError");
    mockFetchOnce(abortErr);
    const err = await http.get("/api/x").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).kind).toBe("aborted");
  });

  it("timeout-помилка: ApiError.kind='aborted' для TimeoutError", async () => {
    const timeoutErr = new DOMException("signal timed out", "TimeoutError");
    mockFetchOnce(timeoutErr);
    const err = await http.get("/api/x").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).kind).toBe("aborted");
    expect((err as ApiError).message).toBe("Час очікування вичерпано");
  });

  it("HTML замість JSON на 2xx → ApiError.kind='parse', bodyText збережено", async () => {
    mockFetchOnce(textResponse("<!doctype html><html></html>"));
    const err = await http.get("/api/x").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).kind).toBe("parse");
    expect((err as ApiError).bodyText).toContain("<html>");
  });

  it("некоректний JSON з application/json → ApiError.kind='parse'", async () => {
    mockFetchOnce(
      new Response("{not-json", {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const err = await http.get("/api/x").catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).kind).toBe("parse");
    expect((err as ApiError).bodyText).toBe("{not-json");
  });

  it("помилка читання response body мапиться у network ApiError", async () => {
    mockFetchOnce(responseWithFailingText());

    const err = await http.get("/api/x").catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).kind).toBe("network");
    expect((err as ApiError).message).toBe("body stream lost");
  });

  it("isAuth для 401/403 HTTP-помилки", async () => {
    mockFetchOnce(jsonResponse({ error: "forbidden" }, { status: 403 }));
    const err = await http.get("/api/x").catch((e: unknown) => e);
    expect((err as ApiError).isAuth).toBe(true);
  });
});

describe("httpClient — apiPrefix versioning", () => {
  it("за замовчуванням /api/* → /api/v1/*", async () => {
    const fn = mockFetchOnce(jsonResponse({ ok: true }));
    await http.get("/api/example");
    const url = firstCall(fn)[0] as string;
    expect(url).toBe("/api/v1/example");
  });

  it("/api/auth/* НЕ версіонується (Better Auth basePath)", async () => {
    const fn = mockFetchOnce(jsonResponse({ ok: true }));
    await http.get("/api/auth/session");
    expect(firstCall(fn)[0]).toBe("/api/auth/session");
  });

  it("уже версіонований /api/v1/foo → залишається як є", async () => {
    const fn = mockFetchOnce(jsonResponse({ ok: true }));
    await http.get("/api/v1/push/register");
    expect(firstCall(fn)[0]).toBe("/api/v1/push/register");
  });

  it("інша версія /api/v2/sync/push НЕ переписується у /api/v1/v2/… (sync-v2 e2e)", async () => {
    const fn = mockFetchOnce(jsonResponse({ ok: true }));
    await http.post("/api/v2/sync/push", { ops: [] });
    expect(firstCall(fn)[0]).toBe("/api/v2/sync/push");
  });

  it("голий версіонований корінь /api/v2 — теж як є", async () => {
    const fn = mockFetchOnce(jsonResponse({ ok: true }));
    await http.get("/api/v2");
    expect(firstCall(fn)[0]).toBe("/api/v2");
  });

  it("не-/api/ шляхи прокидаються без змін", async () => {
    const fn = mockFetchOnce(jsonResponse({ ok: true }));
    await http.get("/healthz");
    expect(firstCall(fn)[0]).toBe("/healthz");
  });

  it("apiPrefix: '/api' — legacy-режим, без версіонування (escape hatch)", async () => {
    const legacy = createHttpClient({ apiPrefix: "/api" });
    const fn = mockFetchOnce(jsonResponse({ ok: true }));
    await legacy.get("/api/example");
    expect(firstCall(fn)[0]).toBe("/api/example");
  });

  it("кастомний apiPrefix: /api/v2 → /api/v2/foo", async () => {
    const v2 = createHttpClient({ apiPrefix: "/api/v2" });
    const fn = mockFetchOnce(jsonResponse({ ok: true }));
    await v2.get("/api/coach/memory");
    expect(firstCall(fn)[0]).toBe("/api/v2/coach/memory");
  });

  it("не чіпає /api-шляхи без слеша після (напр. /api-foo) щоб не поламати сусідні префікси", async () => {
    const fn = mockFetchOnce(jsonResponse({ ok: true }));
    await http.get("/api-foo");
    expect(firstCall(fn)[0]).toBe("/api-foo");
  });

  it("прокидає baseUrl + apiPrefix у правильному порядку", async () => {
    const remote = createHttpClient({ baseUrl: "https://api.example.com" });
    const fn = mockFetchOnce(jsonResponse({ ok: true }));
    await remote.get("/api/me");
    expect(firstCall(fn)[0]).toBe("https://api.example.com/api/v1/me");
  });

  it("query-параметри коректно додаються до переписаного шляху", async () => {
    const fn = mockFetchOnce(jsonResponse({ ok: true }));
    await http.get("/api/food-search", { query: { q: "банан" } });
    const url = firstCall(fn)[0] as string;
    expect(url.startsWith("/api/v1/food-search?")).toBe(true);
    expect(url).toContain("q=%D0%B1%D0%B0%D0%BD%D0%B0%D0%BD");
  });
});

describe("httpClient — AbortSignal", () => {
  it("прокидає signal у fetch", async () => {
    const fn = mockFetchOnce(jsonResponse({ ok: true }));
    const ac = new AbortController();
    await http.get("/api/x", { signal: ac.signal });
    const init = firstCall(fn)[1] as RequestInit;
    expect(init.signal).toBeDefined();
  });

  it("пропагує Retry-After у ApiError для 429 (delta-seconds)", async () => {
    // Потрібно для Monobank `/personal/statement` 429 — клієнтський loop
    // повинен побачити `err.retryAfterMs`, щоб зробити targeted backoff.
    mockFetchOnce(
      new Response(JSON.stringify({ error: "rate" }), {
        status: 429,
        headers: {
          "content-type": "application/json",
          "retry-after": "42",
        },
      }),
    );
    const err = await http.get("/api/x").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(429);
    expect((err as ApiError).retryAfterMs).toBe(42_000);
  });

  it("не парсить Retry-After для статусів != 429/503", async () => {
    // Для 500/400 заголовок не має семантичного сенсу, щоб не збивати
    // викликачів, що скролять за `.retryAfterMs`.
    mockFetchOnce(
      new Response(JSON.stringify({ error: "boom" }), {
        status: 500,
        headers: {
          "content-type": "application/json",
          "retry-after": "5",
        },
      }),
    );
    const err = await http.get("/api/x").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).retryAfterMs).toBeUndefined();
  });

  it("parseRetryAfterMs: числа, HTTP-date, edge cases", () => {
    // Явний unit-тест хелпера — потрібен, бо httpClient його ще й експортує
    // через index.ts (для внутрішніх skill-hook-ів у мобілці).
    expect(parseRetryAfterMs(null)).toBeUndefined();
    expect(parseRetryAfterMs("")).toBeUndefined();
    expect(parseRetryAfterMs("   ")).toBeUndefined();
    expect(parseRetryAfterMs("0")).toBeUndefined();
    expect(parseRetryAfterMs("not-a-date")).toBeUndefined();
    expect(parseRetryAfterMs("45")).toBe(45_000);
    // HTTP-date: 60 s у майбутньому
    const now = Date.now();
    const futureDate = new Date(now + 60_000).toUTCString();
    const parsed = parseRetryAfterMs(futureDate, now);
    expect(parsed).toBeGreaterThan(59_000);
    expect(parsed).toBeLessThanOrEqual(60_000);
    // HTTP-date у минулому → undefined
    const pastDate = new Date(now - 1_000).toUTCString();
    expect(parseRetryAfterMs(pastDate, now)).toBeUndefined();
  });

  it("timeoutMs повертає помилку тайм-ауту, коли fetch відхиляється з причиною сигналу", async () => {
    vi.useFakeTimers();
    globalThis.fetch = vi.fn(
      (_url: unknown, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(init.signal?.reason);
          });
        }),
    ) as unknown as typeof fetch;
    const caught = http
      .get("/api/slow", { timeoutMs: 50 })
      .catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(100);
    const err = await caught;
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({
      kind: "aborted",
      message: "Час очікування вичерпано",
    });
  });

  it("зберігає причину тайм-ауту, коли тіло відповіді відхиляється з AbortError", async () => {
    vi.useFakeTimers();
    globalThis.fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const response = jsonResponse({ ok: true });
      vi.spyOn(response, "text").mockImplementation(
        () =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              reject(new DOMException("Читання скасовано", "AbortError"));
            });
          }),
      );
      return response;
    }) as unknown as typeof fetch;

    const caught = http
      .get("/api/slow-body", { timeoutMs: 50 })
      .catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(50);

    expect(await caught).toMatchObject({
      name: "ApiError",
      kind: "aborted",
      message: "Час очікування вичерпано",
    });
  });

  it("передає вже скасований сигнал і зберігає відмінність від тайм-ауту", async () => {
    const controller = new AbortController();
    const reason = new Error("Екран закрито");
    controller.abort(reason);
    globalThis.fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
      init?.signal?.throwIfAborted();
      return jsonResponse({ ok: true });
    }) as unknown as typeof fetch;

    await expect(
      http.get("/api/list", { signal: controller.signal, timeoutMs: 50 }),
    ).rejects.toMatchObject({
      name: "ApiError",
      kind: "aborted",
      message: "Запит скасовано",
      cause: reason,
    });
  });
});

describe("httpClient — boundary behavior", () => {
  it("503 Retry-After HTTP-date прокидається як retryAfterMs", async () => {
    const now = Date.parse("2026-05-13T00:00:00.000Z");
    vi.spyOn(Date, "now").mockReturnValue(now);
    mockFetchOnce(
      new Response(JSON.stringify({ error: "maintenance" }), {
        status: 503,
        headers: {
          "content-type": "application/json",
          "retry-after": new Date(now + 125_000).toUTCString(),
        },
      }),
    );

    const err = await http.get("/api/x").catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(503);
    expect((err as ApiError).retryAfterMs).toBe(125_000);
  });

  it("offline network-помилка має user-facing offline message та isOffline=true", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    mockFetchOnce(new TypeError("fetch failed"));

    const err = await http.get("/api/x").catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).kind).toBe("network");
    expect((err as ApiError).message).toBe(
      "Немає підключення до інтернету. Спробуй пізніше.",
    );
    expect((err as ApiError).isOffline).toBe(true);
  });

  it("401 не ретраїться автоматично, але наступний запит бере оновлений token", async () => {
    const getToken = vi
      .fn<() => string>()
      .mockReturnValueOnce("expired")
      .mockReturnValueOnce("fresh");
    const client = createHttpClient({ getToken });
    const fn = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({ error: "unauthorized" }, { status: 401 }),
      )
      .mockResolvedValueOnce(jsonResponse({ ok: true }));
    globalThis.fetch = fn as unknown as typeof fetch;

    const err = await client.get("/api/me").catch((e: unknown) => e);
    const second = await client.get<{ ok: true }>("/api/me");

    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(401);
    expect((err as ApiError).isAuth).toBe(true);
    expect(second).toEqual({ ok: true });
    expect(fn).toHaveBeenCalledTimes(2);
    expect(
      ((fn.mock.calls[0]?.[1] as RequestInit).headers as Headers).get(
        "Authorization",
      ),
    ).toBe("Bearer expired");
    expect(
      ((fn.mock.calls[1]?.[1] as RequestInit).headers as Headers).get(
        "Authorization",
      ),
    ).toBe("Bearer fresh");
  });

  it("timeoutMs скасовує fetch через AbortSignal і чистить таймер після raw response", async () => {
    vi.useFakeTimers();
    const clearSpy = vi.spyOn(globalThis, "clearTimeout");
    const client = createHttpClient({
      fetchImpl: vi.fn(
        async (_url: string | URL | Request, init?: RequestInit) => {
          expect(init?.signal).toBeInstanceOf(AbortSignal);
          expect(init?.signal?.aborted).toBe(false);
          return jsonResponse({ ok: true });
        },
      ) as unknown as typeof fetch,
    });

    await expect(
      client.raw("/api/stream", { timeoutMs: 1_000 }),
    ).resolves.toBeInstanceOf(Response);

    expect(clearSpy).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("5xx без Retry-After залишається HTTP-помилкою без client-side backoff", async () => {
    mockFetchOnce(jsonResponse({ error: "boom" }, { status: 502 }));

    const err = await http.get("/api/x").catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).kind).toBe("http");
    expect((err as ApiError).status).toBe(502);
    expect((err as ApiError).retryAfterMs).toBeUndefined();
  });
});
