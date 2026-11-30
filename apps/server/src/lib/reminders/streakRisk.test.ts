import { describe, expect, it } from "vitest";

import {
  dateKeyMinusDays,
  habitScheduledOnDate,
  reminderNotifyKey,
  selectStreaksAtRisk,
  type Habit,
  type HabitSkip,
} from "@sergeant/routine-domain";

import {
  EDGE_SLACK_DAYS,
  STREAK_RISK_LOOKBACK_DAYS,
  habitIdsNeedingFullHistory,
  inStreakRiskWindow,
  lookbackStartKey,
  laterReminderPushes,
  otherModuleReasons,
  needsFullHistory,
  recentOwnReminderKeys,
  remainingBudgetSlots,
  shouldReserveForHabits,
  streaksAtRiskFor,
  withoutSentOwnReminders,
  type PlannedReason,
  type UserStreakHistory,
} from "./streakRisk.js";
import type { QuietWindow } from "./time.js";

const TODAY = "2026-11-29";

/** Детермінований ГПСЧ: тест відтворюваний, а не «випадково зелений». */
function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const skip: HabitSkip = { reason: "sick", at: "2026-01-01T00:00:00.000Z" };

describe("inStreakRiskWindow", () => {
  it.each([
    ["19:59", false],
    ["20:00", true],
    ["20:07", true],
    ["20:15", true],
    ["20:16", false],
    ["23:59", false],
  ])("%s -> %s", (hm, expected) => {
    expect(inStreakRiskWindow(hm)).toBe(expected);
  });
});

describe("withoutRecentOwnReminders", () => {
  const habit = (id: string, reminderTimes: string[]): Habit => ({
    id,
    name: id,
    recurrence: "daily",
    startDate: "2026-01-01",
    reminderTimes,
  });
  const items = [
    { habitId: "a", name: "a", streakDays: 9 },
    { habitId: "b", name: "b", streakDays: 5 },
    { habitId: "c", name: "c", streakDays: 4 },
  ];
  const habits = [
    habit("a", ["20:00"]), // саме зараз
    habit("b", ["19:30"]), // рівно 30 хв тому
    habit("c", ["21:00"]), // ще попереду
  ];

  const key = (id: string, hm: string) => `routine_notify_${id}_${hm}_${TODAY}`;

  it("ключі кандидатів: лише часи за останні 30 хв, майбутні не беруться", () => {
    expect(recentOwnReminderKeys(habits, "20:00", TODAY).sort()).toEqual([
      key("a", "20:00"),
      key("b", "19:30"),
    ]);
    expect(recentOwnReminderKeys(habits, "20:01", TODAY)).toEqual([
      key("a", "20:00"),
    ]);
  });

  it("прибирає лише звички, чиє нагадування справді надіслано", () => {
    const sent = new Set([key("a", "20:00"), key("b", "19:30")]);
    const { items: left } = withoutSentOwnReminders(
      items,
      habits,
      "20:00",
      TODAY,
      sent,
    );
    expect(left.map((i) => i.habitId)).toEqual(["c"]);
  });

  it("нагадування не пішло (немає в журналі): звичка лишається", () => {
    const { items: left } = withoutSentOwnReminders(
      items,
      habits,
      "20:00",
      TODAY,
      new Set([key("a", "20:00")]),
    );
    expect(left.map((i) => i.habitId)).toEqual(["b", "c"]);
  });

  it("нагадування старше за 30 хв звичку не виключає навіть із ключем", () => {
    const { items: left } = withoutSentOwnReminders(
      items,
      habits,
      "20:01",
      TODAY,
      new Set([key("b", "19:30")]),
    );
    // "a" без ключа лишається, "b" (19:30, 31 хв тому) теж.
    expect(left.map((i) => i.habitId)).toEqual(["a", "b", "c"]);
  });

  it("retryable: виключення скінчиться до 20:15 лише для ранніх нагадувань", () => {
    const early = [habit("a", ["19:40"])]; // виключає до 20:10
    const late = [habit("a", ["19:50"])]; // виключає до 20:20, після вікна
    const one = [items[0]!];
    expect(
      withoutSentOwnReminders(
        one,
        early,
        "20:05",
        TODAY,
        new Set([key("a", "19:40")]),
      ),
    ).toEqual({ items: [], retryable: true });
    expect(
      withoutSentOwnReminders(
        one,
        late,
        "20:05",
        TODAY,
        new Set([key("a", "19:50")]),
      ),
    ).toEqual({ items: [], retryable: false });
  });
});

describe("рішення на обрізаній історії збігається з повною", () => {
  const recurrences: Habit[] = [
    { id: "h", name: "h", recurrence: "daily", startDate: "2024-01-01" },
    { id: "h", name: "h", recurrence: "weekdays", startDate: "2024-01-01" },
    {
      id: "h",
      name: "h",
      recurrence: "weekly",
      startDate: "2024-01-01",
      weekdays: [0, 2, 4],
    },
    {
      id: "h",
      name: "h",
      recurrence: "weekly",
      startDate: "2024-01-01",
      weekdays: [3],
    },
    { id: "h", name: "h", recurrence: "monthly", startDate: "2024-01-05" },
    {
      id: "h",
      name: "h",
      recurrence: "daily",
      startDate: "2024-01-01",
      pauseIntervals: [{ from: "2026-08-10", to: "2026-09-01" }],
    },
  ];

  /** Сегменти щільності: «щільно / рідко / мертво» довільної довжини. */
  function build(
    habit: Habit,
    rand: () => number,
    today: string,
    withSkips: boolean,
  ) {
    const done: string[] = [];
    const skips: Record<string, HabitSkip> = {};
    let offset = 1;
    while (offset < 700) {
      const len = 3 + Math.floor(rand() * 90);
      const mode = rand();
      const p = mode < 0.5 ? 0.97 : mode < 0.8 ? 0.55 : 0;
      for (let i = 0; i < len && offset < 700; i++, offset++) {
        const key = dateKeyMinusDays(today, offset);
        if (!habitScheduledOnDate(habit, key)) continue;
        const r = rand();
        if (r < p) done.push(key);
        else if (withSkips && r > 0.97) skips[key] = skip;
      }
    }
    return { done, skips };
  }

  it.each(recurrences.map((h, i) => [i, h] as const))(
    "варіант розкладу #%i: 600 випадкових історій",
    (_i, habit) => {
      let escalated = 0;
      let atRisk = 0;
      let naiveWrong = 0;
      for (let seed = 1; seed <= 600; seed++) {
        const rand = mulberry32(seed * 7919);
        // Різна «сьогодні»: інакше weekdays/weekly/monthly ніколи не
        // запланують день і вибірка порожня.
        const today =
          habit.recurrence === "monthly"
            ? `2026-${String(1 + (seed % 11)).padStart(2, "0")}-05`
            : dateKeyMinusDays(TODAY, seed % 40);
        const { done, skips } = build(habit, rand, today, seed % 3 === 0);
        const truth = selectStreaksAtRisk(
          {
            habits: [habit],
            completions: { [habit.id]: done },
            skips: { [habit.id]: skips },
          },
          today,
        );

        const windowStart = lookbackStartKey(today);
        const truncated: UserStreakHistory = {
          todayKey: today,
          habits: [habit],
          completions: { [habit.id]: done.filter((k) => k >= windowStart) },
          skips: { [habit.id]: skips },
        };
        const ids = habitIdsNeedingFullHistory(truncated);
        if (ids.length > 0) escalated++;
        const naive = streaksAtRiskFor(truncated);
        if (JSON.stringify(naive) !== JSON.stringify(truth)) {
          naiveWrong++;
          // Захист: де обрізана історія бреше, звичку мусило бути позначено.
          expect(ids, `seed ${seed}: розбіжність без дочитування`).toEqual([
            habit.id,
          ]);
        }
        const got = streaksAtRiskFor(
          truncated,
          ids.length > 0
            ? { completions: { [habit.id]: done }, skips: {} }
            : undefined,
        );
        if (truth.length > 0) atRisk++;
        expect(got, `seed ${seed}`).toEqual(truth);
      }
      // Тест нічого не доводить, якщо жоден випадок не дійшов до «під
      // загрозою».
      expect(atRisk).toBeGreaterThan(10);
      // Для щоденної звички обрізання справді бреше, тож захист потрібен.
      if (habit.recurrence === "daily" && !habit.pauseIntervals) {
        expect(naiveWrong).toBeGreaterThan(0);
        expect(escalated).toBeGreaterThan(10);
      }
    },
  );
});

describe("needsFullHistory", () => {
  const habit: Habit = {
    id: "h",
    name: "h",
    recurrence: "daily",
    startDate: "2024-01-01",
  };
  const near = (n: number) => dateKeyMinusDays(TODAY, n);

  it("звичка, що почалась усередині вікна: усе прочитано", () => {
    const young: Habit = { ...habit, startDate: near(30) };
    expect(
      needsFullHistory(young, [near(1), near(2), near(29)], undefined, TODAY),
    ).toBe(false);
  });

  it("активність лише ближче до сьогодні: обрив у вікні, дочитувати нічого", () => {
    expect(
      needsFullHistory(habit, [near(1), near(2), near(3)], undefined, TODAY),
    ).toBe(false);
  });

  it("активність лише на старому краї: серія мертва", () => {
    expect(
      needsFullHistory(
        habit,
        [near(STREAK_RISK_LOOKBACK_DAYS - 2)],
        undefined,
        TODAY,
      ),
    ).toBe(false);
  });

  it("активність на обох краях: дочитуємо", () => {
    expect(
      needsFullHistory(
        habit,
        [near(1), near(STREAK_RISK_LOOKBACK_DAYS - 2)],
        undefined,
        TODAY,
      ),
    ).toBe(true);
    expect(EDGE_SLACK_DAYS).toBeLessThan(STREAK_RISK_LOOKBACK_DAYS);
  });

  it("сьогодні вже відмічено: звичка не кандидат", () => {
    expect(
      needsFullHistory(
        habit,
        [TODAY, near(1), near(STREAK_RISK_LOOKBACK_DAYS - 2)],
        undefined,
        TODAY,
      ),
    ).toBe(false);
  });
});

describe("laterReminderPushes / слот звичкам", () => {
  const habit = (id: string, times: string[], over: Partial<Habit> = {}) =>
    ({
      id,
      name: id,
      archived: false,
      recurrence: "daily",
      startDate: "2026-01-01",
      reminderTimes: times,
      ...over,
    }) as Habit;
  const none = new Set<string>();
  const base = {
    dayKey: TODAY,
    hm: "20:00",
    cap: 2,
    quiet: { startMin: 22 * 60, endMin: 8 * 60 },
    completedHabitIds: none,
    skippedHabitIds: none,
    weekCompletionsByHabitId: new Map<string, readonly string[]>(),
    others: [] as PlannedReason[],
    sentKeys: none,
  };

  it("одне майбутнє нагадування дає один push", () => {
    expect(
      laterReminderPushes({ ...base, habits: [habit("a", ["21:00"])] }),
    ).toBe(1);
  });

  it("нагадування на одну хвилину згортаються в один push", () => {
    expect(
      laterReminderPushes({
        ...base,
        habits: [habit("a", ["21:00"]), habit("b", ["21:00"])],
      }),
    ).toBe(1);
  });

  it("минулі й відмічені не рахуються; нагадування цієї хвилини теж", () => {
    // Стеля 4: кожен час має власний слот, тож жоден не згортається в майбутній.
    expect(
      laterReminderPushes({
        ...base,
        cap: 4,
        habits: [
          habit("past", ["19:00"]),
          habit("now", ["20:00"]),
          habit("done", ["21:00"]),
          habit("skipped", ["21:15"]),
        ],
        completedHabitIds: new Set(["done"]),
        skippedHabitIds: new Set(["skipped"]),
      }),
    ).toBe(0);
  });

  it("D1: згорнутий слот після hm покриває й привід ДО hm: його теж рахуємо", () => {
    // Стеля 2: [08:00] і [19:30, 21:30]@20:30. 21:30 уже відмічено, але 19:30
    // ще актуальне й піде в слоті 20:30: слот потрібен.
    const habits = [
      habit("morning", ["08:00"]),
      habit("evening", ["19:30"]),
      habit("late", ["21:30"]),
    ];
    const input = {
      ...base,
      habits,
      completedHabitIds: new Set(["late"]),
    };
    expect(laterReminderPushes(input)).toBe(1);
    // Контроль: 19:30 уже НАДІСЛАНО (ключ є в журналі): слот не потрібен.
    expect(
      laterReminderPushes({
        ...input,
        sentKeys: new Set([reminderNotifyKey("evening", "19:30", TODAY)]),
      }),
    ).toBe(0);
    // Контроль: 19:30 відмічено, а 21:30 ще ні: слот лишається за 21:30.
    expect(
      laterReminderPushes({
        ...input,
        completedHabitIds: new Set(["evening"]),
      }),
    ).toBe(1);
  });

  describe("D2: приводи інших модулів входять у план", () => {
    const nutrition = (hour: number, quiet: QuietWindow | null = base.quiet) =>
      otherModuleReasons({
        nutrition: { userId: "u", reminderEnabled: true, reminderHour: hour },
        dayKey: TODAY,
        quiet,
        now: new Date("2026-11-29T18:00:00Z"),
      });

    it("r92: стеля 1, звичка 19:37 + Харчування 21:00 -> слот [19:37, 21:00]@20:18", () => {
      const input = {
        ...base,
        cap: 1,
        quiet: { startMin: 23 * 60, endMin: 6 * 60 },
        habits: [habit("h", ["19:37"])],
      };
      // Без приводу Харчування слот [19:37]@19:37 уже в минулому (старий дефект).
      expect(laterReminderPushes(input)).toBe(0);
      expect(laterReminderPushes({ ...input, others: nutrition(21) })).toBe(1);
    });

    it("r50: тихі години з 21:00, Харчування 19:00 зсуває слот звичок на 20:57", () => {
      const quiet = { startMin: 21 * 60, endMin: 7 * 60 };
      const input = {
        ...base,
        quiet,
        habits: [
          habit("f", ["07:14", "19:32", "22:54"], { recurrence: "flexible" }),
        ],
      };
      expect(laterReminderPushes(input)).toBe(0);
      expect(
        laterReminderPushes({ ...input, others: nutrition(19, quiet) }),
      ).toBe(1);
    });

    it("r26: слот 17:09 уже відстрілявся з усіма приводами: зайвого резерву нема", () => {
      const input = {
        ...base,
        habits: [
          habit("a", ["19:57"]),
          habit("b", ["08:24", "20:27"]),
          habit("c", ["13:51"]),
          habit("d", ["20:03", "20:00"]),
          habit("e", ["20:07"]),
        ],
        completedHabitIds: new Set(["b"]),
        quiet: null,
        others: nutrition(19, null),
      };
      expect(laterReminderPushes(input)).toBe(0);
    });

    it("Фізрук і нудж теж дають приводи", () => {
      const reasons = otherModuleReasons({
        fizruk: {
          userId: "u",
          reminderEnabled: true,
          reminderHour: 21,
          reminderMinute: 0,
          hasWorkoutToday: true,
        },
        nudge: {
          userId: "u",
          lastSeenAt: new Date(),
          cachedBody: null,
          cachedGeneratedAt: null,
        },
        dayKey: TODAY,
        quiet: null,
        now: new Date("2026-11-29T18:00:00Z"),
      });
      expect(reasons.map((r) => r.at).sort()).toEqual(["09:00", "21:00"]);
      expect(
        laterReminderPushes({ ...base, habits: [], others: reasons }),
      ).toBe(1);
    });

    it("Фізрук без тренування сьогодні й вимкнене Харчування приводів не дають", () => {
      expect(
        otherModuleReasons({
          fizruk: {
            userId: "u",
            reminderEnabled: true,
            reminderHour: 21,
            reminderMinute: 0,
            hasWorkoutToday: false,
          },
          nutrition: { userId: "u", reminderEnabled: false, reminderHour: 21 },
          dayKey: TODAY,
          quiet: null,
          now: new Date(),
        }),
      ).toEqual([]);
    });
  });

  it("нагадування в тихі години РАХУЄТЬСЯ: час, поставлений людиною, прохід не глушить", () => {
    expect(
      laterReminderPushes({
        ...base,
        habits: [habit("quiet", ["22:30"])],
      }),
    ).toBe(1);
  });

  it("понад стелю згортається в cap слотів, як у проході", () => {
    // 3 часи при cap 2: план ріже по найбільшому проміжку, слотів не більше 2.
    const n = laterReminderPushes({
      ...base,
      habits: [
        habit("a", ["20:30"]),
        habit("b", ["20:40"]),
        habit("c", ["21:55"]),
      ],
    });
    expect(n).toBeLessThanOrEqual(2);
    expect(n).toBeGreaterThan(0);
  });

  it("згорнутий слот, що вже відстрілявся (середина до hm), не рахується", () => {
    // 19:00 і 21:00 при cap 1: один слот із компромісом 20:00 (= hm), уже оброблений.
    expect(
      laterReminderPushes({
        ...base,
        cap: 1,
        habits: [habit("a", ["19:00"]), habit("b", ["21:00"])],
      }),
    ).toBe(0);
  });

  it("remainingBudgetSlots і shouldReserveForHabits", () => {
    const taken = new Set([`u|push-budget-${TODAY}-1`]);
    expect(remainingBudgetSlots("u", TODAY, 2, taken)).toBe(1);
    expect(remainingBudgetSlots("u", TODAY, 1, taken)).toBe(0);
    expect(shouldReserveForHabits(1, 1)).toBe(true);
    expect(shouldReserveForHabits(2, 1)).toBe(false);
    expect(shouldReserveForHabits(0, 0)).toBe(false);
  });
});
