import type { SpeechProviderId } from "@sergeant/shared";
import { env } from "../../env/env.js";
import { synthesizeSpeech } from "../../lib/elevenlabs.js";
import { synthesizeSpeechViaOpenRouter } from "../../lib/openrouterTts.js";
import { synthesizeSpeechViaSoniox } from "../../lib/sonioxTts.js";
import { addStressMarks } from "./stressMarks.js";

/**
 * Провайдер озвучки. За замовчуванням його вибирає `SPEECH_PROVIDER`;
 * запит може назвати іншого (тимчасовий перемикач у Налаштуваннях вебу,
 * поки власник порівнює провайдерів). `null` означає, що для провайдера не
 * задано ключ або голос: ендпоінт віддає 503, веб озвучує голосом пристрою.
 */
export interface SpeechProvider {
  id: SpeechProviderId;
  /** Іде в бакет стелі (`speech:<model>`) і в тариф. */
  model: string;
  /** Формат аудіо від провайдера, іде в `Content-Type` відповіді. */
  contentType: "audio/mpeg" | "audio/wav";
  synthesize: (text: string, signal: AbortSignal) => Promise<Buffer>;
}

export function resolveSpeechProvider(
  requested?: SpeechProviderId,
): SpeechProvider | null {
  const id = requested ?? env.SPEECH_PROVIDER;

  if (id === "gemini") {
    const apiKey = env.OPENROUTER_API_KEY;
    if (!apiKey) return null;
    const model = env.OPENROUTER_TTS_MODEL;
    const voice = env.OPENROUTER_TTS_VOICE;
    return {
      id,
      model,
      contentType: "audio/wav",
      synthesize: (text, signal) =>
        synthesizeSpeechViaOpenRouter({ apiKey, model, voice, text, signal }),
    };
  }

  if (id === "soniox") {
    const apiKey = env.SONIOX_API_KEY;
    if (!apiKey) return null;
    const model = env.SONIOX_TTS_MODEL;
    const voice = env.SONIOX_TTS_VOICE;
    return {
      id,
      model,
      contentType: "audio/mpeg",
      synthesize: (text, signal) =>
        synthesizeSpeechViaSoniox({ apiKey, model, voice, text, signal }),
    };
  }

  const apiKey = env.ELEVENLABS_API_KEY;
  const voiceId = env.ELEVENLABS_VOICE_ID;
  if (!apiKey || !voiceId) return null;
  const model = env.ELEVENLABS_TTS_MODEL;
  return {
    id: "elevenlabs",
    model,
    contentType: "audio/mpeg",
    synthesize: (text, signal) =>
      synthesizeSpeech({
        apiKey,
        voiceId,
        model,
        text: model === "eleven_v4_turbo" ? addStressMarks(text) : text,
        signal,
      }),
  };
}
