/**
 * Unit tests for the Mono cache mirror (PR #038).
 *
 * Mirrors `sqliteReader.test.ts` (PR #037) — uses `createTestSqlite`
 * for an in-memory `better-sqlite3` engine with the finyk client
 * migrations applied (001 + 002), then exercises the writer + reader
 * helpers end-to-end.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";

import {
  clearMonoMirror,
  deleteMonoTransactionsByIds,
  deleteMonoTransactionsOfAccounts,
  writeMonoTransactions,
  writeMonoAccounts,
  writeMonoAccountSnapshots,
} from "./monoMirror";
import {
  clearFinykMonoMirrorCache,
  dropFinykMonoMirrorCache,
  getCachedFinykMonoMirrorState,
  getCachedFinykMonoMirrorStateWithLastGood,
  refreshFinykMonoMirrorState,
} from "./monoMirrorReader";
import {
  createTestSqlite,
  type TestSqliteHandle,
} from "./sqliteWriter/__tests__/testSqlite";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";

const UID = "user-1";

let handle: TestSqliteHandle;

beforeEach(async () => {
  handle = await createTestSqlite();
  clearFinykMonoMirrorCache();
});
afterEach(() => handle.close());

function tx(overrides: Partial<Transaction>): Transaction {
  return {
    id: "tx-1",
    amount: 100,
    date: "2026-05-01",
    categoryId: "default",
    type: "expense",
    source: "mono",
    time: 1735689600,
    description: "Test",
    mcc: 0,
    accountId: "acc-1",
    manual: false,
    _source: "mono",
    _accountId: "acc-1",
    _manual: false,
    ...overrides,
  };
}

describe("writeMonoTransactions", () => {
  it("inserts new rows and returns the count attempted", async () => {
    const written = await writeMonoTransactions(handle.client, UID, [
      tx({ id: "a", time: 1 }),
      tx({ id: "b", time: 2 }),
    ]);
    expect(written).toBe(2);

    const rows = await handle.client.all(
      `SELECT tx_id, mono_time FROM finyk_mono_transactions
       WHERE user_id = ? ORDER BY tx_id ASC`,
      [UID],
    );
    expect(rows).toEqual([
      { tx_id: "a", mono_time: 1 },
      { tx_id: "b", mono_time: 2 },
    ]);
  });

  it("is a no-op for empty inputs", async () => {
    expect(await writeMonoTransactions(handle.client, UID, [])).toBe(0);
    expect(await writeMonoTransactions(handle.client, "", [tx({})])).toBe(0);
  });

  it("upserts existing rows when mono_time advances (LWW)", async () => {
    await writeMonoTransactions(handle.client, UID, [
      tx({ id: "a", time: 1, description: "old" }),
    ]);
    await writeMonoTransactions(handle.client, UID, [
      tx({ id: "a", time: 5, description: "new" }),
    ]);

    const cache = await refreshFinykMonoMirrorState(handle.client, UID);
    expect(cache.transactions).toHaveLength(1);
    expect(cache.transactions[0]!.description).toBe("new");
  });

  it("ignores stale writes when mono_time regresses (LWW)", async () => {
    await writeMonoTransactions(handle.client, UID, [
      tx({ id: "a", time: 5, description: "new" }),
    ]);
    await writeMonoTransactions(handle.client, UID, [
      tx({ id: "a", time: 1, description: "stale" }),
    ]);

    const cache = await refreshFinykMonoMirrorState(handle.client, UID);
    expect(cache.transactions).toHaveLength(1);
    expect(cache.transactions[0]!.description).toBe("new");
  });

  it("skips rows missing an id", async () => {
    const written = await writeMonoTransactions(handle.client, UID, [
      tx({ id: "" }),
      tx({ id: "ok" }),
    ]);
    expect(written).toBe(1);
  });
});

describe("deleteMonoTransactionsOfAccounts", () => {
  it("прибирає операції лише переданих рахунків", async () => {
    await writeMonoTransactions(handle.client, UID, [
      tx({ id: "uah", accountId: "acc-uah" }),
      tx({ id: "usd", accountId: "acc-usd" }),
    ]);
    await deleteMonoTransactionsOfAccounts(handle.client, UID, ["acc-usd"]);

    const cache = await refreshFinykMonoMirrorState(handle.client, UID);
    expect(cache.transactions.map((t) => t.id)).toEqual(["uah"]);
  });
});

describe("writeMonoAccounts", () => {
  it("upserts accounts and re-runs are idempotent", async () => {
    const accounts = [
      { id: "acc-1", balance: 1000, creditLimit: 0 },
      { id: "acc-2", balance: 500 },
    ];
    expect(await writeMonoAccounts(handle.client, UID, accounts)).toBe(2);
    expect(await writeMonoAccounts(handle.client, UID, accounts)).toBe(2);

    const rows = await handle.client.all(
      `SELECT account_id FROM finyk_mono_accounts
       WHERE user_id = ? ORDER BY account_id ASC`,
      [UID],
    );
    expect(rows).toHaveLength(2);
  });
});

describe("writeMonoAccountSnapshots", () => {
  it("appends rows on first insert and is no-op for the same instant", async () => {
    const at = "2026-05-01T10:00:00.000Z";
    const accounts = [{ id: "acc-1", balance: 1000, creditLimit: 0 }];

    expect(
      await writeMonoAccountSnapshots(handle.client, UID, accounts, at),
    ).toBe(1);
    // Re-run for the same instant — ON CONFLICT DO NOTHING.
    expect(
      await writeMonoAccountSnapshots(handle.client, UID, accounts, at),
    ).toBe(1);

    const rows = await handle.client.all(
      `SELECT COUNT(*) AS n FROM finyk_mono_account_snapshots
       WHERE user_id = ? AND account_id = ?`,
      [UID, "acc-1"],
    );
    expect((rows[0] as { n: number }).n).toBe(1);
  });

  it("appends a new row when snapshot_at differs", async () => {
    const accounts = [{ id: "acc-1", balance: 1000 }];
    await writeMonoAccountSnapshots(
      handle.client,
      UID,
      accounts,
      "2026-05-01T10:00:00.000Z",
    );
    await writeMonoAccountSnapshots(
      handle.client,
      UID,
      accounts,
      "2026-05-02T10:00:00.000Z",
    );

    const rows = await handle.client.all(
      `SELECT COUNT(*) AS n FROM finyk_mono_account_snapshots
       WHERE user_id = ? AND account_id = ?`,
      [UID, "acc-1"],
    );
    expect((rows[0] as { n: number }).n).toBe(2);
  });
});

describe("writeMonoAccountSnapshots retention", () => {
  const count = async () =>
    (
      (await handle.client.all(
        `SELECT COUNT(*) AS n FROM finyk_mono_account_snapshots WHERE user_id = ?`,
        [UID],
      )) as { n: number }[]
    )[0]!.n;

  it("keeps at most one snapshot per account per day (the newest)", async () => {
    const accounts = [{ id: "acc-1", balance: 1 }];
    await writeMonoAccountSnapshots(
      handle.client,
      UID,
      accounts,
      "2026-05-01T08:00:00.000Z",
    );
    await writeMonoAccountSnapshots(
      handle.client,
      UID,
      [{ id: "acc-1", balance: 2 }],
      "2026-05-01T20:00:00.000Z",
    );
    expect(await count()).toBe(1);
    const rows = (await handle.client.all(
      `SELECT balance FROM finyk_mono_account_snapshots WHERE user_id = ?`,
      [UID],
    )) as { balance: number }[];
    expect(rows[0]!.balance).toBe(2);
  });

  it("drops snapshots older than 90 days in the same write", async () => {
    const accounts = [{ id: "acc-1", balance: 1 }];
    await writeMonoAccountSnapshots(
      handle.client,
      UID,
      accounts,
      "2026-01-01T10:00:00.000Z",
    );
    await writeMonoAccountSnapshots(
      handle.client,
      UID,
      accounts,
      "2026-04-01T10:00:00.000Z", // 90 днів = 2026-01-01T10:00 -> стара ще в межі
    );
    expect(await count()).toBe(2);
    await writeMonoAccountSnapshots(
      handle.client,
      UID,
      accounts,
      "2026-05-01T10:00:00.000Z",
    );
    // 2026-01-01 і 2026-04-01 -> cutoff 2026-01-31: лишається 04-01 і 05-01.
    expect(await count()).toBe(2);
  });
});

describe("writeMonoAccountSnapshots retention scope", () => {
  const rowsOf = async (accountId: string) =>
    (
      (await handle.client.all(
        `SELECT snapshot_at FROM finyk_mono_account_snapshots
          WHERE user_id = ? AND account_id = ? ORDER BY snapshot_at`,
        [UID, accountId],
      )) as { snapshot_at: string }[]
    ).map((r) => r.snapshot_at);

  it("never deletes the only (latest) snapshot of an account, even older than 90 days", async () => {
    await writeMonoAccountSnapshots(
      handle.client,
      UID,
      [{ id: "stale", balance: 5 }],
      "2026-01-01T10:00:00.000Z",
    );
    // Рахунок `stale` у пачці відсутній, а власний єдиний знімок збережено.
    await writeMonoAccountSnapshots(
      handle.client,
      UID,
      [{ id: "live", balance: 1 }],
      "2026-08-01T10:00:00.000Z",
    );
    expect(await rowsOf("stale")).toEqual(["2026-01-01T10:00:00.000Z"]);
    expect(await rowsOf("live")).toEqual(["2026-08-01T10:00:00.000Z"]);
  });
});

describe("batched writes", () => {
  it("writes more rows than one statement holds", async () => {
    const many = Array.from({ length: 250 }, (_, i) =>
      tx({ id: `t${i}`, time: i + 1 }),
    );
    expect(await writeMonoTransactions(handle.client, UID, many)).toBe(250);
    const cache = await refreshFinykMonoMirrorState(handle.client, UID);
    expect(cache.transactions).toHaveLength(250);
  });
});

describe("refreshFinykMonoMirrorState hint", () => {
  it("skips the re-read when the cache already holds the written batch", async () => {
    const batch = [tx({ id: "a", time: 1 })];
    await writeMonoTransactions(handle.client, UID, batch);
    const first = await refreshFinykMonoMirrorState(handle.client, UID);
    await writeMonoTransactions(handle.client, UID, batch);
    const second = await refreshFinykMonoMirrorState(handle.client, UID, {
      transactions: batch,
    });
    expect(second).toBe(first);
  });

  it("re-reads when the batch changed something", async () => {
    await writeMonoTransactions(handle.client, UID, [tx({ id: "a", time: 1 })]);
    const first = await refreshFinykMonoMirrorState(handle.client, UID);
    const changed = [tx({ id: "a", time: 2, description: "new" })];
    await writeMonoTransactions(handle.client, UID, changed);
    const second = await refreshFinykMonoMirrorState(handle.client, UID, {
      transactions: changed,
    });
    expect(second).not.toBe(first);
    expect(second.transactions[0]!.description).toBe("new");
  });
});

describe("refreshFinykMonoMirrorState hint guards", () => {
  it("does not skip the re-read for another user over a cached batch of the first one", async () => {
    const batch = [tx({ id: "a", time: 1 })];
    await writeMonoTransactions(handle.client, UID, batch);
    await refreshFinykMonoMirrorState(handle.client, UID);
    // Інший акаунт у тій самій вкладці: у нього цієї операції немає.
    const other = await refreshFinykMonoMirrorState(handle.client, "other", {
      transactions: batch,
    });
    expect(other.transactions).toEqual([]);
  });

  it("does not skip the re-read while another refresh is still in flight", async () => {
    const batch = [tx({ id: "a", time: 1 })];
    await writeMonoTransactions(handle.client, UID, batch);
    await refreshFinykMonoMirrorState(handle.client, UID);
    const before = getCachedFinykMonoMirrorState();
    const inFlight = refreshFinykMonoMirrorState(handle.client, UID);
    const hinted = await refreshFinykMonoMirrorState(handle.client, UID, {
      transactions: batch,
    });
    await inFlight;
    // Підказка збігається з кешем, але перечитування не пропущено: кеш
    // перепублікований (інший об'єкт, а не той самий `before`).
    expect(hinted).not.toBe(before);
  });
});

describe("refreshFinykMonoMirrorState", () => {
  it("returns empty cache for a fresh DB and stamps refreshedAt", async () => {
    const cache = await refreshFinykMonoMirrorState(handle.client, UID);
    expect(cache.transactions).toEqual([]);
    expect(cache.accounts).toEqual([]);
    expect(cache.refreshedAt).not.toBeNull();
  });

  it("returns no rows for a different user (scoping)", async () => {
    await writeMonoTransactions(handle.client, UID, [tx({ id: "a", time: 1 })]);
    const cache = await refreshFinykMonoMirrorState(handle.client, "other");
    expect(cache.transactions).toEqual([]);
  });

  it("orders transactions newest first by mono_time", async () => {
    await writeMonoTransactions(handle.client, UID, [
      tx({ id: "old", time: 1 }),
      tx({ id: "new", time: 100 }),
      tx({ id: "mid", time: 50 }),
    ]);
    const cache = await refreshFinykMonoMirrorState(handle.client, UID);
    expect(cache.transactions.map((t) => t.id)).toEqual(["new", "mid", "old"]);
  });

  it("getCachedFinykMonoMirrorState reflects the last refresh", async () => {
    await writeMonoTransactions(handle.client, UID, [tx({ id: "a", time: 1 })]);
    await refreshFinykMonoMirrorState(handle.client, UID);
    expect(getCachedFinykMonoMirrorState().transactions).toHaveLength(1);
  });

  it("clears cache when called with falsy userId", async () => {
    await writeMonoTransactions(handle.client, UID, [tx({ id: "a", time: 1 })]);
    await refreshFinykMonoMirrorState(handle.client, UID);
    expect(getCachedFinykMonoMirrorState().transactions).toHaveLength(1);
    await refreshFinykMonoMirrorState(handle.client, "");
    expect(getCachedFinykMonoMirrorState().transactions).toEqual([]);
  });
});

describe("getCachedFinykMonoMirrorStateWithLastGood (last-good fallback)", () => {
  it("returns current cache when transactions are non-empty", async () => {
    await writeMonoTransactions(handle.client, UID, [
      tx({ id: "a", time: 1 }),
      tx({ id: "b", time: 2 }),
    ]);
    await refreshFinykMonoMirrorState(handle.client, UID);

    const result = getCachedFinykMonoMirrorStateWithLastGood();
    expect(result.transactions).toHaveLength(2);
    expect(result.transactions.map((t) => t.id).sort()).toEqual(["a", "b"]);
  });

  it("falls back to last-good when current cache is empty after a non-empty refresh", async () => {
    // First populate with real data
    await writeMonoTransactions(handle.client, UID, [
      tx({ id: "good-tx", time: 99 }),
    ]);
    await refreshFinykMonoMirrorState(handle.client, UID);
    expect(getCachedFinykMonoMirrorState().transactions).toHaveLength(1);

    // Now simulate a transitional empty refresh (e.g. user scoped to different userId)
    await refreshFinykMonoMirrorState(handle.client, "other-user");
    expect(getCachedFinykMonoMirrorState().transactions).toHaveLength(0);

    // getCachedFinykMonoMirrorStateWithLastGood should return the previous good snapshot
    const withFallback = getCachedFinykMonoMirrorStateWithLastGood();
    expect(withFallback.transactions).toHaveLength(1);
    expect(withFallback.transactions[0]!.id).toBe("good-tx");
  });

  it("returns empty when no good snapshot has ever been populated", async () => {
    // Fresh cache, no previous data
    const result = getCachedFinykMonoMirrorStateWithLastGood();
    expect(result.transactions).toEqual([]);
  });

  it("clearFinykMonoMirrorCache resets lastGood so fallback returns empty", async () => {
    // Populate a good snapshot
    await writeMonoTransactions(handle.client, UID, [tx({ id: "c", time: 5 })]);
    await refreshFinykMonoMirrorState(handle.client, UID);

    // Clear (test isolation) — both current cache and lastGood should reset
    clearFinykMonoMirrorCache();
    await refreshFinykMonoMirrorState(handle.client, "nobody");

    const result = getCachedFinykMonoMirrorStateWithLastGood();
    expect(result.transactions).toEqual([]);
  });

  it("updates lastGood on each non-empty refresh", async () => {
    await writeMonoTransactions(handle.client, UID, [
      tx({ id: "first", time: 1 }),
    ]);
    await refreshFinykMonoMirrorState(handle.client, UID);

    // Overwrite with a newer transaction
    await writeMonoTransactions(handle.client, UID, [
      tx({ id: "second", time: 2 }),
    ]);
    await refreshFinykMonoMirrorState(handle.client, UID);

    // Empty the live cache without clearing lastGood
    await refreshFinykMonoMirrorState(handle.client, "nobody");

    const result = getCachedFinykMonoMirrorStateWithLastGood();
    // lastGood should reflect the second (most recent) non-empty snapshot
    expect(result.transactions.map((t) => t.id).sort()).toContain("second");
  });
});

describe("clearMonoMirror", () => {
  async function count(table: string, userId: string): Promise<number> {
    const rows = await handle.client.all<{ n: number }>(
      `SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?`,
      [userId],
    );
    return Number(rows[0]?.n ?? 0);
  }

  async function seed(userId: string) {
    await writeMonoTransactions(handle.client, userId, [
      tx({ id: "a", time: 1 }),
      tx({ id: "b", time: 2 }),
    ]);
    await writeMonoAccounts(handle.client, userId, [{ id: "acc-1" }]);
    await writeMonoAccountSnapshots(
      handle.client,
      userId,
      [{ id: "acc-1", balance: 100 }],
      "2026-06-01T10:00:00.000Z",
    );
  }

  it("прибирає операції, рахунки і знімки балансів користувача", async () => {
    await seed(UID);
    expect(await count("finyk_mono_transactions", UID)).toBe(2);

    await clearMonoMirror(handle.client, UID);

    expect(await count("finyk_mono_transactions", UID)).toBe(0);
    expect(await count("finyk_mono_accounts", UID)).toBe(0);
    expect(await count("finyk_mono_account_snapshots", UID)).toBe(0);
  });

  it("не чіпає дані іншого користувача", async () => {
    await seed(UID);
    await seed("user-2");

    await clearMonoMirror(handle.client, UID);

    expect(await count("finyk_mono_transactions", "user-2")).toBe(2);
    expect(await count("finyk_mono_accounts", "user-2")).toBe(1);
    expect(await count("finyk_mono_account_snapshots", "user-2")).toBe(1);
  });

  it("порожній userId і повторний виклик нічого не ламають", async () => {
    await seed(UID);
    await clearMonoMirror(handle.client, "");
    expect(await count("finyk_mono_transactions", UID)).toBe(2);
    await clearMonoMirror(handle.client, UID);
    await clearMonoMirror(handle.client, UID);
    expect(await count("finyk_mono_transactions", UID)).toBe(0);
  });

  it("після очищення refresh віддає порожній кеш, а dropFinykMonoMirrorCache скидає last-good", async () => {
    await seed(UID);
    await refreshFinykMonoMirrorState(handle.client, UID);
    expect(getCachedFinykMonoMirrorState().transactions).toHaveLength(2);

    await clearMonoMirror(handle.client, UID);
    // last-good ще тримає видалені операції, доки кеш не скинуто.
    expect(
      getCachedFinykMonoMirrorStateWithLastGood().transactions,
    ).toHaveLength(2);

    dropFinykMonoMirrorCache();

    expect(getCachedFinykMonoMirrorState().transactions).toEqual([]);
    expect(getCachedFinykMonoMirrorState().accounts).toEqual([]);
    expect(getCachedFinykMonoMirrorStateWithLastGood().transactions).toEqual(
      [],
    );
  });
});

describe("deleteMonoTransactionsByIds (надгробки скасованих холдів)", () => {
  async function ids(userId: string): Promise<string[]> {
    const rows = await handle.client.all<{ tx_id: string }>(
      "SELECT tx_id FROM finyk_mono_transactions WHERE user_id = ? ORDER BY tx_id",
      [userId],
    );
    return rows.map((r) => r.tx_id);
  }

  it("видаляє лише названі операції свого користувача", async () => {
    for (const u of [UID, "user-2"]) {
      await writeMonoTransactions(handle.client, u, [
        tx({ id: "a", time: 1 }),
        tx({ id: "hold", time: 2 }),
        tx({ id: "c", time: 3 }),
      ]);
    }
    const n = await deleteMonoTransactionsByIds(handle.client, UID, ["hold"]);
    expect(n).toBe(1);
    expect(await ids(UID)).toEqual(["a", "c"]);
    expect(await ids("user-2")).toEqual(["a", "c", "hold"]);
  });

  it("порожній список, порожній userId і повтор нічого не ламають", async () => {
    await writeMonoTransactions(handle.client, UID, [tx({ id: "a" })]);
    expect(await deleteMonoTransactionsByIds(handle.client, UID, [])).toBe(0);
    expect(await deleteMonoTransactionsByIds(handle.client, "", ["a"])).toBe(0);
    await deleteMonoTransactionsByIds(handle.client, UID, ["a"]);
    await deleteMonoTransactionsByIds(handle.client, UID, ["a"]);
    expect(await ids(UID)).toEqual([]);
  });

  it("великий пакет ділиться на частини", async () => {
    const many = Array.from({ length: 900 }, (_, i) =>
      tx({ id: `t${i}`, time: i + 1 }),
    );
    await writeMonoTransactions(handle.client, UID, many);
    await deleteMonoTransactionsByIds(
      handle.client,
      UID,
      many.map((t) => t.id),
    );
    expect(await ids(UID)).toEqual([]);
  });

  it("кеш не пропускає перечитування, коли в ньому є видалена операція", async () => {
    await writeMonoTransactions(handle.client, UID, [
      tx({ id: "a", time: 1 }),
      tx({ id: "hold", time: 2 }),
    ]);
    await refreshFinykMonoMirrorState(handle.client, UID);
    expect(getCachedFinykMonoMirrorState().transactions).toHaveLength(2);

    await deleteMonoTransactionsByIds(handle.client, UID, ["hold"]);
    const after = await refreshFinykMonoMirrorState(handle.client, UID, {
      deletedTransactionIds: ["hold"],
    });
    expect(after.transactions.map((t) => t.id)).toEqual(["a"]);

    // Повторний виклик, коли кеш уже без операції: перечитування пропускається.
    const again = await refreshFinykMonoMirrorState(handle.client, UID, {
      deletedTransactionIds: ["hold"],
    });
    expect(again).toBe(after);
  });
});
