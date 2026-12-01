import { randomUUID } from "node:crypto";
import type { Request, Response } from "express";
import {
  ManualExpenseCreateResponseSchema,
  toKyivISODate,
} from "@sergeant/shared";
import pool from "../../db.js";
import { parseBody } from "../../http/validate.js";
import { ManualExpenseCreateSchema } from "../../http/schemas.js";
import { emitServerSyncOps, lockUserSyncOpLog } from "../sync/serverOpLog.js";
import {
  MANUAL_EXPENSES_TABLE,
  buildManualExpenseInsertOpWithKey,
  serverManualExpenseOpKey,
} from "./import/syncOps.js";
import { finykPushDbFromPool } from "./push/db.js";
import { runFinykLimitPushQuietly } from "./push/limitPush.js";

type WithSessionUser = Request & { user?: { id: string } };

/**
 * Канонічна `ManualExpense`-форма, як вона лежить у localStorage
 * (`finyk_manual_expenses_v1`) і в `data_json` рядка `finyk_manual_expenses`.
 * `amount` — у ГРИВНЯХ (major units), додатнє число; конвертацію з копійок,
 * у яких приходить API-body (Hard Rule #1), робимо нижче в `createManualExpense`.
 */
interface ManualExpenseBlob {
  id: string;
  date: string;
  description: string;
  amount: number;
  category: string;
}

interface ManualExpenseRow {
  id: string;
  data_json: ManualExpenseBlob | string;
  created_at: Date;
  updated_at: Date;
}

/**
 * Серіалізатор рядка `finyk_manual_expenses` у JSON-відповідь.
 *
 * Гроші повертаємо у КОПІЙКАХ (`amountKopiykas: number`, minor units) —
 * money-інваріант (Hard Rule #1): API-межа ніколи не віддає сирий bigint і
 * не змішує одиниці. `data_json.amount` зберігається у гривнях (LS-парність),
 * тож множимо на 100 і `Math.round`-имо, щоб прибрати float-дрейф (0.1+0.2).
 */
export function serializeManualExpense(row: ManualExpenseRow): {
  id: string;
  amountKopiykas: number;
  category: string;
  date: string;
  note: string;
  createdAt: string;
  updatedAt: string;
} {
  const blob: ManualExpenseBlob =
    typeof row.data_json === "string"
      ? (JSON.parse(row.data_json) as ManualExpenseBlob)
      : row.data_json;

  return {
    id: row.id,
    amountKopiykas: Math.round(Number(blob.amount) * 100),
    category: blob.category,
    date: blob.date,
    note: blob.description,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/**
 * POST /api/v1/finyk/manual-expenses — записати ручну (не-Mono) витрату.
 *
 * Замінює клієнтський `safeWriteLS`-bypass (state-write-paths doctrine):
 * раніше manual-витрата писалась лише у localStorage, тепер вона має
 * server-side row, на який зможе перейти `chatActions` після цього PR.
 *
 * Auth: scope по `req.user.id` (Better Auth opaque string, гарантується
 * `requireSession` у роутері) — `user_id` НЕ приймається з body.
 */
export async function createManualExpense(
  req: Request,
  res: Response,
): Promise<void> {
  const { amount, category, date, note } = parseBody(
    ManualExpenseCreateSchema,
    req,
  );
  const userId = (req as WithSessionUser).user!.id;

  // Body `amount` — копійки (minor units, Hard Rule #1). Канонічний
  // `ManualExpense`-blob у LS зберігає гривні, тож конвертуємо тут, на
  // межі persistence, а не тягнемо копійки крізь увесь finyk-домен.
  const amountHryvnia = amount / 100;

  // Europe/Kyiv day boundary (домен-інваріант). Без `date` — Kyiv-«сьогодні»;
  // UTC-«сьогодні» зламав би денні агрегації на межі доби. Передану `date`
  // (вже валідну `YYYY-MM-DD` зі схеми) лишаємо як є — це календарний день,
  // який користувач явно обрав, без tz-зсуву.
  const expenseDate = date ?? toKyivISODate(new Date());

  const blob: ManualExpenseBlob = {
    id: randomUUID(),
    date: expenseDate,
    description: note ?? "",
    amount: amountHryvnia,
    category,
  };

  // Сиблінг-патерн із `finyk/applySync.applyFinykPerRowBlob`: id UUID PK +
  // user_id + data_json JSONB. `RETURNING` віддає рядок назад у серіалізатор.
  //
  // Транзакція + `emitServerSyncOps` (data-16): `syncV2Pull` читає ЛИШЕ
  // `sync_op_log`, тож прямий INSERT без опа ніколи не доїжджав на інші
  // пристрої, а клієнтський write-through із `client_ts` пристрою програвав
  // серверному `updated_at = now()` як `lww_conflict` (benign) при дрейфі
  // годинника. Оп пишемо в ТІЙ САМІЙ транзакції, що й рядок.
  const client = await pool.connect();
  let responseBody: ReturnType<typeof ManualExpenseCreateResponseSchema.parse>;
  try {
    await client.query("BEGIN");
    // data-12: user-lock sync_op_log до INSERT (емісія опа нижче).
    await lockUserSyncOpLog(client, userId);
    const result = await client.query<ManualExpenseRow>(
      `INSERT INTO finyk_manual_expenses (id, user_id, data_json)
       VALUES ($1, $2, $3::jsonb)
       RETURNING id, data_json, created_at, updated_at`,
      [blob.id, userId, JSON.stringify(blob)],
    );
    const created = result.rows[0];
    if (!created) {
      // INSERT ... RETURNING завжди віддає рядок при успіху; порожній
      // результат означав би драйвер-аномалію — хай впаде у 500 через
      // error-handler (catch нижче відкотить транзакцію).
      throw new Error("finyk_manual_expenses INSERT returned no row");
    }
    await emitServerSyncOps(client, userId, MANUAL_EXPENSES_TABLE, [
      buildManualExpenseInsertOpWithKey(
        serverManualExpenseOpKey(created.id),
        userId,
        {
          id: created.id,
          dataJson: created.data_json,
          createdAt: created.created_at,
          updatedAt: created.updated_at,
        },
      ),
    ]);
    // Hard Rule #3: відповідь проходить спільну схему ДО COMMIT, щоб збій
    // серіалізації відкотив транзакцію, а не лишив запис без відповіді.
    responseBody = ManualExpenseCreateResponseSchema.parse({
      ok: true,
      expense: serializeManualExpense(created),
    });
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }

  res.status(201).json(responseBody);
  // Push ліміту Фініка (Ф-4 (б)) після COMMIT: витрата могла перетнути
  // 80 % чи 100 %. Не кидає; відповідь уже віддано.
  void runFinykLimitPushQuietly(
    finykPushDbFromPool(pool),
    userId,
    new Date(),
    "manual_expense",
  );
}
