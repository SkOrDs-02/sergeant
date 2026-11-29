import type { PoolClient } from "pg";

import type { SyncV2Op } from "../../../http/schemas.js";
import { logger } from "../../../obs/logger.js";
import type { AppliedStatus } from "../syncV2-types.js";
import {
  deviceTag,
  FINYK_PREFS_DELTA_FIELD,
  FINYK_PREFS_MERGED_FIELD,
  mergeFinykPrefsDelta,
  readMeta,
  stripMeta,
  type FinykPrefsDelta,
  type FinykPrefsState,
  type MergeOptions,
} from "./prefsMerge.js";

interface PrefsRowDb {
  prefs_json: unknown;
  monthly_plan_json: unknown;
  show_balance: boolean | null;
  excluded_stat_tx_ids: unknown;
  dismissed_recurring: unknown;
  updated_at: Date;
}

function asObject(v: unknown): Record<string, unknown> {
  let value = v;
  if (typeof v === "string") {
    try {
      value = JSON.parse(v);
    } catch {
      return {};
    }
  }
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asStrings(v: unknown): string[] {
  let value = v;
  if (typeof v === "string") {
    try {
      value = JSON.parse(v);
    } catch {
      return [];
    }
  }
  return Array.isArray(value)
    ? value.filter((x): x is string => typeof x === "string" && x !== "")
    : [];
}

function stateFromRow(row: PrefsRowDb | undefined): FinykPrefsState {
  if (!row) {
    return {
      prefs: {},
      monthlyPlanJson: "{}",
      showBalance: true,
      excluded: [],
      dismissed: [],
    };
  }
  return {
    prefs: asObject(row.prefs_json),
    monthlyPlanJson: JSON.stringify(asObject(row.monthly_plan_json)),
    showBalance: row.show_balance !== false,
    excluded: asStrings(row.excluded_stat_tx_ids),
    dismissed: asStrings(row.dismissed_recurring),
  };
}

/**
 * `finyk_prefs` з `prefs_delta` (поле-рівневе злиття, див. `prefsMerge.ts`).
 *
 * Дельта НЕ підпорядковується рядковому LWW: оп старіший за `updated_at`
 * рядка застосовується, бо торкається лише власних полів/елементів, а їхній
 * порядок вирішують мітки по елементу. `updated_at` лише зростає
 * (`GREATEST`), тож повні знімки старих клієнтів і далі програють новішому.
 *
 * AI-DANGER: `op.row` ПЕРЕПИСУЄТЬСЯ на злитий повний знімок (колонки без
 * службового `_sync`), ВИРІШЕНУ дельту і маркер `prefs_merged`. `syncV2.ts` кладе `op.row` у
 * `sync_op_log` після apply: старі клієнти реплеять повний знімок, нові —
 * дельту; голу вхідну дельту в журнал класти не можна (вона містить і те, що
 * відсічено за LWW).
 */
export async function applyFinykPrefsDelta(
  client: PoolClient,
  op: SyncV2Op,
  userId: string,
  clientTs: Date,
  delta: FinykPrefsDelta,
  originDeviceId: string | null = null,
  options: MergeOptions = {},
): Promise<AppliedStatus> {
  const existing = await client.query<PrefsRowDb>(
    `SELECT prefs_json, monthly_plan_json, show_balance,
            excluded_stat_tx_ids, dismissed_recurring, updated_at
       FROM finyk_prefs
      WHERE user_id = $1
        FOR UPDATE`,
    [userId],
  );
  const cur = existing.rows[0];
  const { state, effective, droppedByFloor } = mergeFinykPrefsDelta(
    stateFromRow(cur),
    delta,
    clientTs.getTime(),
    deviceTag(originDeviceId),
    options,
  );

  if (droppedByFloor > 0) {
    // Без user id і значень prefs (Hard Rule #21): лише лічильник і мітки часу.
    logger.info({
      msg: "finyk_prefs_edit_dropped_by_floor",
      dropped: droppedByFloor,
      clientTs: clientTs.getTime(),
      floor: readMeta(state.prefs).floor,
    });
  }

  const prefsJson = JSON.stringify(state.prefs);
  const excluded = JSON.stringify(state.excluded);
  const dismissed = JSON.stringify(state.dismissed);

  if (!cur) {
    await client.query(
      `INSERT INTO finyk_prefs
         (user_id, prefs_json, monthly_plan_json, show_balance,
          excluded_stat_tx_ids, dismissed_recurring, created_at, updated_at)
       VALUES ($1, $2::jsonb, $3::jsonb, $4, $5::jsonb, $6::jsonb, $7, $7)`,
      [
        userId,
        prefsJson,
        state.monthlyPlanJson,
        state.showBalance,
        excluded,
        dismissed,
        clientTs,
      ],
    );
  } else {
    await client.query(
      `UPDATE finyk_prefs
          SET prefs_json           = $1::jsonb,
              monthly_plan_json    = $2::jsonb,
              show_balance         = $3,
              excluded_stat_tx_ids = $4::jsonb,
              dismissed_recurring  = $5::jsonb,
              updated_at           = GREATEST(updated_at, $6)
        WHERE user_id = $7`,
      [
        prefsJson,
        state.monthlyPlanJson,
        state.showBalance,
        excluded,
        dismissed,
        clientTs,
        userId,
      ],
    );
  }

  const row = op.row;
  for (const key of [
    "excluded_stat_tx_ids",
    "dismissed_recurring",
    "show_balance",
  ]) {
    delete row[key];
  }
  row["prefs_json"] = JSON.stringify(stripMeta(state.prefs));
  row["monthly_plan_json"] = state.monthlyPlanJson;
  row["show_balance"] = state.showBalance ? 1 : 0;
  row["excluded_stat_tx_ids_json"] = excluded;
  row["dismissed_recurring_json"] = dismissed;
  row[FINYK_PREFS_DELTA_FIELD] = effective;
  // Маркер «рядок переписано сервером, що вміє злиття»: клієнт бере з нього
  // повний злитий знімок. Старий сервер маркера не ставить (кладе сиру дельту).
  row[FINYK_PREFS_MERGED_FIELD] = op.idempotency_key;
  return { status: "applied" };
}
