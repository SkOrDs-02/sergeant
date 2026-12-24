/**
 * Востаннє перевірено: 2026-07-16
 * Статус: Активний
 */
import {
  KYIV_TIME_ZONE,
  formatDateTimeShort,
} from "@shared/lib/time/formatDate";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isApiError, monoWebhookApi, type MonoSyncState } from "@shared/api";
import { Notice } from "@shared/components/ui/Notice";
import { Button } from "@shared/components/ui/Button";
import { ContentGroup, ContentRow } from "@shared/components/ui/ContentGroup";
import { finykKeys, hubKeys } from "@shared/lib/api/queryKeys";
import { isRetriableError } from "@shared/lib/api/queryClient";
import { cn } from "@shared/lib/ui/cn";
import { BackfillProgressPill } from "@finyk/components/BackfillProgressPill";
import { useMonoBackfillProgress } from "@finyk/hooks/useMonoBackfillProgress";
import { ConfirmDialog } from "@shared/components/ui/ConfirmDialog";
import { formatDateFull } from "@shared/lib/time/formatDate";
import { messages } from "@shared/i18n/uk";
import { useMonoDisconnectFlow } from "@finyk/hooks/useMonoDisconnectFlow";
import { useMonoHistoryStatus } from "@finyk/hooks/useMonoHistoryStatus";
import {
  deleteMonoBankHistory,
  isForeignHistoryConflict,
  monoFlowErrorMessage,
} from "@finyk/lib/monoDisconnectFlow";
import { MonoDisconnectDialog } from "./MonoDisconnectDialog";
import { SettingsDisclosure } from "./SettingsRows";
import { MonoTokenInlineForm } from "./MonoTokenInlineForm";
import { failedCopy } from "@shared/i18n/failedCopy";
import { useSessionReady } from "../auth/useSessionReady";

type ConfirmKind = "cache" | null;

interface FinykWebhookServiceSectionProps {
  inView: boolean;
}

const COPY = {
  clearCacheTitle: "Перезавантажити операції?",
  clearCacheBody:
    "Списки операцій завантажаться із сервера заново. Історія, ручні записи й категорії залишаться.",
  clear: "Перезавантажити",
  accounts: "рахунків",
  tokenHelp:
    "Токен зберігається на сервері, не в браузері. Mono → Налаштування → Інші → API.",
  connect: "Підключити Monobank",
  integrationTitle: "Monobank",
  rowConnect: "Підключити",
  rowActive: "Підключено",
  rowPending: "Очікує",
  rowFailed: "Не працює",
  rowReconnect: "Потрібен новий токен",
  rowCheckFailed: "Не перевірено",
  serviceRefreshTitle: "Оновлення операцій",
  serviceCacheTitle: "Відновлення списку операцій",
  serviceRefreshHelp:
    "Операції приходять самі. Щоб перевірити зараз, натисни «Оновити дані».",
  serviceCacheHelp:
    "Якщо список застарів, завантаж його заново. Історія збережеться.",
  refreshing: "Оновлення…",
  refresh: "Оновити дані",
  clearTransactions: "Перезавантажити операції",
  reloading: "Перезавантажую…",
  // L-15: `GET /api/mono/sync-state` може впасти через мережу/5xx —
  // окремо від чесного "ще не підключено". Раніше обидва стани малювали
  // однакову форму вводу токена, тож юзер із живим підключенням бачив
  // прохання "підключити Monobank" через тимчасовий збій перевірки.
  checkFailed:
    "Не вдалося перевірити підключення Monobank. Перевір мережу і спробуй ще раз.",
  retryCheck: "Спробувати ще раз",
  // F7 (review): сусідня кнопка «Оновити дані» показує busy-стан
  // (`disabled` + «Оновлення…») під час запиту — ретрай тут мав ту саму
  // прогалину: без цього тап на повільній мережі виглядав мертвим.
  checking: "Перевіряю…",
  // Перевірка живості токена (міграція 120). Формулювання навмисно не
  // звинувачує людину й не каже «помилка»: найчастіша причина — вона сама
  // відкликала токен у Monobank, і це нормальна дія, а не поломка.
  reconnectTitle: "Monobank втратив звʼязок",
  reconnectBody:
    "Monobank більше не приймає токен (найчастіше його відкликали в застосунку банку). Встав новий: Mono → Налаштування → Інші → API.",
  reconnect: "Підключити новий токен",
} as const;

/**
 * AI-CONTEXT: підключення Monobank і backfill — БЕЗКОШТОВНІ, і Pro-гейта тут
 * бути не має. Канон: `docs/product/model/product-overview.md`, рядок 7 —
 * «Ядро безкоштовне + банк-sync Free назавжди; AI — пейвол». До 2026-09-02
 * пейволл стояв саме тут, і лише тут: другий вхід у те саме
 * `POST /api/mono/connect` (Фінік → `NoBankBanner` → `FinykLoginScreen`)
 * гейта не мав ніколи, тож Free-юзер підключав банк повз пейволл з одного
 * екрана і бачив пропозицію купити Pro з іншого. Не помічали, бо тест мокає
 * `usePlan: () => ({ isPro: true })` — гілка пейволу не виконувалась жодного
 * разу. Знято за рішенням власника; `requirePlan` на сервер для цього
 * маршруту НЕ додаємо — платити тут нема за що.
 */
export function FinykWebhookServiceSection({
  inView,
}: FinykWebhookServiceSectionProps) {
  const queryClient = useQueryClient();
  const sessionReady = useSessionReady();
  const [confirmKind, setConfirmKind] = useState<ConfirmKind>(null);
  const [webhookTokenInput, setWebhookTokenInput] = useState("");
  const [webhookConnecting, setWebhookConnecting] = useState(false);
  const [webhookError, setWebhookError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [reloading, setReloading] = useState(false);
  // 409 `MONO_HISTORY_FROM_OTHER_CLIENT` при підключенні: токен лишається в
  // полі, тож повторний connect після видалення старої історії йде без вводу.
  const [historyConflict, setHistoryConflict] = useState(false);
  const [resolvingConflict, setResolvingConflict] = useState(false);
  const disconnectFlow = useMonoDisconnectFlow();
  const monoCopy = messages.finyk.monoDisconnect;

  const syncStateQuery = useQuery<MonoSyncState>({
    queryKey: finykKeys.monoSyncState,
    queryFn: ({ signal }) => monoWebhookApi.syncState({ signal }),
    // Без сесії — 401 (FULL-20261119-PERF-1).
    enabled: inView && sessionReady,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });
  const webhookSyncState = syncStateQuery.data ?? null;
  // `invalid` — це підключення, яке БУЛО живим і перестало: сервер сходив
  // у Monobank і дістав явну відмову в авторизації (перевірка живості
  // токена, міграція 120). Раніше такий статус потрапляв у
  // `webhookConnected` разом з `active`/`pending` і малював той самий блок
  // «підключено», тільки з червоною крапкою — тобто повідомляв про
  // проблему й водночас не давав жодного способу її полагодити, крім
  // «Відʼєднати» наосліп. Тепер це окрема гілка з формою нового токена.
  const webhookNeedsReconnect = webhookSyncState?.status === "invalid";
  const webhookConnected =
    webhookSyncState != null &&
    webhookSyncState.status !== "disconnected" &&
    !webhookNeedsReconnect;
  // L-15: query-помилка (мережа/5xx/timeout) — це НЕ те саме, що чесний
  // "disconnected" статус із валідної відповіді сервера. Без цього
  // розрізнення `webhookConnected === false` і в обох випадках рендерився
  // той самий "підключи Monobank" екран.
  //
  // F2 (review): `isError` саме по собі не розрізняє тимчасовий збій
  // (мережа/5xx — власне випадок L-15) від ПОСТІЙНОЇ HTTP-помилки (напр.
  // 404, коли `MONO_WEBHOOK_ENABLED=false` на сервері, або 401/403).
  // Для таких кодів "спробувати ще раз" ніколи не допоможе — і без цього
  // звуження `webhookCheckFailed` намертво ховав форму підключення позаду
  // банера, що бреше про мережу. `isRetriableError` (той самий гейт, що
  // й `queryClient`-ретраї) відсіює саме нересурсні/постійні помилки —
  // для них рендер провалюється до звичайної форми токена.
  const webhookCheckFailed =
    syncStateQuery.isError &&
    !webhookConnected &&
    isRetriableError(syncStateQuery.error);
  const { progress: backfillProgress } = useMonoBackfillProgress({
    enabled: inView && webhookConnected,
  });

  const historyStatus = useMonoHistoryStatus(webhookSyncState);
  const hasStoredServerHistory =
    webhookSyncState?.status === "disconnected" &&
    webhookSyncState.hasStoredHistory === true;
  const historyLine = historyStatus.historyAsOf
    ? monoCopy.disconnectedWithHistory.replace(
        "{date}",
        formatDateFull(historyStatus.historyAsOf, {
          timeZone: KYIV_TIME_ZONE,
        }),
      )
    : monoCopy.disconnectedWithHistoryNoDate;

  const connectWebhook = async () => {
    const clean = webhookTokenInput.trim();
    if (!clean) {
      setWebhookError("Введи токен");
      return;
    }
    setWebhookConnecting(true);
    setWebhookError("");
    setHistoryConflict(false);
    try {
      await monoWebhookApi.connect(clean, {
        signal: AbortSignal.timeout(30_000),
      });
      setWebhookTokenInput("");
      await queryClient.invalidateQueries({
        queryKey: finykKeys.monoSyncState,
      });
      queryClient.invalidateQueries({
        queryKey: finykKeys.monoWebhookAccounts,
      });
      queryClient.invalidateQueries({ queryKey: hubKeys.preview("finyk") });
    } catch (error) {
      if (isForeignHistoryConflict(error)) {
        setHistoryConflict(true);
      } else if (isApiError(error) && error.kind === "http" && error.isAuth) {
        setWebhookError(
          error.serverMessage ||
            "Токен Monobank недійсний або прострочений. Встав новий.",
        );
      } else if (isApiError(error) && error.kind === "aborted") {
        setWebhookError("Monobank API не відповідає. Спробуй пізніше.");
      } else {
        setWebhookError(failedCopy("підключити Monobank"));
      }
    } finally {
      setWebhookConnecting(false);
    }
  };

  const resolveHistoryConflict = async () => {
    if (resolvingConflict) return;
    setResolvingConflict(true);
    setWebhookError("");
    try {
      await deleteMonoBankHistory(queryClient);
    } catch (error) {
      setWebhookError(
        monoFlowErrorMessage(error, { fallback: monoCopy.conflict.failed }),
      );
      setResolvingConflict(false);
      return;
    }
    setHistoryConflict(false);
    setResolvingConflict(false);
    await connectWebhook();
  };

  const triggerBackfill = async () => {
    setWebhookError("");
    try {
      await monoWebhookApi.backfill();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: finykKeys.monoSyncState }),
        queryClient.invalidateQueries({
          queryKey: finykKeys.monoBackfillProgress,
        }),
      ]);
    } catch {
      setWebhookError(failedCopy("повторити синхронізацію"));
    }
  };

  const clearTxCache = async () => {
    if (reloading) return;
    setReloading(true);
    setWebhookError("");
    try {
      // Date-bucketed read caches only: preserve the SQLite mirror and
      // user-authored records, and refetch every currently observed list.
      await queryClient.resetQueries(
        { queryKey: finykKeys.monoWebhookTransactionsPrefix },
        { throwOnError: true },
      );
      await queryClient.invalidateQueries({
        queryKey: hubKeys.preview("finyk"),
      });
    } catch {
      setWebhookError(failedCopy("перезавантажити операції Monobank"));
    } finally {
      setReloading(false);
    }
  };

  const refreshAllData = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: finykKeys.mono }),
        queryClient.invalidateQueries({ queryKey: finykKeys.monoSyncState }),
        queryClient.invalidateQueries({ queryKey: hubKeys.preview("finyk") }),
      ]);
    } finally {
      setRefreshing(false);
    }
  };

  const rowValue = syncStateQuery.isLoading
    ? COPY.checking
    : webhookNeedsReconnect
      ? COPY.rowReconnect
      : webhookCheckFailed
        ? COPY.rowCheckFailed
        : !webhookConnected
          ? COPY.rowConnect
          : webhookSyncState.status === "active"
            ? COPY.rowActive
            : webhookSyncState.status === "pending"
              ? COPY.rowPending
              : COPY.rowFailed;

  return (
    <>
      <ConfirmDialog
        open={confirmKind !== null}
        title={COPY.clearCacheTitle}
        description={COPY.clearCacheBody}
        confirmLabel={COPY.clear}
        danger={false}
        onCancel={() => setConfirmKind(null)}
        onConfirm={() => {
          if (confirmKind === "cache") void clearTxCache();
          setConfirmKind(null);
        }}
      />
      <MonoDisconnectDialog flow={disconnectFlow} />

      <SettingsDisclosure
        title={COPY.integrationTitle}
        data-testid="settings-monobank"
        value={rowValue}
        needsAttention={webhookNeedsReconnect || webhookCheckFailed}
      >
        {syncStateQuery.isLoading ? (
          // Без CTA: доки стан невідомий, «Підключити» бреше людині з живим
          // підключенням.
          <p className="text-style-body text-subtle" role="status">
            {COPY.checking}
          </p>
        ) : webhookConnected && webhookSyncState ? (
          <div className="space-y-3">
            <ContentGroup>
              <ContentRow className="flex items-center gap-3">
                <div
                  className={cn(
                    "w-2.5 h-2.5 rounded-mark shrink-0",
                    webhookSyncState.status === "active"
                      ? "bg-success"
                      : webhookSyncState.status === "pending"
                        ? "bg-warning"
                        : "bg-danger",
                  )}
                />
                <div className="flex-1 min-w-0">
                  <div className="text-style-label">
                    {webhookSyncState.status === "active"
                      ? "Синхронізація активна"
                      : webhookSyncState.status === "pending"
                        ? "Синхронізація очікує"
                        : "Синхронізація не працює"}
                  </div>
                  <div className="text-style-caption text-subtle mt-0.5">
                    {webhookSyncState.accountsCount} {COPY.accounts}
                    {webhookSyncState.lastEventAt && (
                      <>
                        {" · "}
                        {formatDateTimeShort(
                          new Date(webhookSyncState.lastEventAt),
                          { timeZone: KYIV_TIME_ZONE },
                        )}
                      </>
                    )}
                  </div>
                </div>
              </ContentRow>
              <ContentRow className="flex gap-2">
                <Button
                  variant="outline"
                  className="flex-1 h-11"
                  onClick={triggerBackfill}
                  disabled={backfillProgress?.status === "running"}
                >
                  {backfillProgress?.status === "running"
                    ? "Повторна синхронізація…"
                    : "Синхронізувати історію"}
                </Button>
                <Button
                  variant="outline"
                  tone="danger"
                  className="flex-1 h-11"
                  onClick={() => disconnectFlow.begin("disconnect")}
                >
                  {monoCopy.button}
                </Button>
              </ContentRow>
            </ContentGroup>
            <BackfillProgressPill progress={backfillProgress} />
          </div>
        ) : webhookNeedsReconnect ? (
          <div className="space-y-3">
            <Notice tone="ink" role="alert">
              <div>{COPY.reconnectTitle}</div>
              <p className="mt-0.5 font-normal text-muted">
                {COPY.reconnectBody}
              </p>
            </Notice>
            <MonoTokenInlineForm
              value={webhookTokenInput}
              onChange={setWebhookTokenInput}
              onSubmit={connectWebhook}
              submitting={webhookConnecting}
              submitLabel={COPY.reconnect}
              help={null}
            />
            <Button
              variant="outline"
              tone="danger"
              className="w-full h-11"
              onClick={() => disconnectFlow.begin("disconnect")}
            >
              {monoCopy.button}
            </Button>
          </div>
        ) : webhookCheckFailed ? (
          <div className="space-y-3">
            <p
              className="text-style-body text-danger bg-danger/10 rounded-panel px-3 py-2"
              role="alert"
            >
              {COPY.checkFailed}
            </p>
            <Button
              variant="outline"
              className="w-full h-11"
              onClick={() => syncStateQuery.refetch()}
              disabled={syncStateQuery.isFetching}
            >
              {syncStateQuery.isFetching ? COPY.checking : COPY.retryCheck}
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            {historyStatus.bankDisconnectedWithHistory && (
              <ContentGroup>
                <ContentRow className="space-y-2">
                  <div>
                    <div className="text-style-label">
                      {hasStoredServerHistory
                        ? monoCopy.storedHistoryRow
                        : historyLine}
                    </div>
                    {hasStoredServerHistory && (
                      <div className="text-style-caption text-subtle mt-0.5">
                        {historyLine}
                      </div>
                    )}
                  </div>
                  {hasStoredServerHistory && (
                    <Button
                      variant="outline"
                      tone="danger"
                      className="w-full h-11"
                      onClick={() => disconnectFlow.begin("deleteOnly")}
                    >
                      {monoCopy.storedHistoryDelete}
                    </Button>
                  )}
                </ContentRow>
              </ContentGroup>
            )}
            <MonoTokenInlineForm
              value={webhookTokenInput}
              onChange={setWebhookTokenInput}
              onSubmit={connectWebhook}
              submitting={webhookConnecting}
              submitLabel={COPY.connect}
              help={COPY.tokenHelp}
            />
          </div>
        )}
        {historyConflict && (
          <div
            className="mt-3 space-y-2 rounded-panel border border-warning/40 bg-panel px-3 py-2.5"
            role="alert"
          >
            <p className="text-style-label text-text">
              {monoCopy.conflict.title}
            </p>
            <p className="text-style-caption text-muted">
              {monoCopy.conflict.body}
            </p>
            <Button
              variant="solid"
              tone="danger"
              className="w-full h-11"
              disabled={resolvingConflict}
              loading={resolvingConflict}
              onClick={() => void resolveHistoryConflict()}
            >
              {resolvingConflict
                ? monoCopy.conflict.working
                : monoCopy.conflict.deleteAndConnect}
            </Button>
            <Button
              variant="outline"
              className="w-full h-11"
              disabled={resolvingConflict}
              onClick={() => setHistoryConflict(false)}
            >
              {monoCopy.conflict.cancel}
            </Button>
          </div>
        )}
        {webhookError && (
          <p
            className="text-style-body text-danger bg-danger/10 rounded-panel px-3 py-2"
            role="alert"
          >
            {webhookError}
          </p>
        )}
        {webhookConnected && (
          <ContentGroup>
            <ContentRow>
              <p className="text-style-label text-text">
                {COPY.serviceRefreshTitle}
              </p>
              <p className="mt-1 text-style-caption text-subtle leading-snug">
                {COPY.serviceRefreshHelp}
              </p>
              <Button
                variant="outline"
                className="mt-3 w-full h-11"
                onClick={refreshAllData}
                disabled={refreshing}
              >
                {refreshing ? COPY.refreshing : COPY.refresh}
              </Button>
            </ContentRow>
            <ContentRow>
              <p className="text-style-label text-text">
                {COPY.serviceCacheTitle}
              </p>
              <p className="mt-1 text-style-caption text-subtle leading-snug">
                {COPY.serviceCacheHelp}
              </p>
              <Button
                variant="outline"
                className="mt-3 w-full h-11"
                onClick={() => setConfirmKind("cache")}
                disabled={reloading}
              >
                {reloading ? COPY.reloading : COPY.clearTransactions}
              </Button>
            </ContentRow>
          </ContentGroup>
        )}
      </SettingsDisclosure>
    </>
  );
}
