// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { handleQueryFinykAction } from "./queryFinykActions";
import {
  __setFinykSqliteStateCacheForTests,
  clearFinykSqliteCache,
} from "../../../modules/finyk/lib/sqliteReader";
import {
  __setFinykMonoMirrorCacheForTests,
  clearFinykMonoMirrorCache,
} from "../../../modules/finyk/lib/monoMirrorReader";
import type { ManualExpense } from "../../../modules/finyk/hooks/useStorage.types";
import type { ChatAction } from "./types";

beforeEach(() => {
  localStorage.clear();
  clearFinykSqliteCache();
  clearFinykMonoMirrorCache();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-04-22T12:00:00"));
});
afterEach(() => {
  localStorage.clear();
  clearFinykSqliteCache();
  clearFinykMonoMirrorCache();
  vi.useRealTimers();
});

function call(action: ChatAction): string {
  const out = handleQueryFinykAction(action);
  if (out == null) {
    throw new Error(`handler returned ${typeof out}, expected string|object`);
  }
  return typeof out === "string" ? out : out.result;
}

it("маршрутизує запит списку активів до виконавця Фініка", () => {
  __setFinykSqliteStateCacheForTests({
    manualAssets: [
      { id: "a1", name: "Депозит", amount: 50000, currency: "UAH" },
    ],
  });
  const out = call({ name: "list_finyk_items", input: { kind: "assets" } });
  expect(out).toContain("Депозит");
  expect(out).toContain("id:a1");
});

/**
 * Seed manual (грн) + bank (kopiykas) transactions for a deterministic
 * dataset. Manual expenses come from the canonical SQLite warm cache
 * (the executors read it off-React, not LS); bank txs from the Mono mirror.
 */
function seed(): void {
  __setFinykSqliteStateCacheForTests({
    manualExpenses: [
      {
        id: "m_atb",
        date: "2026-04-10",
        description: "АТБ",
        amount: 200,
        category: "food",
      },
      {
        id: "m_kava",
        date: "2026-04-15",
        description: "Кава",
        amount: 50,
        category: "restaurant",
      },
      {
        id: "m_salary",
        date: "2026-04-01",
        description: "Зарплата",
        amount: 5000,
        category: "",
        type: "income",
      },
      {
        id: "m_march",
        date: "2026-03-12",
        description: "АТБ",
        amount: 120,
        category: "food",
      },
    ] as unknown as ManualExpense[],
  });
  __setFinykMonoMirrorCacheForTests({
    transactions: [
      {
        id: "b_silpo",
        date: "2026-04-20",
        description: "Сільпо",
        amount: -30000,
        category: "food",
      },
      {
        id: "b_taxi",
        date: "2026-04-18",
        merchant: "Bolt",
        amount: -15000,
        category: "transport",
      },
    ] as never[],
  });
}

// ---------------------------------------------------------------------------
// query_transactions
// ---------------------------------------------------------------------------
describe("query_transactions", () => {
  it("happy: finds by text query with count and sum", () => {
    seed();
    const out = call({ name: "query_transactions", input: { query: "АТБ" } });
    expect(typeof out).toBe("string");
    expect(out).toContain("m_atb");
    expect(out).toMatch(/сум/i);
  });

  it("happy: filters by type=income", () => {
    seed();
    const out = call({ name: "query_transactions", input: { type: "income" } });
    expect(out).toContain("m_salary");
    expect(out).not.toContain("m_atb");
  });

  it("happy: filters by category and respects date range", () => {
    seed();
    const out = call({
      name: "query_transactions",
      input: {
        category: "food",
        date_from: "2026-04-01",
        date_to: "2026-04-30",
      },
    });
    expect(out).toContain("m_atb");
    expect(out).toContain("b_silpo");
    expect(out).not.toContain("m_march"); // March excluded by date range
  });

  it("зберігає копійки: 12345 копійок → «123,45 грн» (PILOT-20260905-AI-1)", () => {
    seed();
    __setFinykMonoMirrorCacheForTests({
      transactions: [
        {
          id: "b_exact",
          date: "2026-04-21",
          description: "Кава",
          amount: -12345,
        },
      ] as never[],
    });
    const out = call({
      name: "query_transactions",
      input: { query: "b_exact" },
    });
    expect(out).toContain("123,45 грн");
    expect(out).not.toMatch(/(?<![\d,])123 грн/);
  });

  it("error: no filters returns guidance string", () => {
    seed();
    const out = call({ name: "query_transactions", input: {} });
    expect(out).toContain("фільтр");
  });

  it("фільтрує ручні й банківські суми, а ліміт скорочує лише список", () => {
    seed();
    const out = call({
      name: "query_transactions",
      input: { amount: "175", amount_tolerance: "-25", limit: "1" },
    });
    expect(out).toContain(
      "Знайдено 2 операц. на суму 350 грн (показано 1 з 2)",
    );
    expect(out).toContain("m_atb:");
    expect(out).not.toContain("b_taxi:");
    expect(out).not.toContain("b_silpo:");
  });

  it("відкидає нечислову суму та застосовує верхню дату включно", () => {
    seed();
    const out = call({
      name: "query_transactions",
      input: { type: "витрата", amount: "не число", date_to: "2026-04-10" },
    });
    expect(out).toContain("Знайдено 2 операц. на суму 320 грн");
    expect(out).toContain("m_march:");
    expect(out).toContain("m_atb:");
    expect(out).not.toContain("m_kava:");
    expect(out).not.toContain("m_salary:");
  });

  it("операцію без дати можна знайти за описом, але вона не входить у період", () => {
    __setFinykSqliteStateCacheForTests({
      manualExpenses: [
        {
          id: "legacy",
          date: "",
          description: "Книга",
          amount: 80,
          category: "shopping",
        },
      ],
    });
    expect(
      call({
        name: "query_transactions",
        input: { query: "книга", amount: "" },
      }),
    ).toContain("legacy: без дати · 80 грн");
    expect(
      call({
        name: "query_transactions",
        input: { query: "книга", date_to: "2026-04-30" },
      }),
    ).toContain("не знайдено");
  });

  it("shape: no matches is a non-empty string", () => {
    seed();
    const out = call({
      name: "query_transactions",
      input: { query: "неіснуюче" },
    });
    expect(typeof out).toBe("string");
    expect(out.length).toBeGreaterThan(0);
    expect(out).toContain("не знайдено");
  });
});

// ---------------------------------------------------------------------------
// aggregate_spending
// ---------------------------------------------------------------------------
describe("aggregate_spending", () => {
  it("happy: groups expenses by category for default (current month)", () => {
    seed();
    const out = call({ name: "aggregate_spending", input: {} });
    expect(out).toContain("Витрати");
    expect(out).toContain("грн");
    // food = m_atb(200) + b_silpo(300) = 500 within April
    expect(out).toMatch(/500/);
  });

  it("happy: groups by day", () => {
    seed();
    const out = call({
      name: "aggregate_spending",
      input: {
        group_by: "day",
        date_from: "2026-04-01",
        date_to: "2026-04-30",
      },
    });
    expect(out).toContain("2026-04-20");
    expect(out).toContain("днями");
  });

  it("happy: type=income reports income title", () => {
    seed();
    const out = call({
      name: "aggregate_spending",
      input: { type: "income", date_from: "2026-04-01", date_to: "2026-04-30" },
    });
    expect(out).toContain("Дохід");
    expect(out).toContain("5\u00A0000");
  });

  it("error: empty range returns no-data message", () => {
    seed();
    const out = call({
      name: "aggregate_spending",
      input: { date_from: "2020-01-01", date_to: "2020-01-31" },
    });
    expect(out).toContain("Немає");
  });

  it("shape: result is a non-empty string", () => {
    seed();
    const out = call({
      name: "aggregate_spending",
      input: { group_by: "merchant" },
    });
    expect(typeof out).toBe("string");
    expect(out.length).toBeGreaterThan(0);
  });

  it.each([
    ["тиждень", "тижнями з 4 груп: 2026-04-20: 300 грн (1)"],
    ["місяць", "місяцями з 2 груп: 2026-04: 700 грн (4)"],
    ["мерчант", "мерчантами з 4 груп: АТБ: 320 грн (2)"],
  ] as const)(
    "показує головну групу «%s» і зберігає повну суму",
    (group_by, breakdown) => {
      seed();
      const out = call({
        name: "aggregate_spending",
        input: {
          group_by,
          type: "витрати",
          top: 1,
          date_from: "2026-03-01",
          date_to: "2026-04-30",
        },
      });
      expect(out).toContain("820 грн усього (5 операц.)");
      expect(out.split(" Розбивка за ")[1]).toBe(breakdown);
    },
  );
});

// ---------------------------------------------------------------------------
// compare_periods
// ---------------------------------------------------------------------------
describe("compare_periods", () => {
  it.each([
    ["04", "03", "+5\u00A0000 грн (+100%)"],
    ["03", "04", "-5\u00A0000 грн (-100%)"],
    ["02", "03", "+0 грн (+0%)"],
  ] as const)(
    "порівнює доходи за місяці %s і %s з нульовим періодом",
    (a, b, delta) => {
      seed();
      const out = call({
        name: "compare_periods",
        input: {
          period_a_from: `2026-${a}-01`,
          period_a_to: `2026-${a}-28`,
          period_b_from: `2026-${b}-01`,
          period_b_to: `2026-${b}-28`,
          metric: "дохід",
        },
      });
      expect(out).toMatch(/^Дохід: A/);
      expect(out.endsWith(`Різниця (A − B): ${delta}.`)).toBe(true);
    },
  );

  it("happy: compares spending across two months", () => {
    seed();
    const out = call({
      name: "compare_periods",
      input: {
        period_a_from: "2026-04-01",
        period_a_to: "2026-04-30",
        period_b_from: "2026-03-01",
        period_b_to: "2026-03-31",
      },
    });
    expect(out).toContain("Різниця");
    expect(out).toContain("%");
    // April expenses (200+50+300+150=700) vs March (120)
    expect(out).toMatch(/700/);
    expect(out).toMatch(/120/);
  });

  it("happy: metric=count compares transaction counts", () => {
    seed();
    const out = call({
      name: "compare_periods",
      input: {
        period_a_from: "2026-04-01",
        period_a_to: "2026-04-30",
        period_b_from: "2026-03-01",
        period_b_to: "2026-03-31",
        metric: "count",
      },
    });
    expect(out).toContain("Кількість");
    expect(out).toContain("операц.");
  });

  it("error: missing period bounds returns guidance", () => {
    const out = call({
      name: "compare_periods",
      input: { period_a_from: "2026-04-01", period_a_to: "2026-04-30" },
    });
    expect(out).toContain("Потрібні обидва періоди");
  });

  it("shape: result is a non-empty string", () => {
    seed();
    const out = call({
      name: "compare_periods",
      input: {
        period_a_from: "2026-04-01",
        period_a_to: "2026-04-30",
        period_b_from: "2026-04-01",
        period_b_to: "2026-04-30",
      },
    });
    expect(typeof out).toBe("string");
    expect(out.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// txSource regression — AI/server manual expenses carry a server UUID id
// (no `m_` prefix). The old prefix heuristic misclassified them as bank
// rows, so direction came from amount-sign instead of `type`, counting an
// expense (positive amount + type:"expense") as income.
// ---------------------------------------------------------------------------
describe("aggregate_spending · AI-created manual expense (UUID id)", () => {
  it("counts a UUID-id expense as expense, not income", () => {
    __setFinykSqliteStateCacheForTests({
      manualExpenses: [
        {
          id: "5f3c9b2e-1a4d-4c7e-9f21-abc123def456",
          date: "2026-04-12",
          description: "AI витрата",
          amount: 320,
          category: "food",
          type: "expense",
        },
      ] as unknown as ManualExpense[],
    });
    const expense = call({
      name: "aggregate_spending",
      input: {
        type: "expense",
        date_from: "2026-04-01",
        date_to: "2026-04-30",
      },
    });
    expect(expense).toContain("Витрати");
    expect(expense).toMatch(/320/); // грн, not kopiyka-divided

    const income = call({
      name: "aggregate_spending",
      input: { type: "income", date_from: "2026-04-01", date_to: "2026-04-30" },
    });
    expect(income).toContain("Немає доходів");
  });
});

// ---------------------------------------------------------------------------
// W1-CANON-AGG стадія 2b — два всесвіти: статистика і пошук
// ---------------------------------------------------------------------------
describe("канонічний excluded-set і спліти (стадія 2b)", () => {
  /**
   * 1000 грн зі сплітом 600 «їжа» + 400 «внутрішній переказ» → у витрати
   * має піти 600. Решта рядків — по одному представнику кожної з чотирьох
   * частин канонічного excluded-set.
   */
  function seedExcluded(): void {
    __setFinykSqliteStateCacheForTests({
      manualExpenses: [
        {
          id: "m_cash",
          date: "2026-04-14",
          description: "Ринок",
          amount: 250,
          category: "food",
        },
      ] as unknown as ManualExpense[],
      txCategories: { b_split: "food", b_transfer: "internal_transfer" },
      txSplits: {
        b_split: [
          { categoryId: "food", amount: 600 },
          { categoryId: "internal_transfer", amount: 400 },
        ],
      } as never,
      hiddenTransactions: ["b_hidden"],
      receivables: [{ id: "r1", linkedTxIds: ["b_recv"] }] as never,
      excludedStatTxIds: ["b_excl"],
    });
    __setFinykMonoMirrorCacheForTests({
      transactions: [
        { id: "b_split", date: "2026-04-10", amount: -100000 },
        { id: "b_excl", date: "2026-04-11", amount: -20000 },
        { id: "b_transfer", date: "2026-04-12", amount: -50000 },
        { id: "b_recv", date: "2026-04-13", amount: -25000 },
        { id: "b_hidden", date: "2026-04-14", amount: -15000 },
      ] as never[],
    });
  }

  const APRIL = { date_from: "2026-04-01", date_to: "2026-04-30" };

  it("aggregate_spending: 850 грн = спліт-частка 600 + готівка 250", () => {
    seedExcluded();
    const out = call({ name: "aggregate_spending", input: { ...APRIL } });
    // Без фіксу було б 1900: спліт цілком (1000) + виключені (200 + 500 + 250)
    // + готівка (250). Кожен з чотирьох excluded-рядків мусить випасти, а
    // спліт — увійти лише не-переказною часткою.
    expect(out).toContain("850 грн усього (2 операц.)");
  });

  it("compare_periods рахує по тому самому всесвіту", () => {
    seedExcluded();
    const out = call({
      name: "compare_periods",
      input: {
        period_a_from: "2026-04-01",
        period_a_to: "2026-04-30",
        period_b_from: "2026-03-01",
        period_b_to: "2026-03-31",
      },
    });
    expect(out).toContain("= 850 грн");
  });

  it("query_transactions лишається всесвітом ПОШУКУ — знаходить виключене", () => {
    seedExcluded();
    const out = call({
      name: "query_transactions",
      input: { query: "b_transfer" },
    });
    // Виключення зі статистики не робить транзакцію невидимою для пошуку:
    // «де мій переказ на 500?» мусить давати відповідь. Ховається лише
    // `hidden` — і це єдина різниця між двома всесвітами.
    expect(out).toContain("b_transfer");
    expect(out).toContain("500 грн");
  });

  it("query_transactions не застосовує спліт до суми рядка", () => {
    seedExcluded();
    const out = call({
      name: "query_transactions",
      input: { query: "b_split" },
    });
    // Фактичне списання — 1000 грн, а не статистична частка 600.
    expect(out).toContain("1 000 грн");
  });
});

// Ручний запис список Операцій ховає і виключає під `manual_<id>`, а чат
// оперує сирим id: без звірки обох форм виключена витрата рахувалась у чаті.
describe("ручний запис, прихований або виключений у списку Операцій", () => {
  it("не входить у суму aggregate_spending і не знаходиться пошуком", () => {
    __setFinykSqliteStateCacheForTests({
      manualExpenses: [
        { id: "m_food", date: "2026-04-10", amount: 200, category: "food" },
        { id: "m_repair", date: "2026-04-11", amount: 5000, category: "food" },
        { id: "m_secret", date: "2026-04-12", amount: 700, category: "food" },
      ] as unknown as ManualExpense[],
      excludedStatTxIds: ["manual_m_repair"],
      hiddenTransactions: ["manual_m_secret"],
    });
    const APRIL = { date_from: "2026-04-01", date_to: "2026-04-30" };
    expect(call({ name: "aggregate_spending", input: APRIL })).toContain(
      "200 грн усього (1 операц.)",
    );
    expect(
      call({ name: "query_transactions", input: { query: "m_secret" } }),
    ).toBe("Операцій за цими фільтрами не знайдено.");
  });
});

// ---------------------------------------------------------------------------
// CALC-1 (2026-09-01 product audit) — manual `internal_transfer` must not
// count as an expense in `aggregate_spending` / `compare_periods`. Before
// the fix, `readStatTransactions()` built the excluded-set WITHOUT the
// `transactions` field — the only signal that carries a MANUAL transfer's
// tag (bank transfers are tagged via `txCategories`, manual ones only on
// the record itself). Same universe as Overview/Operations (`useStorage.ts`,
// PR #1000) and `useFinykInsights.ts` (CALC-2) must agree.
// ---------------------------------------------------------------------------
describe("CALC-1 — manual internal_transfer excluded from chat aggregation", () => {
  function seedWithManualTransfer(): void {
    __setFinykSqliteStateCacheForTests({
      manualExpenses: [
        {
          id: "m_groceries",
          date: "2026-04-10",
          description: "АТБ",
          amount: 200,
          category: "food",
        },
        {
          id: "m_transfer",
          date: "2026-04-12",
          description: "Переказ на картку заощаджень",
          amount: 1000,
          category: "internal_transfer",
        },
      ] as unknown as ManualExpense[],
    });
  }

  it("aggregate_spending excludes the manual transfer (only groceries count)", () => {
    seedWithManualTransfer();
    const out = call({
      name: "aggregate_spending",
      input: { date_from: "2026-04-01", date_to: "2026-04-30" },
    });
    // Без фіксу було б 1200 (200 + 1000 переказ, порахований витратою).
    expect(out).toContain("200 грн усього (1 операц.)");
    expect(out).not.toMatch(/1200/);
  });

  it("compare_periods excludes the manual transfer from the measured total", () => {
    seedWithManualTransfer();
    const out = call({
      name: "compare_periods",
      input: {
        period_a_from: "2026-04-01",
        period_a_to: "2026-04-30",
        period_b_from: "2026-03-01",
        period_b_to: "2026-03-31",
      },
    });
    expect(out).toContain("A (2026-04-01 – 2026-04-30) = 200 грн");
  });
});

// ---------------------------------------------------------------------------
// Категорія операції — канонічний резолв. Регресія «Без категорії: 12 967 грн
// (29)» на звичайному тижні Monobank: виконавець брав `txCategories[id] ||
// tx.category`, а банківська транзакція поля `category` не має (лише `mcc` /
// `categoryId` / опис), тож у категорію потрапляли тільки вручну
// перекатегоризовані операції, а решта падала в «Без категорії».
// ---------------------------------------------------------------------------
describe("категорія операції — той самий резолв, що в UI і HubChat-контексті", () => {
  const APRIL = { date_from: "2026-04-01", date_to: "2026-04-30" };

  /** Реальна форма банківського рядка: без `category`, лише mcc/опис/categoryId. */
  function seedBank(): void {
    __setFinykMonoMirrorCacheForTests({
      transactions: [
        {
          id: "b_mcc",
          date: "2026-04-20",
          description: "ФОП Іваненко",
          mcc: 5411,
          amount: -30000,
        },
        {
          id: "b_kw",
          date: "2026-04-18",
          description: "Bolt",
          mcc: 0,
          amount: -15000,
        },
        {
          id: "b_slug",
          date: "2026-04-17",
          description: "Квиток",
          mcc: 0,
          categoryId: "entertainment",
          amount: -20000,
        },
        {
          id: "b_unknown",
          date: "2026-04-16",
          description: "Невідомо",
          mcc: 0,
          amount: -10000,
        },
      ] as never[],
    });
  }

  it("aggregate_spending: банківська операція групується за MCC / ключовим словом / серверним слагом", () => {
    seedBank();
    const out = call({
      name: "aggregate_spending",
      input: { ...APRIL },
    });
    expect(out).toContain("Продукти: 300 грн (1)"); // лише MCC 5411
    expect(out).toContain("Транспорт: 150 грн (1)"); // лише ключове слово
    expect(out).toContain("Розваги: 200 грн (1)"); // серверний categoryId
    expect(out).toContain("Інше: 100 грн (1)"); // канонічний фолбек
    expect(out).not.toContain("Без категорії");
  });

  it("aggregate_spending: ручна перекатегоризація має пріоритет над MCC", () => {
    seedBank();
    __setFinykSqliteStateCacheForTests({
      txCategories: { b_mcc: "restaurant" },
    });
    const out = call({ name: "aggregate_spending", input: { ...APRIL } });
    expect(out).toContain("Кафе та ресторани: 300 грн (1)");
    expect(out).not.toContain("Продукти");
  });

  it("aggregate_spending: ручна витрата зі збереженим id категорії і легасі-підписом", () => {
    __setFinykSqliteStateCacheForTests({
      manualExpenses: [
        {
          id: "m_cafe",
          date: "2026-04-10",
          description: "Обід",
          amount: 80,
          category: "cafe",
        },
        {
          id: "m_legacy",
          date: "2026-04-11",
          description: "Ринок",
          amount: 120,
          // Ери 1–2: у сховищі лежить український підпис, а не слаг.
          category: "їжа",
        },
      ] as unknown as ManualExpense[],
    });
    const out = call({ name: "aggregate_spending", input: { ...APRIL } });
    expect(out).toContain("Кафе та ресторани: 80 грн (1)");
    expect(out).toContain("Продукти: 120 грн (1)");
    expect(out).not.toContain("Без категорії");
  });

  it("aggregate_spending: користувацька категорія (override банківської і ручна)", () => {
    seedBank();
    __setFinykSqliteStateCacheForTests({
      customCategories: [{ id: "cust_pets", label: "Улюбленці" }] as never,
      txCategories: { b_unknown: "cust_pets" },
      manualExpenses: [
        {
          id: "m_pet",
          date: "2026-04-12",
          description: "Корм",
          amount: 60,
          category: "cust_pets",
        },
      ] as unknown as ManualExpense[],
    });
    const out = call({ name: "aggregate_spending", input: { ...APRIL } });
    expect(out).toContain("Улюбленці: 160 грн (2)"); // 100 банк + 60 ручна
    expect(out).not.toContain("cust_pets"); // жодних сирих слагів у тексті
  });

  it("aggregate_spending type=income: надходження без категорії резолвиться з опису", () => {
    __setFinykSqliteStateCacheForTests({
      manualExpenses: [
        {
          id: "m_salary",
          date: "2026-04-01",
          description: "Зарплата",
          amount: 5000,
          category: "",
          type: "income",
        },
      ] as unknown as ManualExpense[],
    });
    const out = call({
      name: "aggregate_spending",
      input: { type: "income", ...APRIL },
    });
    expect(out).toContain("Зарплата: 5 000 грн (1)");
    expect(out).not.toContain("Без категорії");
  });

  it("query_transactions: фільтр category і підпис у списку йдуть через той самий резолв", () => {
    seedBank();
    const out = call({
      name: "query_transactions",
      input: { category: "Продукти", ...APRIL },
    });
    expect(out).toContain("b_mcc");
    expect(out).not.toContain("b_kw");
    expect(out).toContain("· Продукти");

    // Фільтр за id категорії теж працює для банківського рядка без `category`.
    const byId = call({
      name: "query_transactions",
      input: { category: "transport", ...APRIL },
    });
    expect(byId).toContain("b_kw");
    expect(byId).toContain("· Транспорт");
    expect(byId).not.toContain("b_mcc");
  });
});

// ---------------------------------------------------------------------------
// Підпис періоду. «28 вер 2026 – 1 жов 2026» — зайвий рік у діапазоні
// поточного року: `todayKey` не доходив до `formatDayRangeUk`, а без нього
// рік дописується завжди. Системний час у тестах — 2026-04-22.
// ---------------------------------------------------------------------------
describe("aggregate_spending · підпис періоду", () => {
  it("діапазон поточного року не дописує рік, «сьогодні» лишається датою", () => {
    seed();
    const out = call({
      name: "aggregate_spending",
      input: { date_from: "2026-03-28", date_to: "2026-04-22" },
    });
    // 2026-04-22 — «сьогодні»: у діапазоні це все одно дата, не слово.
    expect(out).toContain("Витрати за 28 бер – 22 кві:");
    expect(out).not.toContain("2026");
  });

  it("один день поточного року — без року й без «сьогодні»", () => {
    seed();
    const out = call({
      name: "aggregate_spending",
      input: { date_from: "2026-04-20", date_to: "2026-04-20" },
    });
    expect(out).toContain("Витрати за 20 кві:");
    expect(out).not.toContain("2026");
  });

  it("рік лишається там, де він відрізняється від поточного", () => {
    seed();
    const out = call({
      name: "aggregate_spending",
      input: { date_from: "2025-12-28", date_to: "2026-01-03" },
    });
    expect(out).toBe("Немає витрат за період 28 гру 2025 – 3 січ.");
  });
});

// ---------------------------------------------------------------------------
// router
// ---------------------------------------------------------------------------
describe("handleQueryFinykAction router", () => {
  it("returns undefined for non-query actions (falls through dispatch chain)", () => {
    const out = handleQueryFinykAction({
      name: "create_transaction",
      input: { amount: 100 },
    } as ChatAction);
    expect(out).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Підтверджене повернення (рішення власника 2026-11-29)
// ---------------------------------------------------------------------------
describe("повернення в тулзах чату", () => {
  const APRIL = { date_from: "2026-04-01", date_to: "2026-04-30" };
  const sec = (iso: string) => Math.floor(Date.parse(iso) / 1000);
  function seedRefund(): void {
    __setFinykSqliteStateCacheForTests({
      txCategories: {
        b_p: "shopping",
        b_f: "food",
        b_r: "refund:shopping|prev:salary",
      },
      excludedStatTxIds: ["b_r"],
    });
    __setFinykMonoMirrorCacheForTests({
      transactions: [
        {
          id: "b_p",
          date: "2026-03-20",
          time: sec("2026-03-20T12:00:00+02:00"),
          description: "Shop",
          amount: -100000,
        },
        {
          id: "b_f",
          date: "2026-04-12",
          time: sec("2026-04-12T12:00:00+03:00"),
          description: "Food",
          amount: -200000,
        },
        {
          id: "b_r",
          date: "2026-04-10",
          time: sec("2026-04-10T12:00:00+03:00"),
          description: "Shop refund",
          amount: 100000,
        },
      ] as never[],
    });
  }

  it("надлишок повернення не зменшує інші категорії: квітень 2000", () => {
    seedRefund();
    const out = call({
      name: "aggregate_spending",
      input: { date_from: "2026-04-01", date_to: "2026-04-30" },
    });
    expect(out).toMatch(/2\s000 грн усього/);
  });

  function seedSplitRefund(
    splits = [
      { categoryId: "food", amount: 600 },
      { categoryId: "shopping", amount: 250 },
      { categoryId: "shopping", amount: 150 },
      { categoryId: "internal_transfer", amount: 250 },
    ],
    refund = { categoryId: "shopping", amountMinor: 10_000 },
    manualExpenses: ManualExpense[] = [],
  ): void {
    __setFinykSqliteStateCacheForTests({
      manualExpenses,
      txCategories: {
        b_march: refund.categoryId,
        b_split: "food",
        b_refund: `refund:${refund.categoryId}`,
      },
      txSplits: { b_split: splits },
      excludedStatTxIds: ["b_refund"],
    });
    __setFinykMonoMirrorCacheForTests({
      transactions: [
        {
          id: "b_march",
          date: "2026-03-20",
          time: sec("2026-03-20T12:00:00+02:00"),
          description: "Покупки в березні",
          amount: -refund.amountMinor,
        },
        {
          id: "b_split",
          date: "2026-04-12",
          time: sec("2026-04-12T12:00:00+03:00"),
          description: "Продукти й покупки",
          amount: -100 * splits.reduce((sum, part) => sum + part.amount, 0),
        },
        {
          id: "b_refund",
          date: "2026-04-14",
          time: sec("2026-04-14T12:00:00+03:00"),
          description: "Повернення березневої покупки",
          amount: refund.amountMinor,
        },
      ] as never[],
    });
  }

  it("розподіляє розбиту покупку між категоріями і знімає повернення з покупок", () => {
    seedSplitRefund();
    const out = call({
      name: "aggregate_spending",
      input: { group_by: "category", ...APRIL },
    });

    expect(out).toContain("900 грн усього (1 операц.)");
    expect(out).toMatch(
      /Розбивка за категоріями: Продукти: 600 грн \(1\); Покупки: 300 грн \(1\)$/,
    );
  });

  it("зберігає чисті витрати за днями та не зараховує повернення в доходи", () => {
    seedSplitRefund();
    const expenses = call({
      name: "aggregate_spending",
      input: { group_by: "day", ...APRIL },
    });
    const income = call({
      name: "aggregate_spending",
      input: { type: "income", ...APRIL },
    });
    const comparison = call({
      name: "compare_periods",
      input: {
        period_a_from: APRIL.date_from,
        period_a_to: APRIL.date_to,
        period_b_from: "2026-03-01",
        period_b_to: "2026-03-31",
      },
    });

    expect(expenses).toContain("900 грн усього (1 операц.)");
    expect(expenses).toContain("2026-04-12: 900 грн (1)");
    expect(income).toContain("Немає доходів");
    expect(comparison).toContain("= 900 грн");
    expect(comparison).toContain("= 100 грн");
  });

  it("спершу знімає повернення з його дня, а залишок — з найбільшої групи", () => {
    seedSplitRefund(undefined, undefined, [
      {
        id: "m_small",
        date: "2026-04-14",
        description: "Покупка",
        amount: 40,
        category: "shopping",
      },
      {
        id: "m_other",
        date: "2026-04-15",
        description: "Хліб",
        amount: 75,
        category: "food",
      },
    ]);
    const out = call({
      name: "aggregate_spending",
      input: { group_by: "day", ...APRIL },
    });
    expect(out).toMatch(/1\s015 грн усього \(3 операц\.\)/);
    expect(out.split(" Розбивка за днями: ")[1]).toBe(
      "2026-04-12: 940 грн (1); 2026-04-15: 75 грн (1); 2026-04-14: 0 грн (1)",
    );
  });

  it("об’єднує осиротілі категорії в «Інше», застосовуючи кредит лише до своєї категорії", () => {
    seedSplitRefund(
      [
        { categoryId: "food", amount: 600 },
        { categoryId: "removed-a", amount: 100 },
        { categoryId: "removed-b", amount: 400 },
      ],
      { categoryId: "removed-a", amountMinor: 20_000 },
    );
    const out = call({ name: "aggregate_spending", input: APRIL });

    expect(out).toMatch(/1\s000 грн усього \(1 операц\.\)/);
    expect(out).toMatch(
      /Розбивка за категоріями: Продукти: 600 грн \(1\); Інше: 400 грн \(1\)$/,
    );
  });

  it("не виводить порожню розбивку для операції лише з внутрішніх переказів", () => {
    seedSplitRefund([{ categoryId: "internal_transfer", amount: 250 }]);
    const out = call({ name: "aggregate_spending", input: APRIL });

    expect(out).toContain("0 грн усього");
    expect(out).not.toContain("Розбивка");
  });

  it("маркер повернення не потрапляє до відповіді пошуку", () => {
    seedRefund();
    const out = call({ name: "query_transactions", input: { query: "b_r" } });
    expect(out).toContain("b_r");
    expect(out).not.toContain("refund:");
    expect(out).not.toContain("prev:");
  });
});

it("знаходить ручну та банківську операції рівно за копійку від суми", () => {
  __setFinykSqliteStateCacheForTests({
    manualExpenses: [
      {
        id: "m_edge",
        date: "2026-04-10",
        description: "Кава",
        amount: 100.01,
        category: "food",
      },
      {
        id: "m_far",
        date: "2026-04-10",
        description: "Кава",
        amount: 100.02,
        category: "food",
      },
    ],
  });
  __setFinykMonoMirrorCacheForTests({
    transactions: [
      { id: "b_edge", date: "2026-04-10", description: "Кава", amount: -9999 },
      {
        id: "b_exact",
        date: "2026-04-10",
        description: "Кава",
        amount: -10000,
      },
    ] as never[],
  });
  const open = call({ name: "query_transactions", input: { amount: 100 } });
  expect(open).toContain("Знайдено 3 операц.");
  expect(open).toContain("m_edge:");
  expect(open).toContain("b_edge:");
  expect(open).not.toContain("m_far:");
  for (const tolerance of [0, 0.009]) {
    const exact = call({
      name: "query_transactions",
      input: { amount: 100, amount_tolerance: tolerance },
    });
    expect(exact).toContain("Знайдено 1 операц.");
    expect(exact).toContain("b_exact:");
  }
});

describe("Копійки у фінансових підсумках чату", () => {
  beforeEach(() => {
    __setFinykSqliteStateCacheForTests({
      manualExpenses: [
        ...Array.from({ length: 11 }, (_, i) => ({
          id: "m_" + i,
          date: "2026-04-" + String(i + 1).padStart(2, "0"),
          amount: 0.49,
          description: "Кава",
          category: "food",
        })),
        {
          id: "m_before",
          date: "2026-03-31",
          amount: 0.5,
          description: "Кава",
          category: "food",
        },
        {
          id: "m_after",
          date: "2026-04-23",
          amount: 100,
          description: "Кава",
          category: "food",
        },
      ] as unknown as ManualExpense[],
    });
  });

  it("рахує всі 11 витрат від початку місяця до сьогодні", () => {
    const out = call({ name: "aggregate_spending", input: {} });
    expect(out).toContain("5,39 грн усього (11 операц.)");
    expect(out).toContain("5,39 грн (11)");
  });

  it("зберігає 49 копійок у денній групі", () => {
    const out = call({
      name: "aggregate_spending",
      input: {
        group_by: "day",
        date_from: "2026-04-01",
        date_to: "2026-04-01",
      },
    });
    expect(out).toContain("0,49 грн усього");
    expect(out).toContain("0,49 грн (1)");
  });

  it("залишає копійки в доходах окремо від витрат", () => {
    __setFinykMonoMirrorCacheForTests({
      transactions: [
        {
          id: "b_credit",
          date: "2026-04-16",
          description: "Виплата",
          amount: 1275,
          category: "income",
        },
      ] as never[],
    });
    const out = call({ name: "aggregate_spending", input: { type: "income" } });
    expect(out).toContain("12,75 грн усього (1 операц.)");
  });

  it.each([
    ["2026-04-01", "2026-02-01", "+0,49 грн"],
    ["2026-02-01", "2026-02-02", "+0 грн"],
  ])("не вигадує відсоток від нульової бази для %s", (a, b, difference) => {
    const out = call({
      name: "compare_periods",
      input: {
        period_a_from: a,
        period_a_to: a,
        period_b_from: b,
        period_b_to: b,
      },
    });
    expect(out).toContain(difference);
    expect(out).not.toContain("%");
  });

  it("зберігає падіння до нуля від ненульової суми", () => {
    const out = call({
      name: "compare_periods",
      input: {
        period_a_from: "2026-02-01",
        period_a_to: "2026-02-01",
        period_b_from: "2026-04-01",
        period_b_to: "2026-04-01",
      },
    });
    expect(out).toContain("-0,49 грн (-100%)");
  });

  it("порівнює 49 та 50 копійок без округлення до гривні", () => {
    const out = call({
      name: "compare_periods",
      input: {
        period_a_from: "2026-04-01",
        period_a_to: "2026-04-01",
        period_b_from: "2026-03-31",
        period_b_to: "2026-03-31",
      },
    });
    expect(out).toContain("-0,01 грн (-2%)");
  });
});

describe("межі та повні суми запитів HubChat до Фініка", () => {
  it("відсіює наступну київську добу й рахує суму усіх збігів до обмеження результатів", () => {
    __setFinykSqliteStateCacheForTests({
      manualExpenses: [
        {
          id: "manual-coffee",
          date: "2026-04-10",
          amount: 18.49,
          description: "Кава",
        },
        { id: "undated-coffee", amount: 18.5, description: "Кава" },
      ] as unknown as ManualExpense[],
    });
    __setFinykMonoMirrorCacheForTests({
      transactions: [
        {
          id: "bank-coffee",
          description: "Кава",
          amount: -1850,
          time: Date.parse("2026-04-09T21:30:00Z") / 1000,
        },
        {
          id: "next-kyiv-day",
          description: "Кава",
          amount: -1850,
          time: Date.parse("2026-04-10T21:30:00Z") / 1000,
        },
      ] as never[],
    });

    const filters = {
      query: "кава",
      type: "витрата",
      amount: "18.50",
      amount_tolerance: "-0.01",
      date_to: "2026-04-10",
    };
    const limited = call({
      name: "query_transactions",
      input: { ...filters, limit: "1" },
    });
    expect(limited).toContain("на суму 36,99 грн (показано 1 з 2)");
    expect(limited).toContain("manual-coffee");
    expect(limited).not.toContain("bank-coffee");

    const all = call({ name: "query_transactions", input: filters });
    expect(all).toContain("bank-coffee: 2026-04-10 · 18,5 грн");
    expect(all).not.toContain("next-kyiv-day");
    expect(all).not.toContain("undated-coffee");
  });

  it("позначає недатований запис у пошуку без обмеження за датою", () => {
    __setFinykSqliteStateCacheForTests({
      manualExpenses: [
        { id: "without-date", amount: 16.25, description: "Кава" },
        { id: "", amount: 1000, description: "Кава" },
      ] as unknown as ManualExpense[],
    });
    expect(
      call({ name: "query_transactions", input: { query: "кава" } }),
    ).toContain("Знайдено 1 операц. на суму 16,25 грн: without-date: без дати");
  });

  it.each([
    {
      group: "тиждень",
      expected:
        "Розбивка за тижнями з 3 груп: 2026-03-30: 23,75 грн (2); 2026-04-13: 11,5 грн (1)",
    },
    {
      group: "місяць",
      expected:
        "Розбивка за місяцями: 2026-04: 42,5 грн (3); 2026-03: 3,5 грн (1)",
    },
    {
      group: "мерчант",
      expected:
        "Розбивка за мерчантами з 3 груп: Книгарня: 31,75 грн (2); Без опису: 10,75 грн (1)",
    },
  ])(
    "групує витрати за параметром «$group» і не скорочує загальну суму",
    ({ group, expected }) => {
      __setFinykSqliteStateCacheForTests({
        manualExpenses: [
          {
            id: "march",
            date: "2026-03-31",
            amount: 3.5,
            description: "Пошта",
          },
          {
            id: "sunday",
            date: "2026-04-05",
            amount: 20.25,
            description: "Книгарня",
          },
          { id: "monday", date: "2026-04-06", amount: 10.75, description: "" },
          {
            id: "following-week",
            date: "2026-04-13",
            amount: 11.5,
            description: "Книгарня",
          },
        ] as unknown as ManualExpense[],
      });

      const out = call({
        name: "aggregate_spending",
        input: {
          date_from: "2026-03-31",
          date_to: "2026-04-13",
          group_by: group,
          top: "2",
        },
      });
      expect(out).toContain("46 грн усього (4 операц.)");
      expect(out).toContain(expected);
    },
  );

  it("порівнює дохід у гривнях з банківських копійок і ручних записів", () => {
    __setFinykSqliteStateCacheForTests({
      manualExpenses: [
        { id: "salary", date: "2026-04-01", amount: 12.75, type: "income" },
        { id: "paid", date: "2026-04-01", amount: 200 },
      ] as unknown as ManualExpense[],
    });
    __setFinykMonoMirrorCacheForTests({
      transactions: [
        {
          id: "deposit",
          date: "2026-03-31",
          amount: 1020,
          description: "Виплата",
        },
      ] as never[],
    });

    const out = call({
      name: "compare_periods",
      input: {
        metric: "дохід",
        period_a_from: "2026-04-01",
        period_a_to: "2026-04-01",
        period_b_from: "2026-03-31",
        period_b_to: "2026-03-31",
      },
    });
    expect(out).toMatch(/^Дохід:/);
    expect(out).toContain("= 12,75 грн");
    expect(out).toContain("= 10,2 грн");
    expect(out).toContain("+2,55 грн (+25%)");
  });

  it("повертає дані підписки зі сховища через загальний обробник запитів", () => {
    __setFinykSqliteStateCacheForTests({
      subscriptions: [
        {
          id: "cloud-plan",
          name: "Хмара",
          keyword: "хмара",
          currency: "UAH",
          expectedAmount: 1250,
          billingDay: 15,
        },
      ],
    });

    const out = call({
      name: "list_finyk_items",
      input: { kind: "subscriptions" },
    });
    expect(out).toContain("Хмара (id:cloud-plan) · 12,5 грн · 15-го числа");
  });
});
