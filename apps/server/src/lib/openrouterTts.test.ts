import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { envMock } = vi.hoisted(() => ({
  envMock: { OPENROUTER_DATA_COLLECTION: "deny" as "deny" | "allow" },
}));
vi.mock("../env/env.js", () => ({ env: envMock }));

import { synthesizeSpeechViaOpenRouter } from "./openrouterTts.js";
import { SpeechUpstreamError } from "./speechUpstreamError.js";

let originalFetch: typeof fetch;
beforeEach(() => {
  originalFetch = globalThis.fetch;
  envMock.OPENROUTER_DATA_COLLECTION = "deny";
});
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function mockFetch(res: () => Response) {
  const fn = vi.fn(async (_url: string, _init: RequestInit) => res());
  globalThis.fetch = fn as unknown as typeof fetch;
  return fn;
}

const base = {
  apiKey: "or-key",
  model: "google/gemini-3.1-flash-tts-preview",
  voice: "Zephyr",
  text: "Витрачено 1 250 грн",
};

const audioRes = () =>
  new Response(new Uint8Array([7, 7]), {
    status: 200,
    headers: { "content-type": "audio/mpeg" },
  });

describe("synthesizeSpeechViaOpenRouter", () => {
  it("просить wav і забороняє шлюзу зберігати дані", async () => {
    const fetchMock = mockFetch(audioRes);

    const audio = await synthesizeSpeechViaOpenRouter(base);

    expect(audio.length).toBe(2);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://openrouter.ai/api/v1/audio/speech");
    expect((init.headers as Record<string, string>)["authorization"]).toBe(
      "Bearer or-key",
    );
    expect(JSON.parse(String(init.body))).toEqual({
      model: "google/gemini-3.1-flash-tts-preview",
      input: "Витрачено 1 250 грн",
      voice: "Zephyr",
      response_format: "wav",
      provider: { data_collection: "deny" },
    });
  });

  it("аварійний OPENROUTER_DATA_COLLECTION=allow знімає заборону", async () => {
    envMock.OPENROUTER_DATA_COLLECTION = "allow";
    const fetchMock = mockFetch(audioRes);
    await synthesizeSpeechViaOpenRouter(base);
    expect(
      JSON.parse(String(fetchMock.mock.calls[0]![1].body)),
    ).not.toHaveProperty("provider");
  });

  it("JSON замість аудіо при 200 це parse_error", async () => {
    mockFetch(
      () =>
        new Response(JSON.stringify({ error: { code: 502, message: "x" } }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    const err = (await synthesizeSpeechViaOpenRouter(base).catch(
      (e: unknown) => e,
    )) as SpeechUpstreamError;
    expect(err).toBeInstanceOf(SpeechUpstreamError);
    expect(err.outcome).toBe("parse_error");
  });

  it("причина відмови шлюзу доходить коротко, а з текстом людини відкидається", async () => {
    mockFetch(
      () =>
        new Response(
          JSON.stringify({
            error: { code: 404, message: "No endpoints found" },
          }),
          { status: 404 },
        ),
    );
    const err = (await synthesizeSpeechViaOpenRouter(base).catch(
      (e: unknown) => e,
    )) as SpeechUpstreamError;
    expect(err.upstreamStatus).toBe(404);
    expect(err.detail).toBe("No endpoints found");

    mockFetch(
      () =>
        new Response(
          JSON.stringify({ error: { message: "Bad input near: 1 250 грн" } }),
          { status: 400 },
        ),
    );
    const echoed = (await synthesizeSpeechViaOpenRouter(base).catch(
      (e: unknown) => e,
    )) as SpeechUpstreamError;
    expect(echoed.upstreamStatus).toBe(400);
    expect(echoed.detail).toBeUndefined();
  });

  it.each([
    [429, 429, "rate_limited"],
    [503, 502, "upstream_error"],
    [402, 502, "error"],
  ])(
    "відмова %i стає %i (%s) без тексту людини",
    async (up, status, outcome) => {
      mockFetch(() => new Response(`echo ${base.text}`, { status: up }));
      const err = (await synthesizeSpeechViaOpenRouter(base).catch(
        (e: unknown) => e,
      )) as SpeechUpstreamError;
      expect(err.status).toBe(status);
      expect(err.outcome).toBe(outcome);
      expect(err.message).not.toContain("1 250");
    },
  );
});
