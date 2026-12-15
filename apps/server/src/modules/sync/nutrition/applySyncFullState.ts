import type { PoolClient } from "pg";
import type { SyncV2Op } from "../../../http/schemas.js";
import type { AppliedStatus } from "../syncV2-types.js";
import { isValidDayKey } from "../../../lib/routineScheduleFields.js";
import {
  applyIfNewer,
  assertRowUserId,
  readJsonbField,
  toNonNegativeInt,
} from "../applySync-helpers.js";

/** Стеля води за день, мл; та сама, що клієнтська `WATER_DAY_MAX_ML`. */
export const WATER_DAY_MAX_ML = 10_000;

/**
 * `nutrition_water_log` (PK `(user_id, date_key)`).
 *
 * Два шляхи запису, один рядок:
 *
 * 1. **Абсолютний `set`** (рядок без `delta_ml`): LWW за `updated_at`, як і
 *    раніше. Його шлють старі клієнти й явні правки («Змінити» в історії,
 *    скинути день, undo).
 * 2. **Дельта-додавання** (`delta_ml` - ціле ≠ 0, |Δ| ≤ 10 000): сервер
 *    робить `volume_ml = clamp(volume_ml + Δ, 0, 10 000)`. Дельти комутативні,
 *    тож дві склянки з двох пристроїв дають суму, а не LWW-переможця.
 *    `volume_ml` у такому рядку - локальний абсолютний підсумок клієнта: його
 *    використовує лише СТАРИЙ сервер (він `delta_ml` не знає й робить `set`,
 *    тобто деградація до старої поведінки, а не втрата). Новий сервер його
 *    ігнорує.
 *
 * Ідемпотентність дельти дає не цей хендлер, а журнал: повтор того самого
 * `idempotency_key` не доходить до apply (дедуп у `syncV2Push`), а повтор після
 * чистки журналу відсікає `isIncrementPastReplayWindow` (ADR-0105 §2) - для
 * цього `isReplayUnsafeDeltaOp` теж рахує дельту води.
 *
 * `updated_at` дельтою не відкочується: `GREATEST(старий, clientTs)`, тож
 * пізніший за часом пристрою абсолютний `set` з іншого пристрою все ще
 * перемагає за LWW, а дельта, що прийшла пізніше, додається поверх нього.
 *
 * Результат дельти розходиться іншим пристроям як абсолютне значення (див.
 * `logRow` / `followUp`): оп у журналі переписано на `volume_ml = підсумок`
 * без `delta_ml`, а наприкінці батча один серверний оп на день (origin NULL,
 * `client_ts = now`, серверний `updated_at` піднято до тієї ж мітки) доставляє
 * ФІНАЛЬНИЙ підсумок усім, зокрема автору, чий власний оп pull відфільтровує.
 */
export async function applyNutritionWaterLog(
  client: PoolClient,
  op: SyncV2Op,
  userId: string,
  clientTs: Date,
): Promise<AppliedStatus> {
  if (op.op === "delete") {
    return { status: "rejected", reason: "delete_not_supported" };
  }
  const row = op.row;
  const userReject = assertRowUserId(row, userId);
  if (userReject) return userReject;

  const dateKey = typeof row["date_key"] === "string" ? row["date_key"] : null;
  if (!dateKey || !isValidDayKey(dateKey)) {
    return { status: "rejected", reason: "missing_date_key" };
  }

  if (row["delta_ml"] != null) {
    return applyWaterDelta(client, userId, dateKey, row["delta_ml"], clientTs);
  }

  const volumeMl = toNonNegativeInt(row["volume_ml"]) ?? 0;
  return applyIfNewer(
    client,
    `INSERT INTO nutrition_water_log (user_id, date_key, volume_ml, updated_at)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id, date_key) DO UPDATE
       SET volume_ml = EXCLUDED.volume_ml, updated_at = EXCLUDED.updated_at
       WHERE nutrition_water_log.updated_at < EXCLUDED.updated_at`,
    [userId, dateKey, volumeMl, clientTs],
  );
}

async function applyWaterDelta(
  client: PoolClient,
  userId: string,
  dateKey: string,
  rawDelta: unknown,
  clientTs: Date,
): Promise<AppliedStatus> {
  if (
    typeof rawDelta !== "number" ||
    !Number.isInteger(rawDelta) ||
    rawDelta === 0 ||
    Math.abs(rawDelta) > WATER_DAY_MAX_ML
  ) {
    return { status: "rejected", reason: "invalid_delta" };
  }
  const res = await client.query<{ volume_ml: number }>(
    `INSERT INTO nutrition_water_log
       (user_id, date_key, volume_ml, created_at, updated_at)
     VALUES ($1, $2, GREATEST(0, LEAST($4::int, $3::int)), $5, $5)
     ON CONFLICT (user_id, date_key) DO UPDATE
       SET volume_ml = GREATEST(0, LEAST($4::int,
                         nutrition_water_log.volume_ml + $3::int)),
           updated_at = GREATEST(nutrition_water_log.updated_at,
                                 EXCLUDED.updated_at)
     RETURNING volume_ml`,
    [userId, dateKey, rawDelta, WATER_DAY_MAX_ML, clientTs],
  );
  const total = Number(res.rows[0]?.volume_ml ?? 0);
  const merged = { user_id: userId, date_key: dateKey, volume_ml: total };
  return {
    status: "applied",
    logRow: merged,
    followUp: {
      table: "nutrition_water_log",
      pk: { user_id: userId, date_key: dateKey },
      row: merged,
    },
  };
}

export async function applyNutritionShoppingList(
  client: PoolClient,
  op: SyncV2Op,
  userId: string,
  clientTs: Date,
): Promise<AppliedStatus> {
  if (op.op === "delete") {
    return { status: "rejected", reason: "delete_not_supported" };
  }
  const row = op.row;
  const userReject = assertRowUserId(row, userId);
  if (userReject) return userReject;

  const dataJson = readJsonbField(row, "data", "data_json");
  return applyIfNewer(
    client,
    `INSERT INTO nutrition_shopping_list (user_id, data, updated_at)
     VALUES ($1, $2::jsonb, $3)
     ON CONFLICT (user_id) DO UPDATE
       SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at
       WHERE nutrition_shopping_list.updated_at < EXCLUDED.updated_at`,
    [userId, dataJson, clientTs],
  );
}
