/**
 * «Чек, потім банк» на справжньому Postgres: одна покупка не рахується двічі, а
 * дві різні не зливаються (спека docs/work/specs/finyk-receipt-bank-duplicate.md).
 *
 * Без Docker локально тест пропускається; у CI падає.
 */
import { randomUUID } from "node:crypto";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Request, Response } from "express";
import type pg from "pg";
import type {
  ReceiptBankDecisionResponse,
  ReceiptBankMatch,
  ReceiptBankMatchesResponse,
} from "@sergeant/shared";
import {
  INTEGRATION_TIMEOUT_MS,
  bootIntegrationHarness,
  seedIntegrationUser,
  shutdownIntegrationHarness,
  truncateIntegrationTables,
} from "../../../test/createIntegrationApp.js";
import { NOTE_MAX_LEN } from "../../sync/syncV2-core.js";

let db: pg.Pool;
let saveReceipt: typeof import("./save.js").default;
let handlers: typeof import("./bankMatch.js");
let dockerAvailable = false;

const USER = "receipt_bank_a";
const OTHER = "receipt_bank_b";
const NOON = "2026-12-15T10:00:00Z";

beforeAll(async () => {
  try {
    db = (await bootIntegrationHarness({ app: false })).pool;
    vi.doMock("../../../db.js", () => ({
      query: (text: string, values?: unknown[]) => db.query(text, values),
      pool: db,
      default: db,
      ensureSchema: vi.fn().mockResolvedValue(undefined),
    }));
    saveReceipt = (await import("./save.js")).default;
    handlers = await import("./bankMatch.js");
    dockerAvailable = true;
  } catch (err) {
    if (process.env["CI"]) throw err;
    console.warn(`[receipt bank match] Skipping: ${String(err)}`);
  }
}, INTEGRATION_TIMEOUT_MS);

afterAll(shutdownIntegrationHarness, INTEGRATION_TIMEOUT_MS);

beforeEach(async () => {
  if (!dockerAvailable) return;
  await truncateIntegrationTables(db);
  await seedIntegrationUser(db, USER);
  await seedIntegrationUser(db, OTHER);
});

type Handler = (req: Request, res: Response) => Promise<void>;

async function call<T>(
  handler: Handler,
  opts: { user?: string; id?: number; body?: unknown } = {},
): Promise<T> {
  let payload: unknown;
  const res = {
    status: () => res,
    json: (value: unknown) => {
      payload = value;
      return res;
    },
  };
  await handler(
    {
      user: { id: opts.user ?? USER },
      params: { id: String(opts.id) },
      body: opts.body,
    } as unknown as Request,
    res as unknown as Response,
  );
  return payload as T;
}

async function scan(over: Record<string, unknown> = {}, user = USER) {
  const { receipt } = await call<{
    receipt: { id: number; link: { txKind: string; txRef: string } };
  }>(saveReceipt, {
    user,
    body: {
      source: "vision",
      fiscalNum: null,
      store: "Зерно",
      storeTaxId: null,
      purchasedAt: NOON,
      totalKopiykas: 8_000,
      items: [],
      confidence: 0.9,
      rawPayload: { time: "12:00" },
      category: "cafe",
      clientScanId: randomUUID(),
      ...over,
    },
  });
  // Годинник тесту не повинен залежати від дня випуску.
  await db.query(
    "UPDATE receipts SET created_at = '2027-01-01T00:00:00Z' WHERE id = $1",
    [receipt.id],
  );
  return receipt;
}

async function bank(
  id: string,
  { time = NOON, amount = -8_000, user = USER } = {},
) {
  await db.query(
    `INSERT INTO mono_account
       (user_id, mono_account_id, type, currency_code, balance, credit_limit)
     VALUES ($1, 'acct', 'black', 980, 0, 0) ON CONFLICT DO NOTHING`,
    [user],
  );
  await db.query(
    `INSERT INTO mono_transaction
       (user_id, mono_account_id, mono_tx_id, time, amount, operation_amount,
        currency_code, description, source, raw)
     VALUES ($1, 'acct', $2, $3, $4, $4, 980, 'Zerno', 'webhook', '{}')`,
    [user, id, time, amount],
  );
}

const listResponse = (user = USER) =>
  call<ReceiptBankMatchesResponse>(handlers.listReceiptBankMatchesHandler, {
    user,
  });

const list = async (user = USER) => (await listResponse(user)).matches;

const decide = (
  match: ReceiptBankMatch,
  decision: "same" | "different",
  monoTxId = match.candidates[0]!.monoTxId,
  user = USER,
) =>
  call<ReceiptBankDecisionResponse>(handlers.decideReceiptBankMatchHandler, {
    user,
    id: match.receiptId,
    body: {
      monoTxId,
      decision,
      expenseId: match.expenseId,
      expenseUpdatedAt: match.expenseUpdatedAt,
    },
  });

const undo = (receiptId: number, monoTxId: string) =>
  call<ReceiptBankDecisionResponse>(handlers.undoReceiptBankMatchHandler, {
    id: receiptId,
    body: { monoTxId },
  });

/** Скільки побачить людина у витратах, у копійках. */
async function spent(): Promise<number> {
  const { rows } = await db.query<{ sum: string }>(
    `SELECT COALESCE((SELECT SUM(-amount) FROM mono_transaction
                       WHERE user_id = $1 AND deleted_at IS NULL), 0)
          + COALESCE((SELECT SUM((data_json ->> 'amount')::numeric * 100)
                        FROM finyk_manual_expenses
                       WHERE user_id = $1 AND deleted_at IS NULL), 0) AS sum`,
    [USER],
  );
  return Number(rows[0]!.sum);
}

async function setExtra(
  table: "finyk_tx_categories" | "finyk_tx_notes" | "finyk_tx_tags",
  txId: string,
  value: unknown,
) {
  const sql = {
    finyk_tx_categories: `INSERT INTO finyk_tx_categories (user_id, transaction_id, category_id) VALUES ($1, $2, $3)
      ON CONFLICT (user_id, transaction_id) DO UPDATE SET category_id = EXCLUDED.category_id, updated_at = NOW(), deleted_at = NULL`,
    finyk_tx_notes: `INSERT INTO finyk_tx_notes (user_id, transaction_id, note) VALUES ($1, $2, $3)
      ON CONFLICT (user_id, transaction_id) DO UPDATE SET note = EXCLUDED.note, updated_at = NOW(), deleted_at = NULL`,
    finyk_tx_tags: `INSERT INTO finyk_tx_tags (user_id, transaction_id, tags_json) VALUES ($1, $2, $3::jsonb)
      ON CONFLICT (user_id, transaction_id) DO UPDATE SET tags_json = EXCLUDED.tags_json, updated_at = NOW(), deleted_at = NULL`,
  }[table];
  await db.query(sql, [USER, txId, value]);
}

async function extras(txId: string) {
  const { rows } = await db.query<{
    category: string | null;
    note: string | null;
    tags: string[] | null;
  }>(
    `SELECT (SELECT category_id FROM finyk_tx_categories WHERE user_id = $1 AND transaction_id = $2 AND deleted_at IS NULL) AS category,
            (SELECT note FROM finyk_tx_notes WHERE user_id = $1 AND transaction_id = $2 AND deleted_at IS NULL) AS note,
            (SELECT tags_json FROM finyk_tx_tags WHERE user_id = $1 AND transaction_id = $2 AND deleted_at IS NULL) AS tags`,
    [USER, txId],
  );
  return rows[0]!;
}

const STALE = { status: 409, code: "RECEIPT_BANK_MATCH_STALE" };
const BLOCKED = { status: 409, code: "RECEIPT_BANK_MATCH_BLOCKED" };

function pgIt(name: string, run: () => Promise<void>) {
  it(
    name,
    async () => {
      if (dockerAvailable) await run();
    },
    INTEGRATION_TIMEOUT_MS,
  );
}

describe("чек, потім банк", () => {
  pgIt("одна кава: до відповіді 160, після «та сама» 80", async () => {
    const receipt = await scan();
    expect(await list()).toEqual([]);
    await bank("tx");
    expect(await spent()).toBe(16_000);
    const [match] = await list();
    expect(match).toMatchObject({
      receiptId: receipt.id,
      expenseId: receipt.link.txRef,
      timeKnown: true,
      candidates: [{ monoTxId: "tx" }],
    });

    const answer = await decide(match!, "same");
    expect(answer.link).toEqual({ txKind: "mono", txRef: "tx" });
    expect(await spent()).toBe(8_000);
    expect(await listResponse()).toEqual({
      matches: [],
      merged: [{ receiptId: receipt.id, monoTxId: "tx" }],
    });

    // Повтор після обриву зв'язку нічого не змінює.
    expect(await decide(match!, "same")).toEqual(answer);
    expect(await spent()).toBe(8_000);

    // Інші пристрої дізнаються про видалення з журналу синхронізації.
    const { rows } = await db.query(
      `SELECT row ->> 'id' AS id FROM sync_op_log
        WHERE user_id = $1 AND table_name = 'finyk_manual_expenses' AND op = 'delete'`,
      [USER],
    );
    expect(rows).toEqual([{ id: match!.expenseId }]);
  });

  pgIt("«Дві покупки» запам'ятовується і звільняє чек", async () => {
    await scan();
    await bank("tx");
    const [match] = await list();
    const answer = await decide(match!, "different");
    expect(await decide(match!, "different")).toEqual(answer);
    expect(await spent()).toBe(16_000);
    expect(await list()).toEqual([]);
    await expect(decide(match!, "same")).rejects.toMatchObject(STALE);

    await bank("tx-2");
    expect((await list())[0]!.candidates.map((c) => c.monoTxId)).toEqual([
      "tx-2",
    ]);
  });

  pgIt(
    "дві оплати за хвилину: два кандидати, вибір однієї дає 160",
    async () => {
      await scan();
      await bank("tx-1");
      await bank("tx-2", { time: "2026-12-15T10:01:00Z" });
      const [match] = await list();
      expect(match!.candidates).toHaveLength(2);
      await decide(match!, "same", "tx-2");
      expect(await spent()).toBe(16_000);
    },
  );

  pgIt("два пристрої вибрали різні операції: одне об'єднання", async () => {
    await scan();
    await bank("tx-1");
    await bank("tx-2");
    const [match] = await list();
    const results = await Promise.allSettled([
      decide(match!, "same", "tx-1"),
      decide(match!, "same", "tx-2"),
    ]);
    const lost = results.filter((r) => r.status === "rejected");
    expect(lost).toHaveLength(1);
    expect(lost[0]!.reason).toMatchObject(STALE);
    expect(await spent()).toBe(16_000);
    // Операція, яку не об'єднали, лишилась недоторканою.
    const loser = results[0]!.status === "rejected" ? "tx-1" : "tx-2";
    expect(await extras(loser)).toEqual({
      category: null,
      note: null,
      tags: null,
    });
  });

  pgIt(
    "правки людини переходять, власні правки операції лишаються",
    async () => {
      const receipt = await scan();
      const expense = receipt.link.txRef;
      await db.query(
        `UPDATE finyk_manual_expenses
          SET data_json = data_json || '{"description":"Кава з Олею"}', updated_at = NOW()
        WHERE id = $1`,
        [expense],
      );
      await setExtra("finyk_tx_notes", expense, "смачна");
      await setExtra("finyk_tx_tags", `manual_${expense}`, '["друзі"]');
      await bank("tx");
      await setExtra("finyk_tx_categories", "tx", "fun");
      await setExtra("finyk_tx_notes", "tx", "смачна");
      const [match] = await list();
      await decide(match!, "same");
      expect(await extras("tx")).toEqual({
        category: "fun",
        note: "смачна\nКава з Олею",
        tags: ["друзі"],
      });

      // Після скасування операція банку така, як була, крім того, що людина
      // встигла змінити сама; витрата повертається зі своїми правками.
      await setExtra("finyk_tx_tags", "tx", '["друзі","зима"]');
      const { link } = await undo(receipt.id, "tx");
      expect(link!.txKind).toBe("manual");
      expect(link!.txRef).not.toBe(expense);
      expect(await extras("tx")).toEqual({
        category: "fun",
        note: "смачна",
        tags: ["друзі", "зима"],
      });
      expect(await extras(`manual_${link!.txRef}`)).toMatchObject({
        note: "смачна",
        tags: ["друзі"],
      });
      expect(await spent()).toBe(16_000);
      expect(await list()).toEqual([]);
      // Повторне скасування і запізніла стара відповідь нічого не міняють.
      expect(await undo(receipt.id, "tx")).toEqual({ link });
      await expect(decide(match!, "same")).rejects.toMatchObject(STALE);
      expect(await spent()).toBe(16_000);
    },
  );

  pgIt("витрату змінили після показу: 409 і жодної зміни", async () => {
    const receipt = await scan();
    await bank("tx");
    const [match] = await list();
    await db.query(
      "UPDATE finyk_manual_expenses SET updated_at = NOW() + INTERVAL '1 second' WHERE id = $1",
      [receipt.link.txRef],
    );
    await expect(decide(match!, "same")).rejects.toMatchObject(STALE);
    expect(await spent()).toBe(16_000);
    expect(await extras("tx")).toMatchObject({ category: null });
  });

  pgIt("поділ або борг на витраті зупиняє об'єднання", async () => {
    const receipt = await scan();
    const expense = receipt.link.txRef;
    await bank("tx");
    const [match] = await list();
    await db.query(
      `INSERT INTO finyk_tx_splits (user_id, transaction_id, splits_json)
       VALUES ($1, $2, '[{"categoryId":"food","amount":80}]')`,
      [USER, expense],
    );
    await expect(decide(match!, "same")).rejects.toMatchObject(BLOCKED);
    await db.query("DELETE FROM finyk_tx_splits");
    await db.query(
      `INSERT INTO finyk_debts (id, user_id, data_json)
       VALUES ($1, $2, $3::jsonb)`,
      [
        randomUUID(),
        USER,
        JSON.stringify({ linkedTxIds: [`manual_${expense}`] }),
      ],
    );
    await expect(decide(match!, "same")).rejects.toMatchObject(BLOCKED);
    expect(await spent()).toBe(16_000);
  });

  pgIt(
    "правка з іншого пристрою повернула витрату: питаємо знову",
    async () => {
      const receipt = await scan();
      await bank("tx");
      const [first] = await list();
      await decide(first!, "same");
      await db.query(
        "UPDATE finyk_manual_expenses SET deleted_at = NULL, updated_at = NOW() + INTERVAL '1 second' WHERE id = $1",
        [receipt.link.txRef],
      );
      expect(await spent()).toBe(16_000);
      const [again] = await list();
      expect(again).toMatchObject({ receiptId: receipt.id });
      // Стара відповідь не рахується новою: версія витрати інша.
      await expect(decide(first!, "same")).rejects.toMatchObject(STALE);
      await decide(again!, "same");
      expect(await spent()).toBe(8_000);
    },
  );

  pgIt("витрата ожила, відповідь «Дві»: стан до об'єднання", async () => {
    const receipt = await scan();
    await bank("tx");
    await setExtra("finyk_tx_notes", `manual_${receipt.link.txRef}`, "з Олею");
    const [first] = await list();
    await decide(first!, "same");
    expect((await extras("tx")).note).toBe("з Олею");
    await db.query(
      "UPDATE finyk_manual_expenses SET deleted_at = NULL, updated_at = NOW() + INTERVAL '1 second' WHERE id = $1",
      [receipt.link.txRef],
    );
    const [again] = await list();
    const { link } = await decide(again!, "different");
    expect(link).toEqual({ txKind: "manual", txRef: receipt.link.txRef });
    expect(await extras("tx")).toMatchObject({ category: null, note: null });
    expect(await spent()).toBe(16_000);
    expect(await list()).toEqual([]);
  });

  pgIt(
    "скасування після повторного об'єднання береже пізніші правки",
    async () => {
      const receipt = await scan();
      await bank("tx");
      await setExtra("finyk_tx_categories", "tx", "food");
      const own = `manual_${receipt.link.txRef}`;
      await setExtra("finyk_tx_notes", own, "з Олею");
      await setExtra("finyk_tx_tags", own, JSON.stringify(["кава"]));
      await decide((await list())[0]!, "same");
      await setExtra("finyk_tx_categories", "tx", "travel");
      await setExtra("finyk_tx_notes", "tx", "відрядження");
      await db.query(
        "UPDATE finyk_manual_expenses SET deleted_at = NULL, updated_at = NOW() + INTERVAL '1 second' WHERE id = $1",
        [receipt.link.txRef],
      );
      await decide((await list())[0]!, "same");
      expect(await spent()).toBe(8_000);
      await undo(receipt.id, "tx");
      expect(await spent()).toBe(16_000);
      // Категорію й нотатку людина змінила сама, теги ні.
      expect(await extras("tx")).toMatchObject({
        category: "travel",
        note: "відрядження",
      });
      expect((await extras("tx")).tags ?? []).toEqual([]);
    },
  );

  pgIt("суму витрати змінили: пари немає навіть за новою сумою", async () => {
    for (const amount of [90, 80.01]) {
      const receipt = await scan();
      await bank(`tx-${amount}`, { amount: -Math.round(amount * 100) });
      await db.query(
        "UPDATE finyk_manual_expenses SET data_json = jsonb_set(data_json, '{amount}', to_jsonb($2::numeric)) WHERE id = $1",
        [receipt.link.txRef, amount],
      );
    }
    expect(await list()).toEqual([]);
  });

  pgIt("спільна нотатка задовга: окрема причина, без змін", async () => {
    const receipt = await scan();
    await bank("tx");
    await setExtra("finyk_tx_notes", "tx", "а".repeat(NOTE_MAX_LEN));
    await setExtra("finyk_tx_notes", `manual_${receipt.link.txRef}`, "б");
    await expect(decide((await list())[0]!, "same")).rejects.toMatchObject({
      status: 409,
      code: "RECEIPT_BANK_MATCH_NOTE_TOO_LONG",
    });
    expect(await spent()).toBe(16_000);
  });

  pgIt("холд: скасування дає 0, заміна новою операцією дає 80", async () => {
    await scan();
    await bank("hold");
    const [match] = await list();
    await decide(match!, "same");
    await db.query(
      "UPDATE mono_transaction SET deleted_at = NOW() WHERE mono_tx_id = 'hold'",
    );
    expect(await spent()).toBe(0);
    await bank("posted");
    expect(await spent()).toBe(8_000);
    expect(await list()).toEqual([]);
  });

  pgIt(
    "збігом не є інша сума, інший день, надходження чи старий чек",
    async () => {
      const receipt = await scan();
      await bank("sum", { amount: -8_002 });
      await bank("day", { time: "2026-12-17T10:00:00Z" });
      await bank("income", { amount: 8_000 });
      expect(await list()).toEqual([]);
      await bank("ok", { time: "2026-12-16T20:00:00Z" });
      expect(await list()).toHaveLength(1);
      await db.query(
        "UPDATE receipts SET created_at = '2026-12-30T00:00:00Z' WHERE id = $1",
        [receipt.id],
      );
      expect(await list()).toEqual([]);
    },
  );

  pgIt("номер чека від банку прибирає зайвих кандидатів", async () => {
    await scan({
      source: "dps",
      fiscalNum: "4000",
      confidence: null,
      rawPayload: {},
    });
    await bank("near");
    await bank("exact", { time: "2026-12-16T10:00:00Z" });
    await db.query(
      "UPDATE mono_transaction SET receipt_id = '4000' WHERE mono_tx_id = 'exact'",
    );
    expect((await list())[0]!.candidates.map((c) => c.monoTxId)).toEqual([
      "exact",
    ]);
  });

  pgIt("включає чек рівно з опівночі 1 січня за Києвом", async () => {
    const receipt = await scan();
    await bank("tx");
    const setCreatedAt = (createdAt: string) =>
      db.query("UPDATE receipts SET created_at = $2 WHERE id = $1", [
        receipt.id,
        createdAt,
      ]);

    await setCreatedAt("2026-12-31T21:59:59.999Z");
    expect(await list()).toEqual([]);
    await setCreatedAt("2026-12-31T22:00:00.000Z");
    expect(await list()).toMatchObject([{ receiptId: receipt.id }]);
  });

  pgIt("для валютного рахунку порівнює гривневу суму покупки", async () => {
    await scan();
    await bank("hryvnia-purchase", { amount: -200 });
    await bank("foreign-purchase");
    await db.query(
      "UPDATE mono_account SET currency_code = 840 WHERE user_id = $1",
      [USER],
    );
    await db.query(
      `UPDATE mono_transaction SET operation_amount = -8000
        WHERE mono_tx_id = 'hryvnia-purchase'`,
    );
    await db.query(
      `UPDATE mono_transaction SET currency_code = 840
        WHERE mono_tx_id = 'foreign-purchase'`,
    );

    const [match] = await list();
    expect(match?.candidates.map(({ monoTxId }) => monoTxId)).toEqual([
      "hryvnia-purchase",
    ]);
  });

  pgIt("скасування без збереженого обʼєднання повертає 404", async () => {
    const receipt = await scan();
    await bank("tx");

    await expect(undo(receipt.id, "tx")).rejects.toMatchObject({ status: 404 });
    expect(await spent()).toBe(16_000);
    expect(await list()).toMatchObject([{ receiptId: receipt.id }]);
  });

  pgIt(
    "скасування після видалення вихідної витрати зберігає чек на банку",
    async () => {
      const receipt = await scan();
      await bank("tx");
      await decide((await list())[0]!, "same");
      await db.query("DELETE FROM finyk_manual_expenses WHERE id = $1", [
        receipt.link.txRef,
      ]);

      await expect(undo(receipt.id, "tx")).rejects.toMatchObject(STALE);
      expect(await spent()).toBe(8_000);
      expect(await listResponse()).toEqual({
        matches: [],
        merged: [{ receiptId: receipt.id, monoTxId: "tx" }],
      });
    },
  );

  pgIt("відхиляє дробовий id чека до скасування", async () => {
    const receipt = await scan();
    await bank("tx");
    await decide((await list())[0]!, "same");

    await expect(undo(receipt.id + 0.5, "tx")).rejects.toMatchObject({
      status: 400,
    });
    expect(await spent()).toBe(8_000);
  });

  pgIt(
    "час із фото не прочитано: клієнт знає, що показувати лише день",
    async () => {
      await scan({ rawPayload: { time: null } });
      await bank("tx");
      expect((await list())[0]!.timeKnown).toBe(false);
    },
  );

  pgIt("чужий чек: 404, чужа операція не кандидат", async () => {
    await scan();
    await bank("tx");
    const [match] = await list();
    await expect(decide(match!, "same", "tx", OTHER)).rejects.toMatchObject({
      status: 404,
    });
    await bank("theirs", { user: OTHER });
    expect(await list(OTHER)).toEqual([]);
    expect((await list())[0]!.candidates).toHaveLength(1);
  });
});
