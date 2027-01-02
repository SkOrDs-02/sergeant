// @vitest-environment jsdom
/** Status: Active. Pull підтвердженого імпорту та скасування до кешу Фініка. */
import { expect, it } from "vitest";
import type { SyncV2PullOp } from "@sergeant/api-client";

import {
  clearFinykSqliteCache,
  getCachedFinykSqliteState,
} from "../../modules/finyk/lib/sqliteReader";
import { createTestSqlite } from "../../modules/finyk/lib/sqliteWriter/__tests__/testSqlite";
import { applyPullOp } from "./applyPullOp";
import { refreshCachesAfterPull } from "./refreshCachesAfterPull";

const USER = "finyk-import-pull-user";
const TABLE = "finyk_manual_expenses";
const INSERTED_AT = "2026-12-28T08:00:00.000Z";
const UNDONE_AT = "2026-12-28T08:01:00.000Z";

function imported(id: number, expenseId: string, amount: number): SyncV2PullOp {
  return {
    id,
    table: TABLE,
    op: "insert",
    row: {
      id: expenseId,
      user_id: USER,
      data_json: {
        id: expenseId,
        date: "2026-12-28",
        amount,
        description: "Виписка",
        category: "other",
        kind: "expense",
      },
      created_at: INSERTED_AT,
      updated_at: INSERTED_AT,
      deleted_at: null,
    },
    client_ts: INSERTED_AT,
    server_ts: INSERTED_AT,
    origin_device_id: null,
  };
}

it("оновлює видимі операції зі справжньої SQLite після імпорту й скасування, не повертаючи стару операцію", async () => {
  const { client, close } = await createTestSqlite();
  clearFinykSqliteCache();
  const observed: Array<Array<[string, number]>> = [];
  const observe = (event: Event) => {
    if ((event as CustomEvent<{ module: string }>).detail.module !== "finyk")
      return;
    observed.push(
      getCachedFinykSqliteState()
        .manualExpenses.map(({ id, amount }): [string, number] => [id, amount])
        .sort(([a], [b]) => a.localeCompare(b)),
    );
  };
  globalThis.addEventListener("sergeant:sqlite-cache-refresh", observe);
  try {
    const replaced = imported(1, "imp1:a", 245);
    const other = imported(2, "imp1:b", 110);
    const affected = new Set([TABLE]);
    expect(await applyPullOp(client, replaced, USER, "device-local")).toBe(
      "applied",
    );
    expect(await applyPullOp(client, other, USER, "device-local")).toBe(
      "applied",
    );
    await refreshCachesAfterPull(client, USER, affected);

    expect(
      await applyPullOp(
        client,
        {
          id: 3,
          table: TABLE,
          op: "delete",
          row: { id: "imp1:a", user_id: USER, deleted_at: UNDONE_AT },
          client_ts: UNDONE_AT,
          server_ts: UNDONE_AT,
          origin_device_id: null,
        },
        USER,
        "device-local",
      ),
    ).toBe("applied");
    await refreshCachesAfterPull(client, USER, affected);

    expect(await applyPullOp(client, replaced, USER, "device-local")).toBe(
      "skipped",
    );
    await refreshCachesAfterPull(client, USER, new Set());

    expect(observed).toEqual([
      [
        ["imp1:a", 245],
        ["imp1:b", 110],
      ],
      [["imp1:b", 110]],
    ]);
  } finally {
    globalThis.removeEventListener("sergeant:sqlite-cache-refresh", observe);
    clearFinykSqliteCache();
    close();
  }
});
