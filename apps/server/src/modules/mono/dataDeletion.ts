import type { Request, Response } from "express";
import { pool } from "../../db.js";
import { logger } from "../../obs/logger.js";
import { AppError, UnauthorizedError } from "../../obs/errors.js";
import { MonoDeleteDataResponseSchema } from "../../http/schemas.js";
import { abortBackfill } from "./backfillGuard.js";
import { clearBackfillProgress } from "./backfill.js";
import { lockMonoUser } from "./userLock.js";

/**
 * DELETE /api/mono/data: явне видалення збереженої банківської історії.
 *
 * Рішення власника 2026-11-29: при відключенні банку людину питають, лишити
 * історію (типово) чи видалити операції банку. Видалення це окрема дія
 * людини, тому окремий роут, а не прапорець `disconnect`: він покриває і
 * «відключаюсь і видаляю», і «вже відключився раніше, видаляю стару історію».
 *
 * Правила:
 *  - поки є рядок `mono_connection` (будь-який статус, включно з `invalid`),
 *    роут повертає 409 `MONO_STILL_CONNECTED`: спершу `POST /api/mono/disconnect`.
 *    Сам не відключає: відключення ходить у банк за токеном, а видалення
 *    даних має бути чисто локальною операцією;
 *  - одна транзакція, лише для `user_id` із сесії: `mono_transaction`,
 *    `mono_account` (включно із заглушками під банки, `is_jar`), `mono_jar`,
 *    черга збагачення `mono_ai_enrichment_queue` і серверні зв'язки, що
 *    посилаються на операції банку без FK (`silpo_tx_receipt_links`,
 *    `silpo_tx_receipt_link_rejections`, `finyk_tx_receipt_links` з `tx_kind = 'mono'`). Самі чеки (Сільпо, скани)
 *    лишаються, у них просто зникає привʼязка до операції;
 *  - НЕ чіпаємо ручні витрати й усе клієнтське, що синкається оп-логом
 *    (`finyk_tx_categories|splits|notes|tags`, `finyk_mono_debt_links`,
 *    `finyk_hidden_transactions`): це оверлеї навмисно відвʼязані від
 *    операції (канон finyk § 4) і належать клієнту. Вони лишаються сиротами
 *    за ідентифікаторами видалених операцій; клієнт їх не показує без
 *    операції, а при повторному підключенні того самого банку вони
 *    привʼяжуться назад.
 *
 * Відповідь: лічильники як `number` (`rowCount` у pg це number, не bigint).
 */

interface AuthedRequest extends Request {
  user?: { id: string };
}

export async function deleteDataHandler(
  req: Request,
  res: Response,
): Promise<void> {
  const userId = (req as AuthedRequest).user?.id;
  if (!userId) {
    throw new UnauthorizedError("Потрібна автентифікація");
  }

  // Стороннього бекфілу вже немає (disconnect його скасував), але
  // прибираємо слід, якщо підключення зникло іншим шляхом.
  abortBackfill(userId);
  clearBackfillProgress(userId);

  const client = await pool.connect();
  let counts: {
    accountsDeleted: number;
    transactionsDeleted: number;
    jarsDeleted: number;
  };
  try {
    await client.query("BEGIN");
    // `FOR SHARE` на відсутньому рядку нічого не блокує, тож серіалізуємо з
    // вебхуком і `connect` advisory-локом (`userLock.ts`).
    await lockMonoUser(client, userId);

    const conn = await client.query(
      "SELECT 1 FROM mono_connection WHERE user_id = $1 FOR SHARE",
      [userId],
    );
    if ((conn.rowCount ?? 0) > 0) {
      throw new AppError("Спершу відключи Monobank, потім видаляй історію.", {
        status: 409,
        code: "MONO_STILL_CONNECTED",
      });
    }

    // Зв'язки без FK на операцію: рядок без операції безглуздий, а писач у
    // обох випадках серверний (клієнт їх лише читає).
    await client.query(
      `DELETE FROM silpo_tx_receipt_links l
        WHERE l.user_id = $1
          AND l.transaction_id IN (
            SELECT mono_tx_id FROM mono_transaction WHERE user_id = $1
          )`,
      [userId],
    );
    await client.query(
      `DELETE FROM finyk_tx_receipt_links l
        USING receipts r
        WHERE r.id = l.receipt_id
          AND r.user_id = $1
          AND l.tx_kind = 'mono'
          AND l.tx_ref IN (
            SELECT mono_tx_id FROM mono_transaction WHERE user_id = $1
          )`,
      [userId],
    );

    // Відповіді «та сама покупка» теж прив'язані до операцій банку без FK.
    await client.query(
      "DELETE FROM finyk_receipt_bank_decisions WHERE user_id = $1",
      [userId],
    );

    // Відхилені пари чек-операція (Сільпо): ключ за id операцій банку, без FK.
    await client.query(
      `DELETE FROM silpo_tx_receipt_link_rejections r
        WHERE r.user_id = $1
          AND r.transaction_id IN (
            SELECT mono_tx_id FROM mono_transaction WHERE user_id = $1
          )`,
      [userId],
    );

    // Явно, а не лише через FK CASCADE: черга не повинна пережити операції.
    await client.query(
      "DELETE FROM mono_ai_enrichment_queue WHERE user_id = $1",
      [userId],
    );
    const tx = await client.query(
      "DELETE FROM mono_transaction WHERE user_id = $1",
      [userId],
    );
    const acc = await client.query<{ is_jar: boolean }>(
      "DELETE FROM mono_account WHERE user_id = $1 RETURNING is_jar",
      [userId],
    );
    const jars = await client.query("DELETE FROM mono_jar WHERE user_id = $1", [
      userId,
    ]);

    await client.query("COMMIT");
    counts = {
      transactionsDeleted: Number(tx.rowCount ?? 0),
      // Заглушки під банки (`is_jar`) не рахуємо: людина їх не бачила.
      accountsDeleted: acc.rows.filter((r) => !r.is_jar).length,
      jarsDeleted: Number(jars.rowCount ?? 0),
    };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  logger.info({ msg: "mono_data_deleted", ...counts });
  res
    .status(200)
    .json(MonoDeleteDataResponseSchema.parse({ ok: true, ...counts }));
}
