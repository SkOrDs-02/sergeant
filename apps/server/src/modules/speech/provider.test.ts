import { beforeEach, describe, expect, it, vi } from "vitest";

const { envMock, elevenMock, openrouterMock, sonioxMock } = vi.hoisted(() => ({
  envMock: {
    SPEECH_PROVIDER: "elevenlabs",
    ELEVENLABS_API_KEY: "ek" as string | undefined,
    ELEVENLABS_VOICE_ID: "ev" as string | undefined,
    ELEVENLABS_TTS_MODEL: "eleven_flash_v2_5",
    OPENROUTER_API_KEY: "ok",
    OPENROUTER_TTS_MODEL: "google/gemini-3.1-flash-tts-preview",
    OPENROUTER_TTS_VOICE: "Zephyr",
    SONIOX_API_KEY: "sk" as string | undefined,
    SONIOX_TTS_MODEL: "tts-rt-v2",
    SONIOX_TTS_VOICE: "Adrian",
  },
  elevenMock: vi.fn(async () => Buffer.from([1])),
  openrouterMock: vi.fn(async () => Buffer.from([2])),
  sonioxMock: vi.fn(async () => Buffer.from([3])),
}));

vi.mock("../../env/env.js", () => ({ env: envMock }));
vi.mock("../../lib/elevenlabs.js", () => ({ synthesizeSpeech: elevenMock }));
vi.mock("../../lib/openrouterTts.js", () => ({
  synthesizeSpeechViaOpenRouter: openrouterMock,
}));

vi.mock("../../lib/sonioxTts.js", () => ({
  synthesizeSpeechViaSoniox: sonioxMock,
}));

import { resolveSpeechProvider } from "./provider.js";

beforeEach(() => {
  envMock.SPEECH_PROVIDER = "elevenlabs";
  envMock.ELEVENLABS_API_KEY = "ek";
  envMock.ELEVENLABS_VOICE_ID = "ev";
  envMock.ELEVENLABS_TTS_MODEL = "eleven_flash_v2_5";
  envMock.OPENROUTER_API_KEY = "ok";
  envMock.SONIOX_API_KEY = "sk";
  sonioxMock.mockClear();
  elevenMock.mockClear();
  openrouterMock.mockClear();
});

describe("resolveSpeechProvider", () => {
  it("за замовчуванням ElevenLabs із ключем і голосом з env", async () => {
    const provider = resolveSpeechProvider();
    const signal = new AbortController().signal;

    expect(provider?.model).toBe("eleven_flash_v2_5");
    await provider?.synthesize("привіт", signal);

    expect(elevenMock).toHaveBeenCalledWith({
      apiKey: "ek",
      voiceId: "ev",
      model: "eleven_flash_v2_5",
      text: "привіт",
      signal,
    });
    expect(openrouterMock).not.toHaveBeenCalled();
  });

  it("знаки наголосу дістає лише v4", async () => {
    const signal = new AbortController().signal;
    await resolveSpeechProvider()?.synthesize("спина", signal);
    envMock.ELEVENLABS_TTS_MODEL = "eleven_v4_turbo";
    await resolveSpeechProvider()?.synthesize("спина", signal);

    expect(elevenMock).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ text: "спина" }),
    );
    expect(elevenMock).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ text: "спи\u0301на" }),
    );
  });

  it.each(["ELEVENLABS_API_KEY", "ELEVENLABS_VOICE_ID"] as const)(
    "ElevenLabs без %s не налаштований",
    (key) => {
      envMock[key] = undefined;
      expect(resolveSpeechProvider()).toBeNull();
    },
  );

  it("SPEECH_PROVIDER=gemini іде через OpenRouter і не потребує ключа ElevenLabs", async () => {
    envMock.SPEECH_PROVIDER = "gemini";
    envMock.ELEVENLABS_API_KEY = undefined;
    const provider = resolveSpeechProvider();
    const signal = new AbortController().signal;

    expect(provider?.model).toBe("google/gemini-3.1-flash-tts-preview");
    expect(provider?.contentType).toBe("audio/wav");
    await provider?.synthesize("привіт", signal);

    expect(openrouterMock).toHaveBeenCalledWith({
      apiKey: "ok",
      model: "google/gemini-3.1-flash-tts-preview",
      voice: "Zephyr",
      text: "привіт",
      signal,
    });
    expect(elevenMock).not.toHaveBeenCalled();
  });

  it("gemini без ключа OpenRouter не налаштований", () => {
    envMock.SPEECH_PROVIDER = "gemini";
    envMock.OPENROUTER_API_KEY = "";
    expect(resolveSpeechProvider()).toBeNull();
  });

  it("запит може назвати провайдера, відмінного від типового", async () => {
    const signal = new AbortController().signal;
    const provider = resolveSpeechProvider("soniox");

    expect(provider?.model).toBe("tts-rt-v2");
    await provider?.synthesize("привіт", signal);

    expect(sonioxMock).toHaveBeenCalledWith({
      apiKey: "sk",
      model: "tts-rt-v2",
      voice: "Adrian",
      text: "привіт",
      signal,
    });
    expect(elevenMock).not.toHaveBeenCalled();
    expect(resolveSpeechProvider("gemini")?.model).toBe(
      "google/gemini-3.1-flash-tts-preview",
    );
  });

  it("soniox без ключа не налаштований", () => {
    envMock.SONIOX_API_KEY = undefined;
    expect(resolveSpeechProvider("soniox")).toBeNull();
  });
});
