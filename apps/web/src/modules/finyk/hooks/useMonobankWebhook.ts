import { useState, useMemo, useCallback, useEffect, useRef } from "react";
import { emitHubBus } from "@shared/lib/modules/hubBus";
import { getKyivDateParts } from "@shared/lib/time/kyivTime";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { logger } from "@shared/lib";
import {
  monoWebhookApi,
  type MonoSyncState,
  type MonoAccountDto,
  type MonoJarDto,
  type MonoTransactionDto,
} from "@shared/api";
import { finykKeys, hubKeys } from "@shared/lib/api/queryKeys";
import { authAwareRetry } from "@shared/lib/api/queryClient";
import { useSessionReady } from "../../../core/auth/useSessionReady";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import { webhookTxToNormalized } from "./monoTxNormalize";
import { CURRENCY } from "../constants";
import {
  trackEvent,
  ANALYTICS_EVENTS,
} from "../../../core/observability/analytics";
import { kyivMonthRangeIso } from "../lib/monthWindow";
import {
  refreshMirrorIfChanged,
  useFetchMonoTransactions,
} from "./useMonoMirrorTombstones";
import { apiQueryKeys } from "@sergeant/api-client/react";
import type { MeResponse } from "@sergeant/api-client";
import { getSqliteDb } from "../../../core/db/sqlite";
import { migrateFinyk } from "../lib/clientMigrate";
import { MonoNotConnectedError } from "../lib/monoBankErrors";
import {
  applyMonoServerConnectedAt,
  clearMonoFirstConnectedAt,
  recordMonoFirstConnectedAt,
} from "../lib/bankHistory";
import { failedCopy } from "@shared/i18n/failedCopy";
import {
  deleteMonoTransactionsOfAccounts,
  writeMonoTransactions,
  writeMonoAccounts,
  writeMonoAccountSnapshots,
} from "../lib/monoMirror";
import { getCachedFinykMonoMirrorState } from "../lib/monoMirrorReader";
import { useMonoHistoryEpoch } from "../lib/monoHistoryEpoch";
import {
  notifyFinykMonoMirrorRefresh,
  useFinykMonoMirrorTick,
} from "../lib/monoMirrorGate";
import { isForeignHistoryConflict } from "../lib/monoDisconnectFlow";
import { monoConnectErrorCopy } from "../lib/monoConnectErrorCopy";
import { useMonoHistoryStatus } from "./useMonoHistoryStatus";
import { useMonoForeignHistory } from "./useMonoForeignHistory";
import { useMonoRemoteHistoryPurge } from "./useMonoRemoteHistoryPurge";

const SYNC_STATE_STALE = 30_000;
const ACCOUNTS_STALE = 5 * 60_000;
const EMPTY_JARS: MonoJarDto[] = [];

/**
 * Webhook-backed Monobank hook (Track C).
 *
 * Uses server-side DB endpoints instead of client-side Monobank API polling.
 * Returns the same shape as `useMonobank()` for drop-in compatibility.
 */
export function useMonobankWebhook({
  enabled = true,
  writeMirror = true,
  loadJars = true,
}: { enabled?: boolean; writeMirror?: boolean; loadJars?: boolean } = {}) {
  const queryClient = useQueryClient();
  // PR #038 — read the authenticated user id straight from the React
  // Query cache instead of `useUser()` / `useAuth()`. The `me` cache is
  // hydrated by `AuthProvider` (web) / mobile app shell, so by the
  // time `useMonobankWebhook` renders inside FinykApp the entry is
  // there. Reading via `queryClient.getQueryData` keeps this hook
  // testable without forcing an `ApiClientProvider` / `AuthProvider`
  // wrapper into existing isolated unit tests.
  const meData =
    queryClient.getQueryData<MeResponse>(apiQueryKeys.me.current()) ?? null;
  const userId = meData?.user?.id ?? null;
  const mirrorTick = useFinykMonoMirrorTick();
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState("");
  const [authError, setAuthError] = useState("");
  // 409 `MONO_HISTORY_FROM_OTHER_CLIENT` при підключенні (вибір у діалозі).
  const foreignHistory = useMonoForeignHistory(setError);
  const {
    reset: resetForeignHistory,
    forgetToken: forgetForeignToken,
    register: registerForeignHistory,
  } = foreignHistory;

  // === Sync state ===
  // Сесія — обовʼязкова умова (FULL-20261119-PERF-1): `userId` тут може
  // бути локальною ідентичністю аноніма, а сервер без кукі віддає 401.
  const sessionReady = useSessionReady();
  const syncStateQuery = useQuery<MonoSyncState>({
    queryKey: finykKeys.monoSyncState,
    queryFn: ({ signal }) => monoWebhookApi.syncState({ signal }),
    enabled: enabled && sessionReady,
    staleTime: SYNC_STATE_STALE,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    retry: authAwareRetry(1),
  });

  const syncStateData = syncStateQuery.data ?? null;
  const isConnected =
    syncStateData != null && syncStateData.status !== "disconnected";

  // Момент підключення з сервера — джерело правди для вікна картки фактів
  // банку на хабі (`getMonoFirstConnectedAt`). Ефект живе тут, бо
  // `FinykBootCluster` монтує цей хук на кожному автентифікованому маршруті.
  // Поки стану немає, `undefined` нічого не міняє.
  const serverConnectedAt = syncStateData
    ? syncStateData.connectedAt
    : undefined;
  useEffect(() => {
    applyMonoServerConnectedAt(serverConnectedAt);
  }, [serverConnectedAt]);

  // «Банк відключено · дані станом на …»: дзеркало лишилось (варіант «лишити
  // історію»), UI мусить це чесно показувати там, де показує стан банку.
  const historyStatus = useMonoHistoryStatus(syncStateData);

  // Історію видалили з ІНШОГО пристрою: чистимо й тут (лише boot-екземпляр).
  useMonoRemoteHistoryPurge({
    active: enabled && writeMirror,
    userId,
    syncState: syncStateData,
    hasLocalHistory: historyStatus.hasLocalHistory,
  });

  // === Accounts ===
  const accountsQuery = useQuery<MonoAccountDto[]>({
    queryKey: finykKeys.monoWebhookAccounts,
    queryFn: ({ signal }) => monoWebhookApi.accounts({ signal }),
    enabled: enabled && isConnected,
    staleTime: ACCOUNTS_STALE,
    refetchOnWindowFocus: false,
    retry: authAwareRetry(1),
  });

  // === Jars ("банки") ===
  // Separate query from `accounts` (own endpoint/table, migration 088) —
  // goal-progress auto-sync (docs/work/specs/goal-progress-auto.md)
  // reads a linked jar's balance to compute a goal's saved amount.
  const jarsQuery = useQuery<MonoJarDto[]>({
    queryKey: finykKeys.monoWebhookJars,
    queryFn: ({ signal }) => monoWebhookApi.jars({ signal }),
    enabled: enabled && isConnected && loadJars,
    staleTime: ACCOUNTS_STALE,
    refetchOnWindowFocus: false,
    retry: authAwareRetry(1),
  });
  // Shape-guard — той самий інваріант, що й для `accounts` нижче: `?? []`
  // рятує лише від `null`/`undefined`, а truthy не-масив (`{ ok: true }` від
  // dev-проксі, застарілого SW-кешу чи тестового моку) доїжджав до
  // `(jars ?? []).map` в `useAssetsState` і валив увесь рендер сторінки
  // «Активи» у `SectionErrorBoundary` з `TypeError: ... .map is not a
  // function`. Ловилось як фейл `tests/mobile/deep-route-viewport.spec.ts`
  // на FINYK_ASSETS (браузерний аудит 2026-08-05).
  const jarsData = jarsQuery.data;
  const jars = useMemo<MonoJarDto[]>(
    () => (Array.isArray(jarsData) ? jarsData : EMPTY_JARS),
    [jarsData],
  );

  const webhookAccounts = accountsQuery.data;
  const allAccounts = useMemo(
    () =>
      // Shape-guard: `webhookAccounts` is typed `MonoAccountDto[]` (the
      // contracted `/api/mono/accounts` response) but nothing here actually
      // enforces that at runtime — `?? []` only rescues `null`/`undefined`.
      // A misbehaving intermediary (dev proxy, stale SW cache, test mock)
      // that hands back a truthy non-array (e.g. `{ ok: true }`) used to
      // reach `.filter` directly and crash this whole render with
      // `TypeError: ... .filter is not a function`, tripping the
      // `SectionErrorBoundary` around the Assets page. Same defensive
      // pattern as `usePrivatbank.ts`'s `Array.isArray(data) ? data : []`.
      (Array.isArray(webhookAccounts) ? webhookAccounts : []).map((a) => ({
        id: a.monoAccountId,
        lastSeenAt: a.lastSeenAt,
        sendId: a.sendId ?? undefined,
        currencyCode: a.currencyCode,
        cashbackType: a.cashbackType ?? undefined,
        balance: a.balance ?? undefined,
        creditLimit: a.creditLimit ?? undefined,
        maskedPan: a.maskedPan,
        type: a.type ?? undefined,
        iban: a.iban ?? undefined,
        fxRate: a.fxRate ?? undefined,
      })),
    [webhookAccounts],
  );
  // AI-CONTEXT: `accounts` лишається гривневим, бо від нього залежать
  // дзеркало, фільтри, аналітика й підписи операцій. Валютні рахунки йдуть
  // окремим списком лише туди, де рахується капітал (Активи, Огляд): там
  // вони входять у суму за курсом НБУ (рішення власника 2026-12-16).
  const accounts = useMemo(
    () => allAccounts.filter((a) => a.currencyCode === CURRENCY.UAH),
    [allAccounts],
  );
  const foreignAccounts = useMemo(
    () => allAccounts.filter((a) => a.currencyCode !== CURRENCY.UAH),
    [allAccounts],
  );
  // Jars are included: their operations land in mono_transaction under the
  // jar id, so a USD/EUR jar's top-up would otherwise stay in the mirror as
  // hryvnia income.
  const foreignAccountIdsKey = [
    ...foreignAccounts.map((a) => a.id),
    ...jars
      .filter((j) => j.currencyCode !== CURRENCY.UAH)
      .map((j) => j.monoJarId),
  ].join(",");

  // ClientInfo-like object for UI compatibility
  const clientInfo = useMemo(() => {
    if (!isConnected || accounts.length === 0) return null;
    return {
      accounts,
      name: undefined as string | undefined,
    };
  }, [isConnected, accounts]);

  // === Current-month transactions ===
  // Real Kyiv month bounds (not a hardcoded +03:00 offset), so month
  // boundaries are correct year-round for users outside EET (§1.8).
  const { year: kyivYear, month: kyivMonth } = getKyivDateParts();
  const { from: fromDate, to: toDate } = kyivMonthRangeIso(kyivYear, kyivMonth);
  const txQueryKey = `${fromDate}|${toDate}`;

  // Надгробки сервера (скасований холд) прибирають операцію з дзеркала.
  const fetchPage = useFetchMonoTransactions(userId);

  const txQuery = useQuery<MonoTransactionDto[]>({
    queryKey: finykKeys.monoWebhookTransactions(txQueryKey),
    queryFn: async ({ signal }) =>
      (await fetchPage({ from: fromDate, to: toDate }, { signal }))
        .transactions,
    enabled: enabled && isConnected,
    // A restored query can predate new bank operations even inside 60s.
    // It must revalidate when sync-state enables it, as well as on focus.
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    retry: authAwareRetry(2),
  });

  const transactions: Transaction[] = useMemo(() => {
    if (!txQuery.data) return [];
    return txQuery.data
      .map(webhookTxToNormalized)
      .sort((a, b) => (b.time ?? 0) - (a.time ?? 0));
  }, [txQuery.data]);

  const loadingTx = txQuery.isLoading && isConnected;

  // Invalidate Hub finyk preview and notify same-tab consumers when
  // new transactions arrive. All production readers now use the SQLite
  // mirror (Dual-write teardown Phase 3) — no LS shim needed.
  useEffect(() => {
    if (transactions.length === 0) return;
    queryClient.invalidateQueries({ queryKey: hubKeys.preview("finyk") });
    emitHubBus("storageUpdated", undefined);
  }, [transactions, queryClient]);

  // FinykBootCluster owns these writes on every authenticated route.
  // The Finyk screen observes the same queries with writeMirror=false.
  // Failed refreshes preserve the last local data for offline use.
  useEffect(() => {
    if (!enabled || !writeMirror || !userId || transactions.length === 0)
      return;
    let cancelled = false;
    void (async () => {
      try {
        const handle = await getSqliteDb();
        const client = handle.migrationClient();
        await migrateFinyk(client);
        if (cancelled) return;
        await writeMonoTransactions(client, userId, transactions);
        if (cancelled) return;
        const refreshed = await refreshMirrorIfChanged(client, userId, {
          transactions,
        });
        if (!cancelled && refreshed) notifyFinykMonoMirrorRefresh();
      } catch (err) {
        logger.warn(
          "[finyk.monoMirror] write transactions failed",
          err instanceof Error ? err.message : err,
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [transactions, userId, enabled, writeMirror]);

  useEffect(() => {
    if (!enabled || !writeMirror || !userId || accounts.length === 0) return;
    let cancelled = false;
    // eslint-disable-next-line no-restricted-syntax -- UTC wall-clock account-snapshot instant, not a Kyiv day boundary
    const snapshotAt = new Date().toISOString();
    void (async () => {
      try {
        const handle = await getSqliteDb();
        const client = handle.migrationClient();
        await migrateFinyk(client);
        if (cancelled) return;
        await writeMonoAccounts(client, userId, accounts);
        if (cancelled) return;
        await writeMonoAccountSnapshots(client, userId, accounts, snapshotAt);
        if (cancelled) return;
        const refreshed = await refreshMirrorIfChanged(client, userId, {
          accounts: accounts.map((a) => ({ ...a })),
        });
        if (!cancelled && refreshed) notifyFinykMonoMirrorRefresh();
      } catch (err) {
        logger.warn(
          "[finyk.monoMirror] write accounts failed",
          err instanceof Error ? err.message : err,
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [accounts, userId, enabled, writeMirror]);

  // Not gated on writeMirror: the boot instance does not load jars, so the
  // Finyk screen instance has to purge them. The delete is idempotent.
  useEffect(() => {
    if (!enabled || !userId || !foreignAccountIdsKey) return;
    let cancelled = false;
    void (async () => {
      try {
        const handle = await getSqliteDb();
        const client = handle.migrationClient();
        await migrateFinyk(client);
        if (cancelled) return;
        const foreignIds = foreignAccountIdsKey.split(",");
        await deleteMonoTransactionsOfAccounts(client, userId, foreignIds);
        if (cancelled) return;
        const refreshed = await refreshMirrorIfChanged(client, userId, {
          deletedAccountIds: foreignIds,
        });
        if (!cancelled && refreshed) notifyFinykMonoMirrorRefresh();
      } catch (err) {
        logger.warn(
          "[finyk.monoMirror] purge foreign-currency transactions failed",
          err instanceof Error ? err.message : err,
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [foreignAccountIdsKey, userId, enabled]);

  // Read overlay — when the network slice is empty (cold start, fetch
  // pending) and the flag is on, return the mirrored transactions so
  // the UI can paint cached data immediately. Live data wins as soon
  // as the first successful fetch lands.
  const overlayTransactions: Transaction[] = useMemo(() => {
    if (transactions.length > 0) return transactions;
    // `mirrorTick` is intentionally listed even though `useMemo`
    // doesn't reference it directly — bumping the tick is the signal
    // that `getCachedFinykMonoMirrorState()` returns a different
    // value than on the previous render. Without it the memo would
    // never re-evaluate after the first cold-start refresh.
    void mirrorTick;
    const cached = getCachedFinykMonoMirrorState();
    return cached.transactions.length > 0 ? cached.transactions : transactions;
  }, [transactions, mirrorTick]);

  // Narrow the memo inputs to the exact scalar fields it reads. Depending on
  // the optional-chained properties directly (rather than the whole
  // `syncStateData` object) keeps the inferred dependency identical to the
  // declared one, so the manual memoization survives React Compiler.
  const lastEventAt = syncStateData?.lastEventAt;
  const txDataUpdatedAt = txQuery.dataUpdatedAt;
  const lastUpdated: Date | null = useMemo(() => {
    if (lastEventAt) {
      return new Date(lastEventAt);
    }
    if (txDataUpdatedAt) return new Date(txDataUpdatedAt);
    return null;
  }, [lastEventAt, txDataUpdatedAt]);

  // === Sync state (UI-compatible shape) ===
  const syncState = useMemo(() => {
    if (!syncStateData) {
      return {
        status: "idle" as const,
        source: "none" as const,
        lastSuccess: null,
        lastError: "",
        accountsTotal: 0,
        accountsOk: 0,
      };
    }

    const statusMap: Record<
      string,
      "idle" | "loading" | "success" | "partial" | "error"
    > = {
      active: "success",
      pending: "loading",
      invalid: "error",
      disconnected: "idle",
    };

    return {
      status: statusMap[syncStateData.status] ?? "idle",
      source: (transactions.length > 0 ? "network" : "none") as
        "none" | "network" | "cache",
      lastSuccess: lastUpdated,
      lastError:
        syncStateData.status === "invalid"
          ? "Підключення Monobank недійсне. Підключи банк ще раз."
          : "",
      accountsTotal: syncStateData.accountsCount,
      accountsOk:
        syncStateData.status === "active" ? syncStateData.accountsCount : 0,
    };
  }, [syncStateData, transactions.length, lastUpdated]);

  // === Historical months ===
  const [historyTx, setHistoryTx] = useState<Transaction[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  // Backfill the SQLite mirror with a historical slice, same as the
  // current-month effect above. Without it every other reader of the
  // mirror (Hub Reports' "previous period" card, weekly digest, coach
  // insights, the analytics trend) stays blind to every month except
  // whichever one happened to be "current" when the current-month effect
  // last ran (founder report: Звіти showed "Минулий: 10 ₴" for липень
  // while Операції correctly listed thousands in spend).
  const backfillMirror = useCallback(
    async (normalized: Transaction[]) => {
      if (!userId || normalized.length === 0) return;
      try {
        const handle = await getSqliteDb();
        const client = handle.migrationClient();
        await migrateFinyk(client);
        await writeMonoTransactions(client, userId, normalized);
        const refreshed = await refreshMirrorIfChanged(client, userId, {
          transactions: normalized,
        });
        if (refreshed) notifyFinykMonoMirrorRefresh();
      } catch (err) {
        logger.warn(
          "[finyk.monoMirror] write historical transactions failed",
          err instanceof Error ? err.message : err,
        );
      }
    },
    [userId],
  );

  // Діапазони, список яких обрізано на ліміті сторінок: історія за ними
  // неповна, і показувати її як повну не можна.
  const truncatedRangesRef = useRef(new Set<string>());
  const [historyTruncated, setHistoryTruncated] = useState(false);

  const fetchRangeRaw = useCallback(
    async (from: string, to: string): Promise<Transaction[]> => {
      const rangeKey = `${from}|${to}`;
      const data = await queryClient.fetchQuery({
        queryKey: finykKeys.monoWebhookTransactions(rangeKey),
        queryFn: async ({ signal }) => {
          const { transactions: rows, truncated } = await fetchPage(
            { from, to },
            { signal },
          );
          if (truncated) {
            logger.warn("[finyk.monoHistory] range truncated at page limit", {
              loaded: rows.length,
            });
            truncatedRangesRef.current.add(rangeKey);
          } else {
            truncatedRangesRef.current.delete(rangeKey);
          }
          setHistoryTruncated(truncatedRangesRef.current.size > 0);
          return rows;
        },
        // A restored query can predate new bank operations even inside 60s.
        // It must revalidate when sync-state enables it, as well as on focus.
        staleTime: 0,
        retry: authAwareRetry(2),
      });
      return (data ?? [])
        .map(webhookTxToNormalized)
        .sort((a, b) => (b.time ?? 0) - (a.time ?? 0));
    },
    [queryClient, fetchPage],
  );

  /**
   * Довільний діапазон у дзеркало, без зміни `historyTx`: той стан
   * належить місяцю, відкритому в Операціях, а тренд Аналітики тягне
   * одразу 11 минулих місяців одним запитом.
   */
  const fetchRange = useCallback(
    async (from: string, to: string): Promise<Transaction[]> => {
      if (!isConnected) throw new MonoNotConnectedError();
      const normalized = await fetchRangeRaw(from, to);
      await backfillMirror(normalized);
      return normalized;
    },
    [isConnected, fetchRangeRaw, backfillMirror],
  );

  // AI-DANGER: `historyTx` належить ЛИШЕ останньому запиту `fetchMonth`.
  // Дрил-даун стартує два запити поспіль (місяць + порівняння), і пізня
  // відповідь давнього місяця інакше перетирала б `historyTx` вибраного:
  // фільтр Операцій за місяцем тоді відсікав усе.
  const latestMonthRequestRef = useRef(0);
  // Останній місяць, відкритий в Операціях (для перечитування після бекфілу).
  const lastMonthArgsRef = useRef<{ year: number; month: number } | null>(null);

  const fetchMonth = useCallback(
    async (year: number, month: number): Promise<Transaction[]> => {
      // Surface "not connected" as a rejected promise so callers can
      // distinguish a missing-data state from a genuinely empty month.
      // Resolving to `[]` here would let consumers cache an empty array
      // for a month that simply hasn't been fetched yet.
      if (!isConnected) throw new MonoNotConnectedError();
      const requestId = ++latestMonthRequestRef.current;
      lastMonthArgsRef.current = { year, month };
      setLoadingHistory(true);
      try {
        // Kyiv-anchored month boundaries (consistent with the current-month
        // logic above) so historical drill-down isn't off-by-hours for users
        // outside EET. `month` is 0-based; shift to 1-based for `kyivMonthRangeIso`.
        const { from, to } = kyivMonthRangeIso(year, month + 1);
        const normalized = await fetchRangeRaw(from, to);
        // Застарілу відповідь у дзеркало пишемо, але стан списку не чіпаємо.
        if (requestId === latestMonthRequestRef.current) {
          setHistoryTx(normalized);
        }
        await backfillMirror(normalized);
        return normalized;
      } finally {
        if (requestId === latestMonthRequestRef.current) {
          setLoadingHistory(false);
        }
      }
    },
    [isConnected, fetchRangeRaw, backfillMirror],
  );

  // Бекфіл історії завершився: `historyTx` місяця, відкритого в Операціях,
  // читається `fetchQuery` без підписників і сам не оновиться.
  const historyEpoch = useMonoHistoryEpoch();
  const seenEpochRef = useRef(historyEpoch);
  useEffect(() => {
    if (seenEpochRef.current === historyEpoch) return;
    seenEpochRef.current = historyEpoch;
    const last = lastMonthArgsRef.current;
    if (!last) return;
    fetchMonth(last.year, last.month).catch(() => {});
  }, [historyEpoch, fetchMonth]);

  // === Connect ===
  const connect = useCallback(
    async (token: string, _forceRefresh?: boolean, _remember?: boolean) => {
      const clean = (token ?? "").trim();
      if (!clean) {
        setError("Введи токен");
        return;
      }
      setConnecting(true);
      setError("");
      setAuthError("");
      resetForeignHistory();

      trackEvent(ANALYTICS_EVENTS.BANK_CONNECT_STARTED, {
        bank: "monobank",
        mode: "webhook",
      });

      try {
        const result = await monoWebhookApi.connect(clean, {
          signal: AbortSignal.timeout(30_000),
        });

        await queryClient.invalidateQueries({
          queryKey: finykKeys.monoSyncState,
        });
        await queryClient.invalidateQueries({
          queryKey: finykKeys.monoWebhookAccounts,
        });
        await queryClient.invalidateQueries({
          queryKey: finykKeys.monoWebhookJars,
        });
        queryClient.invalidateQueries({
          queryKey: hubKeys.preview("finyk"),
        });

        recordMonoFirstConnectedAt();

        trackEvent(ANALYTICS_EVENTS.BANK_CONNECT_SUCCESS, {
          bank: "monobank",
          mode: "webhook",
          accountsCount: result.accountsCount,
        });
        forgetForeignToken();
      } catch (e) {
        if (isForeignHistoryConflict(e)) {
          registerForeignHistory(clean);
          return;
        }
        // Копія помилок: `lib/monoConnectErrorCopy.ts`.
        const copy = monoConnectErrorCopy(e);
        if (copy.target === "authError") setAuthError(copy.message);
        else setError(copy.message);
      } finally {
        setConnecting(false);
      }
    },
    [
      queryClient,
      resetForeignHistory,
      forgetForeignToken,
      registerForeignHistory,
    ],
  );

  const { resolve: resolveForeign, dismiss: dismissForeignHistory } =
    foreignHistory;
  const resolveForeignHistory = useCallback(
    () => resolveForeign(connect),
    [resolveForeign, connect],
  );

  // === Refresh ===
  const refresh = useCallback(async () => {
    setError("");
    await queryClient.invalidateQueries({ queryKey: finykKeys.mono });
    await queryClient.invalidateQueries({
      queryKey: finykKeys.monoSyncState,
    });
  }, [queryClient]);

  // === Backfill ===
  const backfill = useCallback(async () => {
    try {
      await monoWebhookApi.backfill();
      // Refresh sync-state and progress simultaneously: the latter goes
      // from `idle`/`completed` to `running` server-side as soon as the
      // POST returns, so kicking the cache here lets the progress pill
      // animate in within the next render rather than after the next 30 s
      // sync-state refetch.
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: finykKeys.monoSyncState,
        }),
        queryClient.invalidateQueries({
          queryKey: finykKeys.monoBackfillProgress,
        }),
      ]);
    } catch {
      setError(failedCopy("довантажити історію операцій"));
    }
  }, [queryClient]);

  // === Disconnect ===
  const disconnect = useCallback(async () => {
    try {
      await monoWebhookApi.disconnect();
    } catch {
      // best-effort
    }
    clearMonoFirstConnectedAt();
    queryClient.removeQueries({ queryKey: finykKeys.mono });
    queryClient.removeQueries({ queryKey: finykKeys.monoSyncState });
    queryClient.removeQueries({ queryKey: finykKeys.monoWebhookAccounts });
    queryClient.removeQueries({ queryKey: finykKeys.monoWebhookJars });
    queryClient.invalidateQueries({ queryKey: hubKeys.preview("finyk") });
    setError("");
    setAuthError("");
  }, [queryClient]);

  const clearTxCache = useCallback(async () => {
    setError("");
    try {
      // Reset every date bucket and refetch active observers. Removing only
      // the default "all" bucket misses real queries; removing active queries
      // would also leave mounted readers without a replacement request.
      // The SQLite mirror and user-authored records remain available offline.
      await queryClient.resetQueries(
        { queryKey: finykKeys.monoWebhookTransactionsPrefix },
        { throwOnError: true },
      );
      await queryClient.invalidateQueries({
        queryKey: hubKeys.preview("finyk"),
      });
    } catch {
      setError(failedCopy("перезавантажити операції Monobank"));
    }
  }, [queryClient]);

  // Стабільна ідентичність результату: споживачі (`useUnifiedFinanceData`)
  // залежать від нього в мемо, тож новий літерал на кожен рендер ламав усі
  // мемо нижче.
  return useMemo(
    () => ({
      // Same shape as legacy useMonobank
      token: "",
      clientInfo,
      accounts,
      foreignAccounts,
      jars,
      transactions: overlayTransactions,
      realTx: overlayTransactions,
      connecting,
      loadingTx,
      error,
      lastUpdated,
      syncState,
      authError,
      setAuthError,
      connect,
      refresh,
      fetchMonth,
      fetchRange,
      historyTx,
      loadingHistory,
      historyTruncated,
      clearTxCache,
      disconnect,
      // Webhook-specific
      webhookSyncState: syncStateData,
      backfill,
      // Банк відключено, історія лишилась: показати «Банк відключено · дані
      // станом на {historyAsOf}» там, де зараз показується стан підключення.
      bankDisconnectedWithHistory: historyStatus.bankDisconnectedWithHistory,
      historyAsOf: historyStatus.historyAsOf,
      // Підключення зупинив 409: екран підключення показує вибір.
      foreignHistoryConflict: foreignHistory.conflict,
      resolvingForeignHistory: foreignHistory.resolving,
      resolveForeignHistory,
      dismissForeignHistory,
    }),
    [
      clientInfo,
      accounts,
      foreignAccounts,
      jars,
      overlayTransactions,
      connecting,
      loadingTx,
      error,
      lastUpdated,
      syncState,
      authError,
      connect,
      refresh,
      fetchMonth,
      fetchRange,
      historyTx,
      loadingHistory,
      historyTruncated,
      clearTxCache,
      disconnect,
      syncStateData,
      backfill,
      historyStatus.bankDisconnectedWithHistory,
      historyStatus.historyAsOf,
      foreignHistory.conflict,
      foreignHistory.resolving,
      resolveForeignHistory,
      dismissForeignHistory,
    ],
  );
}
