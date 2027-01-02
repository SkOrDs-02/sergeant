/** Status: Active */
import type { SyncV2PullOp } from "@sergeant/api-client";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";

import type { ApplyPullOutcome } from "./applyPullOp";

const GOAL_ORIGINS = new Set(["manual", "preset", "tdee", "backfill"]);

function optionalNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Періоди цілей незмінні. Єдина мутація — відкликання періоду. */
export async function applyNutritionGoalPeriodsPull(
  client: SqliteMigrationClient,
  op: SyncV2PullOp,
  userId: string,
): Promise<ApplyPullOutcome> {
  const row = op.row;
  const id = row["id"];
  if (typeof id !== "string" || id.length === 0 || row["user_id"] !== userId) {
    return "rejected";
  }

  if (op.op === "delete") {
    await client.run(
      `UPDATE nutrition_goal_periods
          SET deleted_at = ?, updated_at = ?
        WHERE id = ? AND user_id = ? AND deleted_at IS NULL`,
      [op.client_ts, op.client_ts, id, userId],
    );
    return "applied";
  }
  if (op.op !== "insert") return "rejected";

  const effectiveFrom = row["effective_from"];
  if (
    typeof effectiveFrom !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom)
  ) {
    return "rejected";
  }
  const origin = row["origin"] ?? "manual";
  if (typeof origin !== "string" || !GOAL_ORIGINS.has(origin)) {
    return "rejected";
  }

  const existing = await client.all<{ id: string }>(
    `SELECT id FROM nutrition_goal_periods WHERE id = ? AND user_id = ?`,
    [id, userId],
  );
  if (existing.length > 0) return "skipped";

  const createdAt = row["created_at"];
  const deletedAt = row["deleted_at"];
  await client.run(
    `INSERT INTO nutrition_goal_periods
       (id, user_id, effective_from, kcal, protein_g, fat_g, carbs_g,
        water_ml, origin, created_at, updated_at, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO NOTHING`,
    [
      id,
      userId,
      effectiveFrom,
      optionalNumber(row["kcal"]),
      optionalNumber(row["protein_g"]),
      optionalNumber(row["fat_g"]),
      optionalNumber(row["carbs_g"]),
      optionalNumber(row["water_ml"]),
      origin,
      typeof createdAt === "string" ? createdAt : op.client_ts,
      op.client_ts,
      typeof deletedAt === "string" ? deletedAt : null,
    ],
  );
  return "applied";
}
