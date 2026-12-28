/**
 * Last validated: 2026-11-18
 * Status: Active
 */
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { isCalendarDayKey } from "@sergeant/shared";
import { emitHubBus } from "@shared/lib/modules/hubBus";
import { useSqliteTickOverlay } from "@shared/hooks/useSqliteTickOverlay";
import {
  loadWaterLog,
  saveWaterLog,
  getTodayWaterMl,
  addWaterMl,
  subtractWaterMl,
  resetTodayWater,
  normalizeWaterLog,
  type WaterLog,
} from "../lib/waterStorage";
import { noteNutritionWaterDelta } from "../lib/nutritionStorage";
import { getCachedNutritionSqliteState } from "../lib/sqliteReader";
import { useNutritionSqliteReadTick } from "../lib/sqliteReadGate";
import { usePantryFirstPullPending } from "./usePantryFirstPullPending";

import { WATER_DAY_MAX_ML, WATER_DAY_MIN_ML } from "../lib/waterDayLimits";

const WATER_NOT_SAVED =
  "Воду не збережено: хмара ще не підтягнулась. Спробуй за хвилину.";

/**
 * Рядок «Вода» в аркуші «Додати» модуля (redesign v3.2, позиція 01)
 * відкриває аркуш свого обʼєму в `WaterTrackerCard`: стан води тримає
 * картка, і другий екземпляр цього хука переписав би її запис своїм.
 */
export const WATER_ADD_EVENT = "nutrition:water-add";

export interface UseWaterTrackerResult {
  todayMl: number;
  /** Full day→ml log — needed by `WaterHistorySheet` for the 7/14/30-day views. */
  log: WaterLog;
  add: (ml: number) => boolean;
  subtract: (ml: number) => boolean;
  reset: () => boolean;
  /** Виправляє обсяг за день (`YYYY-MM-DD`). Повертає, чи сховище прийняло запис. */
  setDay: (dayKey: string, ml: number) => boolean;
  /** Новий пристрій чекає першого pull: журнал порожній, ввід заблоковано. */
  syncing: boolean;
  /** Останній запис не зберігся (гейт до першого pull); порожній рядок — усе гаразд. */
  storageErr: string;
}

/**
 * День, у якому додавання вперше довело суму до цілі; інакше `null`.
 * `addWaterMl` пише в день за годинником пристрою (ADR-0078), тож це
 * єдиний день, що міг змінитись.
 */
export function waterGoalReachedDay(
  prev: WaterLog,
  next: WaterLog,
  goalMl: number,
): string | null {
  if (!(goalMl > 0)) return null;
  for (const [day, ml] of Object.entries(next)) {
    if (ml >= goalMl && (prev[day] ?? 0) < goalMl) return day;
  }
  return null;
}

/**
 * Записує намір «додав / відняв N мл» для кожного дня, де значення змінилось
 * між `prev` і `next`. Саме дельта (а не абсолютний підсумок) їде в синк, тож
 * паралельні додавання з різних пристроїв складаються. Явні правки значення
 * (`reset`, `setDay`) цього не викликають і їдуть як абсолютний `set`.
 */
function noteWaterChange(prev: WaterLog, next: WaterLog): void {
  for (const day of new Set([...Object.keys(prev), ...Object.keys(next)])) {
    noteNutritionWaterDelta(day, (next[day] ?? 0) - (prev[day] ?? 0));
  }
}

/**
 * @param goalMl денна ціль води. Коли дія людини (`add`) вперше за день
 *   доводить суму до цілі, хук шле `routineAutoMark` з
 *   `source: "nutrition_water_goal"` — джерело автовідмітки звички Рутини
 *   (рішення власника 2026-11-18). Синк і відновлення йдуть повз `add`,
 *   тож події не дають; без цілі (`0`) події немає.
 */
export function useWaterTracker(goalMl = 0): UseWaterTrackerResult {
  const sqliteCacheTick = useNutritionSqliteReadTick();
  const [log, setLog] = useSqliteTickOverlay<WaterLog>(
    sqliteCacheTick,
    () => {
      const cache = getCachedNutritionSqliteState();
      return cache.refreshedAt === null
        ? undefined
        : normalizeWaterLog(cache.waterLog);
    },
    () => loadWaterLog(),
  );

  const [storageErr, setStorageErr] = useState("");

  const firstPullPending = usePantryFirstPullPending();
  const syncing = firstPullPending && Object.keys(log).length === 0;

  const todayMl = getTodayWaterMl(log);

  // Свіжий журнал для порівняння «до / після» поза updater-ом: подія —
  // побічний ефект, а updater React може викликати двічі.
  const logRef = useRef(log);
  useLayoutEffect(() => {
    logRef.current = log;
  }, [log]);
  // Один перетин на день за сесію: зменшення й повторний перетин не шлють.
  const emittedDaysRef = useRef(new Set<string>());

  const commit = useCallback(
    (next: WaterLog, deltaFrom?: WaterLog): boolean => {
      if (deltaFrom) noteWaterChange(deltaFrom, next);
      if (!saveWaterLog(next)) {
        if (deltaFrom) noteWaterChange(next, deltaFrom);
        setStorageErr(WATER_NOT_SAVED);
        return false;
      }
      logRef.current = next;
      setLog(next);
      setStorageErr("");
      return true;
    },
    [setLog],
  );

  const add = useCallback(
    (ml: number) => {
      if (syncing) return false;
      const prev = logRef.current;
      const next = addWaterMl(prev, ml);
      if (!commit(next, prev)) return false;
      const day = waterGoalReachedDay(prev, next, goalMl);
      if (day && !emittedDaysRef.current.has(day)) {
        emittedDaysRef.current.add(day);
        emitHubBus("routineAutoMark", {
          source: "nutrition_water_goal",
          dayKey: day,
        });
      }
      return true;
    },
    [commit, goalMl, syncing],
  );

  const subtract = useCallback(
    (ml: number) => {
      if (syncing) return false;
      const prev = logRef.current;
      return commit(subtractWaterMl(prev, ml), prev);
    },
    [commit, syncing],
  );

  const reset = useCallback(() => {
    if (syncing) return false;
    return commit(resetTodayWater(logRef.current));
  }, [commit, syncing]);

  const setDay = useCallback(
    (dayKey: string, ml: number): boolean => {
      const n = Math.round(Number(ml));
      if (
        !isCalendarDayKey(dayKey) ||
        !Number.isFinite(n) ||
        n < WATER_DAY_MIN_ML ||
        n > WATER_DAY_MAX_ML
      ) {
        return false;
      }
      if (syncing) return false;
      const { [dayKey]: _old, ...rest } = logRef.current;
      void _old;
      return commit(n > 0 ? { ...rest, [dayKey]: n } : rest);
    },
    [commit, syncing],
  );

  return { todayMl, log, add, subtract, reset, setDay, syncing, storageErr };
}
