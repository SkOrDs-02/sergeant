// @vitest-environment jsdom
//
// Контракт `POST /api/speech` (Hard Rule #3): справжній `createHttpClient`
// проти замоканого `fetch`. Форма відповіді сервера звірена з
// `apps/server/src/modules/speech/speech.ts` і `usdCap.ts`: 200 це
// `audio/mpeg`, 402 несе `code: "SPEECH_USD_CAP"`, решта відмов для веба
// однакові.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHttpClient } from "../httpClient";
import { firstCall } from "../__test-utils/firstCall";
import { createSpeechEndpoints } from "./speech";

function mockFetch(res: Response): ReturnType<typeof vi.fn> {
  const fn = vi.fn(async () => res);
  globalThis.fetch = fn as unknown as typeof fetch;
  return fn;
}

function jsonRes(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

let originalFetch: typeof fetch;
beforeEach(() => {
  originalFetch = globalThis.fetch;
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

function endpoints() {
  return createSpeechEndpoints(
    createHttpClient({ baseUrl: "https://api.example.com" }),
  );
}

describe("createSpeechEndpoints.synthesize", () => {
  it.each([null, "gateway timeout"])(
    "returns unavailable if the gateway sends a JSON primitive: %j",
    async (body) => {
      mockFetch(jsonRes(503, body));
      expect(await endpoints().synthesize({ text: "Привіт" })).toEqual({
        outcome: "unavailable",
        status: 503,
      });
    },
  );
  it("повертає unavailable, якщо проксі віддав HTML замість JSON із помилкою", async () => {
    mockFetch(
      new Response("<html>Service unavailable</html>", {
        status: 503,
        headers: { "content-type": "text/html" },
      }),
    );

    expect(await endpoints().synthesize({ text: "а" })).toEqual({
      outcome: "unavailable",
      status: 503,
    });
  });

  it("шле JSON із текстом і повертає аудіо-блоб", async () => {
    const fetchMock = mockFetch(
      new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { "content-type": "audio/mpeg" },
      }),
    );

    const out = await endpoints().synthesize({ text: "  Привіт  " });

    expect(out.outcome).toBe("ok");
    if (out.outcome !== "ok") return;
    expect(out.audio.size).toBe(3);

    const [url, init] = firstCall(fetchMock);
    expect(new URL(String(url)).pathname).toBe("/api/v1/speech");
    const reqInit = init as RequestInit;
    expect(reqInit.method).toBe("POST");
    expect(JSON.parse(String(reqInit.body))).toEqual({ text: "Привіт" });
  });

  it("передає названого провайдера", async () => {
    const fetchMock = mockFetch(
      new Response(new Uint8Array([1]), { status: 200 }),
    );
    await endpoints().synthesize({ text: "a", provider: "gemini" });
    const [, init] = firstCall(fetchMock);
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({
      text: "a",
      provider: "gemini",
    });
  });

  it("402 SPEECH_USD_CAP це cap_hit", async () => {
    mockFetch(jsonRes(402, { error: "x", code: "SPEECH_USD_CAP" }));
    expect(await endpoints().synthesize({ text: "a" })).toEqual({
      outcome: "cap_hit",
      status: 402,
    });
  });

  it.each([
    [402, { code: "PLAN_REQUIRED" }],
    [403, { code: "FEATURE_LOCKED" }],
    [503, { code: "SPEECH_UNAVAILABLE" }],
    [502, { code: "SPEECH_UPSTREAM_FAILED" }],
  ])("%i без коду стелі це unavailable", async (status, body) => {
    mockFetch(jsonRes(status, body));
    expect(await endpoints().synthesize({ text: "a" })).toEqual({
      outcome: "unavailable",
      status,
      reason: body.code,
    });
  });

  it("причина відмови збирає код, статус провайдера і його пояснення", async () => {
    mockFetch(
      jsonRes(502, {
        code: "SPEECH_UPSTREAM_FAILED",
        upstreamStatus: 404,
        detail: "No endpoints found",
      }),
    );
    expect(await endpoints().synthesize({ text: "a" })).toEqual({
      outcome: "unavailable",
      status: 502,
      reason: "SPEECH_UPSTREAM_FAILED, 404, No endpoints found",
    });
  });

  it("порожнє аудіо при 200 це unavailable", async () => {
    mockFetch(new Response(new Uint8Array([]), { status: 200 }));
    expect((await endpoints().synthesize({ text: "a" })).outcome).toBe(
      "unavailable",
    );
  });

  it("порожній текст відхиляє схема, запит не йде", async () => {
    const fetchMock = mockFetch(jsonRes(200, {}));
    await expect(endpoints().synthesize({ text: "   " })).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
