import { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import { useSqliteTickOverlay } from "@shared/hooks/useSqliteTickOverlay";
import { recordBodyWeight } from "../../../core/profile/recordBodyWeight";
import {
  afterFizrukWrites,
  getFizrukWriteOwner,
  triggerFizrukDualWrite,
} from "../lib/sqliteWriter/index";
import {
  extractMeasurementSnapshots,
  peekFizrukDualWriteState,
} from "../lib/fizrukDualWriteState";
import {
  fizrukDualWriteTransition,
  useFizrukIntendedSlice,
} from "../lib/fizrukDualWriteIntent";
import { getCachedFizrukSqliteState } from "../lib/sqliteReader";
import { useFizrukSqliteReadTick } from "../lib/sqliteReadGate";

export type MeasurementFieldId =
  | "weightKg"
  | "bodyFatPct"
  | "neckCm"
  | "chestCm"
  | "waistCm"
  | "hipsCm"
  | "bicepLCm"
  | "bicepRCm"
  | "forearmLCm"
  | "forearmRCm"
  | "thighLCm"
  | "thighRCm"
  | "calfLCm"
  | "calfRCm";

export interface MeasurementEntry {
  id: string;
  at: string;
  // Canonical measurement fields — all optional (a single entry may record
  // only a subset of measurements).
  weightKg?: number;
  bodyFatPct?: number;
  neckCm?: number;
  chestCm?: number;
  waistCm?: number;
  hipsCm?: number;
  bicepLCm?: number;
  bicepRCm?: number;
  forearmLCm?: number;
  forearmRCm?: number;
  thighLCm?: number;
  thighRCm?: number;
  calfLCm?: number;
  calfRCm?: number;
  // Index signature retained for structural compatibility with
  // @sergeant/fizruk-domain MeasurementEntry (which the dual-write pipeline
  // and sqlite reader rely on) and to allow runtime field access via f.id.
  [field: string]: number | string | undefined;
}

function uid() {
  return `m_${Date.now().toString(36)}_${crypto.randomUUID()}`;
}

// F3: min/max bounds guard against out-of-range PII writes (e.g. NaN,
// negative weight, 99 999 kg). Browser `<input min max>` provides the UX
// hint; the zod schema in Measurements.tsx enforces it at submit time.
export const MEASURE_FIELDS = [
  { id: "weightKg", label: "Вага", unit: "кг", min: 20, max: 300 },
  { id: "bodyFatPct", label: "% жиру", unit: "%", min: 2, max: 70 },
  { id: "neckCm", label: "Шия", unit: "см", min: 20, max: 80 },
  { id: "chestCm", label: "Груди", unit: "см", min: 40, max: 200 },
  { id: "waistCm", label: "Талія", unit: "см", min: 30, max: 200 },
  { id: "hipsCm", label: "Стегна (обхват)", unit: "см", min: 40, max: 200 },
  { id: "bicepLCm", label: "Біцепс (Л)", unit: "см", min: 15, max: 80 },
  { id: "bicepRCm", label: "Біцепс (П)", unit: "см", min: 15, max: 80 },
  { id: "forearmLCm", label: "Передпліччя (Л)", unit: "см", min: 15, max: 60 },
  { id: "forearmRCm", label: "Передпліччя (П)", unit: "см", min: 15, max: 60 },
  { id: "thighLCm", label: "Стегно (Л)", unit: "см", min: 30, max: 120 },
  { id: "thighRCm", label: "Стегно (П)", unit: "см", min: 30, max: 120 },
  { id: "calfLCm", label: "Литка (Л)", unit: "см", min: 15, max: 80 },
  { id: "calfRCm", label: "Литка (П)", unit: "см", min: 15, max: 80 },
] as const;

/**
 * Stage 8 PR #057f-tombstone: measurements are sourced from the
 * SQLite cache (`fizruk_measurements` table) and persisted exclusively
 * through the dual-write pipeline. The legacy
 * `fizruk_measurements_v1` LS key is drained on first boot via
 * `importFizrukResidualFromLs` and removed.
 */
export function useMeasurements() {
  const sqliteCacheTick = useFizrukSqliteReadTick();
  const [entries, setEntries] = useSqliteTickOverlay<MeasurementEntry[]>(
    sqliteCacheTick,
    () => {
      const cache = getCachedFizrukSqliteState();
      return cache.refreshedAt === null
        ? undefined
        : (cache.measurements as MeasurementEntry[]);
    },
    () => {
      const cache = getCachedFizrukSqliteState();
      return cache.refreshedAt === null
        ? []
        : (cache.measurements as MeasurementEntry[]);
    },
  );

  const intended = useFizrukIntendedSlice<"measurements">(sqliteCacheTick);

  // AI-DANGER: два виклики в одному тіку (до перерендеру) читали `entries` із
  // замикання, тож другий `persist([e, ...entries])` затирав перший запис.
  // Ref тримає найновіший намір: `persist` оновлює його синхронно, рендер
  // синхронізує з актуального стану.
  const entriesRef = useRef(entries);
  useLayoutEffect(() => {
    entriesRef.current = entries;
  }, [entries]);

  const persist = useCallback(
    (next: MeasurementEntry[]) => {
      entriesRef.current = next;
      setEntries(next);
      const transition = fizrukDualWriteTransition(
        "measurements",
        intended,
        extractMeasurementSnapshots(next),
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
    (entry: Partial<MeasurementEntry>): MeasurementEntry => {
      // F3: strip any field whose value is NaN or outside the declared
      // min/max bounds, so the dual-write pipeline can never receive
      // out-of-range PII even when called programmatically.
      const sanitised: Partial<MeasurementEntry> = {};
      for (const f of MEASURE_FIELDS) {
        const raw = entry[f.id as MeasurementFieldId];
        if (raw == null) continue;
        const n = typeof raw === "number" ? raw : Number(raw);
        if (!Number.isFinite(n) || n < f.min || n > f.max) continue;
        (sanitised as Record<string, number>)[f.id] = n;
      }
      const e: MeasurementEntry = {
        ...sanitised,
        id: uid(),
        // eslint-disable-next-line no-restricted-syntax -- UTC-anchored wall-clock instant для timestamp запису (не Kyiv-межа доби)
        at: new Date().toISOString(),
      };
      persist([e, ...entriesRef.current]);
      // W1-WEIGHT-SOT стадія 2: мосту звідси НЕ БУЛО — зважування на екрані
      // «Заміри» мовчки не оновлювало «поточну вагу» для КБЖВ-цілей. Той
      // самий хелпер, що й у `useDailyLog.addEntry`.
      if (typeof e.weightKg === "number") {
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
   * Re-insert a previously deleted measurement, preserving the original
   * `id` and `at` timestamp. Used by undo flows after `deleteEntry`.
   */
  const restoreEntry = useCallback(
    (entry: MeasurementEntry | null | undefined) => {
      if (!entry?.id || owner !== getFizrukWriteOwner()) return;
      if (detached.current) {
        // Після виходу з Фізрука entriesRef більше не бачить нових замірів.
        if (!owner) return;
        void afterFizrukWrites(() => {
          if (owner !== getFizrukWriteOwner()) return;
          const state = peekFizrukDualWriteState();
          if (!state || state.measurements.some((m) => m.id === entry.id))
            return;
          triggerFizrukDualWrite(state, {
            ...state,
            measurements: [
              ...extractMeasurementSnapshots([entry]),
              ...state.measurements,
            ],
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

  const sorted = useMemo(() => {
    return [...entries].sort((a, b) => (b.at || "").localeCompare(a.at || ""));
  }, [entries]);

  return { entries: sorted, addEntry, deleteEntry, restoreEntry };
}
