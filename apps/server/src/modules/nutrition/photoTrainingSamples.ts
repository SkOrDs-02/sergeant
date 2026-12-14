/**
 * Status: Active
 *
 * Датасет «що розпізнала модель на фото страви -> що людина зберегла в
 * журнал» (спека `docs/work/specs/nutrition-photo-training-dataset.md`,
 * міграція 187). Мета: кілька тисяч пар для можливого донавчання власної
 * моделі замість готової через OpenRouter.
 *
 * Потік:
 *   1. `analyze-photo` після УСПІШНОГО аналізу їжі кладе кадр і відповідь
 *      моделі (`recordAnalyzeSample`), якщо людина не вимкнула
 *      `ai_training_consent`.
 *   2. `refine-photo` того самого кадру дописує останню уточнену відповідь і
 *      відповіді людини на питання моделі (`recordRefineSample`).
 *   3. Збереження страви в журнал шле `POST /api/nutrition/photo-feedback` з
 *      SHA-256 кадру і позиціями, як їх збережено (`recordCorrection`).
 *   4. Кадр без збереження довше за `PENDING_TTL_MS` стирається: у датасет
 *      ідуть лише пари, які людина підтвердила.
 *
 * Кадр впізнається за `photoSha256` з `photoRefineGrant.ts` (той самий вираз
 * `image_base64.trim()`): фото вдруге не їде.
 *
 * Жодна функція тут не кидає: збір датасету не має права зламати аналіз фото
 * чи запис у журнал. У лог іде лише текст помилки, без кадру, хешу й userId
 * (Hard Rule #21).
 */
import { withBypassContext, withUserContext } from "../../db.js";
import { isDatabaseConfigured } from "../../http/badOutputRefundCap.js";
import { logger } from "../../obs/logger.js";
import { photoSha256 } from "./photoRefineGrant.js";
import type { PhotoFeedbackBody } from "@sergeant/shared";

/** Скільки незбережений кадр чекає на версію людини. */
export const PENDING_TTL_MS = 24 * 60 * 60 * 1000;

/** Глобальне підчищення не частіше, ніж раз на стільки. */
const GLOBAL_SWEEP_INTERVAL_MS = 10 * 60 * 1000;
const GLOBAL_SWEEP_BATCH = 500;

let lastGlobalSweepAt = 0;

function warn(msg: string, e: unknown): void {
  logger.warn({
    msg,
    err: { message: (e as Error)?.message || String(e) },
  });
}

/**
 * Чи можна зберігати кадри цього користувача. Fail-closed: немає рядка
 * налаштувань, `false` чи збій БД означають «ні».
 */
async function trainingConsentGranted(userId: string): Promise<boolean> {
  const r = await withUserContext(userId, (db) =>
    db.query<{ ai_training_consent: boolean | null }>(
      `SELECT ai_training_consent FROM user_preferences WHERE user_id = $1`,
      [userId],
    ),
  );
  return r.rows[0]?.ai_training_consent === true;
}

export interface AnalyzeSampleInput {
  userId: string | undefined;
  imageBase64: string;
  mimeType: string;
  model: string | null;
  result: unknown;
}

export async function recordAnalyzeSample(
  input: AnalyzeSampleInput,
): Promise<void> {
  const { userId } = input;
  if (!userId || !isDatabaseConfigured()) return;
  try {
    if (!(await trainingConsentGranted(userId))) return;
    const b64 = input.imageBase64.trim();
    const now = Date.now();
    const expiredBefore = new Date(now - PENDING_TTL_MS);
    const sweepGlobal = now - lastGlobalSweepAt >= GLOBAL_SWEEP_INTERVAL_MS;
    if (sweepGlobal) lastGlobalSweepAt = now;
    await withUserContext(userId, async (db) => {
      // Повторний аналіз того самого кадру до збереження починає пару
      // заново; вже підтверджену пару не чіпаємо.
      await db.query(
        `INSERT INTO ai_photo_training_samples
            (user_id, image_sha256, image, image_mime, ai_model, ai_result)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (user_id, image_sha256) DO UPDATE SET
            ai_model = EXCLUDED.ai_model,
            ai_result = EXCLUDED.ai_result,
            refined_result = NULL,
            refine_qna = NULL,
            refine_count = 0,
            created_at = NOW()
          WHERE ai_photo_training_samples.corrected_at IS NULL`,
        [
          userId,
          photoSha256(b64),
          Buffer.from(b64, "base64"),
          input.mimeType,
          input.model,
          JSON.stringify(input.result ?? null),
        ],
      );
      await db.query(
        `DELETE FROM ai_photo_training_samples
          WHERE user_id = $1 AND corrected_at IS NULL AND created_at < $2`,
        [userId, expiredBefore],
      );
    });
    if (sweepGlobal) await sweepExpired(expiredBefore);
  } catch (e: unknown) {
    warn("photo_training_sample_record_failed", e);
  }
}

/** Незбережені кадри інших користувачів, пачкою, поза RLS-контекстом. */
async function sweepExpired(expiredBefore: Date): Promise<void> {
  await withBypassContext((db) =>
    db.query(
      `DELETE FROM ai_photo_training_samples
        WHERE id IN (
          SELECT id FROM ai_photo_training_samples
           WHERE corrected_at IS NULL AND created_at < $1
           LIMIT $2
        )`,
      [expiredBefore, GLOBAL_SWEEP_BATCH],
    ),
  );
}

export interface RefineSampleInput {
  userId: string | undefined;
  imageBase64: string;
  result: unknown;
  qna: unknown;
}

/**
 * Рядок існує лише тоді, коли analyze цього кадру вже пройшов гейт згоди,
 * тож окремо згоду тут не питаємо.
 */
export async function recordRefineSample(
  input: RefineSampleInput,
): Promise<void> {
  const { userId } = input;
  if (!userId || !isDatabaseConfigured()) return;
  try {
    await withUserContext(userId, (db) =>
      db.query(
        `UPDATE ai_photo_training_samples
            SET refined_result = $3,
                refine_qna = $4,
                refine_count = refine_count + 1
          WHERE user_id = $1 AND image_sha256 = $2 AND corrected_at IS NULL`,
        [
          userId,
          photoSha256(input.imageBase64),
          JSON.stringify(input.result ?? null),
          JSON.stringify(input.qna ?? null),
        ],
      ),
    );
  } catch (e: unknown) {
    warn("photo_training_refine_record_failed", e);
  }
}

/**
 * Версія людини для кадру. `true`, коли пару закрито; `false`, коли кадру
 * немає (згоду вимкнено, пара протухла, вже закрита) або збій БД.
 */
export async function recordCorrection(
  userId: string,
  body: PhotoFeedbackBody,
): Promise<boolean> {
  if (!isDatabaseConfigured()) return false;
  try {
    const r = await withUserContext(userId, (db) =>
      db.query(
        `UPDATE ai_photo_training_samples
            SET final_items = $3, corrected_at = NOW()
          WHERE user_id = $1 AND image_sha256 = $2 AND corrected_at IS NULL
        RETURNING id`,
        [userId, body.image_sha256, JSON.stringify(body.items)],
      ),
    );
    return r.rows.length > 0;
  } catch (e: unknown) {
    warn("photo_training_correction_failed", e);
    return false;
  }
}

/** Test-only: скинути таймер глобального підчищення між тестами. */
export const __photoTrainingTestHooks = {
  resetSweepClock(): void {
    lastGlobalSweepAt = 0;
  },
};
