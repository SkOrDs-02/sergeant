// Status: Active.
import Database from "better-sqlite3";
import { migrateFinyk, type SqliteMigrationClient } from "../../clientMigrate";
import { applyFinykDualWriteOps } from "../adapter";
import {
  diffFinykDualWriteOps,
  EMPTY_FINYK_STATE,
  type FinykDualWriteState,
} from "../diff";

jest.mock("@/core/syncEngine/enqueueOutboxUpsert", () => ({
  enqueueOutboxUpsert: jest.fn().mockResolvedValue(undefined),
}));

it("зберігає найновішу версію ручної витрати й ігнорує запізніле видалення", async () => {
  const db = new Database(":memory:");
  try {
    const client: SqliteMigrationClient = {
      exec: (sql) => {
        db.exec(sql);
      },
      run: (sql, params = []) => {
        db.prepare(sql).run(...params);
      },
      all: <R extends Record<string, unknown>>(
        sql: string,
        params: readonly unknown[] = [],
      ) => db.prepare(sql).all(...params) as R[],
    };
    await migrateFinyk(client);
    const blank = EMPTY_FINYK_STATE;
    const expense = { id: "manual-expense", dataJson: '{"amount":225}' };
    const update = { ...expense, dataJson: '{"amount":250}' };
    const first = { ...blank, manualExpenses: [expense] };
    const latest = { ...blank, manualExpenses: [update] };
    const fixed = "2026-12-15";
    async function apply(
      prev: FinykDualWriteState,
      next: FinykDualWriteState,
      hour: string,
    ) {
      const result = await applyFinykDualWriteOps(
        client,
        diffFinykDualWriteOps(prev, next),
        {
          userId: "test-user",
          clientTs: `${fixed}T${hour}:00:00.000Z`,
        },
      );
      expect(result.applied).toBe(1);
    }
    const read = db.prepare(
      "SELECT data_json, updated_at, deleted_at FROM finyk_manual_expenses WHERE user_id = ? AND id = ?",
    );
    const row = () => read.get("test-user", expense.id);

    await apply(blank, first, "10");
    await apply(first, latest, "12");
    await apply(first, blank, "11");
    expect(row()).toEqual({
      data_json: update.dataJson,
      updated_at: `${fixed}T12:00:00.000Z`,
      deleted_at: null,
    });

    await apply(latest, blank, "13");
    await apply(blank, first, "10");
    expect(row()).toEqual({
      data_json: update.dataJson,
      updated_at: `${fixed}T13:00:00.000Z`,
      deleted_at: `${fixed}T13:00:00.000Z`,
    });

    await apply(blank, latest, "14");
    expect(row()).toEqual({
      data_json: update.dataJson,
      updated_at: `${fixed}T14:00:00.000Z`,
      deleted_at: null,
    });
  } finally {
    db.close();
  }
});
