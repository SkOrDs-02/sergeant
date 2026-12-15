import { recordExternalHttp } from "./externalHttp.js";
import { openRouterProviderPrefs } from "./llm/openrouterDataPolicy.js";
import {
  readUpstreamDetail,
  SpeechUpstreamError,
} from "./speechUpstreamError.js";
import { elapsedMs, isAbortError } from "./timing.js";

/**
 * Озвучка через шлюз OpenRouter (`POST /api/v1/audio/speech`), типово
 * `google/gemini-3.1-flash-tts-preview`.
 *
 * AI-CONTEXT: як і в `elevenlabs.ts`, сюди йде текст відповіді чату БЕЗ
 * маскування (замасковане число в голосі зробило б відповідь неправдивою);
 * вихід задекларовано людині й у `llm-subprocessors.md`. Текст не логуємо.
 *
 * З політики шлюзу беремо заборону зберігання (`data_collection`) і ZDR
 * (`OPENROUTER_ZDR`). Межу квантизації і список обходу сюди не передаємо:
 * вони описують текстові моделі, а TTS-модель має одного постачальника, і
 * зайвий фільтр дав би «немає ендпоінтів» замість звуку. Якщо під ZDR у
 * TTS-моделі ендпоінта не знайдеться, її id додають в
 * `OPENROUTER_ZDR_EXCLUDE_MODELS`.
 */
const OPENROUTER_TTS_URL = "https://openrouter.ai/api/v1/audio/speech";

export interface OpenRouterSpeechOptions {
  apiKey: string;
  model: string;
  voice: string;
  text: string;
  timeoutMs?: number | undefined;
  signal?: AbortSignal | undefined;
}

/** Повертає wav цілком. Кидає `SpeechUpstreamError` на будь-яку відмову. */
export async function synthesizeSpeechViaOpenRouter(
  opts: OpenRouterSpeechOptions,
): Promise<Buffer> {
  const { apiKey, model, voice, text } = opts;
  // Заборона зберігання і ZDR ідуть зі спільного хелпера. Квантизацію й
  // список обходу вимикаємо: вони описують текстові моделі.
  const provider = openRouterProviderPrefs(undefined, "off", [], model);
  const timeoutMs = opts.timeoutMs ?? 30_000;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const signal = opts.signal
    ? AbortSignal.any([controller.signal, opts.signal])
    : controller.signal;
  const startedAt = process.hrtime.bigint();

  try {
    const response = await fetch(OPENROUTER_TTS_URL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model,
        input: text,
        voice,
        // Gemini TTS на шлюзі вміє лише `pcm` і `wav` (відмова 400 на `mp3`,
        // живий прогін 2026-12-15); `wav` браузер грає без перекодування.
        response_format: "wav",
        ...(provider ? { provider } : {}),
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
      recordExternalHttp("openrouter_tts", outcome, elapsedMs(startedAt));
      // Причина з тіла відмови йде лише через `readUpstreamDetail`: тіло
      // може повторювати текст.
      throw new SpeechUpstreamError(
        `OpenRouter TTS повернув ${response.status}`,
        response.status === 429 ? 429 : 502,
        outcome,
        {
          status: response.status,
          detail: await readUpstreamDetail(response, text),
        },
      );
    }

    // Помилка після 200 приходить як JSON; аудіо має `audio/*`.
    const contentType = response.headers.get("content-type") ?? "";
    const audio = contentType.startsWith("audio/")
      ? Buffer.from(await response.arrayBuffer())
      : Buffer.alloc(0);
    if (audio.length === 0) {
      recordExternalHttp("openrouter_tts", "parse_error", elapsedMs(startedAt));
      throw new SpeechUpstreamError(
        "OpenRouter TTS не повернув аудіо",
        502,
        "parse_error",
      );
    }
    recordExternalHttp("openrouter_tts", "ok", elapsedMs(startedAt));
    return audio;
  } catch (err) {
    if (err instanceof SpeechUpstreamError) throw err;
    const aborted = isAbortError(err);
    const outcome = aborted ? "timeout" : "error";
    recordExternalHttp("openrouter_tts", outcome, elapsedMs(startedAt));
    throw new SpeechUpstreamError(
      aborted
        ? "OpenRouter TTS запит перервано (timeout)"
        : "Помилка мережі до OpenRouter TTS",
      aborted ? 504 : 502,
      outcome,
    );
  } finally {
    clearTimeout(timer);
  }
}
