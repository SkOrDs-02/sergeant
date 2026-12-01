// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { appendFinanceLines } from "./finance";
import { INTERNAL_TRANSFER_ID } from "@finyk/constants";
import { manualExpenseToTransaction } from "@sergeant/finyk-domain/domain/transactions";
import type { AllData } from "./types";

function joined(d: AllData, now: Date): string {
  const lines: string[] = [];
  appendFinanceLines(lines, d, now);
  return lines.join("\n");
}

function baseData(overrides: Partial<AllData> = {}): AllData {
  return {
    transactions: [],
    accounts: [],
    clientName: "",
    cacheTime: null,
    hiddenAccounts: [],
    budgets: [],
    manualDebts: [],
    receivables: [],
    txCategories: {},
    txSplits: {},
    customCategories: [],
    monthlyPlan: {},
    subscriptions: [],
    monoDebtLinked: {},
    statTx: [],
    excludedIds: new Set<string>(),
    ...overrides,
  };
}

const NOW = new Date("2026-06-15T12:00:00Z");

describe("appendFinanceLines", () => {
  it("always emits overview lines (today, day-of-month)", () => {
    const out = joined(baseData(), NOW);
    expect(out).toContain("[Сьогодні]");
    expect(out).toContain("[День місяця]");
  });

  /**
   * Регресія 2026-08-07: контекст ніс лише дату, тож на «почни тренування»
   * о 02:48 модель підставляла у `start_workout.time` правдоподібне 09:00 —
   * день вона знала, годину ні.
   *
   * ADR-0078 (2026-11-18): день і година — за годинником ПРИСТРОЮ, тим самим,
   * яким виконавці тренувань і звичок рахують «зараз» і «сьогодні». Vitest
   * пінить `TZ=UTC`: 22:30 15 червня на пристрої — це вже 01:30 16 червня
   * в Києві, і контекст мусить назвати день і годину пристрою.
   */
  it("несе день і годину пристрою, а не київські", () => {
    const late = new Date(2026, 5, 15, 22, 30);
    const out = joined(baseData(), late);
    expect(out).toContain("[Зараз] 22:30 (час пристрою)");
    expect(out).not.toContain("за Києвом");
    expect(out).toMatch(/\[Сьогодні\] [^\n]*15 червня/);
  });

  it("emits cache time and client name when present", () => {
    const out = joined(
      baseData({ cacheTime: NOW.getTime(), clientName: "Тарас" }),
      NOW,
    );
    expect(out).toContain("[Оновлено]");
    expect(out).toContain("[Користувач] Тарас");
  });

  it("emits balance lines when accounts exist", () => {
    const out = joined(
      baseData({
        accounts: [{ id: "a1", balance: 500000, creditLimit: 0 }],
      }),
      NOW,
    );
    expect(out).toContain("[Баланс карток]");
    expect(out).toContain("[Борг кредитки]");
    expect(out).toContain("[Борг загальний]");
  });

  it("emits monthly totals + categories + recent ops when statTx present", () => {
    const out = joined(
      baseData({
        statTx: [
          {
            id: "t1",
            amount: -25000,
            time: Math.floor(NOW.getTime() / 1000) - 100,
            description: "ATB",
          },
          {
            id: "t2",
            amount: 100000,
            time: Math.floor(NOW.getTime() / 1000) - 200,
            description: "Зарплата",
          },
        ],
        transactions: [],
      }),
      NOW,
    );
    expect(out).toContain("[Витрати місяця]");
    expect(out).toContain("[Дохід місяця]");
    expect(out).toContain("[Баланс місяця]");
    expect(out).toContain("[Середня витрата/день]");
    expect(out).toContain("[Прогноз витрат до кінця місяця]");
    expect(out).toContain("[Останні операції]");
  });

  // Чат-тули шукають ручну операцію за сирим id запису, тож id з контексту
  // мусить бути саме ним, а не `manual_<id>` зі всесвіту.
  it("ручна операція в [Останні операції] несе сирий id запису", () => {
    const manual = manualExpenseToTransaction({
      id: "m_ab12",
      date: "2026-06-14T10:00:00Z",
      description: "Кава",
      amount: 200,
      category: "restaurant",
    });
    const out = joined(baseData({ statTx: [manual] }), NOW);
    expect(out).toContain("id:m_ab12 |");
    expect(out).not.toContain("manual_m_ab12");
    // Ручний запис позначено, щоб модель видаляла його, а не ховала (P7c).
    expect(out).toMatch(/id:m_ab12 \|[^\n]*\| вручну/);
  });

  it("[Останні операції] зберігає копійки: 12345 копійок → «123,45 грн»", () => {
    const out = joined(
      baseData({
        statTx: [
          {
            id: "t-exact",
            amount: -12345,
            time: Math.floor(NOW.getTime() / 1000) - 100,
            description: "Кава",
          },
        ],
      }),
      NOW,
    );
    expect(out).toContain("id:t-exact |");
    expect(out).not.toContain("вручну");
    expect(out).toContain("-123,45 грн");
  });

  it("monthly totals are windowed to the current month (стадія 2c)", () => {
    // Раніше «Витрати місяця» сумували ВЕСЬ mono-mirror-кеш і підписувались
    // як місяць: транзакція за травень тягнулась у червневе число, а прогноз
    // до кінця місяця будувався на завищеній середній. Тепер вікно явне.
    const out = joined(
      baseData({
        statTx: [
          {
            id: "t-june",
            amount: -25000, // 250 грн, поточний місяць
            time: Math.floor(Date.parse("2026-06-10T12:00:00Z") / 1000),
            description: "ATB",
          },
          {
            id: "t-may",
            amount: -100000, // 1000 грн, минулий місяць
            time: Math.floor(Date.parse("2026-05-20T12:00:00Z") / 1000),
            description: "Сільпо",
          },
        ],
        txCategories: { "t-june": "food", "t-may": "food" },
      }),
      NOW,
    );
    expect(out).toContain("[Витрати місяця] 250 грн");
    // Категорійна розбивка ріжеться тим самим вікном — інакше сума категорій
    // суперечила б підсумку в тому ж промпт-блоці.
    expect(out).toContain("[Категорії витрат] Продукти: 250 грн");
  });

  it("excludes internal_transfer from the [Категорії витрат] breakdown", () => {
    // A transaction categorized as an internal transfer is spend-shaped
    // (negative amount) but must never surface as a spending category in
    // the AI-coach prompt — otherwise moving money between own accounts
    // would look like real spending to the model.
    const out = joined(
      baseData({
        statTx: [
          {
            id: "t-transfer",
            amount: -50000, // 500 грн, would count as spend if not excluded
            time: Math.floor(Date.parse("2026-06-10T12:00:00Z") / 1000),
            description: "Переказ між картками",
          },
          {
            id: "t-food",
            amount: -25000, // 250 грн, real spend for comparison
            time: Math.floor(Date.parse("2026-06-11T12:00:00Z") / 1000),
            description: "ATB",
          },
        ],
        txCategories: {
          "t-transfer": INTERNAL_TRANSFER_ID,
          "t-food": "food",
        },
      }),
      NOW,
    );
    const categoryLine = out
      .split("\n")
      .find((l) => l.startsWith("[Категорії витрат]"));
    expect(categoryLine).toBe("[Категорії витрат] Продукти: 250 грн");
    // Recent-ops listing is a separate, unfiltered surface (transfer tx
    // still shows its own category label there) — only the spend-category
    // breakdown line is asserted to exclude internal_transfer.
  });

  it("emits debt details for active manual debts", () => {
    const out = joined(
      baseData({
        manualDebts: [
          {
            id: "d1",
            name: "Банк",
            amount: 1000,
            totalAmount: 5000,
          },
        ],
      }),
      NOW,
    );
    expect(out).toContain("[Деталі боргів]");
    expect(out).toContain("Банк");
  });

  it("emits receivables when present", () => {
    const out = joined(
      baseData({
        receivables: [{ id: "r1", name: "Друг", amount: 2000 }],
      }),
      NOW,
    );
    expect(out).toContain("[Мені винні]");
    expect(out).toContain("Друг");
  });

  it("emits budget limits and goals", () => {
    const out = joined(
      baseData({
        budgets: [
          { id: "b1", type: "limit", categoryId: "food", limit: 5000 },
          {
            id: "b2",
            type: "goal",
            name: "Відпустка",
            targetAmount: 30000,
            savedAmount: 10000,
          },
        ],
      }),
      NOW,
    );
    expect(out).toContain("[Ліміти]");
    expect(out).toContain("[Цілі]");
    expect(out).toContain("Відпустка");
  });

  it("архівна ціль і архівний борг у контекст не потрапляють", () => {
    const out = joined(
      baseData({
        budgets: [
          {
            id: "b2",
            type: "goal",
            name: "Відпустка",
            targetAmount: 30000,
            savedAmount: 10000,
            archivedAt: "2026-11-01",
          },
        ],
        manualDebts: [
          {
            id: "d1",
            name: "АрхівнийБорг",
            amount: 500,
            totalAmount: 500,
            dueDate: "",
            emoji: "",
            linkedTxIds: [],
            archivedAt: "2026-11-01",
          },
        ],
      }),
      NOW,
    );
    expect(out).not.toContain("[Цілі]");
    expect(out).not.toContain("Відпустка");
    expect(out).not.toContain("АрхівнийБорг");
  });

  it("budget limits are windowed to the current month (стадія 2c — хвіст)", () => {
    // `[Ліміти]` лишався єдиним рядком файла, що рахував МІСЯЧНИЙ ліміт по
    // ВСЬОМУ mono-mirror: витрата за травень тягнулась у червневе «спожито»,
    // і чат вигадував перевитрату, суперечачи «Витратам місяця» двома
    // рядками вище в тому ж промпт-блоці.
    const may = Math.floor(new Date("2026-05-20T12:00:00Z").getTime() / 1000);
    const june = Math.floor(NOW.getTime() / 1000) - 100;
    // Категорію пінимо явно через `txCategories` — інакше вона резолвилась би
    // з опису/MCC і тест міряв би класифікатор, а не вікно.
    const out = joined(
      baseData({
        budgets: [{ id: "b1", type: "limit", categoryId: "food", limit: 5000 }],
        txCategories: { "t-may": "food", "t-june": "food" },
        statTx: [
          { id: "t-may", amount: -900000, time: may, description: "ATB" },
          { id: "t-june", amount: -25000, time: june, description: "ATB" },
        ],
      }),
      NOW,
    );

    const limitLine = out.split("\n").find((l) => l.startsWith("[Ліміти]"));
    expect(limitLine).toBeDefined();
    // Спожито = лише червневі 250 грн. Травневі 9 000 грн поза вікном, тож
    // сума 9 250 (у будь-якому пробільному форматуванні) не має зʼявитись.
    expect(limitLine).toMatch(/\b250\s*\//);
    expect(limitLine?.replace(/\s/g, "")).not.toContain("9250");
  });

  it("чинний ліміт «Покупки» рахує й «Техніку» (охоплення ліміту, а не сирий categoryId)", () => {
    // Дати ПІСЛЯ переходу таксономії (2026-09-01, `preservePreCutoverTechCategory`
    // у finyk-domain/lib/categories.ts): до нього техніка й так резолвиться в
    // «Покупки», тож тест проходив би і зі старим кодом.
    const after = new Date("2026-10-15T12:00:00Z");
    const october = Math.floor(after.getTime() / 1000) - 100;
    const data = (extra: Record<string, unknown>) =>
      baseData({
        budgets: [
          {
            id: "b1",
            type: "limit",
            categoryId: "shopping",
            limit: 50000,
            ...extra,
          },
        ],
        txCategories: { "t-tech": "tech", "t-shop": "shopping" },
        statTx: [
          {
            id: "t-tech",
            amount: -100000,
            time: october,
            description: "Laptop",
          },
          { id: "t-shop", amount: -20000, time: october, description: "Shop" },
        ],
      });
    const line = (extra: Record<string, unknown>) =>
      joined(data(extra), after)
        .split("\n")
        .find((l) => l.startsWith("[Ліміти]"))
        ?.replace(/\s/g, "");
    // Чинний ліміт без версії таксономії: 1 000 (техніка) + 200 (покупки).
    expect(line({})).toMatch(/1200\//);
    // Ліміт зі свіжою таксономією (версія 2): техніка окрема, лишається 200.
    const v2 = line({ categoryTaxonomyVersion: 2 });
    expect(v2).toMatch(/200\//);
    expect(v2).not.toMatch(/1200\//);
  });

  it("emits monthly plan and subscriptions", () => {
    const out = joined(
      baseData({
        monthlyPlan: { income: 50000, expense: 30000 },
        subscriptions: [{ id: "s1", name: "Netflix" }],
      }),
      NOW,
    );
    expect(out).toContain("[Фінплан]");
    expect(out).toContain("[Підписки] Netflix");
  });

  it("always emits the category catalog line", () => {
    const out = joined(baseData(), NOW);
    expect(out).toContain("[Категорії]");
  });
});
