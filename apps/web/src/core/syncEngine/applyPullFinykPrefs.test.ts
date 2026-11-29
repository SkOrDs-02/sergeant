/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * `applyPullFinykPrefs`: довговічний знімок + pending, засвідчення власним
 * рядком (В1), перерахунок після reject (В2), старий сервер без маркера (В4).
 */
import type { SyncV2PullOp } from "@sergeant/api-client";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";
import { describe, expect, it } from "vitest";

import {
  applyFinykPrefsDeltaPull,
  rebuildFinykPrefsView,
} from "./applyPullFinykPrefs.js";

const USER = "u1";

interface OutboxRow {
  key: string;
  row: Record<string, unknown>;
  status: "pending" | "rejected";
}

/** Пам'ять «диска» пристрою: переживає «перезавантаження» (новий екземпляр клієнта). */
class Disk {
  kv = new Map<string, string>();
  outbox: OutboxRow[] = [];
  prefs: Record<string, unknown> | null = null;
  updatedAt = 0;
  client(): SqliteMigrationClient {
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- замикання фейкового клієнта
    const d = this;
    return {
      async all(sql: string, p: unknown[] = []) {
        if (/FROM sync_op_outbox/.test(sql))
          return d.outbox
            .filter((o) => o.status === "pending")
            .map((o) => ({
              idempotency_key: o.key,
              row: JSON.stringify(o.row),
            }));
        if (/FROM kv_store/.test(sql)) {
          const v = d.kv.get(String(p[0]));
          return v === undefined ? [] : [{ value: v }];
        }
        if (/julianday\(\?\) >= julianday\(updated_at\)/.test(sql))
          return d.prefs === null
            ? []
            : [{ newer: Date.parse(String(p[0])) >= d.updatedAt ? 1 : 0 }];
        throw new Error(`unexpected all: ${sql}`);
      },
      async run(sql: string, p: unknown[] = []) {
        if (/CREATE TABLE IF NOT EXISTS kv_store/.test(sql)) return;
        if (/INTO kv_store/.test(sql)) {
          d.kv.set(String(p[0]), String(p[1]));
          return;
        }
        if (/DELETE FROM sync_op_outbox/.test(sql)) {
          d.outbox = d.outbox.filter((o) => o.key !== p[0]);
          return;
        }
        if (/INTO finyk_prefs/.test(sql)) {
          d.prefs = {
            monthly_plan_json: p[1],
            show_balance: p[2],
            excluded: p[3],
            dismissed: p[4],
            prefs_json: p[5],
          };
          d.updatedAt = Math.max(d.updatedAt, Date.parse(String(p[6])));
          return;
        }
        throw new Error(`unexpected run: ${sql}`);
      },
    } as unknown as SqliteMigrationClient;
  }
  get showBalance(): boolean {
    return this.prefs?.["show_balance"] === 1;
  }
}

const snapshotRow = (
  key: string,
  showBalance: boolean,
  over: Record<string, unknown> = {},
) => ({
  user_id: USER,
  monthly_plan_json: "{}",
  show_balance: showBalance ? 1 : 0,
  excluded_stat_tx_ids_json: "[]",
  dismissed_recurring_json: "[]",
  prefs_json: JSON.stringify({ merchantRules: [] }),
  prefs_merged: key,
  ...over,
});

const pullOp = (
  id: number,
  row: Record<string, unknown>,
  ts = "2026-11-29T10:00:00.000Z",
): SyncV2PullOp => ({
  id,
  table: "finyk_prefs",
  op: "insert",
  row,
  client_ts: ts,
  server_ts: ts,
  origin_device_id: "me",
});

const balOp = (key: string, showBalance: boolean): OutboxRow => ({
  key,
  status: "pending",
  row: { prefs_delta: { v: 2, scalars: { showBalance } } },
});

describe("applyFinykPrefsDeltaPull: довговічний знімок + pending", () => {
  it("В1: власний рядок прибирає оп з черги, перезавантаження не накладає його вдруге", async () => {
    const disk = new Disk();
    disk.outbox = [balOp("k0", false), balOp("k1", true)];
    // k0 прийнято, ack у дорозі; pull віддає власний рядок k0.
    await applyFinykPrefsDeltaPull(
      disk.client(),
      pullOp(1, snapshotRow("k0", false)),
      USER,
    );
    expect(disk.outbox.map((o) => o.key)).toEqual(["k1"]);
    expect(disk.showBalance).toBe(true); // знімок(false) + pending k1(true)
    // «Перезавантаження»: новий клієнт над тим самим диском, ack k0 загублено.
    // Повторний push [k0, k1] -> k0 duplicate, k1 applied; pull рядка k1.
    await applyFinykPrefsDeltaPull(
      disk.client(),
      pullOp(2, snapshotRow("k1", true)),
      USER,
    );
    expect(disk.outbox).toEqual([]);
    expect(disk.showBalance).toBe(true);
  });

  it("повторна доставка старішого запису не відкочує знімок, але засвідчує оп", async () => {
    const disk = new Disk();
    await applyFinykPrefsDeltaPull(
      disk.client(),
      pullOp(5, snapshotRow("kB", true)),
      USER,
    );
    disk.outbox = [balOp("kA", false)];
    const res = await applyFinykPrefsDeltaPull(
      disk.client(),
      pullOp(3, snapshotRow("kA", false)),
      USER,
    );
    expect(res).toBe("skipped");
    expect(disk.outbox).toEqual([]);
    expect(disk.showBalance).toBe(true);
  });

  it("В2: відхилений оп виходить із pending, стан перераховується від знімка", async () => {
    const disk = new Disk();
    await applyFinykPrefsDeltaPull(
      disk.client(),
      pullOp(1, snapshotRow("kS", true)),
      USER,
    );
    disk.outbox = [balOp("kR", false)];
    // Оп уже накладено локально й відправлено...
    disk.prefs = { ...disk.prefs, show_balance: 0 };
    // ...але сервер його відхилив.
    disk.outbox[0]!.status = "rejected";
    expect(await rebuildFinykPrefsView(disk.client(), USER)).toBe(true);
    expect(disk.showBalance).toBe(true);
  });

  it("перерахунок без знімка нічого не робить", async () => {
    const disk = new Disk();
    expect(await rebuildFinykPrefsView(disk.client(), USER)).toBe(false);
  });

  it("чужий user_id відхиляється", async () => {
    const disk = new Disk();
    const res = await applyFinykPrefsDeltaPull(
      disk.client(),
      pullOp(1, snapshotRow("k", true, { user_id: "other" })),
      USER,
    );
    expect(res).toBe("rejected");
  });
});

describe("applyFinykPrefsDeltaPull: старий сервер (рядок без маркера)", () => {
  const raw = (showBalance: boolean) => {
    const r = snapshotRow("x", showBalance) as Record<string, unknown>;
    delete r["prefs_merged"];
    return r;
  };

  it("В4: сирий рядок старішого id не відкочує знімок", async () => {
    const disk = new Disk();
    await applyFinykPrefsDeltaPull(
      disk.client(),
      pullOp(9, snapshotRow("k9", true)),
      USER,
    );
    const res = await applyFinykPrefsDeltaPull(
      disk.client(),
      pullOp(4, raw(false)),
      USER,
    );
    expect(res).toBe("skipped");
    expect(disk.showBalance).toBe(true);
  });

  it("сирий рядок новіший за локальний застосовується як знімок; старіший пропускається", async () => {
    const disk = new Disk();
    await applyFinykPrefsDeltaPull(
      disk.client(),
      pullOp(1, snapshotRow("k1", true), "2026-11-29T10:00:00.000Z"),
      USER,
    );
    // Старіший за локальний рядок (власний оп, який старий сервер не повернув).
    expect(
      await applyFinykPrefsDeltaPull(
        disk.client(),
        pullOp(2, raw(false), "2026-11-29T09:00:00.000Z"),
        USER,
      ),
    ).toBe("skipped");
    expect(disk.showBalance).toBe(true);
    // Новіший: застосовується.
    await applyFinykPrefsDeltaPull(
      disk.client(),
      pullOp(3, raw(false), "2026-11-29T11:00:00.000Z"),
      USER,
    );
    expect(disk.showBalance).toBe(false);
  });

  it("перерахунок після сирого знімка заборонений (не відкочує прийняті оп-и)", async () => {
    const disk = new Disk();
    await applyFinykPrefsDeltaPull(
      disk.client(),
      pullOp(1, raw(true), "2026-11-29T10:00:00.000Z"),
      USER,
    );
    expect(await rebuildFinykPrefsView(disk.client(), USER)).toBe(false);
  });
});
