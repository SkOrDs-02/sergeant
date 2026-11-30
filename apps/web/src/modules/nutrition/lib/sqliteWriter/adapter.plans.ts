/**
 * Адаптер планів харчування (`nutrition_plans`, міграція 180): локальний
 * LWW-upsert у SQLite + рядок у sync-outbox. Окремий файл (adapter.ts уже за
 * ліміт Hard Rule #18), поруч із `adapter.goalPeriods.ts`.
 */
import {
  buildLwwUpsert,
  type DualWriteRuntime,
  type TableSpec,
} from "@sergeant/dualwrite-core";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";

import { fireSyncOutboxUpsert } from "../../../../core/syncEngine/fireSyncOutboxUpsert.js";
import type { PlanSetOp } from "./diff.plans.js";

const PLAN_UPSERT_SPEC: TableSpec = {
  table: "nutrition_plans",
  insertClause: `INSERT INTO nutrition_plans
       (user_id, kind, plan_key, data_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  conflictTarget: ["user_id", "kind"],
  updateColumns: [
    { column: "plan_key" },
    { column: "data_json" },
    { column: "updated_at" },
  ],
  upsertGuard: "strictly-newer",
  conflictIndent: 5,
  setIndent: 7,
};

export const PLAN_UPSERT_SQL = buildLwwUpsert(PLAN_UPSERT_SPEC);

export async function setPlan(
  client: SqliteMigrationClient,
  op: PlanSetOp,
  { userId, clientTs }: DualWriteRuntime,
): Promise<void> {
  const { kind, planKey, dataJson } = op.plan;
  const ts = op.plan.clientTs ?? clientTs;
  await client.run(PLAN_UPSERT_SQL, [userId, kind, planKey, dataJson, ts, ts]);
  fireSyncOutboxUpsert(client, {
    userId,
    table: "nutrition_plans",
    op: "insert",
    clientTs: ts,
    row: { user_id: userId, kind, plan_key: planKey, data_json: dataJson },
  });
}
