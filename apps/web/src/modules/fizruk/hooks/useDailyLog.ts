import { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import { useSqliteTickOverlay } from "@shared/hooks/useSqliteTickOverlay";
import type { DailyLogEntry as DomainDailyLogEntry } from "@sergeant/fizruk-domain";
import { recordBodyWeight } from "../../../core/profile/recordBodyWeight";
import {
  afterFizrukWrites,
  getFizrukWriteOwner,
  triggerFizrukDualWrite,
} from "../lib/sqliteWriter/index";
import {
  extractDailyLogSnapshots,
  peekFizrukDualWriteState,
} from "../lib/fizrukDualWriteState";
import {
  fizrukDualWriteTransition,
  useFizrukIntendedSlice,
} from "../lib/fizrukDualWriteIntent";
import { getCachedFizrukSqliteState } from "../lib/sqliteReader";
import { useFizrukSqliteReadTick } from "../lib/sqliteReadGate";

/**
 * Daily log entry schema. Extends the domain `DailyLogEntry` (used by
 * `computeWellbeingMultiplier` / `computeRecoveryBy`) with the local
 * `moodScore` field that historically lived only on the web side. The
 * domain's `[key: string]: unknown` index signature lets the extra field
 * pass through `Partial<DomainDailyLogEntry>` parameters cleanly.
 */
export interface DailyLogEntry extends DomainDailyLogEntry {
  weightKg: number | null;
  sleepHours: number | null;
  energyLevel: number | null;
  moodScore: number | null;
  note: string;
}

export type DailyLogNumericField =
  "weightKg" | "sleepHours" | "energyLevel" | "moodScore";

// AI-DANGER: local id generation for daily-log entries. The `dl_` prefix
// and time+random shape are relied on by the dual-write/cloud-sync pipeline
// to dedupe LWW merges across devices. Do NOT swap to a bare `Date.now()`
// (collision-prone under rapid entry) or change the prefix without auditing
// the sync de-dupe path. (The same shape is duplicated in
// WorkoutTemplatesSection.tsx, useWorkoutTemplates.ts and activeWorkoutLib.ts —
// keep them in lockstep if this changes.)
function uid() {
  return `dl_${Date.now().toString(36)}_${crypto.randomUUID()}`;
}

/**
 * DCRUD-007 cutover: the journal is sourced from the SQLite cache
 * (`fizruk_daily_log` table) and persisted exclusively through the
 * dual-write pipeline — mirroring `useMeasurements`. The legacy
 * `fizruk_daily_log_v1` LS key was a divergent read source (writes
 * landed in the structured table, reads came from LS/kv_store, so a
 * reload "lost" the entry); it is drained on boot via
 * `importFizrukResidualFromLs` and removed.
 */
export function useDailyLog() {
  const sqliteCacheTick = useFizrukSqliteReadTick();
  const [entries, setEntries] = useSqliteTickOverlay<DailyLogEntry[]>(
    sqliteCacheTick,
    () => {
      const cache = getCachedFizrukSqliteState();
      return cache.refreshedAt === null
        ? undefined
        : (cache.dailyLog as DailyLogEntry[]);
    },
    () => {
      const cache = getCachedFizrukSqliteState();
      return cache.refreshedAt === null
        ? []
        : (cache.dailyLog as DailyLogEntry[]);
    },
  );

  // AI-CONTEXT: prev для diff-у — з останнього наміру, не з сирого кешу;
  // чому — у шапці `fizrukDualWriteIntent.ts` (undo-гонка журналу тіла,
  // PR #64). Стережеться `useDailyLog.undoRace.test.tsx`.
  const intended = useFizrukIntendedSlice<"dailyLog">(sqliteCacheTick);

  // AI-DANGER: два виклики в одному тіку (до перерендеру) читали `entries` із
  // замикання, тож другий `persist([e, ...entries])` затирав перший запис.
  // Ref тримає найновіший намір: `persist` оновлює його синхронно, рендер
  // синхронізує з актуального стану.
  const entriesRef = useRef(entries);
  useLayoutEffect(() => {
    entriesRef.current = entries;
  }, [entries]);

  const persist = useCallback(
    (next: DailyLogEntry[]) => {
      entriesRef.current = next;
      setEntries(next);
      // Stage 12 / PR #070f-dualwrite — persist through the dual-write
      // pipeline (SQLite is the source of truth for the journal).
      // Fire-and-forget; trigger is a no-op when the context is not
      // registered (pre-auth).
      const transition = fizrukDualWriteTransition(
        "dailyLog",
        intended,
        extractDailyLogSnapshots(next),
      );
      try {
        triggerFizrukDualWrite(transition.prev, transition.next);
      } catch {
        /* trigger is fire-and-forget — never propagate */
      }
    },
    [intended, setEntries],
  );

  const addEntry = useCallback(
    (data: Partial<DailyLogEntry>) => {
      const e: DailyLogEntry = {
        id: uid(),
        // eslint-disable-next-line no-restricted-syntax -- UTC-anchored wall-clock instant для timestamp запису (не Kyiv-межа доби)
        at: new Date().toISOString(),
        weightKg: null,
        sleepHours: null,
        energyLevel: null,
        moodScore: null,
        note: "",
        ...data,
      };
      persist([e, ...entriesRef.current]);
      // Bidirectional weight sync — a Fizruk-side weigh-in is also the
      // canonical "current weight" for Nutrition (and the "Поточна
      // вага" field on Profile). LWW: every weigh-in beats the last
      // value regardless of which surface initiated it.
      // W1-WEIGHT-SOT стадія 2: дзеркалення живе в одному хелпері
      // (`recordBodyWeight`), а не в чотирьох копіях по кодовій базі.
      if (e.weightKg != null) {
        recordBodyWeight({ weightKg: e.weightKg, at: e.at });
      }
      return e;
    },
    [persist],
  );

  const deleteEntry = useCallback(
    (id: string) => {
      persist(entriesRef.current.filter((e) => e.id !== id));
    },
    [persist],
  );

  const owner = getFizrukWriteOwner();
  const detached = useRef(false);
  useLayoutEffect(() => {
    detached.current = false;
    return () => {
      detached.current = true;
    };
  }, []);

  /**
   * Re-insert a previously deleted entry, preserving the original
   * `id` and `at` timestamp. Used by undo flows after `deleteEntry`.
   */
  const restoreEntry = useCallback(
    (entry: DailyLogEntry | null | undefined) => {
      if (!entry?.id || owner !== getFizrukWriteOwner()) return;
      if (detached.current) {
        // Після виходу з Фізрука entriesRef більше не бачить нових записів журналу.
        if (!owner) return;
        void afterFizrukWrites(() => {
          if (owner !== getFizrukWriteOwner()) return;
          const state = peekFizrukDualWriteState();
          if (!state || state.dailyLog.some((m) => m.id === entry.id)) return;
          triggerFizrukDualWrite(state, {
            ...state,
            dailyLog: [...extractDailyLogSnapshots([entry]), ...state.dailyLog],
          });
        });
        return;
      }
      const current = entriesRef.current;
      persist(
        current.some((e) => e.id === entry.id) ? current : [entry, ...current],
      );
    },
    [owner, persist],
  );

  const sorted = useMemo(
    () => [...entries].sort((a, b) => (b.at || "").localeCompare(a.at || "")),
    [entries],
  );

  /** Last N entries with a given field filled. */
  const recentWith = useCallback(
    (field: DailyLogNumericField, limit = 30): DailyLogEntry[] => {
      return sorted.filter((e) => e[field] != null).slice(0, limit);
    },
    [sorted],
  );

  /** Latest single entry. */
  const latest = sorted[0] || null;

  return {
    entries: sorted,
    latest,
    addEntry,
    deleteEntry,
    restoreEntry,
    recentWith,
  };
}
