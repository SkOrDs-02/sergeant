import type { Request, Response } from "express";
import pool from "../../../db.js";
import { NotFoundError, ValidationError } from "../../../obs/errors.js";
import { ReceiptPantryAppliedResponseSchema } from "../../../http/schemas.js";

type WithSessionUser = Request & { user?: { id: string } };

interface PantryAppliedRow {
  pantry_applied_at: Date | string;
  already_applied: boolean;
}

/**
 * POST /api/finyk/receipts/:id/pantry-applied — позначка «продукти чека вже
 * в коморі» (міграція 183). Клієнт кличе її ПІСЛЯ успішного запису в комору,
 * щоб інший пристрій не поклав той самий чек удруге.
 *
 * Ідемпотентно: `COALESCE` лишає момент першого застосування, а
 * `alreadyApplied` рахується зі значення ДО оновлення (CTE читає старий
 * рядок під `FOR UPDATE`, тож два одночасні виклики не обидва отримають
 * `false`). Скоуп `id + user_id` у самому запиті: чужий чек і неіснуючий id
 * обидва дають 404, як у `get.ts`.
 */
export default async function markReceiptPantryAppliedHandler(
  req: Request,
  res: Response,
): Promise<void> {
  const userId = (req as WithSessionUser).user?.id;
  const idParam = req.params["id"];
  const receiptId = Number(idParam);
  if (!idParam || !Number.isInteger(receiptId) || receiptId <= 0) {
    throw new ValidationError("Некоректний id чека");
  }

  const { rows } = await pool.query<PantryAppliedRow>(
    `WITH prev AS (
       SELECT id, pantry_applied_at
         FROM receipts
        WHERE id = $1 AND user_id = $2
          FOR UPDATE
     )
     UPDATE receipts r
        SET pantry_applied_at = COALESCE(prev.pantry_applied_at, NOW())
       FROM prev
      WHERE r.id = prev.id
  RETURNING r.pantry_applied_at,
            (prev.pantry_applied_at IS NOT NULL) AS already_applied`,
    [receiptId, userId],
  );
  const row = rows[0];
  if (!row) {
    throw new NotFoundError("Чек не знайдено");
  }

  const at = row.pantry_applied_at;
  res.status(200).json(
    ReceiptPantryAppliedResponseSchema.parse({
      pantryAppliedAt:
        at instanceof Date ? at.toISOString() : new Date(at).toISOString(),
      alreadyApplied: row.already_applied === true,
    }),
  );
}
