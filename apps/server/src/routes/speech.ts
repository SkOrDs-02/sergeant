import { Router } from "express";
import type { Pool } from "pg";
import { rateLimitExpress, requireSession, setModule } from "../http/index.js";
import { requireFeature } from "../modules/billing/index.js";
import speechHandler from "../modules/speech/speech.js";

/**
 * `POST /api/speech`: озвучка відповіді чату голосом ElevenLabs.
 *
 * Ланцюжок і числа лімітів ті самі, що на `/api/transcribe`. Гейт плану той
 * самий `ai.voice`: мікрофон і озвучка це одна обіцянка «голос». Згоду на
 * дані про здоровʼя тут не вимагаємо (рішення власника 2026-12-14:
 * попередження один раз при вмиканні озвучки у вебі).
 */
export function createSpeechRouter({ pool }: { pool: Pool }): Router {
  const r = Router();
  r.post(
    "/api/speech",
    setModule("speech"),
    rateLimitExpress({ key: "api:speech:ip", limit: 300, windowMs: 60_000 }),
    requireSession(),
    rateLimitExpress({ key: "api:speech", limit: 60, windowMs: 60_000 }),
    requireFeature(pool, "ai.voice"),
    speechHandler,
  );
  return r;
}
