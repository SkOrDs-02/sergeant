/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * `createFinykPrefsRebuilder.wrapPushDeps`: ack складає прийняті оп-и
 * `finyk_prefs` у локальну базу, а перерахунок після pull іде лише коли були ack-и.
 */
import type { SyncEnginePushDeps } from "@sergeant/api-client";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";
import { describe, expect, it, vi } from "vitest";

import { createFinykPrefsRebuilder } from "./finykPrefsRebuild.js";

const delta = { v: 2, scalars: { showBalance: false } };

function setup() {
  const kv = new Map<string, string>();
  const client = {
    async all(sql: string, p: unknown[] = []) {
      if (/FROM kv_store/.test(sql)) {
        const v = kv.get(String(p[0]));
        return v === undefined ? [] : [{ value: v }];
      }
      return [];
    },
    async run(sql: string, p: unknown[] = []) {
      if (/INTO kv_store/.test(sql)) kv.set(String(p[0]), String(p[1]));
    },
  } as unknown as SqliteMigrationClient;
  const fpr = createFinykPrefsRebuilder({
    readPartitionUserId: () => "u1",
    resolveClient: async () => client,
  });
  const markSuccess = vi.fn(async () => {});
  const markSuccessBatch = vi.fn(async () => {});
  const deps = fpr.wrapPushDeps({
    drain: async () => [
      {
        id: 1,
        table: "finyk_prefs",
        op: "insert",
        row: { prefs_delta: delta },
      },
      { id: 2, table: "finyk_tx_notes", op: "insert", row: {} },
    ],
    markSuccess,
    markSuccessBatch,
  } as unknown as SyncEnginePushDeps);
  return { kv, fpr, deps, markSuccess, markSuccessBatch };
}

describe("createFinykPrefsRebuilder.wrapPushDeps", () => {
  it("ack пакета складає лише оп-и finyk_prefs у базу і викликає оригінал", async () => {
    const { kv, deps, markSuccessBatch } = setup();
    await deps.drain({ limit: 10, now: new Date() } as never);
    await deps.markSuccessBatch?.([1, 2]);
    expect(markSuccessBatch).toHaveBeenCalledWith([1, 2]);
    const base = JSON.parse(kv.get("finyk_prefs_base:u1") ?? "null");
    expect(base).toMatchObject({ raw: true, seq: 0 });
    expect(base.cols.showBalance).toBe(false);
  });

  it("ack не-prefs опа нічого не пише", async () => {
    const { kv, deps, markSuccess } = setup();
    await deps.drain({ limit: 10, now: new Date() } as never);
    await deps.markSuccess(2);
    expect(markSuccess).toHaveBeenCalledWith(2);
    expect(kv.size).toBe(0);
  });
});
