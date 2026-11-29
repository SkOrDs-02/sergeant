import type { SyncV2PullOp } from "@sergeant/api-client";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";

import {
  applyPrefsDeltaToColumns,
  FINYK_PREFS_DELTA_FIELD,
  isPrefsDelta,
  type PrefsColumns,
} from "../../modules/finyk/lib/sqliteWriter/prefsDelta.js";
// Type-only import: рантайм-циклу з `applyPullOp.ts` немає.
import type { ApplyPullOutcome } from "./applyPullOp.js";

type LocalPrefsRow = {
  prefs_json: string | null;
  monthly_plan_json: string | null;
  show_balance: number | null;
  excluded_stat_tx_ids_json: string | null;
  dismissed_recurring_json: string | null;
};

function list(json: string | null | undefined): string[] {
  try {
    const v: unknown = JSON.parse(json || "[]");
    return Array.isArray(v)
      ? v.filter((x): x is string => typeof x === "string")
      : [];
  } catch {
    return [];
  }
}

/** Колонка рядка журналу: рядок як є, обʼєкт/масив серіалізується. */
function text(v: unknown, fallback: string): string {
  if (typeof v === "string") return v;
  if (v !== null && v !== undefined && typeof v === "object")
    return JSON.stringify(v);
  return fallback;
}

/**
 * Pull `finyk_prefs` із `prefs_delta` (P1, злиття по полях).
 *
 * Генеричний шлях замінює локальний рядок цілком, якщо оп новіший за
 * локальний `updated_at`. Для рядка, що містить чужу правку одного поля, це
 * стирало б локальні зміни ІНШИХ полів, які сервер уже злив (власні оп-и
 * пристрою на pull пропускаються за origin, тож їхній результат сюди не
 * повертається). Тому дельту, яку сервер уже вирішив (ефективну), ми
 * накладаємо на локальні колонки, а не замінюємо ними рядок.
 *
 * Без локального рядка базою береться повний злитий знімок із самого опа.
 * Повертає `null`, коли дельти в опі нема (старий клієнт): далі генеричний
 * LWW-upsert, як раніше.
 */
export async function applyFinykPrefsDeltaPull(
  client: SqliteMigrationClient,
  op: SyncV2PullOp,
  userId: string,
): Promise<ApplyPullOutcome | null> {
  if (op.op === "delete") return null;
  const delta = op.row[FINYK_PREFS_DELTA_FIELD];
  if (!isPrefsDelta(delta)) return null;
  if (op.row["user_id"] !== userId) return "rejected";

  const local = (
    await client.all<LocalPrefsRow>(
      `SELECT prefs_json, monthly_plan_json, show_balance,
              excluded_stat_tx_ids_json, dismissed_recurring_json
         FROM finyk_prefs WHERE user_id = ?`,
      [userId],
    )
  )[0];

  const row = op.row;
  const base: PrefsColumns = local
    ? {
        prefsJson: local.prefs_json ?? "{}",
        monthlyPlanJson: local.monthly_plan_json ?? "{}",
        showBalance: local.show_balance !== 0,
        excluded: list(local.excluded_stat_tx_ids_json),
        dismissed: list(local.dismissed_recurring_json),
      }
    : {
        prefsJson: text(row["prefs_json"], "{}"),
        monthlyPlanJson: text(row["monthly_plan_json"], "{}"),
        showBalance: row["show_balance"] !== 0 && row["show_balance"] !== false,
        excluded: list(text(row["excluded_stat_tx_ids_json"], "[]")),
        dismissed: list(text(row["dismissed_recurring_json"], "[]")),
      };
  // Без локального рядка база вже містить ефект опа (злитий знімок).
  const next = local ? applyPrefsDeltaToColumns(base, delta) : base;

  await client.run(
    `INSERT INTO finyk_prefs
       (user_id, monthly_plan_json, show_balance, excluded_stat_tx_ids_json,
        dismissed_recurring_json, prefs_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       monthly_plan_json = excluded.monthly_plan_json,
       show_balance = excluded.show_balance,
       excluded_stat_tx_ids_json = excluded.excluded_stat_tx_ids_json,
       dismissed_recurring_json = excluded.dismissed_recurring_json,
       prefs_json = excluded.prefs_json,
       updated_at = CASE
         WHEN julianday(finyk_prefs.updated_at) IS NULL
           OR julianday(finyk_prefs.updated_at) < julianday(excluded.updated_at)
         THEN excluded.updated_at
         ELSE finyk_prefs.updated_at
       END`,
    [
      userId,
      next.monthlyPlanJson,
      next.showBalance ? 1 : 0,
      JSON.stringify(next.excluded),
      JSON.stringify(next.dismissed),
      next.prefsJson,
      op.client_ts,
      op.client_ts,
    ],
  );
  return "applied";
}
