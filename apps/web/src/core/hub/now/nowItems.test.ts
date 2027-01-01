import { describe, it, expect } from "vitest";
import { Recommendations } from "@sergeant/insights";
import type { Rec } from "../../lib/recommendationEngine";
import type { Insight } from "@shared/lib/insights/types";
import {
  HUB_REPORTS_PATH,
  INSIGHT_PRIORITY,
  REC_INSIGHT_TWINS,
  UNKNOWN_INSIGHT_PRIORITY,
  insightPriority,
  mergeNowItems,
  withoutWeekReportTarget,
} from "./nowItems";

function rec(over: Partial<Rec> & { id: string; priority: number }): Rec {
  return {
    module: "nutrition",
    icon: "leaf",
    title: `rec ${over.id}`,
    body: `body ${over.id}`,
    action: "nutrition",
    ...over,
  };
}

function insight(over: Partial<Insight> & { id: string }): Insight {
  return {
    module: "nutrition",
    title: `insight ${over.id}`,
    subtitle: `subtitle ${over.id}`,
    askAiPrompt: `ask ${over.id}`,
    action: { type: "navigate", path: "/nutrition/log" },
    showOn: "both",
    ...over,
  };
}

describe("Варто знати", () => {
  it("передає ID категорії окремо від назви", () => {
    const [item] = mergeNowItems(
      [
        rec({
          id: "finyk_frequent_no_budget_x",
          priority: 55,
          module: "finyk",
          action: "finyk",
          limitCategoryId: "c&x=1",
        }),
      ],
      [],
    );
    expect(item?.action).toMatchObject({
      kind: "navigate",
      path: "/finyk/budgets?newLimit=c%26x%3D1",
      label: "Задати ліміт",
    });
  });
  it("відкриває вправи однієї групи і залишає вибір між кількома", () => {
    const one = {
      muscle: "back-deltoids",
      label: "Задні дельти",
      days: 31,
    } as const;
    const two = { muscle: "chest", label: "Груди", days: 12 } as const;
    const action = (muscleTargets: NonNullable<Rec["muscleTargets"]>) =>
      mergeNowItems(
        [
          rec({
            id: "fizruk_muscle_balance",
            priority: 80,
            module: "fizruk",
            action: "fizruk",
            muscleTargets,
          }),
        ],
        [],
      )[0]?.action;
    expect(action([one])).toMatchObject({
      kind: "navigate",
      path: "/fizruk/atlas/back-deltoids?exercises=1",
    });
    expect(action([one, two])).toMatchObject({
      kind: "choose_muscle",
      choices: [{ label: one.label }, { label: two.label }],
    });
  });
});
describe("mergeNowItems — близнюки", () => {
  it("після тренування зберігає одну пораду про білок за день і обидва id", () => {
    const path = "/nutrition/log?date=2026-04-27";
    const row = rec({
      id: "nutrition_post_workout_protein",
      priority: 88,
      destination: { path, label: "Переглянути журнал" },
    });
    const twins = (target: string) =>
      mergeNowItems(
        [row],
        [
          insight({
            id: "nutrition-protein-low",
            action: { type: "navigate", path: target },
          }),
        ],
      );
    expect(twins(path)).toMatchObject([
      {
        id: row.id,
        insightId: "nutrition-protein-low",
        action: { kind: "navigate", path },
      },
    ]);
    expect(twins("/nutrition/log?date=2026-04-26")).toHaveLength(2);
  });
  it("обʼєднує лише дві пропозиції створити ліміт на кафе та ресторани", () => {
    const path = "/finyk/budgets?newLimit=restaurant";
    const coffee = insight({
      id: "finyk-coffee-limit-2026-04",
      module: "finyk",
      action: { type: "navigate", path },
    });
    const rows = (limitCategoryId: string) =>
      mergeNowItems(
        [
          rec({
            id: `finyk_frequent_no_budget_${limitCategoryId}`,
            module: "finyk",
            priority: 55,
            limitCategoryId,
          }),
        ],
        [coffee],
      );
    expect(rows("restaurant")).toMatchObject([
      { insightId: coffee.id, action: { kind: "navigate", path } },
    ]);
    expect(rows("food")).toHaveLength(2);
  });
  it("не плутає ліміти однієї категорії і різні періоди", () => {
    const row = rec({
      id: "budget_over_food",
      module: "finyk",
      priority: 90,
      actionHash: "budgets?limit=a&period=2026-04",
    });
    const rows = (query: string) =>
      mergeNowItems(
        [row],
        [
          insight({
            id: "finyk-budget-overrun-food",
            module: "finyk",
            action: { type: "navigate", path: `/finyk/budgets?${query}` },
          }),
        ],
      );
    expect(rows("limit=a&period=2026-04")).toHaveLength(1);
    expect(rows("limit=b&period=2026-04")).toHaveLength(2);
    expect(rows("limit=a&period=2026-05")).toHaveLength(2);
  });
  it("близнюк дає ОДИН рядок: дія з Rec, чип AI з Insight, обидва id походження", () => {
    const items = mergeNowItems(
      [
        rec({
          id: "nutrition_protein_low",
          priority: 68,
          pwaAction: "add_meal",
        }),
      ],
      [insight({ id: "nutrition-protein-low" })],
    );
    expect(items).toHaveLength(1);
    const [only] = items;
    expect(only).toMatchObject({
      id: "nutrition_protein_low",
      priority: 68,
      title: "rec nutrition_protein_low",
      action: {
        kind: "module_action",
        module: "nutrition",
        action: "add_meal",
      },
      askAiPrompt: "ask nutrition-protein-low",
      recId: "nutrition_protein_low",
      insightId: "nutrition-protein-low",
    });
  });

  it("параметричний близнюк бюджету звіряється по ключу категорії, включно з кількома через «+»", () => {
    const items = mergeNowItems(
      [rec({ id: "budget_over_food+coffee", priority: 90, module: "finyk" })],
      [
        insight({ id: "finyk-budget-overrun-coffee", module: "finyk" }),
        insight({ id: "finyk-budget-overrun-taxi", module: "finyk" }),
      ],
    );
    expect(items.map((i) => i.id)).toEqual([
      "budget_over_food+coffee",
      "finyk-budget-overrun-taxi",
    ]);
    expect(items[0]?.insightId).toBe("finyk-budget-overrun-coffee");
  });

  it("кожен близнюк із мапи має число в INSIGHT_PRIORITY, що дорівнює двійнику з коду", () => {
    // Числа двійників — з `recommendationEngine.ts` і `budgetLimits.ts`.
    const twinPriority: Record<string, number> = {
      "nutrition-protein-low": 68,
      "routine-todo-evening": 65,
      "fizruk-rest-day-overdue": 85,
      "finyk-budget-overrun-": 90,
      "finyk-budget-pace-": 60,
    };
    for (const twin of REC_INSIGHT_TWINS) {
      expect(insightPriority(twin.insight + "x")).toBe(
        twinPriority[twin.insight],
      );
    }
  });

  it("дедуп не змінює позицію рядка: близнюк стоїть там, де стояв би сам Rec", () => {
    const withTwin = mergeNowItems(
      [
        rec({ id: "routine_streak_at_risk", priority: 95, module: "routine" }),
        rec({ id: "fizruk_long_break", priority: 85, module: "fizruk" }),
        rec({ id: "nutrition_kcal_low", priority: 70 }),
      ],
      [insight({ id: "fizruk-rest-day-overdue", module: "fizruk" })],
    );
    const withoutTwin = mergeNowItems(
      [
        rec({ id: "routine_streak_at_risk", priority: 95, module: "routine" }),
        rec({ id: "fizruk_long_break", priority: 85, module: "fizruk" }),
        rec({ id: "nutrition_kcal_low", priority: 70 }),
      ],
      [],
    );
    expect(withTwin.map((i) => i.id)).toEqual(withoutTwin.map((i) => i.id));
  });
});

describe("mergeNowItems — шкала і порядок", () => {
  it("інсайт без двійника отримує число з таблиці і сортується разом із Rec", () => {
    const items = mergeNowItems(
      [
        rec({ id: "nutrition_no_meals_today", priority: 75 }),
        rec({
          id: "routine_evening_reminder",
          priority: 65,
          module: "routine",
        }),
      ],
      [
        insight({ id: "fizruk-pr-pending", module: "fizruk" }),
        insight({ id: "routine-streak-record-pending", module: "routine" }),
      ],
    );
    expect(items.map((i) => [i.id, i.priority])).toEqual([
      ["fizruk-pr-pending", 90],
      ["nutrition_no_meals_today", 75],
      ["routine-streak-record-pending", 72],
      ["routine_evening_reminder", 65],
    ]);
  });

  it("невідомий префікс — 50, нижче за все відоме", () => {
    expect(insightPriority("finyk-something-new")).toBe(
      UNKNOWN_INSIGHT_PRIORITY,
    );
    const min = Math.min(...INSIGHT_PRIORITY.map(([, p]) => p));
    expect(UNKNOWN_INSIGHT_PRIORITY).toBeLessThan(min);
  });

  it("рівні пріоритети зберігають порядок джерела: спершу Rec, потім Insight", () => {
    const items = mergeNowItems(
      [rec({ id: "budget_over_food", priority: 90, module: "finyk" })],
      [insight({ id: "fizruk-pr-pending", module: "fizruk" })],
    );
    expect(items.map((i) => i.id)).toEqual([
      "budget_over_food",
      "fizruk-pr-pending",
    ]);
  });

  it("перевищений ліміт — стан, а не справа: без чекбокса і поза лічильником", () => {
    const [over, other] = mergeNowItems(
      [
        rec({ id: "budget_over_food", priority: 90, module: "finyk" }),
        rec({ id: "finyk_no_tx_recent", priority: 70, module: "finyk" }),
      ],
      [],
    );
    expect(over?.checkbox).toEqual({ kind: "none" });
    expect(over?.represents).toBe(0);
    expect(other?.checkbox).toBeUndefined();
  });

  it("дублікат id у межах одного джерела — перший виграє", () => {
    const items = mergeNowItems(
      [
        rec({ id: "a", priority: 60, title: "first" }),
        rec({ id: "a", priority: 99, title: "second" }),
      ],
      [insight({ id: "b" }), insight({ id: "b", title: "dup" })],
    );
    expect(items.map((i) => [i.id, i.title])).toEqual([
      ["a", "first"],
      ["b", "insight b"],
    ]);
  });
});

describe("mergeNowItems — форма рядка", () => {
  it("Rec без pwaAction веде у модуль, з actionHash — глибоко", () => {
    const items = mergeNowItems(
      [
        rec({
          id: "x",
          priority: 50,
          action: "finyk",
          actionHash: "budgets?cat=smoking",
        }),
        rec({ id: "y", priority: 40, action: "reports" }),
      ],
      [],
    );
    expect(items[0]?.action).toEqual({
      kind: "open_module",
      module: "finyk",
      hash: "budgets?cat=smoking",
    });
    expect(items[1]?.action).toEqual({
      kind: "open_module",
      module: "reports",
    });
  });

  it("Insight переносить свою дію (навігація / чат / колбек) і модуль null → hub", () => {
    const fn = () => {};
    const items = mergeNowItems(
      [],
      [
        insight({ id: "n", action: { type: "navigate", path: "/fizruk" } }),
        insight({ id: "c", action: { type: "open-chat", prompt: "?" } }),
        insight({ id: "k", module: null, action: { type: "callback", fn } }),
      ],
    );
    expect(items.map((i) => i.action)).toEqual([
      { kind: "navigate", path: "/fizruk" },
      { kind: "open_chat", prompt: "?" },
      { kind: "callback", fn },
    ]);
    expect(items[2]?.module).toBe("hub");
    expect(items[2]?.recId).toBeUndefined();
  });

  it("порожні джерела — порожній список", () => {
    expect(mergeNowItems([], [])).toEqual([]);
  });
});

// f3 (рішення власника 2026-10-01): тижнева картка про темп веде в «Звіт
// тижня» на хабі, і ця ціль має власний вид дії, а не модуль.
describe("mergeNowItems — ціль «Звіт тижня»", () => {
  const weekRec = rec({
    id: "spending_velocity_high",
    module: "finyk",
    priority: 75,
    action: Recommendations.WEEK_REPORT_ACTION,
  });

  it("Rec із дією week_report дає open_week_report, а не відкриття модуля", () => {
    const [item] = mergeNowItems([weekRec], []);
    expect(item?.action).toEqual({ kind: "open_week_report" });
  });

  it("звичайна навігація в модуль не зачеплена", () => {
    const [item] = mergeNowItems(
      [rec({ id: "x", module: "finyk", priority: 60, action: "finyk" })],
      [],
    );
    expect(item?.action).toEqual({ kind: "open_module", module: "finyk" });
  });

  it("коли блоку «Порада й тиждень» немає, дія повертається в модуль", () => {
    const [item] = mergeNowItems([weekRec], []);
    expect(withoutWeekReportTarget(item!).action).toEqual({
      kind: "open_module",
      module: "finyk",
    });
  });

  it("інші дії fallback не чіпає", () => {
    const [item] = mergeNowItems(
      [rec({ id: "a", priority: 70, pwaAction: "add_meal" })],
      [],
    );
    expect(withoutWeekReportTarget(item!)).toBe(item);
  });

  // Понеділкова картка «Підсумок минулого тижня» крос-модульна: `module:
  // "hub"`. «Повернути в модуль» для неї означало б `openModule("hub")`, який
  // проковтує клік, — тобто той самий дефект, що й був з `action: "reports"`.
  describe("крос-модульна картка (понеділковий підсумок)", () => {
    const digestRec = rec({
      id: "weekly_digest_2026-04-20",
      module: "hub",
      priority: 92,
      action: Recommendations.WEEK_REPORT_ACTION,
    });

    it("зі звітом тижня на екрані дає open_week_report, а не відкриття модуля", () => {
      const [item] = mergeNowItems([digestRec], []);
      expect(item?.action).toEqual({ kind: "open_week_report" });
    });

    it("коли блоку «Порада й тиждень» немає, веде у вкладку «Звіти», а не в неіснуючий модуль", () => {
      const [item] = mergeNowItems([digestRec], []);
      expect(withoutWeekReportTarget(item!).action).toEqual({
        kind: "navigate",
        path: HUB_REPORTS_PATH,
      });
      expect(HUB_REPORTS_PATH).toBe("/?tab=reports");
    });
  });
});
