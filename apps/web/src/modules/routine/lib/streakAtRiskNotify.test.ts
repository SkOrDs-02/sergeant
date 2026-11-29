import { beforeEach, describe, expect, it, vi } from "vitest";
import { defaultRoutineState } from "@sergeant/routine-domain";
import type { RoutineState } from "./types";

const store = new Map<string, string>();
vi.mock("@shared/lib/storage/storage", () => ({
  safeReadStringLS: (key: string, fallback: string | null = null) =>
    store.has(key) ? (store.get(key) as string) : fallback,
  safeWriteLS: (key: string, value: unknown) => {
    store.set(key, String(value));
    return true;
  },
}));

const show = vi.fn();
vi.mock("@shared/hooks/useModuleReminder", () => ({
  showReminderNotification: (...args: unknown[]) => show(...args),
}));

import {
  STREAK_AT_RISK_URL,
  maybeNotifyStreakAtRisk,
  streakAtRiskNotifyKey,
} from "./streakAtRiskNotify";

const TODAY = "2026-08-02";

function keysAgo(from: number, to: number): string[] {
  const out: string[] = [];
  for (let i = from; i <= to; i++) {
    const d = new Date(`${TODAY}T12:00:00`);
    d.setDate(d.getDate() - i);
    out.push(
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`,
    );
  }
  return out;
}

/** Серія 8 днів, вчора пропуск (другий поспіль сьогодні обірве серію). */
function atRisk(prefs: Record<string, unknown> = {}): RoutineState {
  const base = defaultRoutineState();
  return {
    ...base,
    prefs: { ...base.prefs, routineRemindersEnabled: true, ...prefs },
    habits: [
      {
        id: "h1",
        name: "Зарядка",
        recurrence: "daily",
        startDate: "2026-01-01",
      },
    ],
    completions: { h1: keysAgo(2, 9) },
  };
}

beforeEach(() => {
  store.clear();
  show.mockReset();
});

describe("maybeNotifyStreakAtRisk", () => {
  it("о 20:00 шле одне сповіщення з міткою дня і веде на /routine/today", () => {
    expect(maybeNotifyStreakAtRisk(atRisk(), TODAY, "20:00")).toBe(true);
    expect(show).toHaveBeenCalledWith(
      "Серія під загрозою",
      "Зарядка: 8 днів поспіль. Познач сьогодні, щоб не обірвати.",
      streakAtRiskNotifyKey(TODAY),
      { module: "routine", url: STREAK_AT_RISK_URL },
    );
    // Повторний тік тієї ж доби не дублює.
    expect(maybeNotifyStreakAtRisk(atRisk(), TODAY, "20:00")).toBe(false);
    expect(show).toHaveBeenCalledTimes(1);
  });

  it("до 20:00 мовчить, а мітку не ставить", () => {
    expect(maybeNotifyStreakAtRisk(atRisk(), TODAY, "19:59")).toBe(false);
    expect(maybeNotifyStreakAtRisk(atRisk(), TODAY, "00:00")).toBe(false);
    expect(show).not.toHaveBeenCalled();
    // Мітки немає: о 20:00 сповіщення все ще йде.
    expect(maybeNotifyStreakAtRisk(atRisk(), TODAY, "20:00")).toBe(true);
  });

  it("вікно: вкладка, відкрита о 20:05, отримує сповіщення раз на день", () => {
    expect(maybeNotifyStreakAtRisk(atRisk(), TODAY, "20:05")).toBe(true);
    expect(show).toHaveBeenCalledTimes(1);
    // Подальші тіки того ж дня не дублюють.
    expect(maybeNotifyStreakAtRisk(atRisk(), TODAY, "20:06")).toBe(false);
    expect(maybeNotifyStreakAtRisk(atRisk(), TODAY, "23:59")).toBe(false);
    expect(show).toHaveBeenCalledTimes(1);
  });

  it("вікно: перший тік о 23:59 теж спрацьовує", () => {
    expect(maybeNotifyStreakAtRisk(atRisk(), TODAY, "23:59")).toBe(true);
    expect(show).toHaveBeenCalledTimes(1);
  });

  it("головний opt-in вимкнено: мовчить", () => {
    const s = atRisk({ routineRemindersEnabled: false });
    expect(maybeNotifyStreakAtRisk(s, TODAY, "20:00")).toBe(false);
  });

  it("власний тумблер вимкнено: мовчить", () => {
    const s = atRisk({ routineStreakAtRiskEnabled: false });
    expect(maybeNotifyStreakAtRisk(s, TODAY, "20:00")).toBe(false);
  });

  it("усе вже відмічено: мовчить і мітку не ставить", () => {
    const s = atRisk();
    s.completions = { h1: [TODAY, ...keysAgo(2, 9)] };
    expect(maybeNotifyStreakAtRisk(s, TODAY, "20:00")).toBe(false);
    expect(store.size).toBe(0);
  });

  it("звичку з власним нагадуванням цієї хвилини не дублює", () => {
    expect(
      maybeNotifyStreakAtRisk(atRisk(), TODAY, "20:00", new Set(["h1"])),
    ).toBe(false);
    expect(show).not.toHaveBeenCalled();
  });

  it("звичка з власним нагадуванням о 20:00 не потрапляє в зведення о 20:01", () => {
    const s = atRisk();
    s.habits = [{ ...s.habits[0]!, reminderTimes: ["20:00"] }];
    store.set(`routine_notify_h1_20:00_${TODAY}`, "1");
    expect(maybeNotifyStreakAtRisk(s, TODAY, "20:01")).toBe(false);
    expect(show).not.toHaveBeenCalled();
    // Порожнє зведення мітку дня не ставить: пізніший тік (50 хв потому) спрацює.
    expect(store.has(streakAtRiskNotifyKey(TODAY))).toBe(false);
    expect(maybeNotifyStreakAtRisk(s, TODAY, "20:31")).toBe(true);
  });

  it("власне нагадування без мітки (не спрацювало) зведення не блокує", () => {
    const s = atRisk();
    s.habits = [{ ...s.habits[0]!, reminderTimes: ["20:00"] }];
    expect(maybeNotifyStreakAtRisk(s, TODAY, "20:01")).toBe(true);
  });

  it("мітка власного нагадування старша за 30 хв не глушить зведення", () => {
    const s = atRisk();
    s.habits = [{ ...s.habits[0]!, reminderTimes: ["20:00"] }];
    store.set(`routine_notify_h1_20:00_${TODAY}`, "1");
    expect(maybeNotifyStreakAtRisk(s, TODAY, "20:31")).toBe(true);
  });

  it("з двох звичок глушить лише ту, чиє нагадування щойно було", () => {
    const s = atRisk();
    s.habits = [
      { ...s.habits[0]!, reminderTimes: ["20:00"] },
      { ...s.habits[0]!, id: "h2", name: "Читання" },
    ];
    s.completions = { h1: keysAgo(2, 9), h2: keysAgo(2, 9) };
    store.set(`routine_notify_h1_20:00_${TODAY}`, "1");
    expect(maybeNotifyStreakAtRisk(s, TODAY, "20:01")).toBe(true);
    expect(String(show.mock.calls[0]?.[1])).toContain("Читання");
    expect(String(show.mock.calls[0]?.[1])).not.toContain("Зарядка");
  });

  it("приватний режим: без назви звички", () => {
    const s = atRisk({ routineReminderPrivacy: "minimal" });
    maybeNotifyStreakAtRisk(s, TODAY, "20:00");
    expect(show.mock.calls[0]?.[1]).not.toContain("Зарядка");
  });
});
