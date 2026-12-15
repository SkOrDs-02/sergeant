import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { synthesizeSpeechViaSoniox } from "./sonioxTts.js";
import { SpeechUpstreamError } from "./speechUpstreamError.js";

let originalFetch: typeof fetch;
beforeEach(() => {
  originalFetch = globalThis.fetch;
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
  apiKey: "sx-key",
  model: "tts-rt-v2",
  voice: "Adrian",
  text: "Вага 72,4 кг",
};

describe("synthesizeSpeechViaSoniox", () => {
  it("просить mp3 українською і повертає аудіо", async () => {
    const fetchMock = mockFetch(
      () =>
        new Response(new Uint8Array([5, 5, 5]), {
          status: 200,
          headers: { "content-type": "audio/mpeg" },
        }),
    );

    const audio = await synthesizeSpeechViaSoniox(base);

    expect(audio.length).toBe(3);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://tts-rt.soniox.com/tts");
    expect((init.headers as Record<string, string>)["authorization"]).toBe(
      "Bearer sx-key",
    );
    expect(JSON.parse(String(init.body))).toEqual({
      model: "tts-rt-v2",
      language: "uk",
      voice: "Adrian",
      audio_format: "mp3",
      text: "Вага 72,4 кг",
    });
  });

  it("JSON замість аудіо при 200 це parse_error", async () => {
    mockFetch(
      () =>
        new Response(JSON.stringify({ error_type: "x" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    const err = (await synthesizeSpeechViaSoniox(base).catch(
      (e: unknown) => e,
    )) as SpeechUpstreamError;
    expect(err).toBeInstanceOf(SpeechUpstreamError);
    expect(err.outcome).toBe("parse_error");
  });

  it("причина відмови доходить коротко, а з фрагментом тексту відкидається", async () => {
    mockFetch(
      () =>
        new Response(JSON.stringify({ message: "Unknown voice" }), {
          status: 400,
        }),
    );
    const err = (await synthesizeSpeechViaSoniox(base).catch(
      (e: unknown) => e,
    )) as SpeechUpstreamError;
    expect(err.upstreamStatus).toBe(400);
    expect(err.detail).toBe("Unknown voice");

    mockFetch(
      () =>
        new Response(JSON.stringify({ message: "Cannot read: 72,4 кг" }), {
          status: 400,
        }),
    );
    const echoed = (await synthesizeSpeechViaSoniox(base).catch(
      (e: unknown) => e,
    )) as SpeechUpstreamError;
    expect(echoed.upstreamStatus).toBe(400);
    expect(echoed.detail).toBeUndefined();
  });

  it.each([
    [429, 429, "rate_limited"],
    [500, 502, "upstream_error"],
    [401, 502, "error"],
  ])(
    "відмова %i стає %i (%s) без тексту людини",
    async (up, status, outcome) => {
      mockFetch(() => new Response(`echo ${base.text}`, { status: up }));
      const err = (await synthesizeSpeechViaSoniox(base).catch(
        (e: unknown) => e,
      )) as SpeechUpstreamError;
      expect(err.status).toBe(status);
      expect(err.outcome).toBe(outcome);
      expect(err.message).not.toContain("72,4");
    },
  );
});
