// Status: Active.
import { getTableConfig, PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { user } from "../pg/auth.js";
import { syncOpLog, syncOpLogFloor } from "../pg/syncOpLog.js";

describe("Postgres: журнал синхронізації (міграції 027, 147, 166)", () => {
  const log = getTableConfig(syncOpLog);
  const floor = getTableConfig(syncOpLogFloor);

  it("обмежує дедуплікацію операцій межами облікового запису", () => {
    const key = log.indexes.find(
      (entry) => entry.config.name === "sync_op_log_user_idem_key",
    );
    expect(key?.config.unique).toBe(true);
    expect(
      key?.config.columns.map((column) =>
        "name" in column ? column.name : null,
      ),
    ).toEqual(["user_id", "idempotency_key"]);
  });

  it("підтримує старі рядки без tx_id і фіксує xid8 для нових", () => {
    expect(syncOpLog.txId.getSQLType()).toBe("xid8");
    expect(syncOpLog.txId.notNull).toBe(false);
    expect(syncOpLog.txId.hasDefault).toBe(true);
    const value = syncOpLog.txId.default;
    expect(
      typeof value === "object" && new PgDialect().sqlToQuery(value).sql,
    ).toBe("pg_current_xact_id()");
    expect(syncOpLogFloor.floorId.default).toBe(0);
  });

  it.each([log, floor])(
    "видаляє рядки $name разом з обліковим записом",
    (config) => {
      expect(config.foreignKeys).toHaveLength(1);
      const relation = config.foreignKeys[0]!;
      expect(relation.onDelete).toBe("cascade");
      expect(relation.reference().foreignTable).toBe(user);
      expect(relation.reference().columns.map((c) => c.name)).toEqual([
        "user_id",
      ]);
      expect(relation.reference().foreignColumns.map((c) => c.name)).toEqual([
        "id",
      ]);
    },
  );
});
