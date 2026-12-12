import { describe, expect, it, vi } from "vitest";

import { createSchemaLossCapture, isSchemaLossMessage } from "./schemaLossGate";

function setup() {
  const invalidate = vi.fn();
  const sentry = {
    captureException: vi.fn(),
    addSentryBreadcrumb: vi.fn(),
  };
  return {
    invalidate,
    sentry,
    capture: createSchemaLossCapture({ invalidate, sentry }),
  };
}

describe("isSchemaLossMessage", () => {
  it("впізнає зниклу таблицю і власну перевірку підготовки", () => {
    expect(
      isSchemaLossMessage(
        "SQLITE_ERROR: sqlite3 result code 1: no such table: sync_op_outbox",
      ),
    ).toBe(true);
    expect(
      isSchemaLossMessage(
        "sync_op_outbox missing after running ROUTINE_CLIENT_MIGRATIONS — x",
      ),
    ).toBe(true);
    expect(isSchemaLossMessage("Failed to fetch")).toBe(false);
  });
});

describe("createSchemaLossCapture", () => {
  it("звичайну помилку віддає в Sentry з контекстом, кеш не чіпає", () => {
    const { capture, sentry, invalidate } = setup();
    const error = new Error("boom");
    capture(error, { scope: "x" });
    capture(error);
    expect(sentry.captureException).toHaveBeenNthCalledWith(1, error, {
      extra: { scope: "x" },
    });
    expect(sentry.captureException).toHaveBeenNthCalledWith(
      2,
      error,
      undefined,
    );
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("втрату схеми звітує раз на текст, повтори крихтою, кеш скидає щоразу", () => {
    const { capture, sentry, invalidate } = setup();
    const cursor = new Error("no such table: sync_op_cursor");
    const outbox = new Error("no such table: sync_op_outbox");
    capture(cursor);
    capture(cursor);
    capture(outbox);
    capture(cursor);
    expect(sentry.captureException.mock.calls.map(([e]) => e)).toEqual([
      cursor,
      outbox,
    ]);
    expect(sentry.addSentryBreadcrumb).toHaveBeenCalledTimes(2);
    expect(invalidate).toHaveBeenCalledTimes(4);
  });
});
