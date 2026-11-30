import type { Request, Response } from "express";
import { parseBody } from "../../http/validate.js";
import { BackupUploadSchema } from "../../http/schemas.js";
import { safeBackupKeyFromToken } from "../../lib/backupKey.js";
import { env } from "../../env/env.js";
import { query } from "../../db.js";
import { AppError, UnauthorizedError } from "../../obs/errors.js";

type AuthedRequest = Request & { user?: { id: string } };

const MAX_BACKUPS_PER_USER = 3;
const MAX_BACKUP_BYTES = 2_500_000;

/**
 * POST /api/nutrition/backup-upload — залити шифрований бекап.
 * CORS / token / rate-limit / `requireSession()` виставляє роутер.
 *
 * Storage key bind-иться до Better Auth `req.user.id` через
 * `safeBackupKeyFromToken`, тому навіть якщо leaked `x-token` потрапив
 * до іншого юзера, він фізично не дотягнеться до чужого бекапу: різні
 * `userId` дають різний HMAC і різний `key` у таблиці.
 *
 * Storage: `nutrition_backups` (міграція 114), write-through upsert по
 * `(user_id, key)` PK — замінює попередній запис у `process.cwd()/.data/`
 * (ефемерна ФС контейнера; Coolify redeploy/restart стирав кожен бекап,
 * pre-beta schema-debt аудит 2026-08-04). `payload` — JSONB: `blob` уже є
 * JSON-обʼєктом, шифрування — client-side всередині значень.
 */
export default async function handler(
  req: Request,
  res: Response,
): Promise<void> {
  const userId = (req as AuthedRequest).user?.id;
  if (!userId) {
    throw new UnauthorizedError("Потрібна автентифікація");
  }

  const secret = env.NUTRITION_BACKUP_KEY_SECRET;
  if (!secret) {
    throw new AppError("Бекапи nutrition тимчасово недоступні", {
      status: 503,
      code: "BACKUP_DISABLED",
    });
  }

  // Розмір рахуємо в БАЙТАХ (не в UTF-16 одиницях `.length`). Завеликий
  // `data_b64` відсікаємо ДО схеми, щоб віддати 413, а не 400 валідації.
  const rawBlob = (req.body as { blob?: { data_b64?: unknown } } | undefined)
    ?.blob;
  if (
    typeof rawBlob?.data_b64 === "string" &&
    Buffer.byteLength(rawBlob.data_b64, "utf8") > MAX_BACKUP_BYTES
  ) {
    throw new AppError("Бекап завеликий", {
      status: 413,
      code: "PAYLOAD_TOO_LARGE",
    });
  }

  // Схема = зашифрований конверт клієнта (`NutritionBackupBlobSchema`):
  // довільний blob, зокрема plaintext, сервер не приймає.
  const { blob } = parseBody(BackupUploadSchema, req);

  // Поріг узгоджений з коментарем міграції 114 (JSONB/TOAST комфортно тримає
  // цей розмір); обсяг серіалізованого конверта міряємо в байтах.
  const raw = JSON.stringify(blob);
  if (Buffer.byteLength(raw, "utf8") > MAX_BACKUP_BYTES) {
    throw new AppError("Бекап завеликий", {
      status: 413,
      code: "PAYLOAD_TOO_LARGE",
    });
  }

  const key = safeBackupKeyFromToken(userId, req.headers["x-token"], secret);

  // Ключ залежить від довільного `x-token`, тож кожен новий токен дає новий
  // рядок до 2,5 МБ. Тримаємо лише MAX_BACKUPS_PER_USER найсвіжіших, інакше
  // один акаунт у циклі заповнює диск Postgres. DELETE бачить знімок до
  // INSERT, тому поточний ключ виключено явно.
  await query(
    `WITH up AS (
       INSERT INTO nutrition_backups (user_id, key, payload, created_at, updated_at)
       VALUES ($1, $2, $3::jsonb, NOW(), NOW())
       ON CONFLICT (user_id, key) DO UPDATE SET
         payload = EXCLUDED.payload,
         updated_at = NOW()
     )
     DELETE FROM nutrition_backups
      WHERE user_id = $1 AND key <> $2
        AND key NOT IN (
          SELECT key FROM nutrition_backups
           WHERE user_id = $1 AND key <> $2
           ORDER BY updated_at DESC
           LIMIT $4
        )`,
    [userId, key, raw, MAX_BACKUPS_PER_USER - 1],
    { op: "nutrition_backup_upsert" },
  );

  res.status(200).json({ ok: true, savedAt: Date.now() });
}
