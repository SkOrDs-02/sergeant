/**
 * Transactions store for Finyk (mobile).
 *
 * Owns the slices the `TransactionsPage` reads / writes:
 *   - manualExpenses     → finyk_manual_expenses_v1
 *   - txCategories       → finyk_tx_cats
 *   - txSplits           → finyk_tx_splits
 *   - hiddenTxIds        → finyk_hidden_txs
 *
 * Stage 8 PR #057k-tombstone: MMKV writes removed for the 4 dual-write
 * keys. Init reads MMKV as a synchronous first-paint fallback; the
 * SQLite overlay snaps in once warm. Mutations flow solely through the
 * dual-write pipeline.
 *
 * Real Monobank-sourced transactions (`realTx`) are still hydrated from
 * MMKV (`FINYK_TX_CACHE` / `FINYK_TX_CACHE_LAST_GOOD`) and the Mono
 * mirror SQLite path.
 */
import { useCallback, useEffect, useRef, useState } from "react";

import {
  FINYK_BACKUP_STORAGE_KEYS,
  FINYK_STORAGE_KEYS,
} from "@sergeant/finyk-domain";
import type { MonoAccount, Transaction } from "@sergeant/finyk-domain/domain";
import { STORAGE_KEYS } from "@sergeant/shared";

import {
  _getMMKVInstance,
  safeReadLS,
  safeWriteLS,
  useLocalStorage,
} from "@/lib/storage";
import { triggerFinykDualWrite } from "./sqliteWriter";
import {
  blobsFromArray,
  idsFromArray,
  stateWithSlice,
  txCatsFromMap,
  txSplitsFromMap,
} from "./sqliteWriter/extract";

import type { ManualExpensePayload } from "../components/ManualExpenseSheet";

import { getCachedFinykSqliteState } from "./sqliteReader";
import { useFinykSqliteReadTick } from "./sqliteReadGate";
import { useUser } from "@sergeant/api-client/react";
import { getSqliteMigrationClient } from "@/core/db/sqlite";
import { migrateFinyk } from "./clientMigrate";
import { writeMonoTransactions } from "./monoMirror";
import {
  getCachedFinykMonoMirrorState,
  refreshFinykMonoMirrorState,
} from "./monoMirrorReader";
import {
  notifyFinykMonoMirrorRefresh,
  useFinykMonoMirrorTick,
} from "./monoMirrorGate";

const KEY_MANUAL = FINYK_STORAGE_KEYS.transactions;
const KEY_TX_CATS = FINYK_BACKUP_STORAGE_KEYS.txCategories;
const KEY_TX_SPLITS = FINYK_BACKUP_STORAGE_KEYS.txSplits;
const KEY_HIDDEN_TXS = FINYK_BACKUP_STORAGE_KEYS.hiddenTxIds;
const KEY_FILTERS = STORAGE_KEYS.FINYK_TX_FILTERS;
const KEY_TX_CACHE = STORAGE_KEYS.FINYK_TX_CACHE;
const KEY_TX_CACHE_LAST_GOOD = STORAGE_KEYS.FINYK_TX_CACHE_LAST_GOOD;

/**
 * Snapshot shape mirrored from the web `useMonobank` hook
 * (`apps/web/src/modules/finyk/hooks/useMonobank.ts`). Cloud-sync mirrors
 * these blobs across devices so the mobile screen can render the latest
 * imported bank statement without a live network round-trip.
 */
interface TxCacheSnapshot {
  txs: Transaction[];
  timestamp: number;
}

type BankCacheValue = TxCacheSnapshot | Transaction[] | null;

function snapshotTransactions(
  snapshot: BankCacheValue,
): Transaction[] | undefined {
  const txs = Array.isArray(snapshot) ? snapshot : snapshot?.txs;
  return Array.isArray(txs) && txs.length > 0 ? txs : undefined;
}

/**
 * Read the cached bank-statement snapshot, falling back to the
 * `last_good` blob when the primary cache is empty (matches web parity).
 */
function readBankTxCache(): Transaction[] {
  return (
    snapshotTransactions(safeReadLS<BankCacheValue>(KEY_TX_CACHE, null)) ??
    snapshotTransactions(
      safeReadLS<BankCacheValue>(KEY_TX_CACHE_LAST_GOOD, null),
    ) ??
    []
  );
}

/** Reactive bank snapshot for consumers while the SQLite mirror is empty. */
export function useFinykBankTransactionCache(): Transaction[] | undefined {
  const [primary] = useLocalStorage<BankCacheValue>(KEY_TX_CACHE, null);
  const [lastGood] = useLocalStorage<BankCacheValue>(
    KEY_TX_CACHE_LAST_GOOD,
    null,
  );
  return snapshotTransactions(primary) ?? snapshotTransactions(lastGood);
}

/**
 * Persisted shape of a manual expense entry — matches the web file
 * (`apps/web/src/modules/finyk/hooks/useStorage.ts`). `id` is a stable
 * client-generated string; `amount` is in UAH (positive number).
 */
export interface ManualExpenseRecord {
  id: string;
  date: string;
  description: string;
  amount: number;
  category: string;
}

export interface TxSplitEntry {
  categoryId: string;
  amount: number;
}

function read<T>(key: string, fallback: T): T {
  const v = safeReadLS<T>(key, fallback);
  return v == null ? fallback : v;
}

export interface FinykTransactionsSeed {
  manualExpenses?: ManualExpenseRecord[];
  txCategories?: Record<string, string>;
  txSplits?: Record<string, TxSplitEntry[]>;
  hiddenTxIds?: string[];
  /** Real (Monobank-sourced) transactions — not persisted, render-only. */
  realTx?: Transaction[];
  /** Mono accounts — used for the "credit card" filter. */
  accounts?: MonoAccount[];
  /** Custom categories — surfaced in the category filter chips. */
  customCategories?: { id: string; label: string }[];
}

export interface UseFinykTransactionsStoreReturn {
  manualExpenses: ManualExpenseRecord[];
  txCategories: Record<string, string>;
  txSplits: Record<string, TxSplitEntry[]>;
  hiddenTxIds: string[];
  realTx: Transaction[];
  accounts: MonoAccount[];
  customCategories: { id: string; label: string }[];

  addManualExpense: (entry: ManualExpensePayload) => ManualExpenseRecord;
  updateManualExpense: (id: string, patch: ManualExpensePayload) => void;
  removeManualExpense: (id: string) => void;
  hideTx: (id: string) => void;
  unhideTx: (id: string) => void;
  overrideCategory: (txId: string, categoryId: string | null) => void;
  setSplitTx: (txId: string, splits: TxSplitEntry[]) => void;
  /** Reload the bank snapshot and the legacy fallback before SQLite is ready. */
  refresh: () => void;
}

/**
 * Persisted filter state — survives navigation away from the screen,
 * re-mounting, and app cold-starts. Wired to its own MMKV key so it
 * round-trips through CloudSync when the user opts in.
 */
export interface FinykTxFilterState {
  /** Quick filter id (`all` / `expense` / `income` / `credit` / category id). */
  filter: string;
  /** Optional account id whitelist. Empty = no account filter. */
  accountIds: string[];
  /** Optional millis-since-epoch range. `null` = month nav defines the window. */
  range: { startMs: number | null; endMs: number | null };
}

const DEFAULT_FILTERS: FinykTxFilterState = {
  filter: "all",
  accountIds: [],
  range: { startMs: null, endMs: null },
};

export function useFinykTxFilters(seed?: Partial<FinykTxFilterState>): {
  filters: FinykTxFilterState;
  setFilter: (filter: string) => void;
  setAccountIds: (ids: string[]) => void;
  setRange: (range: FinykTxFilterState["range"]) => void;
  clearAll: () => void;
} {
  const [filters, setFiltersState] = useState<FinykTxFilterState>(() => {
    const stored = read<FinykTxFilterState>(KEY_FILTERS, DEFAULT_FILTERS);
    return { ...DEFAULT_FILTERS, ...stored, ...(seed ?? {}) };
  });

  const persist = useCallback((next: FinykTxFilterState) => {
    setFiltersState(next);
    safeWriteLS(KEY_FILTERS, next);
  }, []);

  const setFilter = useCallback(
    (filter: string) => {
      persist({
        ...read<FinykTxFilterState>(KEY_FILTERS, DEFAULT_FILTERS),
        filter,
      });
    },
    [persist],
  );

  const setAccountIds = useCallback(
    (accountIds: string[]) => {
      persist({
        ...read<FinykTxFilterState>(KEY_FILTERS, DEFAULT_FILTERS),
        accountIds,
      });
    },
    [persist],
  );

  const setRange = useCallback(
    (range: FinykTxFilterState["range"]) => {
      persist({
        ...read<FinykTxFilterState>(KEY_FILTERS, DEFAULT_FILTERS),
        range,
      });
    },
    [persist],
  );

  const clearAll = useCallback(() => {
    persist(DEFAULT_FILTERS);
  }, [persist]);

  return { filters, setFilter, setAccountIds, setRange, clearAll };
}

function genId(): string {
  return `me_${Date.now().toString(36)}_${crypto.randomUUID()}`;
}

type TransactionSlices = Pick<
  UseFinykTransactionsStoreReturn,
  "manualExpenses" | "txCategories" | "txSplits" | "hiddenTxIds"
>;

function readLegacyTxSlices(): TransactionSlices {
  return {
    manualExpenses: read(KEY_MANUAL, []),
    txCategories: read(KEY_TX_CATS, {}),
    txSplits: read(KEY_TX_SPLITS, {}),
    hiddenTxIds: read(KEY_HIDDEN_TXS, []),
  };
}

function readSqliteTxSlices(): TransactionSlices | null {
  const cache = getCachedFinykSqliteState();
  if (cache.refreshedAt === null) return null;
  return {
    manualExpenses: cache.manualExpenses,
    txCategories: Object.fromEntries(
      Object.entries(cache.txCategories).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    ),
    txSplits: Object.fromEntries(
      Object.entries(cache.txSplits).filter(
        (entry): entry is [string, TxSplitEntry[]] => Array.isArray(entry[1]),
      ),
    ),
    hiddenTxIds: cache.hiddenTransactions,
  };
}

/**
 * Read-through MMKV hook for the Transactions page slices. Mirrors the
 * `useFinykAssetsStore` shape exactly so future consolidation into a
 * single Finyk root store is mechanical.
 */
export function useFinykTransactionsStore(
  seed?: FinykTransactionsSeed,
): UseFinykTransactionsStoreReturn {
  const [slices, setSlices] = useState<TransactionSlices>(() => {
    const initial = readSqliteTxSlices() ?? readLegacyTxSlices();
    return {
      manualExpenses: seed?.manualExpenses ?? initial.manualExpenses,
      txCategories: seed?.txCategories ?? initial.txCategories,
      txSplits: seed?.txSplits ?? initial.txSplits,
      hiddenTxIds: seed?.hiddenTxIds ?? initial.hiddenTxIds,
    };
  });
  const currentSlices = useRef(slices);
  const hasLocalWrites = useRef(false);
  useEffect(() => {
    currentSlices.current = slices;
  }, [slices]);

  const replaceSlice = useCallback(
    <K extends keyof TransactionSlices>(
      key: K,
      value: TransactionSlices[K],
    ) => {
      const next = { ...currentSlices.current, [key]: value };
      currentSlices.current = next;
      hasLocalWrites.current = true;
      setSlices(next);
    },
    [],
  );
  const [realTx, setRealTxState] = useState<Transaction[]>(
    () => seed?.realTx ?? readBankTxCache(),
  );
  const [customCategories, setCustomCategoriesState] = useState<
    { id: string; label: string }[]
  >(() => {
    if (seed?.customCategories) return seed.customCategories;
    const cached = getCachedFinykSqliteState();
    if (cached.refreshedAt !== null) {
      return cached.customCategories.map(({ id, label }) => ({
        id,
        label: label ?? "",
      }));
    }
    return [];
  });

  // Flush seed realTx through MMKV (Mono cache keys are still
  // MMKV-backed). Dual-write keys are no longer flushed here.
  useEffect(() => {
    if (!seed) return;
    if (seed.realTx) {
      const snapshot: TxCacheSnapshot = {
        txs: seed.realTx,
        timestamp: Date.now(),
      };
      safeWriteLS(KEY_TX_CACHE, snapshot);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Pick up writes from Mono cache keys (CloudSync pushing a fresh
  // bank snapshot). Dual-write keys removed — those slots are now
  // overlaid from the SQLite cache below.
  useEffect(() => {
    const mmkv = _getMMKVInstance();
    const sub = mmkv.addOnValueChangedListener((changedKey) => {
      switch (changedKey) {
        case KEY_TX_CACHE:
        case KEY_TX_CACHE_LAST_GOOD:
          setRealTxState(readBankTxCache());
          break;
        default:
          break;
      }
    });
    return () => sub.remove();
  }, []);

  // Stage 8 PR #057k-tombstone — overlay every persisted slice from
  // the local SQLite cache once it's warm. MMKV reads above stay as
  // a synchronous first-paint fallback; MMKV writes are gone.
  // Render-time update avoids `react-hooks/set-state-in-effect` (init 0021).
  const sqliteCacheTick = useFinykSqliteReadTick();
  const [prevTick, setPrevTick] = useState(sqliteCacheTick);
  if (sqliteCacheTick !== prevTick) {
    setPrevTick(sqliteCacheTick);
    const cache = getCachedFinykSqliteState();
    const next = readSqliteTxSlices();
    if (next) {
      setSlices(next);
      // Overlay `customCategories` from SQLite so settings changes
      // (written via `useFinykCustomCategories`) are immediately
      // visible to the Transactions screen without a remount.
      setCustomCategoriesState(
        cache.customCategories.map(({ id, label }) => ({
          id,
          label: label ?? "",
        })),
      );
    }
  }

  // Stage 4 PR #038 — overlay `realTx` from the Mono mirror cache. The
  // MMKV first-paint hydration above stays as a synchronous fallback;
  // this effect only fires after `useFinykMonoMirrorBoot` has refreshed
  // the cache.
  // Render-time update avoids `react-hooks/set-state-in-effect` (init 0021).
  const monoMirrorTick = useFinykMonoMirrorTick();
  const [prevMonoTick, setPrevMonoTick] = useState(monoMirrorTick);
  if (monoMirrorTick !== prevMonoTick) {
    setPrevMonoTick(monoMirrorTick);
    const cache = getCachedFinykMonoMirrorState();
    if (cache.refreshedAt !== null && cache.transactions.length > 0) {
      setRealTxState(cache.transactions);
    }
  }

  // Stage 4 PR #038 — best-effort write into the Mono mirror tables on
  // every `realTx` change (the slice updates whenever cloud-sync
  // propagates the web snapshot through `KEY_TX_CACHE`). LS write
  // remains the source-of-truth until the read overlay flag is on.
  const { data: meData } = useUser({
    retry: false,
    refetchOnWindowFocus: false,
  });
  const userId = meData?.user?.id ?? null;
  useEffect(() => {
    if (!userId || realTx.length === 0) return;
    let cancelled = false;
    void (async () => {
      try {
        const client = await getSqliteMigrationClient();
        await migrateFinyk(client);
        if (cancelled) return;
        await writeMonoTransactions(client, userId, realTx);
        if (cancelled) return;
        await refreshFinykMonoMirrorState(client, userId);
        if (!cancelled) notifyFinykMonoMirrorRefresh();
      } catch (err) {
        console.warn(
          "[finyk.monoMirror] write transactions failed",
          err instanceof Error ? err.message : err,
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [realTx, userId]);

  const writeManual = useCallback(
    (next: ManualExpenseRecord[]) => {
      const prev = currentSlices.current.manualExpenses;
      replaceSlice("manualExpenses", next);
      triggerFinykDualWrite(
        stateWithSlice("manualExpenses", blobsFromArray(prev)),
        stateWithSlice("manualExpenses", blobsFromArray(next)),
      );
    },
    [replaceSlice],
  );

  const addManualExpense = useCallback(
    (entry: ManualExpensePayload): ManualExpenseRecord => {
      const id = entry.id ?? genId();
      const record: ManualExpenseRecord = {
        id,
        date: entry.date,
        description: entry.description,
        amount: entry.amount,
        category: entry.category,
      };
      const current = currentSlices.current.manualExpenses;
      writeManual([record, ...current.filter((e) => e.id !== id)]);
      return record;
    },
    [writeManual],
  );

  const updateManualExpense = useCallback(
    (id: string, patch: ManualExpensePayload) => {
      const current = currentSlices.current.manualExpenses;
      if (!current.some((e) => e.id === id)) return;
      const next = current.map((e) =>
        e.id === id
          ? {
              id,
              date: patch.date,
              description: patch.description,
              amount: patch.amount,
              category: patch.category,
            }
          : e,
      );
      writeManual(next);
    },
    [writeManual],
  );

  const removeManualExpense = useCallback(
    (id: string) => {
      const current = currentSlices.current.manualExpenses;
      const next = current.filter((e) => e.id !== id);
      if (next.length !== current.length) writeManual(next);
    },
    [writeManual],
  );

  const hideTx = useCallback(
    (id: string) => {
      const current = currentSlices.current.hiddenTxIds;
      if (current.includes(id)) return;
      const next = [...current, id];
      replaceSlice("hiddenTxIds", next);
      triggerFinykDualWrite(
        stateWithSlice("hiddenTransactions", idsFromArray(current)),
        stateWithSlice("hiddenTransactions", idsFromArray(next)),
      );
    },
    [replaceSlice],
  );

  const unhideTx = useCallback(
    (id: string) => {
      const current = currentSlices.current.hiddenTxIds;
      if (!current.includes(id)) return;
      const next = current.filter((x) => x !== id);
      replaceSlice("hiddenTxIds", next);
      triggerFinykDualWrite(
        stateWithSlice("hiddenTransactions", idsFromArray(current)),
        stateWithSlice("hiddenTransactions", idsFromArray(next)),
      );
    },
    [replaceSlice],
  );

  const overrideCategory = useCallback(
    (txId: string, categoryId: string | null) => {
      const current = currentSlices.current.txCategories;
      const next = { ...current };
      if (categoryId == null || categoryId === "") {
        delete next[txId];
      } else {
        next[txId] = categoryId;
      }
      replaceSlice("txCategories", next);
      triggerFinykDualWrite(
        stateWithSlice("txCategories", txCatsFromMap(current)),
        stateWithSlice("txCategories", txCatsFromMap(next)),
      );
    },
    [replaceSlice],
  );

  const setSplitTx = useCallback(
    (txId: string, splits: TxSplitEntry[]) => {
      const current = currentSlices.current.txSplits;
      const next = { ...current };
      if (!splits || splits.length === 0) {
        delete next[txId];
      } else {
        next[txId] = splits;
      }
      replaceSlice("txSplits", next);
      triggerFinykDualWrite(
        stateWithSlice("txSplits", txSplitsFromMap(current)),
        stateWithSlice("txSplits", txSplitsFromMap(next)),
      );
    },
    [replaceSlice],
  );

  const refresh = useCallback(() => {
    // Warm SQLite rows arrive through the cache notification. Pull-to-refresh
    // must not restore retired MMKV values or discard optimistic changes.
    if (
      getCachedFinykSqliteState().refreshedAt === null &&
      !hasLocalWrites.current
    ) {
      const next = readLegacyTxSlices();
      currentSlices.current = next;
      setSlices(next);
    }
    setRealTxState(readBankTxCache());
  }, []);

  return {
    ...slices,
    realTx,
    accounts: seed?.accounts ?? [],
    // `customCategories` is overlaid from the SQLite cache via the
    // `sqliteCacheTick` effect above. `seed` injection still wins for
    // tests that pre-populate the store with explicit fixtures.
    customCategories: seed?.customCategories ?? customCategories,

    addManualExpense,
    updateManualExpense,
    removeManualExpense,
    hideTx,
    unhideTx,
    overrideCategory,
    setSplitTx,
    refresh,
  };
}
