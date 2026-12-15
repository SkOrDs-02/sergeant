import { recordExternalHttp } from "./externalHttp.js";
import {
  readUpstreamDetail,
  SpeechUpstreamError,
} from "./speechUpstreamError.js";
import { elapsedMs, isAbortError } from "./timing.js";

/**
 * Озвучка Soniox (`POST https://tts-rt.soniox.com/tts`).
 *
 * AI-CONTEXT: як і в `elevenlabs.ts`, сюди йде текст відповіді чату БЕЗ
 * маскування; вихід задекларовано людині й у `llm-subprocessors.md`. Текст
 * не логуємо.
 */
const SONIOX_TTS_URL = "https://tts-rt.soniox.com/tts";

export interface SonioxSpeechOptions {
  apiKey: string;
  model: string;
  voice: string;
  text: string;
  timeoutMs?: number | undefined;
  signal?: AbortSignal | undefined;
}

/** Повертає mp3 цілком. Кидає `SpeechUpstreamError` на будь-яку відмову. */
export async function synthesizeSpeechViaSoniox(
  opts: SonioxSpeechOptions,
): Promise<Buffer> {
  const { apiKey, model, voice, text } = opts;
  const timeoutMs = opts.timeoutMs ?? 30_000;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const signal = opts.signal
    ? AbortSignal.any([controller.signal, opts.signal])
    : controller.signal;
  const startedAt = process.hrtime.bigint();

  try {
    const response = await fetch(SONIOX_TTS_URL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model,
        language: "uk",
        voice,
        audio_format: "mp3",
        text,
      }),
      signal,
    });

    if (!response.ok) {
      const outcome =
        response.status === 429
          ? "rate_limited"
          : response.status >= 500
            ? "upstream_error"
            : "error";
      recordExternalHttp("soniox_tts", outcome, elapsedMs(startedAt));
      // Причина з тіла відмови йде лише через `readUpstreamDetail`: тіло
      // може повторювати текст.
      throw new SpeechUpstreamError(
        `Soniox TTS повернув ${response.status}`,
        response.status === 429 ? 429 : 502,
        outcome,
        {
          status: response.status,
          detail: await readUpstreamDetail(response, text),
        },
      );
    }

    // Помилка до початку аудіо приходить як JSON; аудіо має `audio/*`.
    const contentType = response.headers.get("content-type") ?? "";
    const audio = contentType.startsWith("audio/")
      ? Buffer.from(await response.arrayBuffer())
      : Buffer.alloc(0);
    if (audio.length === 0) {
      recordExternalHttp("soniox_tts", "parse_error", elapsedMs(startedAt));
      throw new SpeechUpstreamError(
        "Soniox TTS не повернув аудіо",
        502,
        "parse_error",
      );
    }
    recordExternalHttp("soniox_tts", "ok", elapsedMs(startedAt));
    return audio;
  } catch (err) {
    if (err instanceof SpeechUpstreamError) throw err;
    const aborted = isAbortError(err);
    const outcome = aborted ? "timeout" : "error";
    recordExternalHttp("soniox_tts", outcome, elapsedMs(startedAt));
    throw new SpeechUpstreamError(
      aborted
        ? "Soniox TTS запит перервано (timeout)"
        : "Помилка мережі до Soniox TTS",
      aborted ? 504 : 502,
      outcome,
    );
  } finally {
    clearTimeout(timer);
  }
}
