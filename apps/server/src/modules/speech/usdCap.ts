import type { Request } from "express";
import { toKyivISODate } from "@sergeant/shared";
import { withSubjectContext } from "../../db.js";
import { env } from "../../env/env.js";
import { AppError } from "../../obs/errors.js";
import { logger } from "../../obs/logger.js";
import { speechUsdCapEventsTotal } from "../../obs/metrics.js";
import { emitSecurityEvent } from "../../obs/securityEvents.js";

/**
 * Денна стеля витрат на озвучку (`POST /api/speech`) на людину.
 *
 * Механіка та сама, що в `modules/transcribe/usdCap.ts` (атомарне
 * резервування оцінки до виклику апстріму, повернення резерву при його
 * відмові, fail-open при недоступній базі), але тарифікація інша: ElevenLabs
 * рахує знаки тексту, Whisper рахував байти аудіо. Тому окремий модуль, а не
 * параметр у сусідньому.
 *
 * Сховище: `ai_usage_daily`, bucket `speech:<model>` (CHECK розширено
 * міграцією 186), endpoint `speech`.
 */

/**
 * Мікродолари за знак.
 *
 * ElevenLabs (сторінка цін API, 2026-12-14): Flash $0.04 за 1000 знаків (v4
 * Turbo стільки ж, 2026-12-28),
 * Multilingual v2 $0.08.
 *
 * Gemini 3.1 Flash TTS рахує не знаки, а токени аудіо ($20 за 1M, текст $1
 * за 1M; ціни Google і OpenRouter, 2026-12-14). Перерахунок у знаки це
 * ОЦІНКА, не замір: 25 токенів на секунду аудіо і близько 15 знаків
 * української на секунду мовлення дають ~33 мікродолари за знак; стоїть 40,
 * із запасом угору. Звір із рахунком OpenRouter після першого тижня.
 *
 * Soniox `tts-rt-v2` рахує години аудіо ($0.70 за годину, сторінка цін
 * Soniox, 2026-12-14). Та сама ОЦІНКА 15 знаків на секунду дає ~13
 * мікродоларів за знак; стоїть 15.
 */
const USD_MICROS_PER_CHAR: Record<string, number> = {
  eleven_v4_turbo: 40,
  eleven_flash_v2_5: 40,
  eleven_multilingual_v2: 80,
  "google/gemini-3.1-flash-tts-preview": 40,
  "tts-rt-v2": 15,
};
/** Невідома модель рахується за дорожчим тарифом: стеля не має занижувати. */
const FALLBACK_MICROS_PER_CHAR = 80;

const SPEECH_ENDPOINT = "speech";

/**
 * Стеля за замовчуванням $0.25 на добу (рішення власника 2026-12-14,
 * приблизно 20 відповідей по 300 знаків) живе в `env.ts` як
 * `SPEECH_USD_CAP_DAILY_MICROS`; `0` вимикає стелю (e2e, dev).
 */
interface CapResult {
  cap_micros: number;
  spent_micros?: number;
  reason?: "store_unavailable";
}

interface Reservation {
  subject: string;
  day: string;
  bucket: string;
  micros: number;
}

const reservations = new WeakMap<Request, Reservation>();

interface UsageRow {
  usd_micros: string | number;
}

function dailyCapMicros(): number {
  return Math.max(0, env.SPEECH_USD_CAP_DAILY_MICROS);
}

/** Оцінка ціни озвучки в мікродоларах за тарифом моделі. */
export function estimateSpeechUsdMicros(chars: number, model: string): number {
  if (chars <= 0) return 0;
  return chars * (USD_MICROS_PER_CHAR[model] ?? FALLBACK_MICROS_PER_CHAR);
}

function bucketKey(model: string): string {
  return `speech:${model}`;
}

function subjectFor(req: Request): string | null {
  const id = (req as Request & { user?: { id?: string } }).user?.id;
  return id ? `u:${id}` : null;
}

function countEvent(outcome: "cap_hit" | "store_unavailable"): void {
  try {
    speechUsdCapEventsTotal.inc({ outcome });
  } catch {
    /* metric must never break a request */
  }
}

/**
 * Резервує оцінку вартості до виклику ElevenLabs. Викликати після
 * `requireSession()` і валідації тексту.
 *
 * При вичерпаній стелі кидає `AppError` 402 `SPEECH_USD_CAP`: апстрім не
 * викликається, відповідь формує центральний `errorHandler`.
 */
export async function assertSpeechUsdCap(
  req: Request,
  chars: number,
  model: string,
): Promise<CapResult> {
  const cap = dailyCapMicros();
  if (cap === 0) return { cap_micros: 0 };

  const subject = subjectFor(req);
  if (!subject) {
    // Недосяжно за `requireSession()`; fail-open для тестів без auth.
    logger.warn({
      msg: "speech_usd_cap_no_subject",
      hint: "requireSession() must be applied upstream of speech handler",
    });
    return { cap_micros: cap };
  }

  const estimate = estimateSpeechUsdMicros(chars, model);
  if (estimate <= 0) return { cap_micros: cap };
  const day = toKyivISODate();
  const bucket = bucketKey(model);

  let reserved = false;
  let spent = 0;
  try {
    // `estimate > cap` відсікаємо наперед: на INSERT-гілці (рядка ще немає)
    // WHERE не діє. Звідси ж найдовший текст одного запиту: стеля / тариф.
    if (estimate <= cap) {
      const r = await withSubjectContext(subject, (db) =>
        db.query<UsageRow>(
          `INSERT INTO ai_usage_daily AS t
             (subject_key, usage_day, bucket, endpoint, request_count, usd_micros)
           VALUES ($1, $2::date, $3, $4, 1, $5)
           ON CONFLICT (subject_key, usage_day, bucket, endpoint)
           DO UPDATE SET
             request_count = t.request_count + 1,
             usd_micros = t.usd_micros + EXCLUDED.usd_micros
             WHERE t.usd_micros + EXCLUDED.usd_micros <= $6
           RETURNING usd_micros`,
          [subject, day, bucket, SPEECH_ENDPOINT, estimate, cap],
        ),
      );
      if (r.rows.length > 0) {
        reserved = true;
        // pg `BIGINT` приходить як string (Hard Rule #1).
        spent = Number(r.rows[0]!.usd_micros) || 0;
      }
    }
    if (!reserved) {
      const { rows } = await withSubjectContext(subject, (db) =>
        db.query<UsageRow>(
          `SELECT usd_micros FROM ai_usage_daily
           WHERE subject_key = $1 AND usage_day = $2 AND bucket = $3
             AND endpoint = $4`,
          [subject, day, bucket, SPEECH_ENDPOINT],
        ),
      );
      spent = rows.length > 0 ? Number(rows[0]!.usd_micros) || 0 : 0;
    }
  } catch (err) {
    countEvent("store_unavailable");
    logger.warn({
      msg: "speech_usd_cap_store_unavailable",
      err: err instanceof Error ? err.message : String(err),
      subject,
      day,
    });
    return { cap_micros: cap, reason: "store_unavailable" };
  }

  if (!reserved) {
    countEvent("cap_hit");
    logger.warn({
      msg: "speech.usd_cap_hit",
      subject,
      day,
      bucket,
      spent_micros: spent,
      estimated_micros: estimate,
      cap_micros: cap,
      chars,
    });
    emitSecurityEvent({
      event: "speech_usd_cap_hit",
      severity: "medium",
      details: `bucket=${bucket} day=${day} spent_micros=${spent} cap_micros=${cap}`,
    });
    throw new AppError(
      "Денний запас озвучки вичерпано. Завтра він відновиться.",
      { status: 402, code: "SPEECH_USD_CAP" },
    );
  }

  reservations.set(req, { subject, day, bucket, micros: estimate });
  return { cap_micros: cap, spent_micros: spent };
}

/**
 * Повертає резерв, якщо ElevenLabs відмовив або запит обірвано: за відмову
 * провайдер рахунку не виставляє. Ідемпотентний, не кидає винятків.
 */
export async function releaseSpeechUsdReservation(req: Request): Promise<void> {
  const t = reservations.get(req);
  if (!t) return;
  reservations.delete(req);
  try {
    await withSubjectContext(t.subject, (db) =>
      db.query(
        `UPDATE ai_usage_daily
            SET usd_micros = GREATEST(0, usd_micros - $5),
                request_count = GREATEST(0, request_count - 1)
          WHERE subject_key = $1 AND usage_day = $2::date AND bucket = $3
            AND endpoint = $4`,
        [t.subject, t.day, t.bucket, SPEECH_ENDPOINT, t.micros],
      ),
    );
  } catch (err) {
    logger.warn({
      msg: "speech_usd_cap_release_failed",
      err: err instanceof Error ? err.message : String(err),
      subject: t.subject,
      day: t.day,
      micros: t.micros,
    });
  }
}

/** Успішна озвучка: резерв стає витратою, тікет знімається. */
export function settleSpeechUsdReservation(req: Request): void {
  reservations.delete(req);
}

export const __testing = {
  estimateMicros: estimateSpeechUsdMicros,
  dailyCapMicros,
  bucketKey,
  SPEECH_ENDPOINT,
};
