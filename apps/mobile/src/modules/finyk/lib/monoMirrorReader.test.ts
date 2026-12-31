/** @status Active */
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";

import {
  clearFinykMonoMirrorCache,
  getCachedFinykMonoMirrorState,
  refreshFinykMonoMirrorState,
} from "./monoMirrorReader";

type Row = { data_json: string; mono_time?: number };

function makeClient(
  transactions: Row[] | Promise<Row[]> = [],
  accounts: Row[] | Promise<Row[]> = [],
) {
  const all = jest.fn(async (sql: string) => {
    if (sql.includes("FROM finyk_mono_transactions")) return transactions;
    if (sql.includes("FROM finyk_mono_accounts")) return accounts;
    throw new Error(`Unexpected SQL: ${sql}`);
  });
  return { all, client: { all } as unknown as SqliteMigrationClient };
}

function pendingTransactions() {
  let resolve!: (rows: Row[]) => void;
  const rows = new Promise<Row[]>((finish) => {
    resolve = finish;
  });
  return { rows, resolve };
}

beforeEach(clearFinykMonoMirrorCache);

it("loads both tables for the requested account and skips invalid payloads", async () => {
  const latest = { id: "recent", amount: -12_345 };
  const older = { id: "older", amount: 2_000 };
  const account = { id: "card", balance: 80_000 };
  const { all, client } = makeClient(
    [
      { data_json: JSON.stringify(latest), mono_time: 2 },
      { data_json: "{", mono_time: 2 },
      { data_json: JSON.stringify(older), mono_time: 1 },
      { data_json: '{"id":1}', mono_time: 0 },
      { data_json: "null", mono_time: 0 },
    ],
    [
      { data_json: JSON.stringify(account) },
      { data_json: "{" },
      { data_json: "{}" },
      { data_json: "null" },
    ],
  );

  const state = await refreshFinykMonoMirrorState(client, "account-a");

  expect(all).toHaveBeenCalledTimes(2);
  expect(all).toHaveBeenCalledWith(
    expect.stringContaining("WHERE user_id = ? ORDER BY mono_time DESC"),
    ["account-a"],
  );
  expect(all).toHaveBeenCalledWith(
    expect.stringContaining("WHERE user_id = ? ORDER BY account_id ASC"),
    ["account-a"],
  );
  expect(state).toEqual({
    transactions: [latest, older],
    accounts: [account],
    refreshedAt: expect.any(String),
  });
  expect(getCachedFinykMonoMirrorState()).toBe(state);
});

it("keeps the last complete snapshot when one query fails", async () => {
  const warm = await refreshFinykMonoMirrorState(
    makeClient([{ data_json: '{"id":"saved"}' }]).client,
    "account-a",
  );
  const error = new Error("Database unavailable");
  const { client } = makeClient(
    [{ data_json: '{"id":"new"}' }],
    Promise.reject(error),
  );

  await expect(refreshFinykMonoMirrorState(client, "account-a")).rejects.toBe(
    error,
  );
  expect(getCachedFinykMonoMirrorState()).toBe(warm);
});

it("keeps the latest refresh when an earlier read finishes last", async () => {
  const pending = pendingTransactions();
  const earlier = refreshFinykMonoMirrorState(
    makeClient(pending.rows, [{ data_json: '{"id":"old-card"}' }]).client,
    "account-a",
  );
  const current = await refreshFinykMonoMirrorState(
    makeClient(
      [{ data_json: '{"id":"latest"}' }],
      [{ data_json: '{"id":"new-card"}' }],
    ).client,
    "account-a",
  );

  pending.resolve([{ data_json: '{"id":"old"}' }]);
  await earlier;

  expect(getCachedFinykMonoMirrorState()).toBe(current);
});

it("leaves the cache empty when a pending refresh finishes after a reset", async () => {
  const pending = pendingTransactions();
  const earlier = refreshFinykMonoMirrorState(
    makeClient(pending.rows).client,
    "account-a",
  );
  const { all, client } = makeClient();
  const cleared = await refreshFinykMonoMirrorState(client, "");

  pending.resolve([{ data_json: '{"id":"old"}' }]);
  await earlier;

  expect(all).not.toHaveBeenCalled();
  expect(getCachedFinykMonoMirrorState()).toBe(cleared);
  expect(cleared).toEqual({
    transactions: [],
    accounts: [],
    refreshedAt: null,
  });
});

it("publishes a successful empty snapshot as a warm cache", async () => {
  const state = await refreshFinykMonoMirrorState(
    makeClient().client,
    "account-a",
  );
  expect(state).toEqual({
    transactions: [],
    accounts: [],
    refreshedAt: expect.any(String),
  });
});
