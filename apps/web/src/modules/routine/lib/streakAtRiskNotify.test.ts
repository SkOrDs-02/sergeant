// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  STREAK_AT_RISK_URL,
  defaultRoutineState,
  streakAtRiskNotificationContent,
  streakAtRiskNotifyKey,
} from "@sergeant/routine-domain";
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

import { maybeNotifyStreakAtRisk } from "./streakAtRiskNotify";
import { isStreakAtRiskShown } from "./streakAtRiskShown";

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

function setVisibility(state: "visible" | "hidden"): void {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
}

function stubServiceWorker(pending: unknown[] | "no-api"): void {
  const reg =
    pending === "no-api"
      ? { active: {} }
      : { active: {}, getNotifications: vi.fn().mockResolvedValue(pending) };
  Object.defineProperty(navigator, "serviceWorker", {
    value: { getRegistration: vi.fn().mockResolvedValue(reg) },
    configurable: true,
  });
}

/** Дати асинхронній доставці (`getNotifications` -> показ) завершитись. */
const flush = () => new Promise<void>((r) => setTimeout(r, 0));

beforeEach(() => {
  store.clear();
  show.mockReset();
  // Типовий сценарій: вкладка прихована (видимій сповіщення не шлеться).
  setVisibility("hidden");
  stubServiceWorker([]);
});

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "serviceWorker");
});

describe("maybeNotifyStreakAtRisk", () => {
  it("о 20:00 шле одне сповіщення з міткою дня і веде на /routine/today", async () => {
    expect(maybeNotifyStreakAtRisk(atRisk(), TODAY, "20:00")).toBe(true);
    await flush();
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

  it("вікно: вкладка, відкрита о 20:05, отримує сповіщення раз на день", async () => {
    expect(maybeNotifyStreakAtRisk(atRisk(), TODAY, "20:05")).toBe(true);
    await flush();
    expect(show).toHaveBeenCalledTimes(1);
    // Подальші тіки того ж дня не дублюють.
    expect(maybeNotifyStreakAtRisk(atRisk(), TODAY, "20:06")).toBe(false);
    expect(maybeNotifyStreakAtRisk(atRisk(), TODAY, "23:59")).toBe(false);
    expect(show).toHaveBeenCalledTimes(1);
  });

  it("вікно: перший тік о 23:59 теж спрацьовує", async () => {
    expect(maybeNotifyStreakAtRisk(atRisk(), TODAY, "23:59")).toBe(true);
    await flush();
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

  it("з двох звичок глушить лише ту, чиє нагадування щойно було", async () => {
    const s = atRisk();
    s.habits = [
      { ...s.habits[0]!, reminderTimes: ["20:00"] },
      { ...s.habits[0]!, id: "h2", name: "Читання" },
    ];
    s.completions = { h1: keysAgo(2, 9), h2: keysAgo(2, 9) };
    store.set(`routine_notify_h1_20:00_${TODAY}`, "1");
    expect(maybeNotifyStreakAtRisk(s, TODAY, "20:01")).toBe(true);
    await flush();
    expect(String(show.mock.calls[0]?.[1])).toContain("Читання");
    expect(String(show.mock.calls[0]?.[1])).not.toContain("Зарядка");
  });

  it("приватний режим: без назви звички", async () => {
    const s = atRisk({ routineReminderPrivacy: "minimal" });
    maybeNotifyStreakAtRisk(s, TODAY, "20:00");
    await flush();
    expect(show.mock.calls[0]?.[1]).not.toContain("Зарядка");
  });

  it("видима вкладка мовчить і мітку дня не ставить", async () => {
    setVisibility("visible");
    expect(maybeNotifyStreakAtRisk(atRisk(), TODAY, "20:00")).toBe(false);
    await flush();
    expect(show).not.toHaveBeenCalled();
    expect(isStreakAtRiskShown(TODAY)).toBe(false);
    // Вкладку сховали: сповіщення, якого не було, тепер іде (раз).
    setVisibility("hidden");
    expect(maybeNotifyStreakAtRisk(atRisk(), TODAY, "20:01")).toBe(true);
    await flush();
    expect(show).toHaveBeenCalledTimes(1);
  });

  it("мітка від воркера (серверний push) мовчить до кінця доби", async () => {
    store.set(streakAtRiskNotifyKey(TODAY), "1");
    expect(maybeNotifyStreakAtRisk(atRisk(), TODAY, "20:00")).toBe(false);
    expect(maybeNotifyStreakAtRisk(atRisk(), TODAY, "23:59")).toBe(false);
    await flush();
    expect(show).not.toHaveBeenCalled();
  });

  it("сповіщення з цим tag уже висить у системі: не дублює, мітка стоїть", async () => {
    stubServiceWorker([{ tag: streakAtRiskNotifyKey(TODAY) }]);
    expect(maybeNotifyStreakAtRisk(atRisk(), TODAY, "20:00")).toBe(true);
    await flush();
    expect(show).not.toHaveBeenCalled();
    expect(isStreakAtRiskShown(TODAY)).toBe(true);
    expect(maybeNotifyStreakAtRisk(atRisk(), TODAY, "20:01")).toBe(false);
  });

  it("браузер без getNotifications: показує як раніше", async () => {
    stubServiceWorker("no-api");
    expect(maybeNotifyStreakAtRisk(atRisk(), TODAY, "20:00")).toBe(true);
    await flush();
    expect(show).toHaveBeenCalledTimes(1);
  });

  it("показує нагадування, коли активного service worker ще немає", async () => {
    Object.defineProperty(navigator, "serviceWorker", {
      value: {
        ready: new Promise(() => {}),
        getRegistration: vi.fn().mockResolvedValue(undefined),
      },
      configurable: true,
    });

    expect(maybeNotifyStreakAtRisk(atRisk(), TODAY, "20:00")).toBe(true);
    await flush();
    expect(show).toHaveBeenCalledTimes(1);
  });

  it("звичка, чиє нагадування не показалось (мітки немає), лишається у зведенні", async () => {
    const s = atRisk();
    s.habits = [{ ...s.habits[0]!, reminderTimes: ["20:00"] }];
    // Нагадування о 20:00 не спрацювало: ні мітки звички, ні показу.
    expect(maybeNotifyStreakAtRisk(s, TODAY, "20:10")).toBe(true);
    await flush();
    expect(String(show.mock.calls[0]?.[1])).toContain("Зарядка");
  });
});

describe("тексти сповіщення (доменна функція)", () => {
  const item = (streakDays: number) => ({ name: "Х", streakDays });

  it.each([
    [1, "1 день поспіль"],
    [3, "3 дні поспіль"],
    [5, "5 днів поспіль"],
    [21, "21 день поспіль"],
  ])("відмінює дні для %i", (n, phrase) => {
    expect(streakAtRiskNotificationContent([item(n)], "full").body).toContain(
      phrase,
    );
  });

  it("кілька звичок: кількість і найдовша серія", () => {
    expect(
      streakAtRiskNotificationContent([item(5), item(21), item(3)], "full")
        .body,
    ).toBe(
      "3 звички із серіями, найдовша 21 день. Познач сьогодні, щоб не обірвати.",
    );
  });

  it("приватний режим не показує назву", () => {
    const { body } = streakAtRiskNotificationContent(
      [{ name: "Зарядка", streakDays: 5 }],
      "minimal",
    );
    expect(body).not.toContain("Зарядка");
    expect(body).toContain("5 днів поспіль");
  });
});
