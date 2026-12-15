import type { PoolClient } from "pg";
import type { SyncV2Op } from "../../../http/schemas.js";
import type { AppliedStatus } from "../syncV2-types.js";
import { isValidDayKey } from "../../../lib/routineScheduleFields.js";
import { applyIfNewer, assertRowUserId } from "../applySync-helpers.js";

/**
 * `nutrition_plans` (міграція 180): AI-плани харчування, один рядок на
 * `(user_id, kind)`, `kind` ∈ `day | week`.
 *
 * Рядок несе ВЕСЬ план одним JSONB-документом, тож конфліктувати нема чим:
 * LWW за `updated_at` на рівні рядка (як `nutrition_shopping_list`), без
 * field-merge. `plan_key` - device-local ключ, для якого план згенеровано
 * (ADR-0078): сервер перевіряє лише форму `YYYY-MM-DD` і НЕ перевиводить
 * його своєю таймзоною.
 *
 * Форма документа, яку пише клієнт (`planStorage.ts`):
 * `{ plan: object | null, raw?: string, savedAt?: number }`. Сервер вимагає
 * лише це; вміст самого плану (страви, макроси) він не інтерпретує.
 */

const PLAN_KINDS = new Set(["day", "week"]);

/**
 * Стеля розміру документа в UTF-8 байтах. Реальний план - кілька КБ; CHECK у
 * міграції 180 тримає 65 536 на `data::text` (jsonb додає пробіли після `:` і
 * `,`), а ліміт тут рахується на компактному JSON клієнта: 48 000 лишає запас
 * ~35% на це розширення (перевірено документом із багатьма короткими ключами).
 * Клієнт не шле `raw` разом зі структурою, тож реальний план далеко від межі.
 */
export const PLAN_DATA_MAX_BYTES = 48_000;

/** `null` - документ прийнятний; інакше причина відмови. */
export function validatePlanDocument(
  raw: string,
): "missing_data_json" | "text_too_long" | null {
  if (Buffer.byteLength(raw, "utf8") > PLAN_DATA_MAX_BYTES) {
    return "text_too_long";
  }
  let doc: unknown;
  try {
    doc = JSON.parse(raw);
  } catch {
    return "missing_data_json";
  }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) {
    return "missing_data_json";
  }
  const d = doc as Record<string, unknown>;
  const plan = d["plan"];
  if (plan !== undefined && plan !== null) {
    if (typeof plan !== "object" || Array.isArray(plan)) {
      return "missing_data_json";
    }
  }
  const rawText = d["raw"];
  if (rawText !== undefined && typeof rawText !== "string") {
    return "missing_data_json";
  }
  const savedAt = d["savedAt"];
  if (
    savedAt !== undefined &&
    (typeof savedAt !== "number" || !Number.isFinite(savedAt) || savedAt < 0)
  ) {
    return "missing_data_json";
  }
  return null;
}

export async function applyNutritionPlans(
  client: PoolClient,
  op: SyncV2Op,
  userId: string,
  clientTs: Date,
): Promise<AppliedStatus> {
  if (op.op === "delete") {
    // Очищення плану - це запис порожнього документа (`plan: null`), а не
    // видалення рядка: так воно їде тим самим LWW, що й генерація.
    return { status: "rejected", reason: "delete_not_supported" };
  }
  const row = op.row;
  const userReject = assertRowUserId(row, userId);
  if (userReject) return userReject;

  const kind = row["kind"];
  if (typeof kind !== "string" || !PLAN_KINDS.has(kind)) {
    return { status: "rejected", reason: "missing_id" };
  }

  const planKeyRaw = row["plan_key"];
  let planKey: string | null = null;
  if (planKeyRaw != null) {
    if (typeof planKeyRaw !== "string" || !isValidDayKey(planKeyRaw)) {
      return { status: "rejected", reason: "missing_date_key" };
    }
    planKey = planKeyRaw;
  }

  // Клієнт шле JSON-рядок (`data_json`); `data` (обʼєкт) теж приймаємо, щоб
  // не зав'язуватись на форму іншого клієнта.
  const rawData = row["data_json"] ?? row["data"];
  let dataJson: string | null = null;
  if (typeof rawData === "string") dataJson = rawData;
  else if (rawData && typeof rawData === "object") {
    try {
      dataJson = JSON.stringify(rawData);
    } catch {
      dataJson = null;
    }
  }
  if (dataJson === null) {
    return { status: "rejected", reason: "missing_data_json" };
  }
  const invalid = validatePlanDocument(dataJson);
  if (invalid) return { status: "rejected", reason: invalid };

  return applyIfNewer(
    client,
    `INSERT INTO nutrition_plans (user_id, kind, plan_key, data, created_at, updated_at)
     VALUES ($1, $2, $3, $4::jsonb, $5, $5)
     ON CONFLICT (user_id, kind) DO UPDATE
       SET plan_key = EXCLUDED.plan_key,
           data = EXCLUDED.data,
           updated_at = EXCLUDED.updated_at
       WHERE nutrition_plans.updated_at < EXCLUDED.updated_at`,
    [userId, kind, planKey, dataJson, clientTs],
  );
}
