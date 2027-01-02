/**
 * Fizruk / PlanCalendar — monthly training plan screen (mobile port).
 *
 * Phase 6 / PR-G. Mobile port of
 * `apps/web/src/modules/fizruk/pages/PlanCalendar.tsx` (349 LOC). All
 * pure state + date logic lives in `@sergeant/fizruk-domain/domain/plan`
 * so mobile and web share the same `MonthlyPlanState` semantics and
 * produce byte-identical buckets of planned workouts per day.
 *
 * Scope for this PR:
 *  1. Monday-first month grid with template + planned-workout indicator
 *     per day. Today's cell is visually highlighted.
 *  2. "Today" quick-action that snaps the cursor back to the current
 *     month.
 *  3. Month-prev / month-next navigation.
 *  4. Tap-day opens a bottom `Sheet` listing planned workouts for that
 *     date and the set of `WorkoutTemplate`s the user has defined. The
 *     top "Без плану" row clears the template for the date.
 *  5. Empty-state card when the month has zero templates and zero
 *     planned workouts (with a CTA that nudges the user to Workouts).
 *
 * Intentionally OUT of scope for this PR (will come in follow-ups):
 *  - Recovery-forecast section (needs `useExerciseCatalog` / `useRecovery`
 *    on mobile — neither is ported yet).
 *  - Reminder settings UI (`reminderEnabled` / `reminderHour` /
 *    `reminderMinute`) — the hook surfaces the state but the UI lands
 *    with the Fizruk settings PR.
 *
 * Recovery uses training history from the SQLite cache. Templates and
 * wellbeing also read SQLite through their hooks. Planned records use the
 * legacy MMKV list, since the SQLite history has no `planned` field.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router } from "expo-router";

import { WORKOUTS_STORAGE_KEY } from "@sergeant/fizruk-domain/constants";
import {
  aggregatePlannedByDate,
  computeRecoveryForecast,
  dateKeyFromYMD,
  monthCursorFromDate,
  monthGrid,
  monthIsEmpty,
  shiftMonthCursor,
  todayDateKey,
  type DayRecoveryForecast,
  type MonthCursor,
  type PlannedWorkoutLike,
} from "@sergeant/fizruk-domain/domain/plan/index";
import { MUSCLES_UK } from "@sergeant/fizruk-domain/data/index";
import type {
  DailyLogEntry,
  Workout,
  WorkoutTemplate,
} from "@sergeant/fizruk-domain/domain/types";

import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Sheet } from "@/components/ui/Sheet";
import { _getMMKVInstance, safeReadLS } from "@/lib/storage";

import { fizrukRouteFor } from "../shell/fizrukRoute";
import { useMonthlyPlan } from "../hooks/useMonthlyPlan";
import { useWellbeing, type WellbeingEntry } from "../hooks/useWellbeing";
import { useWorkoutTemplates } from "../hooks/useWorkoutTemplates";
import { useFizrukSqliteReadTick } from "../lib/sqliteReadGate";
import { getCachedFizrukSqliteState } from "../lib/sqliteReader";
import { PlanCalendarHeader } from "../components/plan/PlanCalendarHeader";
import { CalendarGrid } from "../components/plan/CalendarGrid";
import { DaySheet } from "../components/plan/DaySheet";

/** Narrow the raw MMKV payload into `PlannedWorkoutLike[]`. */
function readWorkouts(): PlannedWorkoutLike[] {
  const raw = safeReadLS<unknown>(WORKOUTS_STORAGE_KEY, []);
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (w): w is PlannedWorkoutLike =>
      !!w &&
      typeof w === "object" &&
      typeof (w as { id?: unknown }).id === "string",
  );
}

/**
 * Project the wellbeing-hook entries into the `DailyLogEntry` shape
 * expected by `computeRecoveryForecast`. `useWellbeing` persists
 * `{ date, energy, sleepHours }` (now sourced from the SQLite warm
 * cache after Stage 12.5 PR #057f2-tombstone-mobile-stage12-5) whereas
 * the recovery math reads `{ at, energyLevel, sleepHours }` — we
 * bridge the two here rather than changing either schema.
 */
function projectWellbeingForRecovery(
  entries: ReadonlyArray<Partial<WellbeingEntry>>,
): DailyLogEntry[] {
  const out: DailyLogEntry[] = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue;
    const date = typeof entry.date === "string" ? entry.date : null;
    if (!date) continue;
    out.push({
      id: date,
      at: date,
      energyLevel: typeof entry.energy === "number" ? entry.energy : null,
      sleepHours:
        typeof entry.sleepHours === "number" ? entry.sleepHours : null,
    });
  }
  return out;
}

function formatMonthTitle(y: number, m: number): string {
  try {
    return new Date(y, m, 1).toLocaleDateString("uk-UA", {
      month: "long",
      year: "numeric",
    });
  } catch {
    return `${y}-${String(m + 1).padStart(2, "0")}`;
  }
}

function formatSheetTitle(key: string): string {
  try {
    return new Date(`${key}T12:00:00`).toLocaleDateString("uk-UA", {
      weekday: "long",
      day: "numeric",
      month: "long",
    });
  } catch {
    return key;
  }
}

export interface PlanCalendarProps {
  /** `Date.now()` seam for deterministic jest tests. */
  now?: Date;
  /**
   * Dependency-injected templates and workouts for Jest tests.
   */
  templates?: readonly WorkoutTemplate[];
  workouts?: readonly PlannedWorkoutLike[];
  /**
   * Optional daily-log seam mirroring the shape emitted by
   * `useWellbeing`. Injected by jest fixtures; production reads from
   * MMKV via `readDailyLog`.
   */
  dailyLog?: ReadonlyArray<Partial<DailyLogEntry>>;
}

export function PlanCalendar({
  now: nowOverride,
  templates: injectedTemplates,
  workouts: injectedWorkouts,
  dailyLog: injectedDailyLog,
}: PlanCalendarProps = {}) {
  const now = useMemo(() => nowOverride ?? new Date(), [nowOverride]);
  const [cursor, setCursor] = useState<MonthCursor>(() =>
    monthCursorFromDate(now),
  );

  const { days, getTemplateForDate, setDayTemplate } = useMonthlyPlan();

  // Stage 12 / PR #057f-tombstone-mobile-stage12: workout templates
  // come from the `useWorkoutTemplates` hook (SQLite cache + dual-write
  // overlay). When the screen is rendered with explicitly injected
  // templates we still respect them (test/preview path).
  const hookTemplates = useWorkoutTemplates().templates;
  const templates = useMemo<WorkoutTemplate[]>(() => {
    if (injectedTemplates) return [...injectedTemplates];
    return hookTemplates as readonly WorkoutTemplate[] as WorkoutTemplate[];
  }, [injectedTemplates, hookTemplates]);

  // Імпортовані заплановані записи зі старого формату несуть прапорець
  // `planned`, якого немає в таблиці історії тренувань SQLite.
  const [workouts, setWorkouts] = useState<PlannedWorkoutLike[]>(() =>
    injectedWorkouts ? [...injectedWorkouts] : readWorkouts(),
  );
  useFizrukSqliteReadTick();
  const recoveryWorkouts =
    injectedWorkouts ?? getCachedFizrukSqliteState().workouts;

  // Stage 12.5 / PR #057f2-tombstone-mobile-stage12-5 — wellbeing
  // entries come from the `useWellbeing` hook (SQLite cache + dual-write
  // overlay). When the screen is rendered with explicitly injected
  // dailyLog we still respect it (test/preview path).
  const wellbeingEntries = useWellbeing().entries;
  const dailyLog = useMemo<ReadonlyArray<Partial<DailyLogEntry>>>(
    () => (injectedDailyLog ? injectedDailyLog : wellbeingEntries),
    [injectedDailyLog, wellbeingEntries],
  );

  useEffect(() => {
    if (injectedWorkouts) return;
    const mmkv = _getMMKVInstance();
    const sub = mmkv.addOnValueChangedListener((key) => {
      if (key === WORKOUTS_STORAGE_KEY) {
        setWorkouts(readWorkouts());
      }
    });
    return () => sub.remove();
  }, [injectedWorkouts]);

  const plannedByDate = useMemo(
    () => aggregatePlannedByDate(workouts),
    [workouts],
  );

  const { cells } = useMemo(
    () => monthGrid(cursor.y, cursor.m),
    [cursor.y, cursor.m],
  );

  // Recovery forecast keyed by date for every numbered cell in the month.
  const recoveryForecast = useMemo<Record<string, DayRecoveryForecast>>(() => {
    const keys: string[] = [];
    for (const day of cells) {
      if (day == null) continue;
      keys.push(dateKeyFromYMD(cursor.y, cursor.m, day));
    }
    return computeRecoveryForecast(
      keys,
      recoveryWorkouts as ReadonlyArray<Partial<Workout>>,
      MUSCLES_UK,
      {
        nowMs: now.getTime(),
        dailyLogEntries: projectWellbeingForRecovery(dailyLog),
      },
    );
  }, [cells, cursor.y, cursor.m, recoveryWorkouts, dailyLog, now]);

  const monthTitle = useMemo(
    () => formatMonthTitle(cursor.y, cursor.m),
    [cursor.y, cursor.m],
  );

  const isEmpty = useMemo(
    () =>
      monthIsEmpty(
        { reminderEnabled: true, reminderHour: 0, reminderMinute: 0, days },
        plannedByDate,
        cursor.y,
        cursor.m,
      ),
    [days, plannedByDate, cursor.y, cursor.m],
  );

  const todayKey = useMemo(() => todayDateKey(now), [now]);
  const [selectedDateKey, setSelectedDateKey] = useState<string | null>(null);

  const go = useCallback((delta: number) => {
    setCursor((c) => shiftMonthCursor(c, delta));
  }, []);

  const goToday = useCallback(() => {
    setCursor(monthCursorFromDate(now));
  }, [now]);

  const openDay = useCallback(
    (day: number) =>
      setSelectedDateKey(dateKeyFromYMD(cursor.y, cursor.m, day)),
    [cursor.y, cursor.m],
  );

  const applySheet = useCallback(
    (templateId: string | null) => {
      if (!selectedDateKey) return;
      setDayTemplate(selectedDateKey, templateId);
      setSelectedDateKey(null);
    },
    [selectedDateKey, setDayTemplate],
  );

  const closeSheet = useCallback(() => setSelectedDateKey(null), []);

  const templateSummary =
    days && Object.keys(days).length > 0
      ? `${Object.keys(days).length} днів із шаблоном`
      : "Ще немає призначених шаблонів";

  return (
    <SafeAreaView className="flex-1 bg-cream-50" edges={["bottom"]}>
      <ScrollView
        className="flex-1"
        contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 14 }}
      >
        <View>
          <Text className="text-[22px] font-bold text-fg">План на місяць</Text>
          <Text className="text-sm text-fg-muted">
            Шаблон тренування на кожен день + заплановані сесії.
          </Text>
        </View>

        <Card radius="lg" padding="md">
          <PlanCalendarHeader
            monthTitle={monthTitle}
            templateSummary={templateSummary}
            onPrevMonth={() => go(-1)}
            onNextMonth={() => go(1)}
            onGoToday={goToday}
          />

          <CalendarGrid
            year={cursor.y}
            month={cursor.m}
            cells={cells}
            todayKey={todayKey}
            days={days}
            templates={templates}
            plannedByDate={plannedByDate}
            recoveryForecast={recoveryForecast}
            onDayPress={openDay}
          />

          <Text className="text-[11px] text-fg-muted mt-3">
            Натисни день, щоб призначити або зняти шаблон.
          </Text>
        </Card>

        {isEmpty ? (
          <Card radius="lg" padding="lg">
            <Text className="text-sm font-semibold text-fg">
              Порожній місяць
            </Text>
            <Text className="text-xs text-fg-muted leading-snug mt-1">
              Ще немає ні шаблонів на день, ні запланованих тренувань. Створи
              перше тренування або шаблон, і вони зʼявляться тут.
            </Text>
            <View className="mt-3">
              <Button
                variant="fizruk"
                size="md"
                onPress={() => router.push(fizrukRouteFor("workouts"))}
                accessibilityLabel="Перейти до тренувань"
              >
                До тренувань
              </Button>
            </View>
          </Card>
        ) : null}
      </ScrollView>

      <Sheet
        open={selectedDateKey !== null}
        onClose={closeSheet}
        title={selectedDateKey ? formatSheetTitle(selectedDateKey) : ""}
        footer={
          <Button
            variant="ghost"
            size="md"
            onPress={closeSheet}
            accessibilityLabel="Закрити"
          >
            Закрити
          </Button>
        }
      >
        {selectedDateKey ? (
          <DaySheet
            templateId={getTemplateForDate(selectedDateKey)}
            planned={plannedByDate[selectedDateKey] ?? []}
            forecast={recoveryForecast[selectedDateKey] ?? null}
            templates={templates}
            onApply={applySheet}
          />
        ) : null}
      </Sheet>
    </SafeAreaView>
  );
}

export default PlanCalendar;
