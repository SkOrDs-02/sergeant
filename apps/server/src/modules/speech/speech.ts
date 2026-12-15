import type { Request, Response } from "express";
import { SpeechRequestSchema } from "@sergeant/shared";
import { parseBody } from "../../http/validate.js";
import { SpeechUpstreamError } from "../../lib/speechUpstreamError.js";
import { AppError } from "../../obs/errors.js";
import { logger } from "../../obs/logger.js";
import { resolveSpeechProvider } from "./provider.js";
import { recordSpeechTrace } from "./trace.js";
import {
  assertSpeechUsdCap,
  estimateSpeechUsdMicros,
  releaseSpeechUsdReservation,
  settleSpeechUsdReservation,
} from "./usdCap.js";

/**
 * `POST /api/speech`: озвучує текст відповіді чату обраним провайдером
 * (ElevenLabs, Gemini TTS через OpenRouter або Soniox; типового задає
 * `SPEECH_PROVIDER`, запит може назвати іншого) і віддає
 * аудіо цілком (`audio/mpeg`, для Gemini `audio/wav`).
 *
 * Будь-яка відмова (503 без ключа, 402 при стелі, 4xx/5xx апстріму) для
 * веба означає одне: озвучити голосом пристрою. Текст у логи не йде.
 */
export default async function speechHandler(
  req: Request,
  res: Response,
): Promise<void> {
  const { text, provider: requested } = parseBody(SpeechRequestSchema, req);
  const provider = resolveSpeechProvider(requested);
  if (!provider) {
    // Не світимо назви env-змінних клієнту; дискримінатор для веба в `code`.
    throw new AppError("Озвучка тимчасово недоступна.", {
      status: 503,
      code: "SPEECH_UNAVAILABLE",
    });
  }

  const { model } = provider;

  // Кидає 402 `SPEECH_USD_CAP`, якщо денну стелю вичерпано.
  await assertSpeechUsdCap(req, text.length, model);

  // `res` 'close', не `req` 'close' (rel-17, див. transcribe.ts): розрив
  // зʼєднання клієнтом скасовує платний виклик.
  const abortController = new AbortController();
  res.on("close", () => {
    if (!res.writableFinished) abortController.abort();
  });

  const startedAt = Date.now();
  try {
    const audio = await provider.synthesize(text, abortController.signal);
    settleSpeechUsdReservation(req);
    recordSpeechTrace({
      provider: provider.id,
      model,
      chars: text.length,
      upstreamMs: Date.now() - startedAt,
      outcome: "ok",
      audioBytes: audio.length,
      costMicrosEstimate: estimateSpeechUsdMicros(text.length, model),
    });
    res.setHeader("Content-Type", provider.contentType);
    res.setHeader("Cache-Control", "no-store");
    res.status(200).send(audio);
  } catch (err) {
    await releaseSpeechUsdReservation(req);
    if (err instanceof SpeechUpstreamError) {
      recordSpeechTrace({
        provider: provider.id,
        model,
        chars: text.length,
        upstreamMs: Date.now() - startedAt,
        outcome: err.outcome,
      });
      logger.warn({
        msg: "speech_upstream_failed",
        status: err.status,
        outcome: err.outcome,
        upstreamStatus: err.upstreamStatus,
        detail: err.detail,
        chars: text.length,
        model,
      });
      res.status(err.status).json({
        error: "Не вдалося озвучити відповідь.",
        code: "SPEECH_UPSTREAM_FAILED",
        outcome: err.outcome,
        // Тимчасово, на час порівняння провайдерів: причина для тосту.
        ...(err.upstreamStatus ? { upstreamStatus: err.upstreamStatus } : {}),
        ...(err.detail ? { detail: err.detail } : {}),
        requestId: (req as Request & { requestId?: string }).requestId,
      });
      return;
    }
    throw err;
  }
}
