import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";
import {
  foldCompletionEvents,
  type CompletionEvent,
} from "@sergeant/routine-domain";

import { applyRoutineDualWriteOps } from "../adapter.js";
import { completionEventEnv } from "../adapter.completionEvents.js";
import { COMPLETION_EVENT_INSERT_SQL } from "../adapter.sql.js";
import { createTestSqlite } from "./testSqlite.js";

type Row = {
  id: string;
  habit_id: string;
  date_key: string;
  state: "done" | "undone";
  occurred_at: string;
  tz_offset_min: number | null;
  day_anchor: string;
  source: string;
  device_id: string | null;
};

const USER = "u1";
const op = (state: "done" | "undone") =>
  ({
    kind: "completion-event-append",
    habitId: "h1",
    dateKey: "2026-06-20",
    state,
  }) as const;

describe("журнал відміток: повторні переходи й холодний старт", () => {
  let handle: Awaited<ReturnType<typeof createTestSqlite>>;
  let client: SqliteMigrationClient;
  let tick = 0;

  async function apply(state: "done" | "undone"): Promise<void> {
    tick += 1;
    await applyRoutineDualWriteOps(client, [op(state)], {
      userId: USER,
      clientTs: `2026-06-20T10:00:0${tick}.000+00:00`,
    });
  }

  const rows = () =>
    client.all<Row>(
      `SELECT id, habit_id, date_key, state, occurred_at, tz_offset_min,
              day_anchor, source, device_id
         FROM routine_completion_events ORDER BY rowid`,
      [],
    ) as Promise<Row[]> | Row[];

  beforeEach(async () => {
    tick = 0;
    handle = await createTestSqlite();
    client = handle.client;
    vi.spyOn(completionEventEnv, "deviceId").mockReturnValue("dev-1");
    vi.spyOn(completionEventEnv, "tzOffsetMin").mockReturnValue(180);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    handle.close();
  });

  it("done→undone→done дає 3 рядки, а згортка повертає «виконано»", async () => {
    await apply("done");
    await apply("undone");
    await apply("done");
    const all = await rows();
    expect(all).toHaveLength(3);
    expect(new Set(all.map((r) => r.id)).size).toBe(3);
    const events: CompletionEvent[] = all.map((r) => ({
      id: r.id,
      habitId: r.habit_id,
      dateKey: r.date_key,
      state: r.state,
      occurredAt: r.occurred_at,
      tzOffsetMin: r.tz_offset_min,
      dayAnchor: r.day_anchor as CompletionEvent["dayAnchor"],
      source: r.source as CompletionEvent["source"],
      deviceId: r.device_id,
    }));
    expect(foldCompletionEvents(events)["h1"]).toEqual(["2026-06-20"]);
  });

  it("перша подія пари зберігає старий 4-частинний id", async () => {
    await apply("done");
    expect((await rows())[0]?.id).toBe("h1|2026-06-20|done|dev-1");
  });

  it("повторний холодний старт із тим самим станом не додає рядків", async () => {
    await apply("done");
    await apply("done");
    await apply("done");
    expect(await rows()).toHaveLength(1);
    await apply("undone");
    await apply("undone");
    expect(await rows()).toHaveLength(2);
  });

  it("пари різних пристроїв не впливають одна на одну", async () => {
    await apply("done");
    vi.spyOn(completionEventEnv, "deviceId").mockReturnValue("dev-2");
    await apply("done");
    const all = await rows();
    expect(all.map((r) => r.id)).toEqual([
      "h1|2026-06-20|done|dev-1",
      "h1|2026-06-20|done|dev-2",
    ]);
  });

  it("три паралельні записи done→undone→done лишають 3 рядки з різними id", async () => {
    // Без await між викликами: SELECT-потім-INSERT бачив би однаковий знімок.
    await Promise.all(
      (["done", "undone", "done"] as const).map((state, i) =>
        applyRoutineDualWriteOps(client, [op(state)], {
          userId: USER,
          clientTs: `2026-06-20T10:00:0${i + 1}.000+00:00`,
        }),
      ),
    );
    const all = await rows();
    expect(all.map((r) => r.state)).toEqual(["done", "undone", "done"]);
    expect(all.map((r) => r.id)).toEqual([
      "h1|2026-06-20|done|dev-1",
      "h1|2026-06-20|undone|dev-1|1",
      "h1|2026-06-20|done|dev-1|2",
    ]);
  });

  it("id в outbox збігається з id у SQLite", async () => {
    await apply("done");
    await apply("undone");
    await apply("done");
    // fire-and-forget: дочекатись мікрозадач enqueue.
    await new Promise((r) => setTimeout(r, 20));
    const ids = (await rows()).map((r) => r.id).sort();
    const outbox = (await client.all<{ payload: string }>(
      `SELECT row AS payload FROM sync_op_outbox WHERE table_name = 'routine_completion_events'`,
      [],
    )) as { payload: string }[];
    const outIds = outbox.map((o) => JSON.parse(o.payload).id).sort();
    expect(outIds).toEqual(ids);
  });

  it("запит пари іде по індексу (SEARCH), а не повним проходом", async () => {
    const plan = (await client.all<{ detail: string }>(
      `EXPLAIN QUERY PLAN ${COMPLETION_EVENT_INSERT_SQL}`,
      [
        "p",
        USER,
        "h1",
        "2026-06-20",
        "done",
        "t",
        0,
        "device-local",
        "ui",
        "dev-1",
        "t",
        USER,
        "h1",
        "2026-06-20",
        "dev-1",
        USER,
        "h1",
        "2026-06-20",
        "dev-1",
        "done",
      ],
    )) as { detail: string }[];
    const text = plan.map((r) => r.detail).join("\n");
    expect(text).toContain(
      "routine_completion_events_user_habit_date_idx_lite",
    );
    expect(text).not.toMatch(
      /SCAN (e|e2|routine_completion_events)\b(?! USING)/,
    );
  });
});
