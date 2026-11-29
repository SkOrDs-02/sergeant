import { withSubjectContext } from "../db.js";
import { toKyivISODate } from "@sergeant/shared";

/**
 * Чи є база в цьому процесі. Читається на кожен виклик, а не з `env`:
 * юніт-тести вмикають і вимикають `DATABASE_URL` після завантаження модулів.
 */
export function isDatabaseConfigured(): boolean {
  return Boolean(process.env["DATABASE_URL"]);
}

/**
 * Денна стеля повернень квоти за `AI_BAD_OUTPUT` (модель відпрацювала, оплата
 * апстріму є, але вивід непридатний). Без стелі «зламай вивід моделі» (напис
 * на фото, текст у qna) давав би необмежену кількість безкоштовних викликів.
 *
 * Лічильник живе в `ai_usage_daily` у власному відрі `tool:bad_output_refund`
 * (формат відра дозволяє CHECK `ai_usage_daily_bucket_format`, а читачі квоти
 * дивляться лише свої відра), тож нова таблиця чи міграція не потрібна. Той
 * самий атомарний upsert з умовою `<= limit`, що й списання квоти.
 */
export const AI_BAD_OUTPUT_REFUND_BUCKET = "tool:bad_output_refund";
export const AI_BAD_OUTPUT_REFUND_DAILY_CAP = 3;
const QUOTA_ENDPOINT = "quota";

/** `true` = ще є місце під стелею (1 повернення зараховано). Збій БД = `false`. */
export async function tryConsumeBadOutputRefund(
  userId: string,
  dailyCap: number = AI_BAD_OUTPUT_REFUND_DAILY_CAP,
): Promise<boolean> {
  if (!isDatabaseConfigured()) return false;
  const subject = `u:${userId}`;
  try {
    const r = await withSubjectContext(subject, (db) =>
      db.query(
        `INSERT INTO ai_usage_daily AS t (subject_key, usage_day, bucket, endpoint, request_count)
         VALUES ($1, $2::date, $3, $4, $5)
         ON CONFLICT (subject_key, usage_day, bucket, endpoint)
         DO UPDATE SET request_count = t.request_count + EXCLUDED.request_count
           WHERE t.request_count + EXCLUDED.request_count <= $6
         RETURNING request_count`,
        [
          subject,
          toKyivISODate(),
          AI_BAD_OUTPUT_REFUND_BUCKET,
          QUOTA_ENDPOINT,
          1,
          dailyCap,
        ],
      ),
    );
    return r.rows.length > 0;
  } catch {
    return false;
  }
}
