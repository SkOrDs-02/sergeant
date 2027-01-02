// Status: Active.
import { describe, it, expect } from "vitest";
import {
  BUDGET_OVER_THRESHOLD,
  BUDGET_WARN_THRESHOLD,
  LIMIT_THRESHOLDS,
  limitSignal,
  buildAtRiskKey,
  calcLimitPace,
  calcLimitUsages,
  previewLimitWithDraft,
  projectMonthEndSpend,
  calculateGoalProgress,
  calculateGoalSavedAmount,
  calculateLimitUsage,
  calculateSafeToSpendPerDay,
  calculateTotalExpenseFact,
  getCurrentMonthContext,
  getGoalBudgets,
  getGoalMonthlyLabel,
  getLimitBudgets,
  getMonthlyPlanUsage,
  isBudgetAlert,
  isGoalArchived,
  migrateGoalSavedAmountToContribution,
  selectAtRiskForecasts,
  shouldShowProactiveAdvice,
  sumGoalContributions,
  validateGoalBudgetForm,
  validateLimitBudgetForm,
  getLimitPeriodRange,
  normalizeLimitBudget,
  filterTransactionsForLimitPeriod,
  findLimitCategoryOverlaps,
  formatLimitBudgetLabel,
  isSameLimitCategorySet,
  limitBudgetCategoryIds,
  limitBudgetCategoryKey,
  formatLimitUsedLabel,
} from "./budget";

describe("budget: split helpers", () => {
  it("preserves legacy Shopping coverage and keeps new limits precise", () => {
    expect(limitBudgetCategoryIds({ categoryId: "shopping" })).toEqual([
      "shopping",
      "tech",
    ]);
    expect(
      limitBudgetCategoryIds({
        categoryId: "shopping",
        categoryTaxonomyVersion: 2,
      }),
    ).toEqual(["shopping"]);
  });
  it("getLimitBudgets / getGoalBudgets filter by type", () => {
    const list = [
      { id: "a", type: "limit" },
      { id: "b", type: "goal" },
      { id: "c", type: "limit" },
      { id: "d" },
    ] as never;
    expect(getLimitBudgets(list)).toHaveLength(2);
    expect(getGoalBudgets(list).map((b) => b.id)).toEqual(["b"]);
    expect(getLimitBudgets(null)).toEqual([]);
  });
});

describe("budget: limit periods", () => {
  it("normalizes legacy limits to a monthly period", () => {
    expect(
      normalizeLimitBudget({
        id: "legacy",
        type: "limit",
        categoryId: "food",
        limit: 1000,
      }),
    ).toMatchObject({ period: "month" });
  });

  it("builds Kyiv-aware month, week and one-time ranges", () => {
    const now = new Date("2026-07-16T21:30:00Z");
    expect(getLimitPeriodRange({ period: "month" }, now).startMs).toBe(
      Date.UTC(2026, 5, 30, 21),
    );
    expect(getLimitPeriodRange({ period: "week" }, now).startMs).toBe(
      Date.UTC(2026, 6, 12, 21),
    );
    expect(
      getLimitPeriodRange(
        { period: "one_time", createdAt: "2026-07-10T12:00:00.000Z" },
        now,
      ).startMs,
    ).toBe(Date.parse("2026-07-10T12:00:00.000Z"));
  });

  it("one_time: вікно від точного createdAt; плейсхолдер дня створення входить, попереднього дня ні", () => {
    const now = new Date("2026-07-16T09:00:00Z");
    const createdAt = "2026-07-10T13:00:00.000Z"; // 16:00 за Києвом
    const { startMs } = getLimitPeriodRange(
      { period: "one_time", createdAt },
      now,
    );
    expect(startMs).toBe(Date.parse(createdAt));
    const b = { period: "one_time" as const, createdAt };
    const sec = (iso: string) => Date.parse(iso) / 1000;
    const earlyReal = { id: "early", time: sec("2026-07-10T06:00:00.000Z") }; // 09:00 Київ
    const placeholderSameDay = {
      id: "ph",
      time: sec("2026-07-10T12:00:00.000Z"),
    };
    const placeholderPrevDay = {
      id: "ph-prev",
      time: sec("2026-07-09T12:00:00.000Z"),
    };
    const after = { id: "after", time: sec("2026-07-10T14:00:00.000Z") };
    expect(
      filterTransactionsForLimitPeriod(
        [earlyReal, placeholderSameDay, placeholderPrevDay, after],
        b,
        now,
      ).map((t) => t.id),
    ).toEqual(["ph", "after"]);
  });

  it("рахує сьогоднішній ручний запис, доданий до 15:00 за Києвом", () => {
    // Ручна витрата не має реального інстанта: форма штампує день о 12:00
    // UTC. З межею вікна на `now` така витрата лежала в майбутньому і
    // випадала з власного ліміту цілий ранок.
    const today = [{ id: "manual-today", date: "2026-07-16T12:00:00.000Z" }];
    expect(
      filterTransactionsForLimitPeriod(
        today,
        { period: "month" },
        new Date("2026-07-16T06:00:00Z"),
      ).map((item) => item.id),
    ).toEqual(["manual-today"]);
  });

  it("не рахує записи завтрашнім днем", () => {
    const tomorrow = [
      { id: "manual-tomorrow", date: "2026-07-17T12:00:00.000Z" },
    ];
    expect(
      filterTransactionsForLimitPeriod(
        tomorrow,
        { period: "month" },
        new Date("2026-07-16T06:00:00Z"),
      ),
    ).toEqual([]);
  });

  it("filters transactions to the selected limit period", () => {
    const tx = [
      { id: "old", time: Date.parse("2026-07-12T20:59:59Z") / 1000 },
      { id: "week", time: Date.parse("2026-07-12T21:00:00Z") / 1000 },
    ];
    expect(
      filterTransactionsForLimitPeriod(
        tx,
        { period: "week" },
        new Date("2026-07-16T12:00:00Z"),
      ).map((item) => item.id),
    ).toEqual(["week"]);
  });
});

describe("budget: limit usage", () => {
  it("calculateLimitUsage flags overLimit and warnLimit", () => {
    const ok = calculateLimitUsage({ limit: 100 }, 50);
    expect(ok.pctRaw).toBe(50);
    expect(ok.pctRounded).toBe(50);
    expect(ok.overLimit).toBe(false);
    expect(ok.warnLimit).toBe(false);

    const warn = calculateLimitUsage({ limit: 100 }, 85);
    expect(warn.warnLimit).toBe(true);
    expect(warn.overLimit).toBe(false);

    const over = calculateLimitUsage({ limit: 100 }, 150);
    expect(over.overLimit).toBe(true);
    expect(over.warnLimit).toBe(false);
    expect(over.exceededBy).toBe(50);
    expect(over.pctRounded).toBe(Math.round(over.pctRaw));
  });

  it("calculateSafeToSpendPerDay returns 0 when no days left", () => {
    expect(calculateSafeToSpendPerDay(1000, 0)).toBe(0);
    expect(calculateSafeToSpendPerDay(1000, -3)).toBe(0);
    expect(calculateSafeToSpendPerDay(1000, 4)).toBe(250);
  });

  // Р8-Р9 спеки аналітики v2: прогноз за темпом і попередження до
  // перевищення. Вересень 2026 має 30 днів; 12:00 за Києвом = 09:00 UTC.
  describe("темп ліміту", () => {
    const sept = (day: number) =>
      new Date(`2026-09-${String(day).padStart(2, "0")}T09:00:00Z`);

    it("projectMonthEndSpend: 15 днів, 1 500 → 3 000; до третього дня прогнозу нема", () => {
      expect(projectMonthEndSpend(1500, 15, 30)).toBe(3000);
      expect(projectMonthEndSpend(100, 2, 30)).toBeNull();
      expect(projectMonthEndSpend(100, 1, 30)).toBeNull();
      expect(projectMonthEndSpend(100, 1, 30, 1)).toBe(3000);
    });

    it("рахує з точного факту: 247,50 за 10 днів → 742,50", () => {
      expect(projectMonthEndSpend(247.5, 10, 30)).toBeCloseTo(742.5, 5);
    });

    it("попереджає, коли прогноз вищий за ліміт, а факт ще ні", () => {
      // Сценарій клік-скрипта: «Транспорт» 150, витрачено 120 на 20-й день.
      const pace = calcLimitPace({ limit: 150 }, 120, sept(20));
      expect(pace.forecast).toBeCloseTo(180, 5);
      expect(pace.forecastOverLimit).toBe(true);
      // Темп 6 ₴/день, до ліміту 30 ₴ → 5 днів.
      expect(pace.daysUntilOver).toBe(5);
    });

    it("після фактичного перевищення попередження зникає, прогноз лишається", () => {
      const pace = calcLimitPace({ limit: 500 }, 807.5, sept(24));
      expect(pace.forecast).toBeCloseTo(1009.375, 5);
      expect(pace.forecastOverLimit).toBe(false);
      expect(pace.daysUntilOver).toBeNull();
    });

    it("1-2 день, без витрат і не місячний період: попередження немає", () => {
      expect(calcLimitPace({ limit: 100 }, 90, sept(2))).toEqual({
        forecast: null,
        forecastOverLimit: false,
        daysUntilOver: null,
      });
      expect(calcLimitPace({ limit: 100 }, 0, sept(20))).toMatchObject({
        forecast: 0,
        forecastOverLimit: false,
      });
      expect(
        calcLimitPace({ limit: 100, period: "week" }, 90, sept(20)).forecast,
      ).toBeNull();
    });

    it("calcLimitUsages несе темп поряд зі станом", () => {
      const [usage] = calcLimitUsages(
        [{ id: "t", type: "limit", categoryId: "transport", limit: 150 }],
        [
          {
            id: "a",
            amount: -12_000,
            time: Math.floor(Date.UTC(2026, 8, 10, 9) / 1000),
            description: "",
            mcc: 0,
            manual: true,
            categoryId: "transport",
          },
        ],
        { now: sept(20) },
      );
      expect(usage).toMatchObject({
        spent: 120,
        overLimit: false,
        forecastOverLimit: true,
        daysUntilOver: 5,
      });
    });
  });

  describe("previewLimitWithDraft: ліміт уже з чернеткою витрати", () => {
    const now = new Date("2026-06-15T09:00:00Z");
    const june = Math.floor(Date.UTC(2026, 5, 10, 9) / 1000);
    const tx = (
      id: string,
      amount: number,
      categoryId: string,
      time = june,
    ) => ({
      id,
      amount,
      time,
      description: "",
      mcc: 0,
      manual: true,
      categoryId,
    });
    const cafe = {
      id: "c",
      type: "limit",
      categoryId: "restaurant",
      limit: 500,
    };
    const history = [tx("a", -40_050, "restaurant")];

    it("рахує залишок після запису і залишок до нього", () => {
      const p = previewLimitWithDraft(
        [cafe] as never,
        history,
        tx("draft", -5_000, "restaurant"),
        { now },
      );
      expect(p?.usage).toMatchObject({ spent: 450.5, overLimit: false });
      expect(p?.remainingBefore).toBe(99.5);
    });

    it("рахує перевищення", () => {
      const p = previewLimitWithDraft(
        [cafe] as never,
        history,
        tx("draft", -20_000, "restaurant"),
        { now },
      );
      expect(p?.usage).toMatchObject({ spent: 600.5, overLimit: true });
      expect(p?.usage.exceededBy).toBe(100.5);
    });

    it("редагування замінює старий запис, а не додає другий", () => {
      const p = previewLimitWithDraft(
        [cafe] as never,
        history,
        tx("a", -10_000, "restaurant"),
        { now },
      );
      expect(p?.usage.spent).toBe(100);
      expect(p?.remainingBefore).toBe(500);
    });

    it("null, коли ліміт цю категорію чи цей місяць не рахує", () => {
      expect(
        previewLimitWithDraft(
          [cafe] as never,
          history,
          tx("d", -100, "transport"),
          {
            now,
          },
        ),
      ).toBeNull();
      expect(
        previewLimitWithDraft(
          [cafe] as never,
          history,
          tx("d", -100, "restaurant", Math.floor(Date.UTC(2026, 4, 10) / 1000)),
          { now },
        ),
      ).toBeNull();
    });

    it.each([false, true])(
      "бере найближчий до межі ліміт незалежно від порядку (%#)",
      (reversed) => {
        const budgets = [
          {
            ...cafe,
            id: "wide",
            limit: 5000,
            categoryIds: ["restaurant", "food"],
          },
          cafe,
        ];
        const p = previewLimitWithDraft(
          (reversed ? [...budgets].reverse() : budgets) as never,
          history,
          tx("draft", -1_000, "restaurant"),
          { now },
        );
        expect(p?.usage.budget.id).toBe("c");
      },
    );
  });

  // Р5 спеки аналітики v2: один прохід для картки ліміту, хаб-картки і
  // рекомендації `budget_over_*`. Факт лишається точним (807,50, не 808).
  it("calcLimitUsages: вікно періоду, кошик категорії, точний факт, ключ набору", () => {
    const now = new Date("2026-06-15T09:00:00Z");
    const june = Math.floor(Date.UTC(2026, 5, 10, 9) / 1000);
    const may = Math.floor(Date.UTC(2026, 4, 10, 9) / 1000);
    const tx = (id: string, amountMinor: number, time: number) => ({
      id,
      amount: amountMinor,
      time,
      description: "",
      mcc: 0,
      manual: true,
      categoryId: "groceries",
    });
    const [usage, ...rest] = calcLimitUsages(
      [
        { id: "b1", type: "limit", categoryId: "food", limit: 500 },
        { id: "b2", type: "limit", categoryId: "", limit: 500 },
        { id: "b3", type: "limit", categoryId: "transport", limit: 0 },
        {
          id: "g1",
          type: "goal",
          name: "Подушка",
          targetAmount: 1000,
          savedAmount: 0,
          contributions: [],
        },
      ],
      // Ручна таксономія `groceries` лягає в кошик `food`; травневий запис
      // поза вікном місячного ліміту.
      [tx("a", -24_750, june), tx("b", -56_000, june), tx("c", -99_900, may)],
      { now },
    );

    expect(rest).toEqual([]);
    expect(usage).toMatchObject({
      key: "food",
      categoryIds: ["food"],
      spent: 807.5,
      limit: 500,
      overLimit: true,
    });
    expect(usage?.pctRaw).toBeCloseTo(161.5, 5);
    expect(usage?.budget.id).toBe("b1");
  });
});

describe("budget: rules", () => {
  // PR-F8, рішення власника 2026-11-18 (варіант Б): одна шкала для
  // одного ліміту на всіх поверхнях — попередження від 80%, перевищення
  // від 100%. Огляд більше не має окремих 60%.
  it("одна шкала: попередження від 80%, перевищення від 100%", () => {
    expect(LIMIT_THRESHOLDS).toEqual({ warn: 0.8, over: 1 });
    expect(BUDGET_WARN_THRESHOLD).toBe(LIMIT_THRESHOLDS.warn);
    expect(BUDGET_OVER_THRESHOLD).toBe(LIMIT_THRESHOLDS.over);
    expect(limitSignal(0)).toBe("ok");
    expect(limitSignal(79.99)).toBe("ok");
    expect(limitSignal(80)).toBe("warn");
    expect(limitSignal(99.99)).toBe("warn");
    expect(limitSignal(100)).toBe("over");
    expect(limitSignal(162)).toBe("over");
  });

  it("isBudgetAlert (Огляд) стартує з порогу попередження, не з 60%", () => {
    expect(isBudgetAlert(60, 100)).toBe(false);
    expect(isBudgetAlert(79, 100)).toBe(false);
    expect(isBudgetAlert(80, 100)).toBe(true);
    expect(isBudgetAlert(150, 100)).toBe(true);
    expect(isBudgetAlert(10, 0)).toBe(false);
  });

  it("Огляд, картка і порада Планування спрацьовують на тому самому порозі", () => {
    for (const pct of [59, 60, 79, 80, 90, 99, 100, 140]) {
      const usage = calculateLimitUsage({ limit: 100 }, pct);
      const planningSignal = usage.warnLimit || usage.overLimit;
      expect(isBudgetAlert(pct, 100)).toBe(planningSignal);
      expect(shouldShowProactiveAdvice(usage, null)).toBe(planningSignal);
    }
  });

  it("shouldShowProactiveAdvice triggers on >=80% or forecast overLimit", () => {
    expect(
      shouldShowProactiveAdvice({ pctRaw: 70 }, { overLimit: false }),
    ).toBe(false);
    expect(shouldShowProactiveAdvice({ pctRaw: 80 }, null)).toBe(true);
    expect(shouldShowProactiveAdvice({ pctRaw: 10 }, { overLimit: true })).toBe(
      true,
    );
    expect(BUDGET_WARN_THRESHOLD).toBeCloseTo(0.8);
  });

  it("selectAtRiskForecasts picks overLimit + warn threshold", () => {
    const fcs = [
      { categoryId: "a", limit: 100, spent: 20, overLimit: false },
      { categoryId: "b", limit: 100, spent: 85, overLimit: false },
      { categoryId: "c", limit: 0, spent: 0, overLimit: false },
      { categoryId: "d", limit: 100, spent: 120, overLimit: true },
    ];
    expect(selectAtRiskForecasts(fcs).map((f) => f.categoryId)).toEqual([
      "b",
      "d",
    ]);
    expect(selectAtRiskForecasts(null)).toEqual([]);
  });

  it("buildAtRiskKey is deterministic YYYY-MM|sorted,ids", () => {
    const fcs = [
      { categoryId: "food", limit: 100, spent: 90, overLimit: false },
      { categoryId: "travel", limit: 100, spent: 120, overLimit: true },
    ];
    const now = new Date(2024, 2, 15);
    expect(buildAtRiskKey(fcs, now)).toBe("2024-03|food,travel");
    expect(buildAtRiskKey([], now)).toBe("");
  });
});

describe("budget: goal progress", () => {
  it("відображає суму щомісячного внеску й стан простроченої цілі", () => {
    const now = new Date("2026-11-15T12:00:00+02:00");
    const goal = { targetAmount: 2500, savedAmount: 500 };
    const upcoming = calculateGoalProgress(
      { ...goal, targetDate: "2027-01-15" },
      now,
    );
    expect(upcoming.monthly).toMatchObject({
      monthlyNeeded: 1000,
      monthsLeft: 2,
    });
    expect(getGoalMonthlyLabel(upcoming)).toMatch(
      /^Потрібно відкладати: 1\s000 ₴\/міс\.$/,
    );
    const overdue = calculateGoalProgress(
      { ...goal, targetDate: "2026-11-14" },
      now,
    );
    expect(getGoalMonthlyLabel(overdue)).toBe("Термін минув");
    expect(getGoalMonthlyLabel(null)).toBeNull();
  });

  it("розпізнає архівні цілі й залишає старі записи без позначки активними", () => {
    expect(isGoalArchived({ archivedAt: "2026-11-15T00:00:00Z" })).toBe(true);
    expect(isGoalArchived({ archivedAt: "" })).toBe(false);
    expect(isGoalArchived({ archivedAt: 1 })).toBe(false);
    expect(isGoalArchived({})).toBe(false);
    expect(isGoalArchived(null)).toBe(false);
  });

  it("calculates pct, daysLeft and monthly label", () => {
    const progress = calculateGoalProgress(
      { targetAmount: 10000, savedAmount: 5000 },
      new Date(2024, 2, 15),
    );
    expect(progress.pct).toBe(50);
    expect(progress.saved).toBe(5000);
    expect(progress.daysLeft).toBeNull();
    expect(getGoalMonthlyLabel(progress)).toBeNull();

    const done = calculateGoalProgress(
      { targetAmount: 100, savedAmount: 100 },
      new Date(2024, 2, 15),
    );
    expect(done.pct).toBe(100);
    expect(getGoalMonthlyLabel(done)).toMatch(/досягнута/);
  });
});

describe("budget: goal daysLeft edge cases", () => {
  it("нечитана дата -> null, а не NaN", () => {
    const p = calculateGoalProgress(
      { targetAmount: 100, savedAmount: 10, targetDate: "не-дата" },
      new Date(2024, 2, 15),
    );
    expect(p.daysLeft).toBeNull();
  });
  it("день дедлайну дає 0, а не -0", () => {
    const now = new Date(2024, 2, 15, 12);
    const p = calculateGoalProgress(
      { targetAmount: 100, savedAmount: 10, targetDate: now.toISOString() },
      now,
    );
    expect(Object.is(p.daysLeft, 0)).toBe(true);
  });
});

describe("budget: goal saved amount (jar + contributions)", () => {
  it("sumGoalContributions sums amountUah, ignoring bad entries", () => {
    expect(sumGoalContributions(undefined)).toBe(0);
    expect(sumGoalContributions(null)).toBe(0);
    expect(sumGoalContributions([])).toBe(0);
    expect(
      sumGoalContributions([
        { id: "1", amountUah: 500, date: "2026-01-01" },
        { id: "2", amountUah: 250.5, date: "2026-01-02", note: "готівка" },
      ]),
    ).toBe(750.5);
  });

  it("sums in integer kopiykas: 400.40 + 200.20 - 100.10 === 500.50 (withdrawal)", () => {
    const sum = sumGoalContributions([
      { id: "1", amountUah: 400.4, date: "2026-01-01" },
      { id: "2", amountUah: 200.2, date: "2026-01-02" },
      { id: "3", amountUah: -100.1, date: "2026-01-03" },
    ]);
    expect(sum).toBe(500.5);
    expect(Math.round(sum)).toBe(
      Math.round(
        sumGoalContributions([{ id: "x", amountUah: 500.5, date: "d" }]),
      ),
    );
    expect(
      calculateGoalSavedAmount({
        linkedJarBalanceUah: 0.1,
        contributions: [{ id: "1", amountUah: 0.2, date: "d" }],
      }),
    ).toBe(0.3);
  });

  it("calculateGoalSavedAmount = jar balance + contributions when a jar is linked", () => {
    const saved = calculateGoalSavedAmount({
      linkedJarBalanceUah: 1000,
      contributions: [{ id: "1", amountUah: 200, date: "2026-01-01" }],
    });
    expect(saved).toBe(1200);
  });

  it("calculateGoalSavedAmount = sum of contributions only when there is no jar", () => {
    const saved = calculateGoalSavedAmount({
      contributions: [
        { id: "1", amountUah: 300, date: "2026-01-01" },
        { id: "2", amountUah: 100, date: "2026-01-05" },
      ],
    });
    expect(saved).toBe(400);
  });

  it("calculateGoalSavedAmount is 0 for a goal with neither jar nor contributions", () => {
    expect(calculateGoalSavedAmount({})).toBe(0);
  });

  it("deleting a contribution recalculates the total (caller filters, then re-sums)", () => {
    const contributions = [
      { id: "1", amountUah: 300, date: "2026-01-01" },
      { id: "2", amountUah: 100, date: "2026-01-05" },
    ];
    const afterDelete = contributions.filter((c) => c.id !== "2");
    expect(sumGoalContributions(afterDelete)).toBe(300);
  });
});

describe("budget: migrateGoalSavedAmountToContribution", () => {
  const baseGoal = {
    id: "g1",
    type: "goal" as const,
    name: "Відпустка",
    targetAmount: 10000,
    savedAmount: 3000,
    contributions: [],
  };

  it("converts an existing savedAmount into the first contribution entry", () => {
    const migrated = migrateGoalSavedAmountToContribution(
      baseGoal,
      "2026-07-26",
    );
    expect(migrated.contributions).toHaveLength(1);
    expect(migrated.contributions[0]).toMatchObject({
      amountUah: 3000,
      date: "2026-07-26",
      note: "Початковий залишок",
    });
    // savedAmount lives on untouched — deprecated, but preserved for
    // back-compat readers of old snapshots.
    expect(migrated.savedAmount).toBe(3000);
  });

  it("is a no-op (idempotent) once contributions already exist", () => {
    const already = {
      ...baseGoal,
      contributions: [{ id: "existing", amountUah: 500, date: "2026-01-01" }],
    };
    const migrated = migrateGoalSavedAmountToContribution(
      already,
      "2026-07-26",
    );
    expect(migrated).toBe(already);
  });

  it("does not fabricate a contribution for savedAmount <= 0", () => {
    const zero = { ...baseGoal, savedAmount: 0 };
    const migrated = migrateGoalSavedAmountToContribution(zero, "2026-07-26");
    expect(migrated.contributions).toEqual([]);
  });
});

describe("budget: month context and totals", () => {
  it("getCurrentMonthContext returns consistent days", () => {
    const ctx = getCurrentMonthContext(new Date(2024, 2, 10));
    expect(ctx.daysInMonth).toBe(31);
    expect(ctx.daysPassed).toBe(10);
    expect(ctx.daysLeft).toBe(21);
  });

  it("getCurrentMonthContext anchors the day window to Europe/Kyiv", () => {
    // 2024-03-10 23:30 UTC is already 2024-03-11 01:30 in Kyiv (UTC+2), so the
    // month context must report the Kyiv civil day (11), not the UTC day (10).
    // Absolute-instant input → assertion holds regardless of the host timezone.
    const ctx = getCurrentMonthContext(new Date("2024-03-10T23:30:00Z"));
    expect(ctx.daysPassed).toBe(11);
    expect(ctx.daysInMonth).toBe(31);
    expect(ctx.daysLeft).toBe(20);
  });

  it("getCurrentMonthContext anchors monthStart to Kyiv midnight, not the host clock (§1.10)", () => {
    const ctx = getCurrentMonthContext(new Date("2024-03-10T23:30:00Z"));
    // 2024-03-01 00:00 Kyiv (EET, UTC+2 before the spring DST switch) is
    // 2024-02-29T22:00:00Z, not a host-local midnight of any calendar day.
    expect(ctx.monthStart.toISOString()).toBe("2024-02-29T22:00:00.000Z");
  });

  it("calculateTotalExpenseFact sums absolute expenses in UAH", () => {
    // tx.amount is stored in minor units (копійки) and may be negative for expenses.
    const txs = [
      { id: "a", amount: -12340 }, // 123.40 ₴
      { id: "b", amount: 5000 }, // income — ignored
      { id: "c", amount: -5060 }, // 50.60 ₴
      null,
    ] as never;
    expect(calculateTotalExpenseFact(txs)).toBe(Math.round(123.4 + 50.6));
  });

  it("getMonthlyPlanUsage returns safe-per-day and isOver flag", () => {
    const usage = getMonthlyPlanUsage(
      { planIncome: 1000, planExpense: 500, totalFact: 200 },
      new Date(2024, 2, 10),
    );
    expect(usage.remaining).toBe(300);
    expect(usage.pctExpense).toBe(40);
    expect(usage.isOver).toBe(false);
    expect(usage.safePerDay).toBeGreaterThan(0);

    const over = getMonthlyPlanUsage(
      { planExpense: 100, totalFact: 200 },
      new Date(2024, 2, 10),
    );
    expect(over.isOver).toBe(true);
    expect(over.remaining).toBe(0);
  });
});

describe("budget: form validators", () => {
  it("validateLimitBudgetForm rejects missing/duplicate/invalid", () => {
    expect(validateLimitBudgetForm({}).error).toMatch(/категорію/);
    expect(
      validateLimitBudgetForm({ categoryId: "food", limit: 0 }).error,
    ).toMatch(/ліміт/i);
    expect(
      validateLimitBudgetForm({ categoryId: "food", limit: "abc" }).error,
    ).toBeTruthy();
    expect(
      validateLimitBudgetForm({ categoryId: "food", limit: 100 }, [
        { type: "limit", categoryId: "food" } as never,
      ]).error,
    ).toMatch(/вже існує/);
    const ok = validateLimitBudgetForm({ categoryId: "food", limit: "100" });
    expect(ok.error).toBeNull();
    expect(ok.normalized).toMatchObject({
      type: "limit",
      categoryId: "food",
      limit: 100,
    });
  });

  it("validateGoalBudgetForm rejects missing/invalid", () => {
    expect(validateGoalBudgetForm({ name: "" }).error).toMatch(/назву/);
    expect(
      validateGoalBudgetForm({ name: "Car", targetAmount: 0 }).error,
    ).toMatch(/суму/);
    expect(
      validateGoalBudgetForm({
        name: "Car",
        targetAmount: 100,
        savedAmount: -5,
      }).error,
    ).toBeTruthy();
    const ok = validateGoalBudgetForm({
      name: "Car",
      targetAmount: "10000",
      savedAmount: "2000",
    });
    expect(ok.error).toBeNull();
    expect(ok.normalized).toMatchObject({
      type: "goal",
      targetAmount: 10000,
      savedAmount: 2000,
    });
  });
});

describe("budget: multi-category limits", () => {
  it("limitBudgetCategoryIds falls back to legacy categoryId and dedupes", () => {
    expect(limitBudgetCategoryIds({ categoryId: "food" })).toEqual(["food"]);
    expect(
      limitBudgetCategoryIds({
        categoryId: "food",
        categoryIds: ["food", "restaurant", "food"],
      }),
    ).toEqual(["food", "restaurant"]);
    expect(limitBudgetCategoryIds({ categoryId: "" })).toEqual([]);
  });

  it("normalizeLimitBudget keeps categoryId in sync with the first of categoryIds", () => {
    const combo = normalizeLimitBudget({
      id: "b1",
      type: "limit",
      categoryId: "stale",
      categoryIds: ["food", "restaurant"],
      limit: 20000,
    });
    expect(combo.categoryIds).toEqual(["food", "restaurant"]);
    expect(combo.categoryId).toBe("food");

    const legacy = normalizeLimitBudget({
      id: "b2",
      type: "limit",
      categoryId: "transport",
      limit: 3000,
    });
    expect(legacy.categoryIds).toEqual(["transport"]);
    expect(legacy.categoryId).toBe("transport");
  });

  it("limitBudgetCategoryKey is order-insensitive", () => {
    expect(
      limitBudgetCategoryKey({
        categoryId: "food",
        categoryIds: ["restaurant", "food"],
      }),
    ).toBe("food+restaurant");
    expect(limitBudgetCategoryKey({ categoryId: "food" })).toBe("food");
  });

  it("isSameLimitCategorySet compares sets, not order", () => {
    expect(isSameLimitCategorySet(["a", "b"], ["b", "a"])).toBe(true);
    expect(isSameLimitCategorySet(["a"], ["a", "b"])).toBe(false);
    expect(isSameLimitCategorySet(["a", "c"], ["a", "b"])).toBe(false);
  });

  it("formatLimitBudgetLabel: custom label → single → «A + B» → «A + ще N»", () => {
    const resolve = (id: string) =>
      ({ food: "Продукти", restaurant: "Кафе", transport: "Транспорт" })[id];
    expect(
      formatLimitBudgetLabel({ categoryId: "", categoryIds: [] }, resolve),
    ).toBe("");
    expect(
      formatLimitBudgetLabel(
        {
          label: "Їжа",
          categoryId: "food",
          categoryIds: ["food", "restaurant"],
        },
        resolve,
      ),
    ).toBe("Їжа");
    expect(formatLimitBudgetLabel({ categoryId: "food" }, resolve)).toBe(
      "Продукти",
    );
    expect(
      formatLimitBudgetLabel(
        { categoryId: "food", categoryIds: ["food", "restaurant"] },
        resolve,
      ),
    ).toBe("Продукти + Кафе");
    expect(
      formatLimitBudgetLabel(
        {
          categoryId: "food",
          categoryIds: ["food", "restaurant", "transport"],
        },
        resolve,
      ),
    ).toBe("Продукти + ще 2");
    // Нерезолвнутий id деградує до самого id, а не в порожнечу.
    expect(formatLimitBudgetLabel({ categoryId: "custom_x" }, resolve)).toBe(
      "custom_x",
    );
  });

  it("findLimitCategoryOverlaps returns shared ids per existing limit", () => {
    const existing = [
      { id: "b1", type: "limit", categoryId: "restaurant", limit: 12000 },
      {
        id: "b2",
        type: "limit",
        categoryId: "food",
        categoryIds: ["food", "transport"],
        limit: 9000,
      },
      { id: "g1", type: "goal", name: "Ціль", targetAmount: 1 },
    ] as never;
    const overlaps = findLimitCategoryOverlaps(
      ["food", "restaurant"],
      existing,
    );
    expect(findLimitCategoryOverlaps([], existing)).toEqual([]);
    expect(overlaps).toHaveLength(2);
    expect(overlaps[0]?.budget.id).toBe("b1");
    expect(overlaps[0]?.categoryIds).toEqual(["restaurant"]);
    expect(overlaps[1]?.budget.id).toBe("b2");
    expect(overlaps[1]?.categoryIds).toEqual(["food"]);
    // excludeBudgetId — для редагування власного ліміту.
    expect(
      findLimitCategoryOverlaps(["restaurant"], existing, {
        excludeBudgetId: "b1",
      }),
    ).toEqual([]);
  });

  it("validateLimitBudgetForm blocks only the EXACT same category set", () => {
    const existing = [
      {
        id: "b1",
        type: "limit",
        categoryId: "food",
        categoryIds: ["food", "restaurant"],
        limit: 20000,
      },
    ] as never;
    // Точний збіг набору (в іншому порядку) — дублікат.
    expect(
      validateLimitBudgetForm(
        { categoryIds: ["restaurant", "food"], limit: 500 },
        existing,
      ).error,
    ).toBe("Ліміт для цього набору категорій вже існує");
    // Частковий перетин — дозволено.
    const partial = validateLimitBudgetForm(
      { categoryIds: ["restaurant"], limit: 500 },
      existing,
    );
    expect(partial.error).toBeNull();
    expect(partial.normalized).toMatchObject({
      categoryId: "restaurant",
      categoryIds: ["restaurant"],
    });
    // Legacy-вхід із самим categoryId нормалізується в categoryIds.
    const legacy = validateLimitBudgetForm({
      categoryId: "transport",
      limit: 100,
    });
    expect(legacy.normalized).toMatchObject({
      categoryId: "transport",
      categoryIds: ["transport"],
    });
    // Порожній набір — стара помилка.
    expect(validateLimitBudgetForm({ categoryIds: [], limit: 100 }).error).toBe(
      "Оберіть категорію",
    );
  });
});

describe("budget: limit percent wording", () => {
  it("не обрізає відсоток на 100: 1107,50 з 500 = 222% використано", () => {
    const u = calculateLimitUsage({ limit: 500 }, 1107.5);
    expect(u.pctRounded).toBe(222);
    expect(formatLimitUsedLabel(u.pctRaw)).toBe("222% використано");
  });
});

describe("budget: finite monetary inputs", () => {
  it("rejects a pasted amount that overflows a limit", () => {
    expect(
      validateLimitBudgetForm({ categoryId: "food", limit: "1e309" }),
    ).toEqual({ error: "Вкажіть ліміт більше 0", normalized: null });
  });

  it("rejects a pasted amount that overflows a goal target", () => {
    expect(
      validateGoalBudgetForm({ name: "Резерв", targetAmount: "1e309" }),
    ).toEqual({ error: "Вкажіть суму цілі більше 0", normalized: null });
  });

  it.each(["текст", "1e309", NaN])(
    "rejects a malformed starting balance (%s)",
    (savedAmount) => {
      expect(
        validateGoalBudgetForm({
          name: "Резерв",
          targetAmount: 5000,
          savedAmount,
        }),
      ).toEqual({
        error: "Вкажіть коректну відкладену суму",
        normalized: null,
      });
    },
  );
});

describe("budget: legacy records", () => {
  it.each([{}, { createdAt: "запис без дати" }])(
    "limits an undated one-time budget to the current Kyiv day (%j)",
    (record) => {
      const now = new Date("2026-07-15T21:01:00Z");
      const transactions = [
        { id: "previous", date: "2026-07-15T20:59:59.999Z" },
        { id: "start", date: "2026-07-15T21:00:00Z" },
        { id: "end", date: "2026-07-16T20:59:59.999Z" },
        { id: "tomorrow", date: "2026-07-16T21:00:00Z" },
        { id: "undated" },
        { id: "invalid", date: "невідома" },
      ];

      const matched = filterTransactionsForLimitPeriod(
        transactions,
        { ...record, period: "one_time" },
        now,
      );

      expect(matched.map((tx) => tx.id)).toEqual(["start", "end"]);
    },
  );

  it("returns a neutral spending plan without saved amounts", () => {
    expect(
      getMonthlyPlanUsage(undefined, new Date("2026-07-31T12:00:00Z")),
    ).toEqual({
      planIncome: 0,
      planExpense: 0,
      totalFact: 0,
      remaining: 0,
      pctExpense: 0,
      isOver: false,
      safePerDay: 0,
      daysLeft: 0,
    });
  });

  it("reads a deadline saved as an instant on the corresponding Kyiv date", () => {
    const progress = calculateGoalProgress(
      {
        targetAmount: "2000",
        savedAmount: "1000",
        targetDate: "2026-07-15T21:00:00Z",
      },
      new Date("2026-07-15T16:00:00Z"),
    );
    expect(progress).toMatchObject({ daysLeft: 1, pct: 50, saved: 1000 });
  });
});
