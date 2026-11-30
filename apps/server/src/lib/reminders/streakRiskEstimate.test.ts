/**
 * Рандомне порівняння оцінки `laterReminderPushes` («скільки push-ів прохід ще
 * надішле») із фактичним розкладом основного проходу на чистих функціях.
 *
 * Еталон (`simulate`) повторює `runReminderSweep` майже дослівно: план доби
 * (`reasonsOfDay` без відміток), `planSends` над усіма часами людини, на
 * кожну хвилину слот із `sendAt === hm`, відбір ще актуальних приводів,
 * слот стелі, дедуп за ключем. Оцінка ж складає вхід власним шляхом
 * (`otherModuleReasons`, `sentKeys` з журналу), як у `streakRiskReserve.ts`.
 * Збіг двох шляхів і є перевіркою.
 *
 * Контракт: НЕДООЦІНОК нема (інакше зведення забирає слот нагадування).
 * Переоцінки дозволені лише там, де оцінка не може знати майбутнього: людина
 * відмітила звичку ПІСЛЯ хвилини оцінки (задокументована консервативна межа).
 * Переоцінка в сценарії без таких відміток це дефект.
 */

import { describe, expect, it } from "vitest";

import { normalizeReminderTimes, type Habit } from "@sergeant/routine-domain";

import { planSends } from "./budget.js";
import {
  fizrukDueNow,
  fizrukReminderHm,
  nutritionDueNow,
  nutritionReminderHm,
  routineDueNow,
  type DueReminder,
  type FizrukPlanRow,
  type NutritionPrefsRow,
  type RoutineHabitRow,
} from "./due.js";
import { nudgeReason, type NudgeCandidate } from "./nudge.js";
import {
  laterReminderPushes,
  otherModuleReasons,
  plannedReasonsOfDay,
  remainingBudgetSlots,
  shouldReserveForHabits,
} from "./streakRisk.js";
import { minuteToHm, type QuietWindow } from "./time.js";

const DAY = "2026-11-29"; // неділя
const NOW = new Date("2026-11-29T18:00:00Z");

/** Детермінований ГПСЧ (mulberry32): фіксований сід, відтворюваний прогін. */
function prng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Scenario {
  cap: number;
  quiet: QuietWindow | null;
  habits: Habit[];
  completed: Set<string>;
  skipped: Set<string>;
  week: Map<string, readonly string[]>;
  fizruk?: FizrukPlanRow;
  nutrition?: NutritionPrefsRow;
  nudge?: NudgeCandidate;
  /** Слоти стелі, зайняті зовні ще вдосвіта (інші push-и з тієї ж стелі). */
  pretaken: number;
  /** Хвилина оцінки (зведення): 20:00-20:15. */
  evalMin: number;
  /** Відмітки звичок ПІСЛЯ хвилини оцінки: майбутнє, якого оцінка не знає. */
  doneAfter: Map<string, number>;
  /** Один привід, який прохід уже «надіслав» раніше (зсув плану за добу). */
  preSent: number | null;
}

function genScenario(rnd: () => number): Scenario {
  const ri = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
  const pick = <T>(xs: readonly T[]): T => xs[ri(0, xs.length - 1)]!;
  const hm = (m: number) => minuteToHm(m);
  const genTime = (): string => {
    const band = ri(0, 4);
    if (band === 0) return hm(ri(1200, 1215));
    if (band === 1) return hm(ri(1170, 1230));
    if (band === 2) return hm(ri(1201, 1439));
    return hm(ri(360, 1199));
  };
  const cap = ri(1, 4);
  const quiet = pick<QuietWindow | null>([
    null,
    { startMin: 1320, endMin: 480 },
    { startMin: 1260, endMin: 420 },
    { startMin: 1230, endMin: 480 },
    { startMin: 1380, endMin: 360 },
  ]);
  const habits: Habit[] = [];
  const completed = new Set<string>();
  const skipped = new Set<string>();
  const week = new Map<string, readonly string[]>();
  const reminded: string[] = [];
  const nh = ri(0, 6);
  for (let i = 0; i < nh; i++) {
    const id = `h${i}`;
    const times = [...new Set(Array.from({ length: ri(0, 3) }, genTime))];
    const kind = pick([
      "daily",
      "daily",
      "daily",
      "done",
      "skip",
      "paused",
      "flexdone",
      "flexopen",
      "weekly_other",
      "legacy",
    ]);
    const flexible = kind.startsWith("flex");
    const habit: Habit = {
      id,
      name: id,
      recurrence: flexible
        ? "flexible"
        : kind === "weekly_other"
          ? "weekly"
          : "daily",
      startDate: "2026-01-01",
      weekdays: kind === "weekly_other" ? [1] : [0, 1, 2, 3, 4, 5, 6],
      paused: kind === "paused",
      reminderTimes: kind === "legacy" ? [] : times,
      ...(kind === "legacy" ? { timeOfDay: genTime() } : {}),
    } as Habit;
    habits.push(habit);
    if (kind === "done") completed.add(id);
    if (kind === "skip") skipped.add(id);
    if (kind === "flexdone")
      week.set(id, ["2026-11-23", "2026-11-24", "2026-11-25"]);
    if (normalizeReminderTimes(habit).length > 0) reminded.push(id);
  }
  const evalMin = ri(1200, 1215);
  const doneAfter = new Map<string, number>();
  if (reminded.length > 0 && rnd() < 0.3) {
    doneAfter.set(pick(reminded), ri(evalMin + 1, 1439));
  }
  return {
    cap,
    quiet,
    habits,
    completed,
    skipped,
    week,
    ...(rnd() < 0.3
      ? {
          nutrition: {
            userId: "u",
            reminderEnabled: true,
            reminderHour: ri(8, 22),
          },
        }
      : {}),
    ...(rnd() < 0.25
      ? {
          fizruk: {
            userId: "u",
            reminderEnabled: true,
            reminderHour: ri(7, 22),
            reminderMinute: ri(0, 59),
            hasWorkoutToday: rnd() < 0.7,
          },
        }
      : {}),
    ...(rnd() < 0.15
      ? {
          nudge: {
            userId: "u",
            lastSeenAt: new Date(),
            cachedBody: null,
            cachedGeneratedAt: null,
          },
        }
      : {}),
    pretaken: rnd() < 0.3 ? ri(1, cap) : 0,
    evalMin,
    doneAfter,
    preSent: rnd() < 0.15 ? ri(0, 5) : null,
  };
}

interface SimState {
  taken: number;
  sent: Set<string>;
  pushes: number;
}

/**
 * Еталон основного проходу `runReminderSweep` для однієї людини. Не
 * використовує жодної функції оцінки: лише `routineDueNow`, `fizrukDueNow`,
 * `nutritionDueNow`, `nudgeReason` і `planSends`, як сам прохід.
 */
function makeReference(sc: Scenario) {
  const rows: RoutineHabitRow[] = sc.habits.map((habit) => ({
    userId: "u",
    habit,
    privacyMinimal: false,
  }));
  const dayTimes = [
    ...new Set([
      ...sc.habits.flatMap(normalizeReminderTimes),
      ...(sc.fizruk ? [fizrukReminderHm(sc.fizruk)] : []),
      ...(sc.nutrition ? [nutritionReminderHm(sc.nutrition)] : []),
    ]),
  ];
  const nudges: DueReminder[] = sc.nudge
    ? [nudgeReason(sc.nudge, { dayKey: DAY, quiet: sc.quiet }, NOW)]
    : [];
  const reasonsOfDay = (
    completed: ReadonlySet<string>,
    skipped: ReadonlySet<string>,
  ): DueReminder[] => [
    ...dayTimes.flatMap((t) => [
      ...routineDueNow({
        rows,
        dayKey: DAY,
        hm: t,
        completedHabitIds: completed,
        skippedHabitIds: skipped,
        weekCompletionsByHabitId: sc.week,
      }),
      ...(sc.fizruk ? fizrukDueNow([sc.fizruk], DAY, t) : []),
      ...(sc.nutrition ? nutritionDueNow([sc.nutrition], DAY, t) : []),
    ]),
    ...nudges,
  ];
  const none: ReadonlySet<string> = new Set();
  const planned = reasonsOfDay(none, none);
  const slots = planSends(
    planned.map((r) => r.at),
    sc.cap,
    sc.quiet,
  );
  const completedAt = (min: number): Set<string> => {
    const out = new Set(sc.completed);
    for (const [id, at] of sc.doneAfter) if (at <= min) out.add(id);
    return out;
  };
  /** Хвилини `from..to` включно; `unlimited` ігнорує стелю. */
  const run = (
    state: SimState,
    from: number,
    to: number,
    unlimited = false,
  ): void => {
    for (let m = from; m <= to; m++) {
      const now = minuteToHm(m);
      const slot = slots.filter((s) => s.sendAt === now);
      if (slot.length === 0) continue;
      const times = slot.flatMap((s) => s.times);
      const reasons = reasonsOfDay(completedAt(m), sc.skipped).filter((r) =>
        times.includes(r.at),
      );
      if (reasons.length === 0) continue;
      if (!unlimited && state.taken >= sc.cap) continue;
      const won = reasons.filter((r) => !state.sent.has(r.dedupKey));
      if (won.length === 0) continue;
      state.taken++;
      for (const r of won) state.sent.add(r.dedupKey);
      state.pushes++;
    }
  };
  return { planned, run, completedAt };
}

const clone = (s: SimState): SimState => ({
  taken: s.taken,
  sent: new Set(s.sent),
  pushes: s.pushes,
});

interface Verdict {
  later: number;
  fact: number;
  reserve: boolean;
  remaining: number;
  harmful: boolean;
  postDone: boolean;
}

function evaluateScenario(sc: Scenario): Verdict {
  const ref = makeReference(sc);
  const state: SimState = { taken: sc.pretaken, sent: new Set(), pushes: 0 };
  if (sc.preSent !== null && ref.planned.length > 0) {
    state.sent.add(ref.planned[sc.preSent % ref.planned.length]!.dedupKey);
  }
  // Доба до хвилини оцінки включно: основний прохід цієї хвилини йде ПЕРЕД
  // кроком зведення.
  ref.run(state, 0, sc.evalMin);

  // Оцінка зі входом, зібраним так, як це робить `streakRiskReserve.ts`.
  const hm = minuteToHm(sc.evalMin);
  const others = otherModuleReasons({
    fizruk: sc.fizruk,
    nutrition: sc.nutrition,
    nudge: sc.nudge,
    dayKey: DAY,
    quiet: sc.quiet,
    now: NOW,
  });
  const planned = plannedReasonsOfDay({
    habits: sc.habits,
    dayKey: DAY,
    weekCompletionsByHabitId: sc.week,
    others,
  });
  const sentKeys = new Set(
    planned.filter((r) => state.sent.has(r.dedupKey)).map((r) => r.dedupKey),
  );
  const taken = new Set(
    Array.from(
      { length: state.taken },
      (_, i) => `u|push-budget-${DAY}-${i + 1}`,
    ),
  );
  const remaining = remainingBudgetSlots("u", DAY, sc.cap, taken);
  expect(remaining).toBe(sc.cap - state.taken);
  const completedNow = ref.completedAt(sc.evalMin);
  const later = laterReminderPushes({
    habits: sc.habits,
    dayKey: DAY,
    hm,
    cap: sc.cap,
    quiet: sc.quiet,
    completedHabitIds: completedNow,
    skippedHabitIds: sc.skipped,
    weekCompletionsByHabitId: sc.week,
    others,
    sentKeys,
  });
  const reserve = shouldReserveForHabits(remaining, later);

  // Факт: скільки push-ів піде далі без стелі, і чи втрачає людина push, коли
  // зведення забирає один слот.
  const unlimited = clone(state);
  ref.run(unlimited, sc.evalMin + 1, 1439, true);
  const fact = unlimited.pushes - state.pushes;
  const without = clone(state);
  ref.run(without, sc.evalMin + 1, 1439);
  const withSummary = clone(state);
  withSummary.taken++;
  ref.run(withSummary, sc.evalMin + 1, 1439);
  const harmful = remaining > 0 && withSummary.pushes < without.pushes;
  return {
    later,
    fact,
    reserve,
    remaining,
    harmful,
    postDone: sc.doneAfter.size > 0,
  };
}

describe("оцінка laterReminderPushes проти розкладу основного проходу", () => {
  it("недооцінок нема; переоцінки лише через відмітки після оцінки", () => {
    const seeds = [7, 99, 2026];
    const daysPerSeed = 150;
    let days = 0;
    let under = 0;
    let underHarm = 0;
    let over = 0;
    let overExplained = 0;
    let needless = 0;
    let withOthers = 0;
    let reserved = 0;
    const failures: string[] = [];
    for (const seed of seeds) {
      const rnd = prng(seed);
      for (let d = 0; d < daysPerSeed; d++) {
        const sc = genScenario(rnd);
        const v = evaluateScenario(sc);
        days++;
        if (sc.fizruk || sc.nutrition || sc.nudge) withOthers++;
        if (v.reserve) reserved++;
        if (v.later < v.fact) {
          under++;
          failures.push(
            `under seed=${seed} day=${d} later=${v.later} fact=${v.fact}`,
          );
        }
        if (!v.reserve && v.harmful) {
          underHarm++;
          failures.push(`steal seed=${seed} day=${d}`);
        }
        if (v.later > v.fact) {
          over++;
          if (v.postDone) overExplained++;
          else
            failures.push(
              `over seed=${seed} day=${d} later=${v.later} fact=${v.fact}`,
            );
        }
        if (v.reserve && !v.harmful && !v.postDone) needless++;
      }
    }
    const msg =
      `днів ${days} (з іншими модулями ${withOthers}, зведення береже слот ${reserved}); ` +
      `недооцінок ${under}, зведення краде слот ${underHarm}; ` +
      `переоцінок ${over} (з них через відмітку після оцінки ${overExplained}), ` +
      `зайвий резерв без такої відмітки ${needless}; ${failures.slice(0, 5).join(" | ")}`;
    expect(days).toBeGreaterThanOrEqual(300);
    expect(withOthers, msg).toBeGreaterThan(50);
    expect(under, msg).toBe(0);
    expect(underHarm, msg).toBe(0);
    expect(over - overExplained, msg).toBe(0);
    expect(needless, msg).toBe(0);
    // Сам прогін не порожній: резерв спрацьовує, але не завжди.
    expect(reserved, msg).toBeGreaterThan(0);
    expect(reserved, msg).toBeLessThan(days);
    console.info(msg);
  });
});
