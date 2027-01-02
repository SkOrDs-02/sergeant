/** Status: Active. Контракт розміру серіалізованих рядків синхронізації. */
import { expect, it } from "vitest";
import { SYNC_V2_MAX_ROW_BYTES, SyncV2PushSchema } from "./api";

function parseWithRow(row: Record<string, unknown>) {
  return SyncV2PushSchema.safeParse({
    ops: [
      {
        table: "routine_habits",
        op: "update",
        row,
        client_ts: "2026-12-26T10:00:00Z",
        idempotency_key: "fixture-key",
      },
    ],
  });
}

it.each(["a", "ї", "🪴"])(
  "застосовує точну межу UTF-8 для рядка з %s",
  (sample) => {
    const encoder = new TextEncoder();
    const label = sample.repeat(100);
    const baseBytes = encoder.encode(JSON.stringify({ label })).length;
    const row = {
      label: label + "a".repeat(SYNC_V2_MAX_ROW_BYTES - baseBytes),
    };
    expect(parseWithRow(row).success).toBe(true);
    expect(parseWithRow({ label: row.label + "a" })).toMatchObject({
      success: false,
      error: {
        issues: [{ path: ["ops", 0, "row"], message: "row_too_large" }],
      },
    });
  },
);

it("відхиляє значення, якого немає у JSON", () => {
  expect(parseWithRow({ count: 1n }).success).toBe(false);
});
