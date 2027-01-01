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
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import {
  FINYK_BACKUP_STORAGE_KEYS,
  FINYK_STORAGE_KEYS,
} from "@sergeant/finyk-domain";
import type { MonoAccount, Transaction } from "@sergeant/finyk-domain/domain";
import { STORAGE_KEYS } from "@sergeant/shared";

import { _getMMKVInstance, safeReadLS, safeWriteLS } from "@/lib/storage";
import { triggerFinykDualWrite } from "./sqliteWriter";
import {
  blobsFromArray,
  idsFromArray,
  stateWithSlice,
  txCatsFromMap,
  txSplitsFromMap,
} from "./sqliteWriter/extract";

import type { ManualExpensePayload } from "../components/ManualExpenseSheet";

import {
  getCachedFinykSqliteOwner,
  getCachedFinykSqliteState,
} from "./sqliteReader";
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

/**
 * Read the cached bank-statement snapshot, falling back to the
 * `last_good` blob when the primary cache is empty (matches web parity).
 */
function readBankTxCache(): Transaction[] {
  const primary = safeReadLS<TxCacheSnapshot | null>(KEY_TX_CACHE, null);
  if (primary && Array.isArray(primary.txs) && primary.txs.length > 0) {
    return primary.txs;
  }
  const fallback = safeReadLS<TxCacheSnapshot | null>(
    KEY_TX_CACHE_LAST_GOOD,
    null,
  );
  if (fallback && Array.isArray(fallback.txs) && fallback.txs.length > 0) {
    return fallback.txs;
  }
  return [];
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
  /** Refresh bank transactions and any slices still on the legacy fallback. */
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

type TransactionEdits = Pick<
  UseFinykTransactionsStoreReturn,
  "manualExpenses" | "txCategories" | "txSplits" | "hiddenTxIds"
>;

function readLegacyEdits(): TransactionEdits {
  return {
    manualExpenses: read(KEY_MANUAL, []),
    txCategories: read(KEY_TX_CATS, {}),
    txSplits: read(KEY_TX_SPLITS, {}),
    hiddenTxIds: read(KEY_HIDDEN_TXS, []),
  };
}

function readOwnedCache(userId: string | null) {
  const cache = getCachedFinykSqliteState();
  return userId && getCachedFinykSqliteOwner() === userId && cache.refreshedAt
    ? cache
    : null;
}

function editsFromCache(cache: NonNullable<ReturnType<typeof readOwnedCache>>) {
  const txCategories: Record<string, string> = {};
  for (const [id, category] of Object.entries(cache.txCategories)) {
    if (typeof category === "string") txCategories[id] = category;
  }
  const txSplits: Record<string, TxSplitEntry[]> = {};
  for (const [id, splits] of Object.entries(cache.txSplits)) {
    if (Array.isArray(splits)) txSplits[id] = splits;
  }
  return {
    manualExpenses: cache.manualExpenses,
    hiddenTxIds: cache.hiddenTransactions,
    txCategories,
    txSplits,
  };
}

export function useFinykTransactionsStore(
  seed?: FinykTransactionsSeed,
): UseFinykTransactionsStoreReturn {
  const { data: meData } = useUser({
    retry: false,
    refetchOnWindowFocus: false,
  });
  const userId = meData?.user?.id ?? null;
  const [edits, setEdits] = useState<TransactionEdits>(() => {
    const cache = readOwnedCache(userId);
    const stored = cache ? editsFromCache(cache) : readLegacyEdits();
    return {
      manualExpenses: seed?.manualExpenses ?? stored.manualExpenses,
      txCategories: seed?.txCategories ?? stored.txCategories,
      txSplits: seed?.txSplits ?? stored.txSplits,
      hiddenTxIds: seed?.hiddenTxIds ?? stored.hiddenTxIds,
    };
  });
  const latestEdits = useRef(edits);
  useLayoutEffect(() => {
    latestEdits.current = edits;
  }, [edits]);

  const updateEdits = useCallback((next: TransactionEdits) => {
    latestEdits.current = next;
    setEdits(next);
  }, []);
  const [realTx, setRealTxState] = useState<Transaction[]>(
    () => seed?.realTx ?? readBankTxCache(),
  );
  const [customCategories, setCustomCategoriesState] = useState<
    { id: string; label: string }[]
  >(() => {
    if (seed?.customCategories) return seed.customCategories;
    const cached = readOwnedCache(userId);
    if (cached) {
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

  const sqliteCacheTick = useFinykSqliteReadTick();
  const [observedCache, setObservedCache] = useState({
    tick: sqliteCacheTick,
    userId,
  });
  if (
    sqliteCacheTick !== observedCache.tick ||
    userId !== observedCache.userId
  ) {
    setObservedCache({ tick: sqliteCacheTick, userId });
    const cache = readOwnedCache(userId);
    if (cache) {
      setEdits(editsFromCache(cache));
      setCustomCategoriesState(
        cache.customCategories.map(({ id, label }) => ({
          id,
          label: label ?? "",
        })),
      );
    } else if (userId !== observedCache.userId) {
      setEdits(readLegacyEdits());
      setCustomCategoriesState([]);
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
      const prev = latestEdits.current.manualExpenses;
      updateEdits({ ...latestEdits.current, manualExpenses: next });
      triggerFinykDualWrite(
        stateWithSlice("manualExpenses", blobsFromArray(prev)),
        stateWithSlice("manualExpenses", blobsFromArray(next)),
      );
    },
    [updateEdits],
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
      // Include earlier edits from the same turn before React commits.
      const current = latestEdits.current.manualExpenses;
      writeManual([record, ...current.filter((e) => e.id !== id)]);
      return record;
    },
    [writeManual],
  );

  const updateManualExpense = useCallback(
    (id: string, patch: ManualExpensePayload) => {
      const current = latestEdits.current.manualExpenses;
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
      const current = latestEdits.current.manualExpenses;
      writeManual(current.filter((e) => e.id !== id));
    },
    [writeManual],
  );

  const hideTx = useCallback(
    (id: string) => {
      const current = latestEdits.current.hiddenTxIds;
      if (current.includes(id)) return;
      const next = [...current, id];
      updateEdits({ ...latestEdits.current, hiddenTxIds: next });
      triggerFinykDualWrite(
        stateWithSlice("hiddenTransactions", idsFromArray(current)),
        stateWithSlice("hiddenTransactions", idsFromArray(next)),
      );
    },
    [updateEdits],
  );

  const unhideTx = useCallback(
    (id: string) => {
      const current = latestEdits.current.hiddenTxIds;
      if (!current.includes(id)) return;
      const next = current.filter((x) => x !== id);
      updateEdits({ ...latestEdits.current, hiddenTxIds: next });
      triggerFinykDualWrite(
        stateWithSlice("hiddenTransactions", idsFromArray(current)),
        stateWithSlice("hiddenTransactions", idsFromArray(next)),
      );
    },
    [updateEdits],
  );

  const overrideCategory = useCallback(
    (txId: string, categoryId: string | null) => {
      const current = latestEdits.current.txCategories;
      const next = { ...current };
      if (categoryId == null || categoryId === "") {
        delete next[txId];
      } else {
        next[txId] = categoryId;
      }
      updateEdits({ ...latestEdits.current, txCategories: next });
      triggerFinykDualWrite(
        stateWithSlice("txCategories", txCatsFromMap(current)),
        stateWithSlice("txCategories", txCatsFromMap(next)),
      );
    },
    [updateEdits],
  );

  const setSplitTx = useCallback(
    (txId: string, splits: TxSplitEntry[]) => {
      const current = latestEdits.current.txSplits;
      const next = { ...current };
      if (!splits || splits.length === 0) {
        delete next[txId];
      } else {
        next[txId] = splits;
      }
      updateEdits({ ...latestEdits.current, txSplits: next });
      triggerFinykDualWrite(
        stateWithSlice("txSplits", txSplitsFromMap(current)),
        stateWithSlice("txSplits", txSplitsFromMap(next)),
      );
    },
    [updateEdits],
  );

  const refresh = useCallback(() => {
    if (!readOwnedCache(userId)) updateEdits(readLegacyEdits());
    setRealTxState(readBankTxCache());
  }, [updateEdits, userId]);

  return {
    ...edits,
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
