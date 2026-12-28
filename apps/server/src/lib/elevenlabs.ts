import { recordExternalHttp } from "./externalHttp.js";
import {
  readUpstreamDetail,
  SpeechUpstreamError,
} from "./speechUpstreamError.js";
import { elapsedMs, isAbortError } from "./timing.js";

/**
 * Клієнт озвучки ElevenLabs (`POST /v1/text-to-speech/{voice_id}`).
 *
 * AI-CONTEXT: сюди йде текст відповіді чату БЕЗ маскування. Замасковане
 * число в озвучці зробило б відповідь неправдивою, тому вихід задекларовано
 * людині (попередження при вмиканні озвучки) і в
 * `docs/governance/security/llm-subprocessors.md`. Текст не логуємо.
 */
const ELEVENLABS_TTS_URL = "https://api.elevenlabs.io/v1/text-to-speech";

/** Типове значення API; mp3 грає і Safari, і Chromium. */
const OUTPUT_FORMAT = "mp3_44100_128";

export interface ElevenLabsSpeechOptions {
  apiKey: string;
  voiceId: string;
  model: string;
  text: string;
  timeoutMs?: number | undefined;
  signal?: AbortSignal | undefined;
}

/** Збережена назва для читача: відмова саме ElevenLabs. */
export class ElevenLabsSpeechError extends SpeechUpstreamError {}

function composeSignal(
  internal: AbortController,
  external: AbortSignal | undefined,
): AbortSignal {
  if (!external) return internal.signal;
  return AbortSignal.any([internal.signal, external]);
}

/** Повертає mp3 цілком. Кидає `ElevenLabsSpeechError` на будь-яку відмову. */
export async function synthesizeSpeech(
  opts: ElevenLabsSpeechOptions,
): Promise<Buffer> {
  const { apiKey, voiceId, model, text } = opts;
  const timeoutMs = opts.timeoutMs ?? 30_000;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const signal = composeSignal(controller, opts.signal);
  const startedAt = process.hrtime.bigint();

  const url = `${ELEVENLABS_TTS_URL}/${encodeURIComponent(voiceId)}?output_format=${OUTPUT_FORMAT}`;

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "xi-api-key": apiKey,
        "content-type": "application/json",
        accept: "audio/mpeg",
      },
      body: JSON.stringify({
        text,
        model_id: model,
        // Flash за замовчуванням числа в слова не розгортає, а відповіді
        // Сержанта складаються з сум і ваги.
        apply_text_normalization: "on",
        // `multilingual_v2` цей параметр не підтримує (документація API).
        ...(model === "eleven_multilingual_v2" ? {} : { language_code: "uk" }),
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
      recordExternalHttp("elevenlabs", outcome, elapsedMs(startedAt));
      // Причина з тіла відмови йде лише через `readUpstreamDetail`: тіло
      // може повторювати текст.
      throw new ElevenLabsSpeechError(
        `ElevenLabs повернув ${response.status}`,
        response.status === 429 ? 429 : 502,
        outcome,
        {
          status: response.status,
          detail: await readUpstreamDetail(response, text),
        },
      );
    }

    const audio = Buffer.from(await response.arrayBuffer());
    if (audio.length === 0) {
      recordExternalHttp("elevenlabs", "parse_error", elapsedMs(startedAt));
      throw new ElevenLabsSpeechError(
        "ElevenLabs повернув порожнє аудіо",
        502,
        "parse_error",
      );
    }
    recordExternalHttp("elevenlabs", "ok", elapsedMs(startedAt));
    return audio;
  } catch (err) {
    if (err instanceof ElevenLabsSpeechError) throw err;
    const aborted = isAbortError(err);
    const outcome = aborted ? "timeout" : "error";
    recordExternalHttp("elevenlabs", outcome, elapsedMs(startedAt));
    throw new ElevenLabsSpeechError(
      aborted
        ? "ElevenLabs запит перервано (timeout)"
        : "Помилка мережі до ElevenLabs",
      aborted ? 504 : 502,
      outcome,
    );
  } finally {
    clearTimeout(timer);
  }
}
