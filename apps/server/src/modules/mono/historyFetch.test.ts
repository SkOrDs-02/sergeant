import { describe, it, expect, beforeEach, vi } from "vitest";
import type { Mock } from "vitest";

const harness = vi.hoisted(() => ({
  pool: { connect: vi.fn(), query: vi.fn() },
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
  categorizeMcc: vi.fn(() => null),
  decryptAndLazyReencrypt: vi.fn(),
}));

// historyFetch.ts pulls the pg pool + logger at module load; stub them so
// the pure helpers can be imported without a database or env.
vi.mock("../../db.js", () => ({ pool: harness.pool }));
vi.mock("../../obs/logger.js", () => ({
  logger: harness.logger,
}));
vi.mock("./mccCategories.js", () => ({
  categorizeMcc: harness.categorizeMcc,
}));
vi.mock("./tokenStore.js", () => ({
  decryptAndLazyReencrypt: harness.decryptAndLazyReencrypt,
}));

import { backfillProgressHandler } from "./backfill.js";
import { __resetBackfillLeases } from "./backfillGuard.js";
import {
  BackfillItemSchema,
  buildMemoryContent,
  fetchAccountStatement,
  runMonoHistoryBackfill,
  scheduleHistoryBackfill,
  __setHistoryFetchSleep,
} from "./historyFetch.js";

// 2023-11-14T22:13:20Z — fixed epoch so the date slice is deterministic.
const TS = 1_700_000_000;
/**
 * Київська дата моменту `TS`, а не UTC-нарізка.
 *
 * `TS` — це `2023-11-14T22:13:20Z`, тобто вже `2023-11-15` за Києвом (EET,
 * UTC+2 у листопаді). Доки `buildMemoryContent` різав `toISOString()`,
 * рядок підписувався `2023-11-14` — і саме цей фікстур мовчки фіксував
 * зсув на добу назад як «правильну» поведінку. Число змінилось разом із
 * фіксом, і воно ж тепер стереже його.
 */
const DATE = "2023-11-15";

function item(overrides: Record<string, unknown> = {}) {
  return BackfillItemSchema.parse({
    id: "tx1",
    time: TS,
    amount: -4200,
    operationAmount: -4200,
    currencyCode: 980,
    description: "Coffee",
    ...overrides,
  });
}

describe("BackfillItemSchema", () => {
  it("parses a minimal valid Monobank statement item with defaults", () => {
    const parsed = BackfillItemSchema.parse({
      id: "abc",
      time: TS,
      amount: 1000,
      operationAmount: 1000,
      currencyCode: 980,
    });
    expect(parsed.description).toBe("");
    expect(parsed.mcc).toBe(0);
  });

  it("rejects an item without an id", () => {
    const r = BackfillItemSchema.safeParse({
      time: TS,
      amount: 1,
      operationAmount: 1,
      currencyCode: 980,
    });
    expect(r.success).toBe(false);
  });

  it("rejects a non-integer amount (kopiykas must be whole minor units)", () => {
    const r = BackfillItemSchema.safeParse({
      id: "abc",
      time: TS,
      amount: 1.5,
      operationAmount: 1,
      currencyCode: 980,
    });
    expect(r.success).toBe(false);
  });

  it("rejects an out-of-range currency code", () => {
    const r = BackfillItemSchema.safeParse({
      id: "abc",
      time: TS,
      amount: 1,
      operationAmount: 1,
      currencyCode: 10_000,
    });
    expect(r.success).toBe(false);
  });

  it("rejects a negative timestamp", () => {
    const r = BackfillItemSchema.safeParse({
      id: "abc",
      time: -1,
      amount: 1,
      operationAmount: 1,
      currencyCode: 980,
    });
    expect(r.success).toBe(false);
  });
});

describe("buildMemoryContent", () => {
  it("formats an expense with the minus sign and currency symbol", () => {
    const out = buildMemoryContent(item({ amount: -4200 }), "food");
    expect(out).toContain("Витрата");
    expect(out).toContain("−"); // U+2212 minus, not a hyphen
    expect(out).toContain("₴");
    expect(out).toContain("Coffee");
    expect(out).toContain("· food");
    expect(out.endsWith(DATE)).toBe(true);
  });

  it("formats income with the plus sign and the income verb", () => {
    const out = buildMemoryContent(item({ amount: 5000 }), null);
    expect(out).toContain("Надходження");
    expect(out).toContain("+");
    expect(out).not.toContain("· food");
  });

  it("substitutes a placeholder when the description is empty", () => {
    const out = buildMemoryContent(item({ description: "" }), null);
    expect(out).toContain("Без опису");
  });

  it("omits the currency symbol for an unknown currency code", () => {
    const out = buildMemoryContent(item({ currencyCode: 9_999 }), null);
    expect(out).not.toContain("₴");
    expect(out).not.toContain("$");
  });

  it("підписує дату київською добою на межі доби, не UTC", () => {
    // 2026-01-09T23:30:00Z — за Києвом це вже 01:30 десятого січня.
    // Рядок читає модель і переказує його людині, тож помилка тут звучить
    // як «вчора» про те, що сталось сьогодні.
    const nightPurchase = buildMemoryContent(
      item({ time: Date.UTC(2026, 0, 9, 23, 30, 0) / 1000 }),
      null,
    );
    expect(nightPurchase.endsWith("2026-01-10")).toBe(true);

    // Дзеркальний бік межі: 00:30 UTC того ж дня — у Києві ще 02:30 того
    // САМОГО дня, тобто зсуву бути не має.
    const morningPurchase = buildMemoryContent(
      item({ time: Date.UTC(2026, 0, 10, 0, 30, 0) / 1000 }),
      null,
    );
    expect(morningPurchase.endsWith("2026-01-10")).toBe(true);
  });

  it("літній зсув (EEST, UTC+3) теж враховано", () => {
    // У липні Київ — UTC+3, тож 21:30Z це вже 00:30 наступної доби.
    const out = buildMemoryContent(
      item({ time: Date.UTC(2026, 6, 15, 21, 30, 0) / 1000 }),
      null,
    );
    expect(out.endsWith("2026-07-16")).toBe(true);
  });
});

describe("fetchAccountStatement", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("returns only schema-valid items, dropping malformed ones", async () => {
    const valid = {
      id: "ok",
      time: TS,
      amount: -100,
      operationAmount: -100,
      currencyCode: 980,
    };
    const malformed = { time: TS, amount: -100 }; // no id
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [valid, malformed],
    });
    vi.stubGlobal("fetch", fetchMock);

    const out = await fetchAccountStatement("token", "acc1", 0, TS);
    expect(out.items).toHaveLength(1);
    expect(out.items[0]!.id).toBe("ok");
    // Сирі рядки для гортання лишаються всі, відкинуті пораховано.
    expect(out.rawTimes).toEqual([TS, TS]);
    expect(out.dropped).toBe(1);

    const url = (fetchMock as Mock).mock.calls[0]![0] as string;
    expect(url).toContain("/personal/statement/acc1/0/");
  });

  it("throws when the upstream responds with a non-ok status", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 429,
        text: async () => "Too Many Requests",
      }),
    );
    await expect(fetchAccountStatement("token", "acc1", 0, TS)).rejects.toThrow(
      /429/,
    );
  });

  it("не-масив у 2xx: порожній результат, але вікно НЕповне (dropped = 1, звірка холдів не виконується)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }),
    );
    const out = await fetchAccountStatement("token", "acc1", 0, TS);
    expect(out).toEqual({ items: [], rawTimes: [], dropped: 1 });
  });
});

describe("runMonoHistoryBackfill", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.clearAllMocks();
    __setHistoryFetchSleep(async () => {});
    harness.decryptAndLazyReencrypt.mockResolvedValue("mono-token");
    harness.pool.query.mockResolvedValue({ rows: [] });
  });

  function makeClient() {
    return {
      query: vi.fn().mockResolvedValue({ rows: [{ inserted: true }] }),
      release: vi.fn(),
    };
  }

  it("decrypts the token, fetches statements, upserts inserted rows, and enqueues memory", async () => {
    const client = makeClient();
    harness.pool.connect.mockResolvedValue(client);
    harness.categorizeMcc.mockReturnValue("food" as never);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => [
          {
            id: "tx1",
            time: TS,
            amount: -4200,
            operationAmount: -4200,
            currencyCode: 980,
            description: "Coffee",
            mcc: 5814,
          },
        ],
      }),
    );

    await runMonoHistoryBackfill(
      "user_1",
      [{ id: "acc1" }],
      {
        token_ciphertext: "cipher",
        token_iv: "iv",
        token_tag: "tag",
        token_key_version: "v1",
      } as never,
      {} as never,
    );

    // Виписка воскрешає позначену скасованою операцію (DO UPDATE замість DO NOTHING).
    const insertSql = client.query.mock.calls
      .map((c) => String(c[0]))
      .find((q) => q.includes("INSERT INTO mono_transaction"));
    expect(insertSql).toMatch(/DO UPDATE\s+SET deleted_at = NULL/);
    expect(insertSql).not.toMatch(/DO NOTHING/);
    expect(harness.decryptAndLazyReencrypt).toHaveBeenCalledTimes(1);
    expect(client.query).toHaveBeenCalledWith("BEGIN");
    expect(client.query).toHaveBeenCalledWith("COMMIT");
    // Одна транзакція БД на кожен запит виписки: три вікна (OD-26 Ф-3).
    expect(client.release).toHaveBeenCalledTimes(3);
    expect(harness.pool.query).toHaveBeenCalledWith(
      expect.stringContaining("UPDATE mono_connection"),
      ["user_1"],
    );
  });

  it("rolls back a failed transaction and continues to completion logging", async () => {
    const client = makeClient();
    client.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockRejectedValueOnce(new Error("insert failed")) // INSERT
      .mockResolvedValueOnce({ rows: [] }); // ROLLBACK
    harness.pool.connect.mockResolvedValue(client);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => [
          {
            id: "tx1",
            time: TS,
            amount: -100,
            operationAmount: -100,
            currencyCode: 980,
          },
        ],
      }),
    );

    await runMonoHistoryBackfill(
      "user_1",
      [{ id: "acc1" }],
      {
        token_ciphertext: "cipher",
        token_iv: "iv",
        token_tag: "tag",
        token_key_version: "v1",
      } as never,
      {} as never,
    );

    expect(client.query).toHaveBeenCalledWith("ROLLBACK");
    expect(harness.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        msg: "mono_backfill_account_error",
        monoAccountId: "acc1",
      }),
    );
    expect(harness.logger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        msg: "mono_backfill_complete",
        totalInserted: 0,
      }),
    );
  });

  it("waits before every statement request to respect Monobank pacing", async () => {
    __setHistoryFetchSleep(null);
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-01T00:00:00.000Z"));
    harness.pool.query.mockResolvedValue({ rows: [] });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: async () => [] }),
    );

    const promise = runMonoHistoryBackfill(
      "user_1",
      [{ id: "acc1" }, { id: "acc2" }],
      {
        token_ciphertext: "cipher",
        token_iv: "iv",
        token_tag: "tag",
        token_key_version: "v1",
      } as never,
      {} as never,
    );

    await vi.advanceTimersByTimeAsync(0);
    expect(global.fetch).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(61_999);
    expect(global.fetch).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(global.fetch).toHaveBeenCalledTimes(2);

    // Три вікна на рахунок × два рахунки = шість запитів, між кожними двома
    // пауза 62 с (OD-26 Ф-3 (а)).
    await vi.advanceTimersByTimeAsync(62_000 * 4);
    await promise;

    expect(global.fetch).toHaveBeenCalledTimes(6);
    const urls = vi
      .mocked(global.fetch)
      .mock.calls.map((call) => String(call[0]));
    expect(urls.slice(0, 3).every((u) => u.includes("/acc1/"))).toBe(true);
    expect(urls.slice(3).every((u) => u.includes("/acc2/"))).toBe(true);
  });

  it("тягне три суцільні вікна по 31 дню на рахунок, найновіше першим", async () => {
    harness.pool.connect.mockResolvedValue(makeClient());
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: async () => [] }),
    );

    await runMonoHistoryBackfill(
      "user_1",
      [{ id: "acc1" }],
      { token_ciphertext: "c", token_iv: "i", token_tag: "t" } as never,
      {} as never,
    );

    const ranges = vi.mocked(global.fetch).mock.calls.map((call) => {
      const parts = String(call[0]).split("/");
      return { from: Number(parts.at(-2)), to: Number(parts.at(-1)) };
    });
    expect(ranges).toHaveLength(3);
    for (const r of ranges) expect(r.to - r.from).toBe(31 * 86_400);
    expect(ranges[1]!.to).toBe(ranges[0]!.from - 1);
    expect(ranges[2]!.to).toBe(ranges[1]!.from - 1);
  });

  it("гортає сторінку, коли Monobank віддав повні 500 рядків", async () => {
    harness.pool.connect.mockResolvedValue(makeClient());
    const nowSec = Math.floor(Date.now() / 1000);
    const fullPage = Array.from({ length: 500 }, (_, i) => ({
      id: `tx_${i}`,
      time: nowSec - 100 - i,
      amount: -100,
      operationAmount: -100,
      currencyCode: 980,
    }));
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce({ ok: true, json: async () => fullPage })
        .mockResolvedValue({ ok: true, json: async () => [] }),
    );

    await runMonoHistoryBackfill(
      "user_1",
      [{ id: "acc1" }],
      { token_ciphertext: "c", token_iv: "i", token_tag: "t" } as never,
      {} as never,
    );

    const urls = vi.mocked(global.fetch).mock.calls.map((c) => String(c[0]));
    // Дві сторінки першого вікна + по одній на два старші.
    expect(urls).toHaveLength(4);
    expect(Number(urls[1]!.split("/").at(-1))).toBe(nowSec - 100 - 499);
  });

  it("помилка вікна зупиняє рахунок: старіші вікна не тягнуться, наступний рахунок іде", async () => {
    harness.pool.connect.mockResolvedValue(makeClient());
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce({ ok: true, json: async () => [] })
        .mockResolvedValueOnce({ ok: false, status: 429, text: async () => "" })
        .mockResolvedValue({ ok: true, json: async () => [] }),
    );

    await runMonoHistoryBackfill(
      "user_1",
      [{ id: "acc1" }, { id: "acc2" }],
      { token_ciphertext: "c", token_iv: "i", token_tag: "t" } as never,
      {} as never,
    );

    const urls = vi.mocked(global.fetch).mock.calls.map((c) => String(c[0]));
    expect(urls.filter((u) => u.includes("/acc1/"))).toHaveLength(2);
    expect(urls.filter((u) => u.includes("/acc2/"))).toHaveLength(3);
    expect(harness.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        msg: "mono_backfill_account_error",
        monoAccountId: "acc1",
      }),
    );
  });

  // data-65: відкинутий схемою рядок не має обривати гортання. Повна сторінка
  // визначається за СИРОЮ кількістю рядків Monobank, межа наступної сторінки
  // за сирим `time`, інакше один «кривий» рядок губив решту вікна мовчки.
  it("повна сторінка з одним невалідним рядком гортається далі, решта на місці", async () => {
    const client = makeClient();
    harness.pool.connect.mockResolvedValue(client);
    const nowSec = Math.floor(Date.now() / 1000);
    const fullPage: Record<string, unknown>[] = Array.from(
      { length: 500 },
      (_, i) => ({
        id: `tx_${i}`,
        time: nowSec - 100 - i,
        amount: -100,
        operationAmount: -100,
        currencyCode: 980,
      }),
    );
    // Найстаріший рядок сторінки ламає схему (дробові копійки) і несе
    // текст, якого в логах бути не може.
    fullPage[499] = {
      ...fullPage[499],
      amount: 1.5,
      description: "SECRET-SHOP",
    };
    const nextPage = [
      {
        id: "tx_older",
        time: nowSec - 100 - 600,
        amount: -100,
        operationAmount: -100,
        currencyCode: 980,
      },
    ];
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce({ ok: true, json: async () => fullPage })
        .mockResolvedValueOnce({ ok: true, json: async () => nextPage })
        .mockResolvedValue({ ok: true, json: async () => [] }),
    );

    await runMonoHistoryBackfill(
      "user_1",
      [{ id: "acc1" }],
      { token_ciphertext: "c", token_iv: "i", token_tag: "t" } as never,
      {} as never,
    );

    const urls = vi.mocked(global.fetch).mock.calls.map((c) => String(c[0]));
    // Дві сторінки першого вікна + по одній на два старші.
    expect(urls).toHaveLength(4);
    // Межа другої сторінки взята з сирого `time` відкинутого рядка.
    expect(Number(urls[1]!.split("/").at(-1))).toBe(nowSec - 100 - 499);
    const insertedIds = client.query.mock.calls
      .filter((c) => String(c[0]).includes("INSERT INTO mono_transaction"))
      .map((c) => (c[1] as unknown[])[2]);
    expect(insertedIds).toHaveLength(500);
    expect(insertedIds).toContain("tx_older");
    expect(insertedIds).not.toContain("tx_499");

    expect(harness.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        msg: "mono_backfill_rows_dropped",
        monoAccountId: "acc1",
        dropped: 1,
      }),
    );
    expect(JSON.stringify(harness.logger.warn.mock.calls)).not.toContain(
      "SECRET-SHOP",
    );
    expect(harness.logger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        msg: "mono_backfill_account_done",
        dropped: 1,
      }),
    );
  });

  it("сторінка лише з невалідних рядків не зациклюється: стоп за сирим time, що не просунувся", async () => {
    const client = makeClient();
    harness.pool.connect.mockResolvedValue(client);
    const nowSec = 1_800_000_000;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(nowSec * 1000);
    // 500 рядків без id, усі в секунду `to` першого вікна.
    const stuckPage = Array.from({ length: 500 }, () => ({
      time: nowSec,
      amount: -100,
      operationAmount: -100,
      currencyCode: 980,
    }));
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: async () => stuckPage }),
    );

    await runMonoHistoryBackfill(
      "user_1",
      [{ id: "acc1" }],
      { token_ciphertext: "c", token_iv: "i", token_tag: "t" } as never,
      {} as never,
    );

    // По одному запиту на вікно: межа не просунулась, гортати нікуди.
    expect(global.fetch).toHaveBeenCalledTimes(3);
    expect(client.query).not.toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO mono_transaction"),
      expect.anything(),
    );
    expect(harness.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        msg: "mono_backfill_rows_dropped",
        dropped: 1500,
      }),
    );
  });

  it("без відкинутих рядків попередження немає", async () => {
    harness.pool.connect.mockResolvedValue(makeClient());
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: async () => [] }),
    );

    await runMonoHistoryBackfill(
      "user_1",
      [{ id: "acc1" }],
      { token_ciphertext: "c", token_iv: "i", token_tag: "t" } as never,
      {} as never,
    );

    expect(harness.logger.warn).not.toHaveBeenCalledWith(
      expect.objectContaining({ msg: "mono_backfill_rows_dropped" }),
    );
  });

  it("logs and completes when the final last_backfill_at update fails", async () => {
    harness.pool.query.mockRejectedValueOnce(new Error("update failed"));

    await runMonoHistoryBackfill(
      "user_1",
      [],
      {
        token_ciphertext: "cipher",
        token_iv: "iv",
        token_tag: "tag",
        token_key_version: "v1",
      } as never,
      {} as never,
    );

    expect(harness.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        msg: "mono_backfill_update_at_error",
      }),
    );
    expect(harness.logger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        msg: "mono_backfill_complete",
        accounts: 0,
        totalInserted: 0,
      }),
    );
  });
});

describe("scheduleHistoryBackfill", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.clearAllMocks();
    __setHistoryFetchSleep(async () => {});
    harness.pool.query.mockResolvedValue({
      rows: [],
    });
    harness.decryptAndLazyReencrypt.mockResolvedValue("mono-token");
  });

  it("does nothing when there are no accounts", () => {
    scheduleHistoryBackfill("user_1", [], {} as never);
    expect(harness.pool.query).not.toHaveBeenCalled();
  });

  it("loads the encrypted token row on the next tick", async () => {
    scheduleHistoryBackfill("user_1", ["acc1"], {} as never);
    await new Promise((resolve) => setImmediate(resolve));

    expect(harness.pool.query).toHaveBeenCalledWith(
      expect.stringContaining("SELECT token_ciphertext"),
      ["user_1"],
    );
  });

  it("runs the scheduled backfill when the encrypted token row exists", async () => {
    harness.pool.query
      .mockResolvedValueOnce({
        rows: [
          {
            token_ciphertext: "cipher",
            token_iv: "iv",
            token_tag: "tag",
            token_key_version: "v1",
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] });
    const fetchMock = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => [] });
    vi.stubGlobal("fetch", fetchMock);

    scheduleHistoryBackfill("user_1", ["acc1"], {} as never);
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(String(fetchMock.mock.calls[0]![0])).toContain(
      "/personal/statement/acc1/",
    );
    expect(harness.pool.query).toHaveBeenLastCalledWith(
      expect.stringContaining("UPDATE mono_connection"),
      ["user_1"],
    );
  });

  interface ProgressBody {
    status?: string;
    accountsTotal?: number;
    accountsProcessed?: number;
    startedAt?: string | null;
    completedAt?: string | null;
    currentAccountId?: string | null;
    lastError?: string | null;
  }
  function progressOf(userId: string): ProgressBody {
    let body: ProgressBody = {};
    const res = {
      json(b: ProgressBody) {
        body = b;
        return this;
      },
      status() {
        return this;
      },
    };
    void backfillProgressHandler(
      { user: { id: userId } } as never,
      res as never,
    );
    return body;
  }

  it("фоновий бекфіл видимий у backfill-progress: running одразу, completed наприкінці", async () => {
    __resetBackfillLeases();
    harness.pool.query
      .mockResolvedValueOnce({
        rows: [
          {
            token_ciphertext: "c",
            token_iv: "i",
            token_tag: "t",
            token_key_version: "v1",
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: async () => [] }),
    );

    scheduleHistoryBackfill("user_progress", ["acc1", "acc2"], {} as never);
    const running = progressOf("user_progress");
    expect(running.status).toBe("running");
    expect(running.accountsTotal).toBe(2);
    expect(running.startedAt).toEqual(expect.any(String));

    for (let i = 0; i < 6; i++) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    const done = progressOf("user_progress");
    expect(done.status).toBe("completed");
    expect(done.accountsProcessed).toBe(2);
    expect(done.currentAccountId).toBeNull();
    expect(done.completedAt).toEqual(expect.any(String));
    expect(done.lastError).toBeNull();
  });

  it("усі рахунки впали (відкликаний токен): статус failed із узагальненим текстом", async () => {
    __resetBackfillLeases();
    harness.pool.query
      .mockResolvedValueOnce({
        rows: [
          {
            token_ciphertext: "c",
            token_iv: "i",
            token_tag: "t",
            token_key_version: "v1",
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        text: async () => "secret upstream body",
      }),
    );

    scheduleHistoryBackfill("user_failed", ["acc1"], {} as never);
    for (let i = 0; i < 6; i++) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    const p = progressOf("user_failed");
    expect(p.status).toBe("failed");
    expect(String(p.lastError)).not.toContain("secret upstream body");
    expect(p.lastError).toEqual(expect.any(String));
  });
});

describe("runMonoHistoryBackfill: звірка скасованих холдів", () => {
  const tokenRow = {
    token_ciphertext: "cipher",
    token_iv: "iv",
    token_tag: "tag",
    token_key_version: "v1",
  } as never;

  beforeEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    __setHistoryFetchSleep(async () => {});
    harness.decryptAndLazyReencrypt.mockResolvedValue("mono-token");
    harness.pool.query.mockResolvedValue({ rows: [], rowCount: 0 });
    harness.pool.connect.mockResolvedValue({
      query: vi.fn().mockResolvedValue({ rows: [{ inserted: true }] }),
      release: vi.fn(),
    });
  });

  const softDeletes = () =>
    harness.pool.query.mock.calls.filter(
      (c: unknown[]) =>
        typeof c[0] === "string" &&
        (c[0] as string).includes("SET deleted_at = NOW()"),
    );

  it("повні вікна: звірка на кожне вікно з id, що прийшли у виписці", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => [
          {
            id: "tx_seen",
            time: TS,
            amount: -100,
            operationAmount: -100,
            currencyCode: 980,
          },
        ],
      }),
    );
    await runMonoHistoryBackfill(
      "user_1",
      [{ id: "acc1" }],
      tokenRow,
      {} as never,
    );
    const calls = softDeletes();
    expect(calls).toHaveLength(3);
    expect((calls[0]![1] as unknown[])[5]).toEqual(["tx_seen"]);
  });

  it("рядок відкинуто схемою: вікно не вважається повним, звірки немає", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => [
          {
            id: "tx_ok",
            time: TS,
            amount: -100,
            operationAmount: -100,
            currencyCode: 980,
          },
          { id: "", time: TS },
        ],
      }),
    );
    await runMonoHistoryBackfill(
      "user_1",
      [{ id: "acc1" }],
      tokenRow,
      {} as never,
    );
    expect(softDeletes()).toHaveLength(0);
  });

  it("повна сторінка, що не просувається: вікно неповне, звірки немає", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () =>
          Array.from({ length: 500 }, (_, i) => ({
            id: `tx_${i}`,
            time: TS,
            amount: -1,
            operationAmount: -1,
            currencyCode: 980,
          })),
      }),
    );
    await runMonoHistoryBackfill(
      "user_1",
      [{ id: "acc1" }],
      tokenRow,
      {} as never,
    );
    expect(softDeletes()).toHaveLength(0);
  });

  it("помилка виписки рахунку: звірки немає", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 429,
        text: async () => "slow",
      }),
    );
    await runMonoHistoryBackfill(
      "user_1",
      [{ id: "acc1" }],
      tokenRow,
      {} as never,
    );
    expect(softDeletes()).toHaveLength(0);
  });

  it("збій самої звірки не валить бекфіл: last_backfill_at усе одно ставиться", async () => {
    harness.pool.query.mockImplementation(async (sql: string) => {
      if (sql.includes("SET deleted_at")) throw new Error("db hiccup");
      return { rows: [], rowCount: 0 };
    });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => [
          {
            id: "tx1",
            time: TS,
            amount: -100,
            operationAmount: -100,
            currencyCode: 980,
          },
        ],
      }),
    );
    await runMonoHistoryBackfill(
      "user_1",
      [{ id: "acc1" }],
      tokenRow,
      {} as never,
    );
    expect(harness.pool.query).toHaveBeenCalledWith(
      expect.stringContaining("UPDATE mono_connection"),
      ["user_1"],
    );
  });
});
