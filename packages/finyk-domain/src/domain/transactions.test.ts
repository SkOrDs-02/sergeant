// @vitest-environment jsdom
// Status: Active.
import { describe, it, expect } from "vitest";
import {
  normalizeTransaction,
  normalizeTransactions,
  manualExpenseToTransaction,
  resolveManualExpenseKind,
  filterStatTransactions,
  dedupeAndSortTransactions,
  withManualExpenses,
} from "./transactions.js";
import { INTERNAL_TRANSFER_ID } from "../constants.js";

describe("normalizeTransaction — канонічні поля", () => {
  it("додає date як ISO-рядок з time у секундах", () => {
    const tx = normalizeTransaction({
      id: "x",
      time: 1700000000,
      amount: -1234,
      description: "АТБ",
    });
    expect(typeof tx.date).toBe("string");
    expect(tx.date).toBe(new Date(1700000000 * 1000).toISOString());
  });

  it("приймає мс у time та коректно конвертує у секунди", () => {
    const ms = 1700000000000;
    const tx = normalizeTransaction({ id: "x", time: ms, amount: 0 });
    expect(tx.time).toBe(Math.floor(ms / 1000));
    expect(tx.date).toBe(new Date(ms).toISOString());
  });

  it("приймає ISO-рядок у date і конвертує у time/date", () => {
    const tx = normalizeTransaction({
      id: "x",
      date: "2024-01-15T10:30:00.000Z",
      amount: 100,
    });
    expect(tx.date).toBe("2024-01-15T10:30:00.000Z");
    expect(tx.time).toBe(
      Math.floor(Date.parse("2024-01-15T10:30:00.000Z") / 1000),
    );
  });

  it("підтримує Date, а також старі поля merchantName і comment", () => {
    const date = new Date("2024-01-15T10:30:00.123Z");
    expect(
      normalizeTransaction({
        id: "legacy",
        date,
        merchantName: "  Сільпо ",
        comment: "  Покупки на тиждень ",
      }),
    ).toMatchObject({
      date: "2024-01-15T10:30:00.000Z",
      merchant: "Сільпо",
      note: "Покупки на тиждень",
    });
  });

  it.each([
    new Date(Number.NaN),
    "  ",
    "31.02.2024",
    1e20,
    "100000000000000000000",
  ])("використовує епоху для заданої, але нечитаної дати %#", (date) => {
    expect(normalizeTransaction({ id: "bad-date", date })).toMatchObject({
      time: 0,
      date: "1970-01-01T00:00:00.000Z",
    });
  });

  it.each(["2025-02-29", "2026-04-31T08:00:00+03:00"])(
    "ставить резервний час для неіснуючої дати %s і зберігає операцію",
    (date) => {
      expect(
        normalizeTransaction({ id: "bad-calendar-date", date, amount: -1234 }),
      ).toMatchObject({
        id: "bad-calendar-date",
        amount: -1234,
        time: 0,
        date: "1970-01-01T00:00:00.000Z",
      });
    },
  );

  it("приймає дійсне 29 лютого з часовим поясом", () => {
    expect(
      normalizeTransaction({
        id: "leap-date",
        date: "2024-02-29T00:30:00+03:00",
        amount: -1234,
      }),
    ).toMatchObject({
      id: "leap-date",
      amount: -1234,
      date: "2024-02-28T21:30:00.000Z",
      time: Date.UTC(2024, 1, 28, 21, 30) / 1000,
    });
  });

  it("гарантує amount як number навіть зі string-входу", () => {
    const tx = normalizeTransaction({ id: "x", amount: "12.7" });
    expect(typeof tx.amount).toBe("number");
    expect(tx.amount).toBe(13);
  });

  it("0 для невалідного amount", () => {
    const tx = normalizeTransaction({ id: "x", amount: "abc" });
    expect(tx.amount).toBe(0);
  });

  it("генерує id, якщо його немає", () => {
    const tx = normalizeTransaction({ amount: 100, time: 1700000000 });
    expect(typeof tx.id).toBe("string");
    expect(tx.id.length).toBeGreaterThan(0);
  });

  it("type='expense' для відʼємного amount без явної категорії", () => {
    const tx = normalizeTransaction({ id: "x", amount: -500 });
    expect(tx.type).toBe("expense");
  });

  it("type='income' для додатного amount", () => {
    const tx = normalizeTransaction({ id: "x", amount: 500 });
    expect(tx.type).toBe("income");
  });

  it("type='transfer' для INTERNAL_TRANSFER_ID, незалежно від суми", () => {
    const tx = normalizeTransaction({
      id: "x",
      amount: -100,
      categoryId: INTERNAL_TRANSFER_ID,
    });
    expect(tx.type).toBe("transfer");
  });

  it("повертає merchant з description для mono-джерела", () => {
    const tx = normalizeTransaction(
      { id: "x", amount: -100, description: "Сільпо" },
      { source: "monobank" },
    );
    expect(tx.merchant).toBe("Сільпо");
  });

  it("note береться з description для manual", () => {
    const tx = normalizeTransaction(
      { id: "x", amount: -100, description: "Кава" },
      { source: "manual" },
    );
    expect(tx.note).toBe("Кава");
  });

  it("явні merchant і note мають перевагу", () => {
    const tx = normalizeTransaction({
      id: "x",
      amount: -100,
      description: "Опис",
      merchant: "Magaz",
      note: "коментар",
    });
    expect(tx.merchant).toBe("Magaz");
    expect(tx.note).toBe("коментар");
  });
});

describe("normalizeTransaction — джерела", () => {
  it("'monobank' → 'mono'", () => {
    const tx = normalizeTransaction(
      { id: "x", amount: 1 },
      { source: "monobank" },
    );
    expect(tx.source).toBe("mono");
    expect(tx._source).toBe("monobank"); // legacy збережено
  });

  it("'privatbank' → 'import'", () => {
    const tx = normalizeTransaction(
      { id: "x", amount: 1 },
      { source: "privatbank" },
    );
    expect(tx.source).toBe("import");
    expect(tx._source).toBe("privatbank");
  });

  it("'manual' лишається 'manual'", () => {
    const tx = normalizeTransaction(
      { id: "x", amount: 1 },
      { source: "manual" },
    );
    expect(tx.source).toBe("manual");
  });

  it("'ai' лишається 'ai'", () => {
    const tx = normalizeTransaction({ id: "x", amount: 1 }, { source: "ai" });
    expect(tx.source).toBe("ai");
  });

  it("невідоме джерело → 'import'", () => {
    const tx = normalizeTransaction({ id: "x", amount: 1 });
    expect(tx.source).toBe("import");
  });
});

describe("normalizeTransaction — back-compat поля", () => {
  it("зберігає _accountId, _manual, _manualId для UI", () => {
    const tx = normalizeTransaction(
      { id: "x", amount: -100, manual: true, manualId: "m1" },
      { source: "manual", accountId: "acc-1" },
    );
    expect(tx._accountId).toBe("acc-1");
    expect(tx._manual).toBe(true);
    expect(tx._manualId).toBe("m1");
    expect(tx.accountId).toBe("acc-1");
  });

  it("description і mcc лишаються як в legacy-форматі", () => {
    const tx = normalizeTransaction({
      id: "x",
      amount: -100,
      description: "АТБ",
      mcc: 5411,
    });
    expect(tx.description).toBe("АТБ");
    expect(tx.mcc).toBe(5411);
  });

  it("нормалізує биті date/mcc і бере category з raw", () => {
    const tx = normalizeTransaction({
      id: "x",
      amount: 1,
      date: "not-a-date",
      mcc: "not-a-number",
      raw: { category: "food" },
    });
    expect(tx.mcc).toBe(0);
    expect(tx.categoryId).toBe("food");
    expect(Number.isFinite(tx.time)).toBe(true);
  });
});

describe("normalizeTransactions / dedupeAndSortTransactions", () => {
  it("normalize-ить масив", () => {
    const list = normalizeTransactions([
      { id: "a", time: 1, amount: 1 },
      { id: "b", time: 2, amount: -1 },
    ]);
    expect(list).toHaveLength(2);
    expect(list[0]!.source).toBe("import");
  });

  it("дедуплікує за id та сортує за time desc", () => {
    const result = dedupeAndSortTransactions([
      { id: "a", time: 1, amount: 1 },
      { id: "a", time: 1, amount: 999 }, // дубль
      { id: "b", time: 5, amount: 2 },
    ]);
    expect(result.map((t) => t.id)).toEqual(["b", "a"]);
  });

  it("толерує null/undefined/не-обʼєкти у вхідному списку", () => {
    const result = dedupeAndSortTransactions([
      null,
      undefined,
      "garbage",
      42,
      { id: "a", time: 3, amount: 1 },
    ] as never);
    expect(result).toHaveLength(1);
    expect(result[0]!.id).toBe("a");
  });

  it("повертає порожній масив для не-масиву", () => {
    expect(dedupeAndSortTransactions(null)).toEqual([]);
    expect(dedupeAndSortTransactions(undefined)).toEqual([]);
    expect(dedupeAndSortTransactions({} as never)).toEqual([]);
  });

  it("фільтрує статистичні виключення через Set або iterable", () => {
    const tx = normalizeTransactions([
      { id: "a", time: 1, amount: 1 },
      { id: "b", time: 2, amount: 2 },
    ]);
    expect(filterStatTransactions(tx, new Set(["a"])).map((x) => x.id)).toEqual(
      ["b"],
    );
    expect(filterStatTransactions(tx, ["b"])).toEqual([tx[0]]);
    expect(filterStatTransactions(null, null)).toEqual([]);
  });
});

describe("manualExpenseToTransaction", () => {
  it("конвертує гривні в копійки зі знаком витрати", () => {
    const tx = manualExpenseToTransaction({
      id: "1",
      date: "2024-06-15T12:00:00.000Z",
      description: "Кава",
      amount: 75,
      category: "food",
    });
    expect(tx.amount).toBe(-7500);
    expect(tx.source).toBe("manual");
    expect(tx.type).toBe("expense");
    expect(tx.categoryId).toBe("food");
    expect(tx._manual).toBe(true);
    expect(tx._manualId).toBe("1");
    expect(tx.id).toBe("manual_1");
  });

  it("обробляє відсутній amount як 0", () => {
    const tx = manualExpenseToTransaction({
      id: "2",
      date: "2024-06-15T12:00:00.000Z",
    });
    expect(tx.amount).toBe(0);
  });

  it("kind: income → конвертує гривні в копійки зі знаком надходження", () => {
    const tx = manualExpenseToTransaction({
      id: "3",
      date: "2024-06-15T12:00:00.000Z",
      description: "Зарплата",
      amount: 5000,
      category: "salary",
      kind: "income",
    });
    expect(tx.amount).toBe(500000);
    expect(tx.type).toBe("income");
  });

  it("запис без kind (старі дані) лишається expense — без міграції", () => {
    const tx = manualExpenseToTransaction({
      id: "4",
      date: "2024-06-15T12:00:00.000Z",
      amount: 100,
    });
    expect(tx.amount).toBe(-10000);
  });

  it("легасі поле type: income (HubChat-записи до появи kind) читається як income", () => {
    const tx = manualExpenseToTransaction({
      id: "5",
      date: "2024-06-15T12:00:00.000Z",
      amount: 5000,
      type: "income",
    });
    expect(tx.amount).toBe(500000);
  });
});

describe("resolveManualExpenseKind", () => {
  it("kind має пріоритет над type", () => {
    expect(resolveManualExpenseKind({ kind: "expense", type: "income" })).toBe(
      "expense",
    );
  });

  it("type: income — fallback, коли kind відсутній", () => {
    expect(resolveManualExpenseKind({ type: "income" })).toBe("income");
  });

  it("без kind і type — за замовчуванням expense", () => {
    expect(resolveManualExpenseKind({})).toBe("expense");
    expect(resolveManualExpenseKind(null)).toBe("expense");
    expect(resolveManualExpenseKind(undefined)).toBe("expense");
  });
});

describe("withManualExpenses", () => {
  const bank = [
    { id: "bank-1", time: 1_750_000_000, amount: -12345, description: "АТБ" },
  ] as never[];

  it("повертає банківський потік без змін, коли ручних витрат немає", () => {
    expect(withManualExpenses(bank, []).map((t) => t.id)).toEqual(["bank-1"]);
    expect(withManualExpenses(bank, null).map((t) => t.id)).toEqual(["bank-1"]);
  });

  it("домержує ручні витрати як операції", () => {
    const merged = withManualExpenses(bank, [
      { id: "cash-1", amount: 42, kind: "expense", category: "food" },
    ] as never[]);
    expect(merged.map((t) => t.id)).toEqual(["bank-1", "manual_cash-1"]);
    // Витрата лишається відʼємною, як і в решті потоку.
    expect(merged[1]?.amount).toBe(-4200);
  });

  it("не звужує вікно — минулі місяці лишаються у списку", () => {
    const merged = withManualExpenses([], [
      { id: "old", amount: 10, kind: "expense", date: "2020-01-01" },
    ] as never[]);
    expect(merged).toHaveLength(1);
  });

  it("витримує null замість потоку операцій", () => {
    expect(withManualExpenses(null, null)).toEqual([]);
  });
});
