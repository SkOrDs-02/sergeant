import { describe, expect, it } from "vitest";

import { resolveReaderUserId } from "./readerSessionUserId";
import { SyncTransientError } from "./tickErrorReport";

const session = (data: unknown, error: unknown) => async () =>
  ({ data, error }) as never;

describe("resolveReaderUserId", () => {
  it("повертає id користувача або null, коли сесії немає", async () => {
    expect(
      await resolveReaderUserId(session({ user: { id: "u1" } }, null)),
    ).toBe("u1");
    expect(await resolveReaderUserId(session(null, null))).toBeNull();
    expect(
      await resolveReaderUserId(session(null, { status: 401 })),
    ).toBeNull();
    expect(
      await resolveReaderUserId(session(null, { status: 403 })),
    ).toBeNull();
  });

  it("429 кидає тимчасову паузу, а не помилку", async () => {
    await expect(
      resolveReaderUserId(session(null, { status: 429 })),
    ).rejects.toBeInstanceOf(SyncTransientError);
  });

  it("інший збій несе статус або текст транспорту в заголовку", async () => {
    await expect(
      resolveReaderUserId(session(null, { status: 503 })),
    ).rejects.toMatchObject({
      message: "sync reader: session lookup failed (status 503)",
      status: 503,
    });
    await expect(
      resolveReaderUserId(session(null, { message: "Failed to fetch" })),
    ).rejects.toThrow("sync reader: session lookup failed (Failed to fetch)");
    await expect(resolveReaderUserId(session(null, {}))).rejects.toThrow(
      "sync reader: session lookup failed (no status)",
    );
  });
});
