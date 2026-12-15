import * as Sentry from "@sentry/node";

/**
 * Тимчасово, на час порівняння провайдерів озвучки: атрибути на кореневому
 * спані запиту `POST /api/speech`, щоб затримку й оцінку ціни кожного
 * провайдера можна було звести із Sentry (правило семплінгу `/speech` у
 * `sentry.ts`). Тексту відповіді тут немає і бути не може: лише довжина.
 * Знімається разом із селектором «Хто озвучує».
 */
export interface SpeechTraceAttributes {
  provider: string;
  model: string;
  chars: number;
  upstreamMs: number;
  outcome: string;
  audioBytes?: number;
  costMicrosEstimate?: number;
}

export function recordSpeechTrace(attrs: SpeechTraceAttributes): void {
  try {
    const active = Sentry.getActiveSpan();
    if (!active) return;
    Sentry.getRootSpan(active).setAttributes({
      "speech.provider": attrs.provider,
      "speech.model": attrs.model,
      "speech.chars": attrs.chars,
      "speech.upstream_ms": attrs.upstreamMs,
      "speech.outcome": attrs.outcome,
      ...(attrs.audioBytes !== undefined
        ? { "speech.audio_bytes": attrs.audioBytes }
        : {}),
      ...(attrs.costMicrosEstimate !== undefined
        ? { "speech.cost_micros_estimate": attrs.costMicrosEstimate }
        : {}),
    });
  } catch {
    /* телеметрія не має ламати запит */
  }
}
