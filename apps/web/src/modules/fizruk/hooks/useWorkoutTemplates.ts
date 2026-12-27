import { useCallback, useMemo, useLayoutEffect, useRef } from "react";
import { useSqliteTickOverlay } from "@shared/hooks/useSqliteTickOverlay";
import { safeReadLS } from "@shared/lib/storage/storage";
import { STORAGE_KEYS } from "@sergeant/shared";

import {
  triggerFizrukDualWrite,
  getFizrukWriteOwner,
  afterFizrukWrites,
} from "../lib/sqliteWriter/index";
import {
  extractWorkoutTemplateSnapshots,
  peekFizrukDualWriteState,
} from "../lib/fizrukDualWriteState";
import {
  fizrukDualWriteTransition,
  useFizrukIntendedSlice,
} from "../lib/fizrukDualWriteIntent";
import { getCachedFizrukSqliteState } from "../lib/sqliteReader";
import { useFizrukSqliteReadTick } from "../lib/sqliteReadGate";

const KEY = STORAGE_KEYS.FIZRUK_TEMPLATES;

export interface WorkoutTemplate {
  id: string;
  name: string;
  exerciseIds: string[];
  groups: unknown[];
  updatedAt?: string;
  lastUsedAt?: string;
  [key: string]: unknown;
}

type TemplatesUpdater =
  WorkoutTemplate[] | ((prev: WorkoutTemplate[]) => WorkoutTemplate[]);

function uid() {
  return `tpl_${Date.now().toString(36)}_${crypto.randomUUID()}`;
}

function readInitialTemplates(): WorkoutTemplate[] {
  const cache = getCachedFizrukSqliteState();
  if (cache.refreshedAt !== null) {
    return cache.workoutTemplates as WorkoutTemplate[];
  }
  const parsed = safeReadLS(KEY, []);
  return Array.isArray(parsed) ? (parsed as WorkoutTemplate[]) : [];
}

export function useWorkoutTemplates() {
  const sqliteCacheTick = useFizrukSqliteReadTick();
  const [templates, setTemplates] = useSqliteTickOverlay<WorkoutTemplate[]>(
    sqliteCacheTick,
    () => {
      const cache = getCachedFizrukSqliteState();
      return cache.refreshedAt === null
        ? undefined
        : (cache.workoutTemplates as WorkoutTemplate[]);
    },
    readInitialTemplates,
  );
  const loaded = true;

  // Функціональний updater через setTemplates, щоб уникнути stale closure:
  // колбеки в undo-toast можуть викликатись після того, як state оновився
  // (див. AGENTS.md §5.11).
  const intended = useFizrukIntendedSlice<"workoutTemplates">(sqliteCacheTick);

  const persist = useCallback(
    (updater: TemplatesUpdater) => {
      setTemplates((prev) => {
        const next = typeof updater === "function" ? updater(prev) : updater;
        // Teardown Phase 3 — SQLite-only write via the dual-write pipeline;
        // the LS mirror was removed. Fire-and-forget; the trigger is a no-op
        // when no dual-write context is registered.
        const transition = fizrukDualWriteTransition(
          "workoutTemplates",
          intended,
          extractWorkoutTemplateSnapshots(next),
        );
        try {
          triggerFizrukDualWrite(transition.prev, transition.next);
        } catch {
          /* trigger is fire-and-forget — never propagate */
        }
        return next;
      });
    },
    [intended, setTemplates],
  );

  const addTemplate = useCallback(
    (
      name: string,
      exerciseIds: string[],
      { groups }: { groups?: unknown[] } = {},
    ) => {
      const n = (name || "").trim();
      if (!n) throw new Error("name required");
      const ids = Array.isArray(exerciseIds) ? exerciseIds.filter(Boolean) : [];
      const t = {
        id: uid(),
        name: n,
        exerciseIds: ids,
        groups: Array.isArray(groups) ? groups : [],
        // eslint-disable-next-line no-restricted-syntax -- UTC-anchored updatedAt timestamp, not a Kyiv day-boundary calc
        updatedAt: new Date().toISOString(),
      };
      persist((prev) => [t, ...prev]);
      return t;
    },
    [persist],
  );

  const updateTemplate = useCallback(
    (id: string, patch: Partial<WorkoutTemplate>) => {
      persist((prev) =>
        prev.map((t) =>
          t.id === id
            ? // eslint-disable-next-line no-restricted-syntax -- UTC-anchored updatedAt timestamp
              { ...t, ...patch, updatedAt: new Date().toISOString() }
            : t,
        ),
      );
    },
    [persist],
  );

  const removeTemplate = useCallback(
    (id: string) => {
      persist((prev) => prev.filter((t) => t.id !== id));
    },
    [persist],
  );

  // Тост видалення залишається на хабі після виходу з модуля.
  const owner = getFizrukWriteOwner();
  const detached = useRef(false);
  useLayoutEffect(() => {
    detached.current = false;
    return () => {
      detached.current = true;
    };
  }, []);

  const restoreTemplate = useCallback(
    (template: WorkoutTemplate | null | undefined, atIndex?: number) => {
      if (!template || !template.id || owner !== getFizrukWriteOwner()) return;
      if (detached.current) {
        if (!owner) return;
        void afterFizrukWrites(() => {
          if (owner !== getFizrukWriteOwner()) return;
          const state = peekFizrukDualWriteState();
          if (
            !state ||
            state.workoutTemplates.some((t) => t.id === template.id)
          )
            return;
          const workoutTemplates = [...state.workoutTemplates];
          workoutTemplates.splice(
            atIndex !== undefined && atIndex >= 0
              ? atIndex
              : workoutTemplates.length,
            0,
            ...extractWorkoutTemplateSnapshots([template]),
          );
          triggerFizrukDualWrite(state, { ...state, workoutTemplates });
        });
        return;
      }
      persist((prev) => {
        if (prev.some((t) => t.id === template.id)) return prev;
        const next = [...prev];
        const idx =
          typeof atIndex === "number" && atIndex >= 0
            ? Math.min(atIndex, next.length)
            : next.length;
        next.splice(idx, 0, template);
        return next;
      });
    },
    [owner, persist],
  );

  const markTemplateUsed = useCallback(
    (id: string) => {
      persist((prev) =>
        prev.map((t) =>
          t.id === id
            ? // eslint-disable-next-line no-restricted-syntax -- UTC-anchored lastUsedAt timestamp
              { ...t, lastUsedAt: new Date().toISOString() }
            : t,
        ),
      );
    },
    [persist],
  );

  const sorted = useMemo(
    () =>
      [...templates].sort((a, b) =>
        (b.updatedAt || "").localeCompare(a.updatedAt || ""),
      ),
    [templates],
  );

  const recentlyUsed = useMemo(
    () =>
      [...templates]
        .filter((t) => t.lastUsedAt)
        .sort((a, b) => (b.lastUsedAt || "").localeCompare(a.lastUsedAt || ""))
        .slice(0, 3),
    [templates],
  );

  return {
    templates: sorted,
    loaded,
    recentlyUsed,
    addTemplate,
    updateTemplate,
    removeTemplate,
    restoreTemplate,
    markTemplateUsed,
  };
}
