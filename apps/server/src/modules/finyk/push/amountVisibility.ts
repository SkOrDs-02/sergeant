/**
 * Чи людина ховає суми («Приховувати суми», `finyk_prefs.show_balance`).
 *
 * Рішення власника 2026-12-30: сховані суми не показує і push (ліміт,
 * майбутнє списання, операція Monobank). Читаємо перед самою відправкою.
 * Рядка налаштувань немає = дефолт колонки, суми видно. Збій читання =
 * суми ховаємо: зайвий раз сховати безпечніше, ніж показати на екрані
 * блокування.
 */

import { logger, serializeError } from "../../../obs/logger.js";
import type { FinykPushDb } from "./db.js";

export async function loadAmountsHidden(
  db: FinykPushDb,
  userId: string,
): Promise<boolean> {
  try {
    const { rows } = await db.query<{ show_balance: boolean | null }>(
      `SELECT show_balance FROM finyk_prefs WHERE user_id = $1`,
      [userId],
      "push_amount_visibility",
    );
    return rows[0]?.show_balance === false;
  } catch (err) {
    logger.warn({
      msg: "push_amount_visibility_read_failed",
      err: serializeError(err, { includeStack: false }),
    });
    return true;
  }
}
