/**
 * Чи збігається живий локальний рядок із тим, що збираємось записати
 * (FULL-20261126-FIZRUK B7a).
 *
 * AI-DANGER: `workout-upsert` несе знімок ВСЬОГО тренування. Без цієї
 * перевірки кожне збереження ставило новий `updated_at` і слало в outbox
 * upsert КОЖНОГО підходу й вправи, а не лише зміненого. За LWW такий
 * «незмінений» upsert з новішим `clientTs` затирав на сервері чужу зміну
 * того самого підходу з іншого пристрою (втрата даних). Незмінений живий
 * рядок не пишемо і в outbox не віддаємо: `updated_at` лишається старим.
 * Рядок із `deleted_at` не вважається незмінним (воскресіння — це зміна).
 */

import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";

import { isStagedWriteClient } from "../../../../core/syncEngine/stagedWriteClient.js";

export type LiveRows = ReadonlyMap<string, Record<string, unknown>>;

// Перенесена з іншого тренування вправа має інший workout_id і в будь-якому
// разі потребує запису. У покроковому режимі читаємо після кожної зміни.
export async function readLiveItems(
  client: SqliteMigrationClient,
  workoutId: string,
  userId: string,
): Promise<LiveRows | undefined> {
  if (!isStagedWriteClient(client)) return;
  try {
    const rows = await client.all<{ id: string } & Record<string, unknown>>(
      `SELECT id, workout_id, exercise_id, name_uk, primary_group, muscles_primary,
              muscles_secondary, type, duration_sec, distance_m, chosen_variant,
              measure, sort_order, updated_at
         FROM fizruk_workout_items
        WHERE workout_id = ? AND user_id = ? AND deleted_at IS NULL`,
      [workoutId, userId],
    );
    return new Map(rows.map((row) => [row.id, row]));
  } catch {
    // Помилка читання не означає, що всі вправи змінилися.
    return;
  }
}

type Cell = string | number | null;

function norm(v: unknown): Cell {
  if (v === undefined || v === null) return null;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "number" || typeof v === "string") return v;
  return String(v);
}

export async function liveRowUnchanged(
  client: SqliteMigrationClient,
  table: string,
  id: string,
  userId: string,
  expected: Record<string, unknown>,
  /**
   * Реплей журналу: `clientTs` запису. Рядок із `updated_at === ownTs` записав
   * саме цей запис (outbox міг не дописатись), тож НЕ вважається незмінним.
   */
  ownTs?: string,
  liveRows?: LiveRows,
): Promise<boolean> {
  const cols = Object.keys(expected);
  let row = liveRows?.get(id);
  if (!liveRows) {
    try {
      const rows = await client.all<Record<string, unknown>>(
        `SELECT ${cols.join(", ")}, updated_at FROM ${table}
          WHERE id = ? AND user_id = ? AND deleted_at IS NULL`,
        [id, userId],
      );
      row = rows[0];
    } catch {
      return false;
    }
  }
  if (!row) return false;
  if (ownTs !== undefined && row["updated_at"] === ownTs) return false;
  return cols.every((c) => norm(row[c]) === norm(expected[c]));
}
