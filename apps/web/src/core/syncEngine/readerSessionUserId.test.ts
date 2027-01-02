import { describe, expect, it, vi } from "vitest";

import { resolveReaderUserId } from "./readerSessionUserId";
import { SyncTransientError } from "./tickErrorReport";

const session = (data: unknown, error: unknown) => async () =>
  ({ data, error }) as never;
const noWait = async () => {};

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
      resolveReaderUserId(session(null, { status: 500 })),
    ).rejects.toThrow("sync reader: session lookup failed (status 500)");
    await expect(
      resolveReaderUserId(session(null, { message: "Failed to fetch" })),
    ).rejects.toThrow("sync reader: session lookup failed (Failed to fetch)");
    await expect(resolveReaderUserId(session(null, {}))).rejects.toThrow(
      "sync reader: session lookup failed (no status)",
    );
  });

  it.each([502, 503, 504])(
    "SERGEANT-WEB-20: %i від проксі під час деплою повторюється один раз",
    async (status) => {
      const getSession = vi
        .fn()
        .mockResolvedValueOnce({ data: null, error: { status } })
        .mockResolvedValueOnce({ data: { user: { id: "u1" } }, error: null });
      const wait = vi.fn(noWait);

      expect(await resolveReaderUserId(getSession, wait)).toBe("u1");
      expect(getSession).toHaveBeenCalledTimes(2);
      expect(wait).toHaveBeenCalledTimes(1);
    },
  );

  it("два 504 поспіль лишаються помилкою, яку видно в Sentry", async () => {
    const getSession = vi
      .fn()
      .mockResolvedValue({ data: null, error: { status: 504 } });

    const failure = resolveReaderUserId(getSession, noWait);
    await expect(failure).rejects.toThrow(
      "sync reader: session lookup failed (status 504)",
    );
    await expect(failure).rejects.not.toBeInstanceOf(SyncTransientError);
    expect(getSession).toHaveBeenCalledTimes(2);
  });

  it("500 і обрив мережі не повторюються", async () => {
    for (const error of [{ status: 500 }, { message: "Failed to fetch" }]) {
      const getSession = vi.fn().mockResolvedValue({ data: null, error });
      await expect(resolveReaderUserId(getSession, noWait)).rejects.toThrow();
      expect(getSession).toHaveBeenCalledTimes(1);
    }
  });
});
