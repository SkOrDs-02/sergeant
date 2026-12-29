import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ElevenLabsSpeechError, synthesizeSpeech } from "./elevenlabs.js";

let originalFetch: typeof fetch;
beforeEach(() => {
  originalFetch = globalThis.fetch;
});
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function mockFetch(
  impl: (url: string, init: RequestInit) => Promise<Response>,
) {
  const fn = vi.fn(impl);
  globalThis.fetch = fn as unknown as typeof fetch;
  return fn;
}

const base = {
  apiKey: "test-key",
  voiceId: "voice 1",
  model: "eleven_flash_v2_5",
  text: "Витрачено 1 250 грн",
};

describe("synthesizeSpeech", () => {
  it("шле текст у ElevenLabs із нормалізацією чисел і повертає mp3", async () => {
    const fetchMock = mockFetch(
      async () => new Response(new Uint8Array([9, 9, 9]), { status: 200 }),
    );

    const audio = await synthesizeSpeech(base);

    expect(audio.length).toBe(3);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(
      "https://api.elevenlabs.io/v1/text-to-speech/voice%201?output_format=mp3_44100_128",
    );
    const headers = init.headers as Record<string, string>;
    expect(headers["xi-api-key"]).toBe("test-key");
    expect(JSON.parse(String(init.body))).toEqual({
      text: "Витрачено 1 250 грн",
      model_id: "eleven_flash_v2_5",
      apply_text_normalization: "on",
      language_code: "uk",
    });
  });

  it("multilingual_v2 іде без language_code", async () => {
    const fetchMock = mockFetch(
      async () => new Response(new Uint8Array([1]), { status: 200 }),
    );
    await synthesizeSpeech({ ...base, model: "eleven_multilingual_v2" });
    const body = JSON.parse(String(fetchMock.mock.calls[0]![1].body));
    expect(body).not.toHaveProperty("language_code");
  });

  it.each([
    [429, 429, "rate_limited"],
    [500, 502, "upstream_error"],
    [401, 502, "error"],
  ])("відмова %i стає помилкою %i (%s)", async (upstream, status, outcome) => {
    mockFetch(
      async () => new Response(`echo: ${base.text}`, { status: upstream }),
    );
    const err = await synthesizeSpeech(base).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ElevenLabsSpeechError);
    const e = err as ElevenLabsSpeechError;
    expect(e.status).toBe(status);
    expect(e.outcome).toBe(outcome);
    // Тіло відмови може повторювати текст людини: у повідомлення воно не йде.
    expect(e.message).not.toContain("1 250");
    expect(e.upstreamStatus).toBe(upstream);
    expect(e.detail).toBeUndefined();
  });

  it("порожнє аудіо це parse_error", async () => {
    mockFetch(async () => new Response(new Uint8Array([]), { status: 200 }));
    const err = (await synthesizeSpeech(base).catch(
      (e: unknown) => e,
    )) as ElevenLabsSpeechError;
    expect(err.outcome).toBe("parse_error");
  });

  it("зовнішній abort скасовує запит і дає timeout", async () => {
    mockFetch(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal!.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        }),
    );
    const controller = new AbortController();
    const pending = synthesizeSpeech({ ...base, signal: controller.signal });
    controller.abort();
    const err = (await pending.catch(
      (e: unknown) => e,
    )) as ElevenLabsSpeechError;
    expect(err.status).toBe(504);
    expect(err.outcome).toBe("timeout");
  });
});
