// Per-rule тести для модуля Finyk. Доводимо цінність реєстру: правило можна
// юніт-тестити без LS-мокінгу цілого engine.
import { describe, it, expect } from "vitest";
import {
  calculateLimitUsage,
  type LimitUsageEntry,
} from "@sergeant/finyk-domain/domain/budget";
import { budgetLimitsRule } from "./budgetLimits.js";
import { frequentNoBudgetRule } from "./frequentNoBudget.js";
import { goalProgressRule } from "./goalProgress.js";
import { noTxRecentRule } from "./noTxRecent.js";
import { dailyVsWeeklyPaceRule } from "./dailyVsWeeklyPace.js";
import {
  budgetCategoryIds,
  manualExpenseTxId,
  refundNetOptions,
  txTimeMs,
} from "../financeContext.js";

function baseCtx(overrides = {}) {
  return {
    now: new Date("2025-06-15T12:00:00Z"),
    monthStart: new Date("2025-06-01T00:00:00Z"),
    transactions: [],
    manualExpenses: [],
    budgets: [],
    limits: [],
    txCategories: {},
    customCategories: [],
    hiddenTxIds: new Set<string>(),
    transferIds: new Set<string>(),
    thisMonthTx: [],
    limitUsage: [],
    canonicalMonthSpend: new Map(),
    canonicalTotalCount: new Map(),
    ...overrides,
  };
}

// Стан ліміту так, як його віддає `calcLimitUsages` у finyk-domain; правило
// не рахує нічого саме, тож тест сіє готовий результат.
function usage(
  budget: {
    id: string;
    categoryId: string;
    categoryIds?: string[];
    period?: "month" | "week" | "one_time";
    label?: string;
    limit: number;
  },
  spent: number,
): LimitUsageEntry {
  const categoryIds = budget.categoryIds ?? [budget.categoryId];
  return {
    ...calculateLimitUsage(budget, spent),
    // Темп (Р9) правило-«перевищено/на межі» не читає: нейтральний, без прогнозу.
    forecast: null,
    forecastOverLimit: false,
    daysUntilOver: null,
    budget: { type: "limit", ...budget },
    categoryIds,
    key: categoryIds.join("+"),
  };
}

describe("нормалізація фінансового контексту", () => {
  it("читає набір категорій, навіть якщо стара основна категорія відсутня", () => {
    expect(
      budgetCategoryIds({ type: "limit", categoryIds: ["food", "transport"] }),
    ).toEqual(["food", "transport"]);
  });

  it("підтримує транзакції в секундах і мілісекундах", () => {
    const time = Date.parse("2025-06-15T12:00:00Z");
    expect(txTimeMs({ id: "ms", amount: 0, time })).toBe(time);
    expect(txTimeMs({ id: "seconds", amount: 0, time: time / 1000 })).toBe(
      time,
    );
  });

  it("обробляє старі ручні витрати без id і порожній список повернень", () => {
    expect(manualExpenseTxId({})).toBeNull();
    expect(
      refundNetOptions({
        refundCredits: [],
        txCategories: {},
        customCategories: [],
      }),
    ).toEqual({});
  });
});

describe("budgetLimitsRule", () => {
  it("не пропонує ліміт, у якого відсутні категорії", () => {
    const limit = usage({ id: "removed", categoryId: "", limit: 500 }, 900);
    expect(
      budgetLimitsRule.evaluate(
        baseCtx({
          limitUsage: [{ ...limit, categoryIds: [] }],
        }),
      ),
    ).toEqual([]);
  });

  it("генерує over при >=100% ліміту", () => {
    const ctx = baseCtx({
      limitUsage: [usage({ id: "b", categoryId: "food", limit: 500 }, 900)],
    });
    const recs = budgetLimitsRule.evaluate(ctx);
    expect(recs[0]?.id).toBe("budget_over_food");
    expect(recs[0]?.priority).toBeGreaterThanOrEqual(80);
    expect(recs[0]?.severity).toBe("danger");
    // Перевитрата веде на картку ліміту, а не у форму нової витрати.
    expect(recs[0]?.pwaAction).toBeUndefined();
    expect(recs[0]?.actionHash).toBe("budgets?limit=b&period=2025-06");
  });

  it("warn-стадія НЕ тягне pwaAction (review-only)", () => {
    const ctx = baseCtx({
      limitUsage: [usage({ id: "b", categoryId: "cafe", limit: 100 }, 95)],
    });
    const recs = budgetLimitsRule.evaluate(ctx);
    expect(recs[0]?.id).toBe("budget_warn_cafe");
    expect(recs[0]?.severity).toBe("warning");
    expect(recs[0]?.pwaAction).toBeUndefined();
  });

  it("поріг warn = поріг картки ліміту в модулі (80 %, OD-26 Ф-4; шкала `LIMIT_THRESHOLDS`)", () => {
    const at80 = budgetLimitsRule.evaluate(
      baseCtx({
        limitUsage: [usage({ id: "b", categoryId: "cafe", limit: 100 }, 80)],
      }),
    );
    expect(at80[0]?.id).toBe("budget_warn_cafe");
    expect(at80[0]?.body).toContain("80%");

    const below = budgetLimitsRule.evaluate(
      baseCtx({
        limitUsage: [usage({ id: "b", categoryId: "cafe", limit: 100 }, 79)],
      }),
    );
    expect(below).toHaveLength(0);
  });

  it("генерує warn при 90..99%", () => {
    const ctx = baseCtx({
      limitUsage: [usage({ id: "b", categoryId: "cafe", limit: 100 }, 95)],
    });
    const recs = budgetLimitsRule.evaluate(ctx);
    expect(recs[0]?.id).toBe("budget_warn_cafe");
  });

  // PR-F8, рішення власника 2026-11-18 (варіант Б): хаб попереджає з того
  // самого порогу, що Огляд і Планування (`LIMIT_THRESHOLDS.warn`, 80%),
  // а не з власних 90%.
  it("генерує warn від 80% (єдина шкала ліміту), а не від 90%", () => {
    for (const spent of [80, 85, 89, 99]) {
      const ctx = baseCtx({
        limitUsage: [usage({ id: "b", categoryId: "cafe", limit: 100 }, spent)],
      });
      expect(budgetLimitsRule.evaluate(ctx)[0]?.id).toBe("budget_warn_cafe");
    }
  });

  it("нижче 80% хаб мовчить", () => {
    const ctx = baseCtx({
      limitUsage: [usage({ id: "b", categoryId: "cafe", limit: 100 }, 79)],
    });
    expect(budgetLimitsRule.evaluate(ctx)).toHaveLength(0);
  });

  it("бере відсоток з `limitUsage`, того самого, що й картка ліміту", () => {
    const ctx = baseCtx({
      limitUsage: [usage({ id: "b", categoryId: "smoking", limit: 500 }, 590)],
    });
    const recs = budgetLimitsRule.evaluate(ctx);
    expect(recs[0]?.id).toBe("budget_over_smoking");
    // 590 з 500: сума перевищення, як на картці ліміту
    expect(recs[0]?.title).toContain("перевищено на 90\u202F₴");
  });

  it("не округлює факт до відсотка: 807,50 з 500 → перевищено на 307,50 ₴", () => {
    // Сліпий замір 2026-09-24: та сама сума, що й на картці «Перевищено на
    // 307,50 ₴», без проміжного округлення до 808.
    const ctx = baseCtx({
      limitUsage: [usage({ id: "b", categoryId: "food", limit: 500 }, 807.5)],
    });
    const rec = budgetLimitsRule.evaluate(ctx)[0];
    expect(rec?.title).toContain("перевищено на 307,50\u202F₴");
    // Перевищення сказано в заголовку, тож тіло називає лише ліміт.
    expect(rec?.body).toBe("Ліміт 500\u202F₴");
  });

  it("мульти-категорійний ліміт: ключує rec набором і показує власну назву", () => {
    const ctx = baseCtx({
      limitUsage: [
        usage(
          {
            id: "b",
            categoryId: "food",
            categoryIds: ["food", "restaurant"],
            label: "Їжа",
            limit: 1000,
          },
          1100,
        ),
      ],
    });
    const recs = budgetLimitsRule.evaluate(ctx);
    expect(recs[0]?.id).toBe("budget_over_food+restaurant");
    expect(recs[0]?.title).toContain("«Їжа»");
  });

  it("показує кастомний label у бюджетному ліміті", () => {
    const ctx = baseCtx({
      customCategories: [{ id: "pets", label: "Песики" }],
      limitUsage: [usage({ id: "b", categoryId: "pets", limit: 100 }, 95)],
    });

    const rec = budgetLimitsRule.evaluate(ctx)[0];
    expect(rec?.id).toBe("budget_warn_pets");
    expect(rec?.title).toContain("«Песики»");
  });

  it("додає ID і фінансовий період для переходу на Планування", () => {
    const ctx = baseCtx({
      limitUsage: [usage({ id: "b", categoryId: "smoking", limit: 100 }, 95)],
    });
    const rec = budgetLimitsRule.evaluate(ctx)[0];
    expect(rec?.actionHash).toBe("budgets?limit=b&period=2025-06");
  });

  it("не називає 99,99% вичерпаним лімітом і розрізняє періоди", () => {
    const limit = { categoryId: "food", limit: 100 };
    const [week, once] = budgetLimitsRule.evaluate(
      baseCtx({
        limitUsage: [
          usage({ ...limit, id: "b&1", period: "week" }, 99.99),
          usage({ ...limit, id: "b2", period: "one_time" }, 99.99),
        ],
      }),
    );
    expect(week?.id).not.toBe(once?.id);
    expect(week?.actionHash).toBe("budgets?limit=b%261&period=2025-W24");
    expect(week?.body).toBe("99% використано цього тижня");
    expect(once?.actionHash).toBe("budgets?limit=b2");
    expect(once?.body).toContain("разового ліміту");
  });

  it("рівно 100% вичерпує ліміт, за відсутності ID веде у список", () => {
    const rec = budgetLimitsRule.evaluate(
      baseCtx({
        limitUsage: [usage({ id: "", categoryId: "food", limit: 100 }, 100)],
      }),
    )[0];
    expect(rec?.title).toBe("Ліміт «Продукти» вичерпано");
    expect(rec?.actionHash).toBe("budgets");
  });

  it("розрізняє старий ліміт без ID і новий ліміт у тій самій категорії", () => {
    const recs = budgetLimitsRule.evaluate(
      baseCtx({
        limitUsage: [
          usage({ id: "", categoryId: "food", limit: 100 }, 95),
          usage({ id: "new", categoryId: "food", limit: 100 }, 95),
        ],
      }),
    );

    expect(recs.map(({ id, actionHash }) => ({ id, actionHash }))).toEqual([
      { id: "budget_warn_food:legacy:2025-06", actionHash: "budgets" },
      {
        id: "budget_warn_food:new:2025-06",
        actionHash: "budgets?limit=new&period=2025-06",
      },
    ]);
  });

  it("нічого не повертає при 0 лімітах", () => {
    expect(budgetLimitsRule.evaluate(baseCtx())).toEqual([]);
  });
});

describe("frequentNoBudgetRule", () => {
  it("повертає підказку для найчастішої категорії без ліміту", () => {
    const ctx = baseCtx({
      canonicalTotalCount: new Map([
        ["food", 10],
        ["transport", 3],
      ]),
      canonicalMonthSpend: new Map([["food", 1500]]),
    });
    const recs = frequentNoBudgetRule.evaluate(ctx);
    expect(recs).toHaveLength(1);
    expect(recs[0]?.id).toBe("finyk_frequent_no_budget_food");
    expect(recs[0]?.limitCategoryId).toBe("food");
    expect(recs[0]?.actionHash).toBe("budgets?newLimit=food");
    expect(recs[0]?.title).toContain("Продукти");
    expect(recs[0]?.body).toContain("1");
  });

  it("пропускає категорії, для яких уже є ліміт", () => {
    const ctx = baseCtx({
      limits: [{ id: "b", type: "limit", categoryId: "food", limit: 500 }],
      canonicalTotalCount: new Map([["food", 20]]),
    });
    expect(frequentNoBudgetRule.evaluate(ctx)).toEqual([]);
  });

  // UNIFY 2.28: обгортка губила версію таксономії, тож новий ліміт «Покупки»
  // (version=2) мовчки «покривав» і «Техніку», як legacy-ліміт.
  it("ліміт «Покупки» version=2 не покриває «Техніку»", () => {
    const ctx = baseCtx({
      limits: [
        {
          id: "b",
          type: "limit",
          categoryId: "shopping",
          categoryTaxonomyVersion: 2 as const,
          limit: 500,
        },
      ],
      canonicalTotalCount: new Map([["tech", 8]]),
    });
    expect(frequentNoBudgetRule.evaluate(ctx)[0]?.id).toBe(
      "finyk_frequent_no_budget_tech",
    );
  });

  it("legacy-ліміт «Покупки» далі покриває «Техніку»", () => {
    const ctx = baseCtx({
      limits: [{ id: "b", type: "limit", categoryId: "shopping", limit: 500 }],
      canonicalTotalCount: new Map([["tech", 8]]),
    });
    expect(frequentNoBudgetRule.evaluate(ctx)).toEqual([]);
  });

  it("не тригериться, якщо максимум <5 використань", () => {
    const ctx = baseCtx({
      canonicalTotalCount: new Map([["food", 4]]),
    });
    expect(frequentNoBudgetRule.evaluate(ctx)).toEqual([]);
  });

  it("вибирає найчастішу категорію без ліміту й показує її власну назву", () => {
    const ctx = baseCtx({
      canonicalTotalCount: new Map([
        ["food", 6],
        ["custom", 9],
        ["transport", 7],
      ]),
      customCategories: [{ id: "custom", label: "Велосипед" }],
    });
    expect(frequentNoBudgetRule.evaluate(ctx)).toMatchObject([
      {
        id: "finyk_frequent_no_budget_custom",
        title: expect.stringContaining("Велосипед"),
      },
    ]);
  });

  // Короткий `BUILTIN` знав дев'ять категорій; решта (зокрема нові з
  // 2026-10-01) діставала в заголовку сирий id: «p2p_transfer — твоя
  // найчастіша категорія без ліміту».
  it.each([
    ["p2p_transfer", "Перекази людям"],
    ["telecom", "Звʼязок та інтернет"],
    ["charity", "Благодійність"],
  ])(
    "підпис вбудованої категорії %s береться з каталогу, а не сирим id",
    (id, label) => {
      const ctx = baseCtx({ canonicalTotalCount: new Map([[id, 9]]) });
      const rec = frequentNoBudgetRule.evaluate(ctx)[0];
      expect(rec?.title).toContain(label);
      expect(rec?.title).not.toContain(id);
    },
  );
  it("показує id старої категорії, коли її назви вже немає в каталозі", () => {
    const ctx = baseCtx({
      canonicalTotalCount: new Map([["legacy-category", 5]]),
    });
    expect(frequentNoBudgetRule.evaluate(ctx)[0]?.title).toContain(
      "legacy-category",
    );
  });
});

describe("goalProgressRule", () => {
  it("враховує копійки на точній межі 80% без застарілого залишку", () => {
    const ctx = baseCtx({
      budgets: [
        {
          type: "goal",
          name: "Резерв",
          targetAmount: 1,
          savedAmount: 0.25,
          contributions: [
            { id: "a", date: "2025-06-01", amountUah: 0.1 },
            { id: "b", date: "2025-06-03", amountUah: 0.7 },
          ],
        },
      ],
    });
    expect(goalProgressRule.evaluate(ctx)).toMatchObject([
      {
        id: "goal_almost_Резерв",
        body: "До цілі ще 0,20\u202F₴",
        actionHash: "budgets",
      },
    ]);
  });

  it.each([
    { targetAmount: 100, savedAmount: 79 },
    { targetAmount: 0, savedAmount: 100 },
    { targetAmount: 100, savedAmount: 0 },
    { targetAmount: Infinity, savedAmount: Infinity },
    { targetAmount: 100, savedAmount: Number.NaN },
  ])("пропускає незавершену або пошкоджену ціль %o", (amounts) => {
    expect(
      goalProgressRule.evaluate(
        baseCtx({ budgets: [{ type: "goal", ...amounts }] }),
      ),
    ).toEqual([]);
  });

  it("підтримує старий безіменний запис з порожньою історією", () => {
    const ctx = baseCtx({
      budgets: [
        { type: "goal", targetAmount: 100, savedAmount: 80, contributions: [] },
      ],
    });
    expect(goalProgressRule.evaluate(ctx)[0]?.id).toBe("goal_almost_unnamed");
  });

  it("показує точний залишок і пропускає ціль без відомого балансу банки", () => {
    const goal = {
      id: "g/1",
      type: "goal",
      targetAmount: 1000,
      savedAmount: 999.99,
    };
    const recs = goalProgressRule.evaluate(
      baseCtx({ budgets: [goal, { ...goal, id: "g2", linkedJarId: "jar" }] }),
    );
    expect(recs).toMatchObject([
      { body: "До цілі ще 0,01\u202F₴", actionHash: "budgets?goal=g%2F1" },
    ]);
  });

  it("тригериться при 80..99%", () => {
    const ctx = baseCtx({
      budgets: [
        {
          id: "g1",
          type: "goal",
          name: "Авто",
          targetAmount: 1000,
          savedAmount: 850,
        },
      ],
    });
    const recs = goalProgressRule.evaluate(ctx);
    expect(recs[0]?.id).toBe("goal_almost_g1");
    expect(recs[0]?.body).toContain("150");
  });

  it("ігнорує архівні цілі", () => {
    const ctx = baseCtx({
      budgets: [
        {
          id: "g1",
          type: "goal",
          name: "Авто",
          targetAmount: 1000,
          savedAmount: 850,
          archivedAt: "2026-11-01",
        },
      ],
    });
    expect(goalProgressRule.evaluate(ctx)).toEqual([]);
  });

  it("ігнорує вже досягнуті цілі", () => {
    const ctx = baseCtx({
      budgets: [
        {
          id: "g1",
          type: "goal",
          targetAmount: 100,
          savedAmount: 100,
        },
      ],
    });
    expect(goalProgressRule.evaluate(ctx)).toEqual([]);
  });
});

describe("noTxRecentRule", () => {
  // Допоміжні хелпери: tx (amount у копійках, time у секундах), manual expense.
  const DAY = 86_400_000;
  const now = new Date("2025-06-15T12:00:00Z");
  const mkTx = (id: string, daysAgo: number) => ({
    id,
    amount: -10000, // 100 ₴ expense
    time: Math.floor((now.getTime() - daysAgo * DAY) / 1000),
  });
  const mkManual = (daysAgo: number) => ({
    date: new Date(now.getTime() - daysAgo * DAY).toISOString(),
    amount: 120,
  });

  it.each([
    ["виключена банківська витрата", { transactions: [mkTx("ignored", 0)] }],
    ["виключена ручна витрата", { manual: { ...mkManual(0), id: "ignored" } }],
    ["майбутня банківська витрата", { transactions: [mkTx("future", -2)] }],
    ["майбутня ручна витрата", { manual: mkManual(-1) }],
  ] as const)("%s не приховує нагадування", (_name, ignored) => {
    const ctx = baseCtx({
      now,
      transactions: "transactions" in ignored ? [...ignored.transactions] : [],
      manualExpenses: [
        ...[5, 6, 7, 8, 9].map(mkManual),
        ...("manual" in ignored ? [ignored.manual] : []),
      ],
      excludedTxIds: new Set(["ignored", "manual_ignored"]),
    });
    expect(noTxRecentRule.evaluate(ctx)[0]?.title).toBe(
      "5 днів без запису витрат",
    );
  });

  it("не додає надходження чи пошкоджені дати до історії витрат", () => {
    const ctx = baseCtx({
      now,
      manualExpenses: [
        ...[3, 4, 5, 6].map(mkManual),
        { amount: 1, date: "invalid" },
      ],
      transactions: [
        { ...mkTx("income", 3), amount: 10 },
        { ...mkTx("invalid-date", 3), time: Number.NaN },
      ],
    });
    expect(noTxRecentRule.evaluate(ctx)).toEqual([]);
  });

  it("зараховує введену вранці ручну витрату з позначкою дня на 12:00 UTC", () => {
    const morning = new Date("2025-06-15T07:00:00Z");
    const ctx = baseCtx({
      now: morning,
      manualExpenses: [
        ...[5, 6, 7, 8, 9].map(mkManual),
        { date: "2025-06-15T12:00:00Z", amount: 100 },
      ],
    });
    expect(noTxRecentRule.evaluate(ctx)).toEqual([]);
  });

  it("тригериться, якщо ≥5 записів і останній ≥3 дні тому (5 днів → many)", () => {
    const ctx = baseCtx({
      now,
      transactions: [
        mkTx("t1", 10),
        mkTx("t2", 9),
        mkTx("t3", 8),
        mkTx("t4", 7),
        mkTx("t5", 5),
      ],
    });
    const recs = noTxRecentRule.evaluate(ctx);
    expect(recs).toHaveLength(1);
    expect(recs[0]?.id).toBe("finyk_no_tx_recent");
    expect(recs[0]?.pwaAction).toBe("add_expense");
    expect(recs[0]?.title).toMatch(/5 днів/);
  });

  it("плюралізація: 3 дні (few), а не «3 днів»", () => {
    const ctx = baseCtx({
      now,
      transactions: [
        mkTx("t1", 10),
        mkTx("t2", 9),
        mkTx("t3", 8),
        mkTx("t4", 7),
        mkTx("t5", 3),
      ],
    });
    const recs = noTxRecentRule.evaluate(ctx);
    expect(recs[0]?.title).toMatch(/^3 дні /);
  });

  it("не тригериться, якщо активність була сьогодні", () => {
    const ctx = baseCtx({
      now,
      transactions: [
        mkTx("t1", 10),
        mkTx("t2", 9),
        mkTx("t3", 8),
        mkTx("t4", 7),
        mkTx("t5", 0),
      ],
    });
    expect(noTxRecentRule.evaluate(ctx)).toEqual([]);
  });

  it("не тригериться на новачків (<5 записів)", () => {
    const ctx = baseCtx({
      now,
      transactions: [mkTx("t1", 10), mkTx("t2", 9)],
    });
    expect(noTxRecentRule.evaluate(ctx)).toEqual([]);
  });

  it("рахує manualExpenses як активність", () => {
    const ctx = baseCtx({
      now,
      transactions: [
        mkTx("t1", 10),
        mkTx("t2", 9),
        mkTx("t3", 8),
        mkTx("t4", 7),
      ],
      // Разом 5 записів, але найсвіжіший — сьогодні → не тригеримось.
      manualExpenses: [mkManual(0)],
    });
    expect(noTxRecentRule.evaluate(ctx)).toEqual([]);
  });

  it("ігнорує hidden/transfer-tx у підрахунку", () => {
    const ctx = baseCtx({
      now,
      transactions: [
        mkTx("t1", 10),
        mkTx("t2", 9),
        mkTx("t3", 8),
        mkTx("t4", 7),
        mkTx("h", 0), // найсвіжіший, але hidden — не має рятувати від тригеру
      ],
      hiddenTxIds: new Set(["h"]),
    });
    // 4 expense-tx видимі → <5, правило мовчить.
    expect(noTxRecentRule.evaluate(ctx)).toEqual([]);
  });
});

describe("dailyVsWeeklyPaceRule", () => {
  const DAY = 86_400_000;
  // 16:00 за Києвом (літо, UTC+3 → 13:00Z), щоб пройти MIN_HOUR=14. Явний UTC,
  // а не «локальний» рядок: картка читає КИЇВСЬКУ годину й добу, тож годинник
  // машини, на якій біжить тест, не мусить на неї впливати.
  const now = new Date("2025-06-15T13:00:00Z");
  const mkTx = (id: string, daysAgo: number, uah: number) => ({
    id,
    amount: -Math.round(uah * 100),
    time: Math.floor((now.getTime() - daysAgo * DAY) / 1000),
  });
  const mkManual = (daysAgo: number, uah: number) => ({
    id: `me-${daysAgo}`,
    amount: uah,
    date: new Date(now.getTime() - daysAgo * DAY).toISOString(),
  });

  it("тригериться коли сьогодні > 1.5× середньої за 7 днів", () => {
    // prev7 = 7 × 200 = 1400 ₴ (avg=200); today = 500 ₴ → ratio=2.5.
    const ctx = baseCtx({
      now,
      transactions: [
        mkTx("p1", 1, 200),
        mkTx("p2", 2, 200),
        mkTx("p3", 3, 200),
        mkTx("p4", 4, 200),
        mkTx("p5", 5, 200),
        mkTx("p6", 6, 200),
        mkTx("p7", 7, 200),
        mkTx("t1", 0, 500),
      ],
    });
    const recs = dailyVsWeeklyPaceRule.evaluate(ctx);
    expect(recs).toHaveLength(1);
    expect(recs[0]?.id).toBe("finyk_daily_vs_weekly_pace");
    expect(recs[0]?.pwaAction).toBeUndefined();
    expect(recs[0]?.actionHash).toBe("transactions?date=today");
    expect(recs[0]?.title).toMatch(/500.*₴/);
  });

  it("рахує manual expenses у today/prev7 темпі", () => {
    const ctx = baseCtx({
      now,
      manualExpenses: [
        mkManual(1, 100),
        mkManual(2, 100),
        mkManual(3, 100),
        mkManual(4, 100),
        mkManual(5, 100),
        mkManual(6, 100),
        mkManual(7, 100),
        mkManual(0, 250),
      ],
    });

    const rec = dailyVsWeeklyPaceRule.evaluate(ctx)[0];
    expect(rec?.id).toBe("finyk_daily_vs_weekly_pace");
    expect(rec?.title).toMatch(/250.*₴/);
  });

  it.each([100, Infinity])(
    "не показує денний темп з нескінченною витратою сьогодні й попередньою сумою %s",
    (previousAmount) => {
      const ctx = baseCtx({
        now,
        manualExpenses: [
          ...[1, 2, 3, 4, 5, 6, 7].map((days) =>
            mkManual(days, previousAmount),
          ),
          mkManual(0, Infinity),
        ],
      });
      expect(dailyVsWeeklyPaceRule.evaluate(ctx)).toEqual([]);
    },
  );

  it("мовчить до 14:00", () => {
    const early = new Date("2025-06-15T09:00:00Z"); // 12:00 за Києвом
    const ctx = baseCtx({
      now: early,
      transactions: [
        {
          id: "p1",
          amount: -140000,
          time: Math.floor((early.getTime() - DAY) / 1000),
        },
        { id: "t1", amount: -50000, time: Math.floor(early.getTime() / 1000) },
      ],
    });
    expect(dailyVsWeeklyPaceRule.evaluate(ctx)).toEqual([]);
  });

  it("мовчить під noise floor", () => {
    // prev7 = 600 (<700) — занадто мало історії.
    const ctx = baseCtx({
      now,
      transactions: [
        mkTx("p1", 1, 100),
        mkTx("p2", 2, 100),
        mkTx("p3", 3, 100),
        mkTx("p4", 4, 100),
        mkTx("p5", 5, 100),
        mkTx("p6", 6, 100),
        mkTx("t1", 0, 500),
      ],
    });
    expect(dailyVsWeeklyPaceRule.evaluate(ctx)).toEqual([]);
  });

  it("мовчить коли сьогодні < noise floor 200₴", () => {
    const ctx = baseCtx({
      now,
      transactions: [
        mkTx("p1", 1, 200),
        mkTx("p2", 2, 200),
        mkTx("p3", 3, 200),
        mkTx("p4", 4, 200),
        mkTx("p5", 5, 200),
        mkTx("p6", 6, 200),
        mkTx("p7", 7, 200),
        mkTx("t1", 0, 150), // < 200
      ],
    });
    expect(dailyVsWeeklyPaceRule.evaluate(ctx)).toEqual([]);
  });

  it("мовчить коли ratio < 1.5", () => {
    // today = 250, avg = 200 → ratio=1.25.
    const ctx = baseCtx({
      now,
      transactions: [
        mkTx("p1", 1, 200),
        mkTx("p2", 2, 200),
        mkTx("p3", 3, 200),
        mkTx("p4", 4, 200),
        mkTx("p5", 5, 200),
        mkTx("p6", 6, 200),
        mkTx("p7", 7, 200),
        mkTx("t1", 0, 250),
      ],
    });
    expect(dailyVsWeeklyPaceRule.evaluate(ctx)).toEqual([]);
  });

  it("ігнорує hidden/transfer tx", () => {
    const ctx = baseCtx({
      now,
      transactions: [
        mkTx("p1", 1, 200),
        mkTx("p2", 2, 200),
        mkTx("p3", 3, 200),
        mkTx("p4", 4, 200),
        mkTx("p5", 5, 200),
        mkTx("p6", 6, 200),
        mkTx("p7", 7, 200),
        mkTx("h", 0, 5000), // hidden — не має тригерити
      ],
      hiddenTxIds: new Set(["h"]),
    });
    expect(dailyVsWeeklyPaceRule.evaluate(ctx)).toEqual([]);
  });
});
