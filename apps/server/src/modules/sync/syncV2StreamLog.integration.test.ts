// Status: Active. Журнал SSE читається незалежно від процесу запису.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  bootIntegrationHarness,
  shutdownIntegrationHarness,
  seedIntegrationUser,
  getIntegrationPool,
} from "../../test/createIntegrationApp.js";
import type { StreamRow } from "./syncV2StreamLog.js";

let follow: typeof import("./syncV2StreamLog.js").followStreamLog;
beforeAll(async () => {
  const { pool } = await bootIntegrationHarness({ app: false });
  for (const user of ["reader-a", "reader-b"])
    await seedIntegrationUser(pool, user);
  follow = (await import("./syncV2StreamLog.js")).followStreamLog;
}, 120000);
afterAll(async () => {
  await shutdownIntegrationHarness();
});

async function insert(
  user: string,
  key: string,
  device: string | null,
  size = 10,
  table = "fizruk_body",
) {
  const { rows } = await getIntegrationPool().query<{ id: string }>(
    `INSERT INTO sync_op_log(user_id,idempotency_key,table_name,op,row,client_ts,status,origin_device_id)
 VALUES ($1,$2,$3,'insert',jsonb_build_object('test',$2::text,'payload',repeat('x',$4::int)),now(),'applied',$5)
 RETURNING id`,
    [user, key, table, size, device],
  );
  return Number(rows[0]!.id);
}
describe("SSE між процесами", () => {
  it("читає журнал після збою, розділяє адресатів, фільтрує автора і відновлюється за курсором", async () => {
    const a: number[] = [],
      b: number[] = [],
      same: number[] = [];
    let fail = true;
    const stopA = follow({
      expired: vi.fn(),
      userId: "reader-a",
      device: "phone",
      since: 0,
      send(row) {
        if (fail) {
          fail = false;
          throw new Error("transient");
        }
        a.push(Number(row.id));
      },
    });
    const stopB = follow({
      expired: vi.fn(),
      userId: "reader-b",
      device: null,
      since: 0,
      send: (row) => b.push(Number(row.id)),
    });
    const stopSame = follow({
      expired: vi.fn(),
      userId: "reader-a",
      device: "tablet",
      since: 0,
      send: (row) => same.push(Number(row.id)),
    });
    let reconnect: (() => void) | undefined;
    try {
      const own = await insert("reader-a", "phone-write", "phone");
      const foreign = await insert("reader-b", "other", null);
      const big = await insert("reader-a", "large", "tablet", 200000);
      const prefs = await insert(
        "reader-a",
        "merged",
        "phone",
        10,
        "finyk_prefs",
      );
      await vi.waitFor(
        () => {
          expect(a).toEqual([big, prefs]);
          expect(b).toEqual([foreign]);
          expect(same).toEqual([own, prefs]);
        },
        { timeout: 8000 },
      );
      stopA();
      const next = await insert("reader-a", "after", null);
      const replay: StreamRow[] = [];
      reconnect = follow({
        expired: vi.fn(),
        userId: "reader-a",
        device: "phone",
        since: prefs,
        send: (row) => replay.push(row),
      });
      await vi.waitFor(
        () => expect(replay.map((r) => Number(r.id))).toEqual([next]),
        { timeout: 5000 },
      );
      expect(a).toEqual([big, prefs]);
      expect(b).toEqual([foreign]);
    } finally {
      stopA();
      stopB();
      stopSame();
      reconnect?.();
    }
  }, 20000);
});

it("закриває застарілий потік і читає після відновлення зі знімка", async () => {
  const userId = "reader-floor";
  await seedIntegrationUser(getIntegrationPool(), userId);
  const floor = await insert(userId, "old", null);
  await getIntegrationPool().query(
    "INSERT INTO sync_op_log_floor(user_id,floor_id) VALUES ($1,$2)",
    [userId, floor],
  );
  const expired = vi.fn(),
    send = vi.fn();
  const stop = follow({ userId, since: 0, device: null, expired, send });
  try {
    await vi.waitFor(() => expect(expired).toHaveBeenCalled(), {
      timeout: 5000,
    });
    expect(send).not.toHaveBeenCalled();
  } finally {
    stop();
  }
  const next = await insert(userId, "after-snapshot", null);
  const close = follow({ userId, since: floor, device: null, expired, send });
  try {
    await vi.waitFor(
      () => expect(Number(send.mock.calls[0]?.[0]?.id)).toBe(next),
      { timeout: 5000 },
    );
  } finally {
    close();
  }
}, 15000);
