import { describe, it, expect, beforeEach, vi } from "vitest";
import type { Mock } from "vitest";

vi.mock("../../db.js", () => ({
  query: vi.fn(),
}));

vi.mock("../../obs/logger.js", () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

const { mockEnv } = vi.hoisted(() => ({
  mockEnv: {
    MONO_TOKEN_ENC_KEY:
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    MONO_TOKEN_ENC_KEYS: undefined as string | undefined,
    MONO_TOKEN_ENC_KEY_CURRENT_VERSION: undefined as string | undefined,
  },
}));

vi.mock("../../env/env.js", () => ({
  env: new Proxy(
    {},
    {
      get(_target, prop) {
        return (mockEnv as Record<string | symbol, unknown>)[prop];
      },
    },
  ),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { query as _query } from "../../db.js";
import {
  upsertJars,
  refreshJarsFromMono,
  __resetJarsRefreshThrottle,
} from "./jars.js";
import { encryptToken } from "./crypto.js";

const dbQuery = _query as unknown as Mock;

beforeEach(() => {
  vi.clearAllMocks();
  __resetJarsRefreshThrottle();
  mockEnv.MONO_TOKEN_ENC_KEY =
    "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
});

describe("upsertJars", () => {
  it("upserts every jar with defaults for optional fields", async () => {
    dbQuery.mockResolvedValue({ rows: [], rowCount: 1 });

    await upsertJars("user_1", [
      { id: "jar_1", title: "На відпустку", currencyCode: 980, balance: 5000 },
    ]);

    // 1 upsert + 1 реконсиляція заглушок-привидів (міграція 119).
    expect(dbQuery).toHaveBeenCalledTimes(2);
    const [sql, params] = dbQuery.mock.calls[0]!;
    expect(String(sql)).toContain("INSERT INTO mono_jar");
    expect(String(sql)).toContain(
      "ON CONFLICT (user_id, mono_jar_id) DO UPDATE",
    );
    expect(params).toEqual([
      "user_1",
      "jar_1",
      null, // sendId defaults to null
      "На відпустку",
      null, // description defaults to null
      980,
      5000,
      null, // goal defaults to null
    ]);
  });

  it("is a no-op for an empty NON-authoritative jars array", async () => {
    // Неавторитетний порожній список («невідомо, що в Mono») — жодного
    // запиту: ні upsert-у, ні DELETE, ні реконсиляції.
    await upsertJars("user_1", []);
    await upsertJars("user_1", [], { authoritative: false });
    expect(dbQuery).not.toHaveBeenCalled();
  });

  it("authoritative list: deletes jars missing from the response", async () => {
    dbQuery.mockResolvedValue({ rows: [], rowCount: 1 });
    await upsertJars(
      "user_1",
      [{ id: "jar_1", currencyCode: 980, balance: 100 }],
      { authoritative: true },
    );
    const del = dbQuery.mock.calls.find((c) =>
      String(c[0]).includes("DELETE FROM mono_jar"),
    );
    expect(del).toBeDefined();
    expect(String(del![0])).toContain("user_id = $1");
    expect(String(del![0])).toContain("NOT (mono_jar_id = ANY($2::text[]))");
    expect(del![1]).toEqual(["user_1", ["jar_1"]]);
    // DELETE іде після upsert-у і перед реконсиляцією привидів.
    const order = dbQuery.mock.calls.map((c) => String(c[0]));
    expect(order.findIndex((q) => q.includes("INSERT INTO mono_jar"))).toBe(0);
    expect(order.findIndex((q) => q.includes("DELETE FROM mono_jar"))).toBe(1);
    expect(order.findIndex((q) => q.includes("UPDATE mono_account"))).toBe(2);
  });

  it("authoritative EMPTY list: deletes every jar of the user", async () => {
    dbQuery.mockResolvedValue({ rows: [], rowCount: 2 });
    await upsertJars("user_1", [], { authoritative: true });
    expect(dbQuery).toHaveBeenCalledTimes(1);
    const [sql, params] = dbQuery.mock.calls[0]!;
    expect(String(sql)).toContain("DELETE FROM mono_jar");
    expect(params).toEqual(["user_1", []]);
  });

  it("never touches mono_account/mono_transaction when pruning", async () => {
    dbQuery.mockResolvedValue({ rows: [], rowCount: 1 });
    await upsertJars("user_1", [], { authoritative: true });
    for (const [sql] of dbQuery.mock.calls) {
      expect(String(sql)).not.toMatch(/mono_transaction|mono_account/);
    }
  });

  it("upserts multiple jars, one query per jar", async () => {
    dbQuery.mockResolvedValue({ rows: [], rowCount: 1 });
    await upsertJars("user_1", [
      { id: "jar_1", currencyCode: 980 },
      { id: "jar_2", currencyCode: 840 },
    ]);
    // 2 upsert-и + 1 реконсиляція.
    expect(dbQuery).toHaveBeenCalledTimes(3);
  });

  // Регресія: вебхук створює рядок у `mono_account` для будь-якого
  // невідомого рахунку, включно з банкою (FK `mono_transaction` вимагає
  // його існування). Без цієї позначки банка світилась у списку карток
  // безіменною «Карткою», а її баланс потрапляв у капітал двічі — раз як
  // картка, раз через `sumJarsUAH`. Знахідка founder-а 2026-08-10.
  it("позначає заглушки-привиди під банки після upsert-у", async () => {
    dbQuery.mockResolvedValue({ rows: [], rowCount: 1 });

    await upsertJars("user_1", [
      { id: "jar_1", title: "просто", currencyCode: 980, balance: 600_000 },
    ]);

    const [sql, params] = dbQuery.mock.calls.at(-1)!;
    const text = String(sql);
    expect(text).toContain("UPDATE mono_account");
    expect(text).toContain("SET is_jar = TRUE");
    // Джерело істини — `mono_jar`, а не список із цього виклику: банка,
    // збережена раніше, теж має знімати свій привид.
    expect(text).toContain("FROM mono_jar");
    // Звужуємо до одного юзера і до ще не позначених рядків, щоб у
    // сталому стані UPDATE не писав нічого.
    expect(text).toContain("a.user_id = $1");
    expect(text).toContain("a.is_jar = FALSE");
    expect(params).toEqual(["user_1"]);
  });
});

describe("refreshJarsFromMono", () => {
  it("no-ops when the encryption key is not configured", async () => {
    mockEnv.MONO_TOKEN_ENC_KEY = undefined as unknown as string;
    await refreshJarsFromMono("user_1");
    expect(dbQuery).not.toHaveBeenCalled();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("no-ops when the user has no active mono_connection row", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [] });
    await refreshJarsFromMono("user_1");
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("refreshes jars from a successful client-info call", async () => {
    const enc = encryptToken("mono-token-abc", mockEnv.MONO_TOKEN_ENC_KEY);
    dbQuery.mockResolvedValueOnce({
      rows: [
        {
          token_ciphertext: enc.ciphertext,
          token_iv: enc.iv,
          token_tag: enc.tag,
          token_key_version: null,
        },
      ],
    });
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        jars: [{ id: "jar_1", currencyCode: 980, balance: 1000 }],
      }),
    });
    dbQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 });

    await refreshJarsFromMono("user_1");

    expect(mockFetch).toHaveBeenCalledWith(
      "https://api.monobank.ua/personal/client-info",
      expect.objectContaining({ headers: { "X-Token": "mono-token-abc" } }),
    );
    // 1 connection SELECT + 1 jar upsert + 1 DELETE закритих банок
    // + 1 реконсиляція привидів
    expect(dbQuery).toHaveBeenCalledTimes(4);
    const upsertCall = dbQuery.mock.calls[1]!;
    expect(String(upsertCall[0])).toContain("INSERT INTO mono_jar");
  });

  function connectionRow() {
    const enc = encryptToken("mono-token-abc", mockEnv.MONO_TOKEN_ENC_KEY);
    return {
      rows: [
        {
          token_ciphertext: enc.ciphertext,
          token_iv: enc.iv,
          token_tag: enc.tag,
          token_key_version: null,
        },
      ],
    };
  }

  it("successful refresh with jars array prunes closed jars", async () => {
    dbQuery.mockResolvedValueOnce(connectionRow());
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ jars: [{ id: "jar_1", currencyCode: 980 }] }),
    });
    dbQuery.mockResolvedValue({ rows: [], rowCount: 1 });

    await refreshJarsFromMono("user_1");

    const del = dbQuery.mock.calls.find((c) =>
      String(c[0]).includes("DELETE FROM mono_jar"),
    );
    expect(del?.[1]).toEqual(["user_1", ["jar_1"]]);
  });

  it("successful refresh with explicit empty jars[] deletes all jars", async () => {
    dbQuery.mockResolvedValueOnce(connectionRow());
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ jars: [] }),
    });
    dbQuery.mockResolvedValue({ rows: [], rowCount: 1 });

    await refreshJarsFromMono("user_1");

    const del = dbQuery.mock.calls.find((c) =>
      String(c[0]).includes("DELETE FROM mono_jar"),
    );
    expect(del?.[1]).toEqual(["user_1", []]);
  });

  it("response WITHOUT the jars field deletes nothing", async () => {
    dbQuery.mockResolvedValueOnce(connectionRow());
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ accounts: [] }),
    });

    await refreshJarsFromMono("user_1");

    // Лише SELECT зʼєднання: ні upsert-у, ні DELETE.
    expect(dbQuery).toHaveBeenCalledTimes(1);
  });

  it("non-array jars field (garbage) deletes nothing", async () => {
    dbQuery.mockResolvedValueOnce(connectionRow());
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ jars: null }),
    });

    await refreshJarsFromMono("user_1");

    expect(dbQuery).toHaveBeenCalledTimes(1);
  });

  it("swallows an upstream error without throwing", async () => {
    const enc = encryptToken("mono-token-abc", mockEnv.MONO_TOKEN_ENC_KEY);
    dbQuery.mockResolvedValueOnce({
      rows: [
        {
          token_ciphertext: enc.ciphertext,
          token_iv: enc.iv,
          token_tag: enc.tag,
          token_key_version: null,
        },
      ],
    });
    mockFetch.mockResolvedValueOnce({ ok: false, status: 500 });

    await expect(refreshJarsFromMono("user_1")).resolves.toBeUndefined();
    // No jar-upsert/DELETE call beyond the initial connection SELECT.
    expect(dbQuery).toHaveBeenCalledTimes(1);
    expect(
      dbQuery.mock.calls.some((c) => String(c[0]).includes("DELETE")),
    ).toBe(false);
  });

  it("swallows a thrown fetch error without throwing", async () => {
    const enc = encryptToken("mono-token-abc", mockEnv.MONO_TOKEN_ENC_KEY);
    dbQuery.mockResolvedValueOnce({
      rows: [
        {
          token_ciphertext: enc.ciphertext,
          token_iv: enc.iv,
          token_tag: enc.tag,
          token_key_version: null,
        },
      ],
    });
    mockFetch.mockRejectedValueOnce(new Error("network error"));

    await expect(refreshJarsFromMono("user_1")).resolves.toBeUndefined();
    expect(
      dbQuery.mock.calls.some((c) => String(c[0]).includes("DELETE")),
    ).toBe(false);
  });
});

describe("refreshJarsFromMono: троттл", () => {
  it("друге оновлення в межах 65 с не ходить ні в БД, ні в Monobank", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [] }); // немає підключення
    await refreshJarsFromMono("user_throttle");
    expect(dbQuery).toHaveBeenCalledTimes(1);

    await refreshJarsFromMono("user_throttle");
    await refreshJarsFromMono("user_throttle");
    expect(dbQuery).toHaveBeenCalledTimes(1);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("інший користувач не тротлиться; після інтервалу оновлення знову дозволене", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      dbQuery.mockResolvedValue({ rows: [] });
      await refreshJarsFromMono("u_a");
      await refreshJarsFromMono("u_b");
      expect(dbQuery).toHaveBeenCalledTimes(2);

      vi.setSystemTime(Date.now() + 66_000);
      await refreshJarsFromMono("u_a");
      expect(dbQuery).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });
});
