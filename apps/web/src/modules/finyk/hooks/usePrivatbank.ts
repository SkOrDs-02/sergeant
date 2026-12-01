import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { privatApi, isApiError } from "@shared/api";
import { logger } from "@shared/lib";
import { normalizeTransaction } from "@sergeant/finyk-domain/domain/transactions";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import { getKyivDateParts } from "@shared/lib/time/kyivTime";
import { captureException } from "../../../core/observability/sentry";
import { readRaw, removeItem, readJSON, writeJSON } from "../lib/finykStorage";
import { failedCopy } from "@shared/i18n/failedCopy";

// Сирий рядок із PrivatBank Statements API. PrivatBank віддає скорочений
// payload із багатьма опційними полями, тому всі поля мітимо optional, а
// решту залишаємо у `Record<string, unknown>` — щоб не злякалися нових
// ключів, але мати точну сигнатуру для тих, які реально читаємо.
export type PrivatTxApiRow = Record<string, unknown> & {
  SUM?: string | number;
  TRANDATE?: string;
  TRANTIME?: string;
  OSND?: string;
  PRYZNACH?: string;
  AUT_CNTR_NAM?: string;
  REF?: string;
  REFN?: string;
  DOC_NUMBER?: string;
  AUT_MY_ACC?: string;
};

// Транзакція PrivatBank у домен-нормалізованому вигляді — той самий
// канонічний `Transaction`, що і для monobank / manual / AI-import. Всі
// списки в hook-у тримаємо у нормалізованій формі (її повертає
// `normalizePrivatTransaction(...)`).
export type PrivatTransaction = Transaction;

// Денормалізований акаунт PrivatBank — повертає `normalizeAccount(...)`.
// Сума — у minor units (копійках) для сумісності з рештою фініку.
export interface PrivatAccount {
  id: string;
  balance: number;
  creditLimit: number;
  currency: string;
  type: "privatbank";
  alias: string;
  _source: "privatbank";
}

const PRIVAT_ID_KEY = "finyk_privat_id";
const PRIVAT_TOKEN_KEY = "finyk_privat_token";
const PRIVAT_CACHE_KEY = "finyk_privat_tx_cache";
const PRIVAT_BALANCE_KEY = "finyk_privat_balance_cache";
const PRIVAT_CACHE_TTL = 30 * 60 * 1000;

/**
 * Legacy-креденшели з часів, коли merchant-токен жив у браузері. Читаємо їх
 * рівно один раз, щоб перенести на сервер, і одразу стираємо.
 *
 * Дзеркало `useMonoTokenMigration` — без цього кроку кожен, хто вже
 * підключив ПриватБанк, після деплою побачив би «не підключено» і мусив би
 * шукати токен заново. Читання/видалення цих ключів — єдине, що ESLint-
 * правило `no-finyk-token-in-storage` тут дозволяє; запис заборонений.
 */
function readLegacyCreds(): { id: string; token: string } | null {
  const read = (key: string) => {
    const fromLocal = readRaw(key, "");
    if (fromLocal) return fromLocal;
    try {
      return sessionStorage.getItem(key) || "";
    } catch {
      return "";
    }
  };
  const id = read(PRIVAT_ID_KEY);
  const token = read(PRIVAT_TOKEN_KEY);
  return id && token ? { id, token } : null;
}

function clearLegacyCreds() {
  removeItem(PRIVAT_ID_KEY);
  removeItem(PRIVAT_TOKEN_KEY);
  try {
    sessionStorage.removeItem(PRIVAT_ID_KEY);
    sessionStorage.removeItem(PRIVAT_TOKEN_KEY);
  } catch {}
}

interface PrivatTxCache {
  txs: PrivatTransaction[];
  timestamp: number;
}
function loadTxCache(): PrivatTxCache | null {
  const c = readJSON<PrivatTxCache | null>(PRIVAT_CACHE_KEY, null);
  if (!c || typeof c !== "object") return null;
  if (!c.timestamp || Date.now() - c.timestamp > PRIVAT_CACHE_TTL) return null;
  if (!Array.isArray(c.txs) || c.txs.length === 0) return null;
  return c;
}

function saveTxCache(txs: PrivatTransaction[]) {
  writeJSON(PRIVAT_CACHE_KEY, { txs, timestamp: Date.now() });
}

interface PrivatBalanceCache {
  accounts: PrivatAccount[];
  timestamp: number;
}
function loadBalanceCache(): PrivatAccount[] | null {
  const c = readJSON<PrivatBalanceCache | null>(PRIVAT_BALANCE_KEY, null);
  if (!c || typeof c !== "object") return null;
  if (!c.timestamp || Date.now() - c.timestamp > PRIVAT_CACHE_TTL) return null;
  return Array.isArray(c.accounts) ? c.accounts : null;
}

function saveBalanceCache(accounts: PrivatAccount[]) {
  writeJSON(PRIVAT_BALANCE_KEY, { accounts, timestamp: Date.now() });
}

function fmtDate(isoDate: string) {
  if (!isoDate) return "";
  const [y, m, d] = isoDate.split("-");
  if (y && m && d) return `${d}-${m}-${y}`;
  return isoDate;
}

function toTimestamp(trandate: string, trantime: string) {
  try {
    const [d, m, y] = (trandate || "").split(".");
    const dateStr = `${y}-${m}-${d}T${trantime || "00:00:00"}`;
    const ts = new Date(dateStr).getTime();
    if (!isNaN(ts)) return Math.floor(ts / 1000);
  } catch {}
  return Math.floor(Date.now() / 1000);
}

function normalizePrivatTransaction(
  row: PrivatTxApiRow,
  accountId: string | null | undefined,
): PrivatTransaction {
  const amountRaw = parseFloat(String(row.SUM ?? "")) || 0;
  const amountKopecks = Math.round(amountRaw * 100);
  const ts = toTimestamp(row.TRANDATE ?? "", row.TRANTIME ?? "");
  const description =
    row.OSND || row.PRYZNACH || row.AUT_CNTR_NAM || "Операція";
  const sourceId =
    row.REF || row.REFN || row.DOC_NUMBER || `${ts}_${amountKopecks}`;

  return normalizeTransaction(
    {
      id: `privat_${sourceId}`,
      time: ts,
      amount: amountKopecks,
      description,
      mcc: 0,
      raw: row,
    },
    { source: "privatbank", accountId: accountId || row.AUT_MY_ACC || null },
  );
}

function normalizeAccount(raw: Record<string, unknown>): PrivatAccount {
  const r = raw as {
    acc?: string;
    id?: string;
    AUT_MY_ACC?: string;
    balance?: string | number;
    creditLimit?: string | number;
    currency?: string;
    alias?: string;
  };
  // Друга половина боргу: конверт упізнано, але поля `balance` у записі
  // немає, тож `|| 0` нижче тихо дає 0 ₴. Без цього сигналу замір бачив би
  // лише промах конверта.
  if (r.balance === undefined) reportPrivatShape("balance-record", raw);
  return {
    id: r.acc || r.id || r.AUT_MY_ACC || "",
    balance: Math.round((parseFloat(String(r.balance ?? "")) || 0) * 100),
    creditLimit: Math.round(
      (parseFloat(String(r.creditLimit ?? "")) || 0) * 100,
    ),
    currency: r.currency || "UAH",
    type: "privatbank",
    alias: r.alias || r.acc || "",
    _source: "privatbank",
  };
}

type PrivatApiResponse = {
  StatementsResponse?: { data?: unknown[] };
  data?: unknown[];
} & Record<string, unknown>;

/**
 * AI-DANGER: конверт відповіді Привата НЕ підтверджений живим заміром.
 *
 * Оголошені типи (`packages/api-client/src/endpoints/privat.ts`) кажуть
 * `{ balances }` і `{ transactions }`, а цей хук читає
 * `StatementsResponse.data` / `data`. Ані `balances`, ані `transactions` не
 * читаються ЖОДНОГО разу. Сервер (`apps/server/src/modules/mono/privat.ts`)
 * — прозорий passthrough, тобто форму диктує Приват, а не ми, тож який із
 * двох артефактів правий, визначає лише жива відповідь. Борг і розбір —
 * `docs/work/specs/tech-debt/frontend.md` § «Privat24: баланси рахунків
 * завжди 0».
 *
 * Поки замір не зроблено, цей хелпер робить рівно одне, чого бракувало:
 * **відрізняє «конверт упізнано, всередині порожньо» від «жоден конверт не
 * підійшов»**. Різниця не косметична — вона й ховала поломку. Ланцюг
 * `a || b || []` цього не бачив: порожній масив у JS ІСТИННИЙ, тож
 * `{ StatementsResponse: { data: [] } }` коротко замикається на першій
 * гілці й дає `[]` законно. А коли відповідь має форму `{ balances: [...] }`,
 * промахуються всі три гілки — і фінальний `[]` виглядає точно так само.
 * Інтеграція мовчки віддавала порожнечу: без помилки, без `syncState:
 * "error"`, з нулями в загальному капіталі.
 *
 * Тому тут НЕ вгадується правильний конверт (це закріпило б баг у типах) —
 * тільки повертається `matched`, за яким caller вирішує, що робити з
 * підозрілою порожнечею.
 */
function readPrivatEnvelope(data: PrivatApiResponse | undefined): {
  rows: unknown[];
  /** `true` — конверт упізнано (навіть якщо всередині нуль записів). */
  matched: boolean;
} {
  const nested = data?.StatementsResponse?.data;
  if (Array.isArray(nested)) return { rows: nested, matched: true };
  if (Array.isArray(data?.data)) return { rows: data.data, matched: true };
  if (Array.isArray(data)) return { rows: data as unknown[], matched: true };
  return { rows: [], matched: false };
}

/**
 * Каже вголос, що відповідь непорожня, але жоден відомий конверт не підійшов.
 * Ключі логуються, значення — ні (Hard Rule #21: у відповіді банку лежать
 * поля рахунку й операцій). Самих ключів досить, щоб назвати справжню форму
 * і закрити борг одним заміром.
 */
function warnOnUnknownEnvelope(
  scope: string,
  data: PrivatApiResponse | undefined,
): void {
  const keys = data && typeof data === "object" ? Object.keys(data) : [];
  if (keys.length === 0) return;
  logger.warn(
    `[privat] ${scope}: відповідь непорожня, але жоден відомий конверт не підійшов – ` +
      `віддаю порожній список. Ключі верхнього рівня: ${keys.join(", ")}. ` +
      `Розбір: docs/work/specs/tech-debt/frontend.md § Privat24.`,
  );
  reportPrivatShape(scope, data);
}

const reportedPrivatShapes = new Set<string>();

/**
 * Окрема Sentry-подія, а не лише `logger.warn`: у проді warn лишає тільки
 * breadcrumb, а breadcrumb видно хіба що всередині чужої помилки тієї ж
 * сесії, тож замір, на який чекає борг, фактично не доходив. Ключі — так,
 * значення — ні (у відповіді банку лежать поля рахунку й операцій).
 */
function reportPrivatShape(scope: string, data: object | undefined): void {
  const keys = data ? Object.keys(data) : [];
  const shape = `${scope}:${keys.join(",")}`;
  if (reportedPrivatShapes.has(shape)) return;
  reportedPrivatShapes.add(shape);
  captureException(new Error(`privat_unrecognized_shape: ${scope}`), {
    level: "warning",
    tags: { privat_shape_scope: scope },
    extra: { keys },
    fingerprint: ["privat_unrecognized_shape", scope],
  });
}

/**
 * Креденшелів у сигнатурі більше немає: сервер бере їх із
 * `privat_connection` за сесією (спека beta-security-readiness, F1).
 */
async function apiFetch(
  path: string,
  queryParams: Record<string, string> = {},
): Promise<PrivatApiResponse> {
  try {
    return await privatApi.request(path, queryParams);
  } catch (e) {
    if (isApiError(e) && e.kind === "http") {
      const msg = e.serverMessage || `HTTP ${e.status}`;
      if (e.isAuth) {
        const err = new Error(msg);
        err.name = "AuthError";
        throw err;
      }
      throw new Error(msg);
    }
    throw e;
  }
}

export function usePrivatbank(enabled = true) {
  const [merchantId, setMerchantId] = useState("");
  const [accounts, setAccounts] = useState<PrivatAccount[]>([]);
  const [transactions, setTransactions] = useState<PrivatTransaction[]>([]);
  const [connecting, setConnecting] = useState(false);
  const [loadingTx, setLoadingTx] = useState(false);
  const [error, setError] = useState("");
  const [connected, setConnected] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [syncState, setSyncState] = useState<{
    status: string;
    source: string;
    lastSuccess: Date | null;
    lastError: string;
  }>({
    status: "idle",
    source: "none",
    lastSuccess: null,
    lastError: "",
  });

  // fetchTransactions/loadAccounts/hydrate чіпають лише стабільні setState-и
  // та модульні функції, тож `useCallback` із порожніми deps не змінює
  // поведінки, а дає стабільну ідентичність для bootstrap-ефекту нижче.
  const fetchTransactions = useCallback(async (accs: PrivatAccount[]) => {
    setLoadingTx(true);
    setSyncState((s) => ({ ...s, status: "loading", source: "none" }));
    try {
      // Kyiv-anchored month window so users outside EET fetch the correct
      // month's statements (domain invariant: day boundaries in Europe/Kyiv).
      const { year, month, day } = getKyivDateParts();
      const mm = String(month).padStart(2, "0");
      const startDate = fmtDate(`${year}-${mm}-01`);
      const endDate = fmtDate(`${year}-${mm}-${String(day).padStart(2, "0")}`);

      const allTxs: PrivatTransaction[] = [];
      for (const acc of accs) {
        try {
          const data = await apiFetch("/statements/transactions", {
            acc: acc.id,
            startDate,
            endDate,
            country: "UA",
            limit: "500",
          });

          const envelope = readPrivatEnvelope(data);
          if (!envelope.matched) warnOnUnknownEnvelope("transactions", data);
          const rows: unknown[] = envelope.rows;

          const normalized = rows.map((r) =>
            normalizePrivatTransaction(
              r as Parameters<typeof normalizePrivatTransaction>[0],
              acc.id,
            ),
          );
          allTxs.push(...normalized);
        } catch (e) {
          const err = e as { name?: string; message?: string };
          if (err.name === "AuthError") throw e;
          logger.warn(`[privat] failed for account ${acc.id}:`, err.message);
        }
      }

      const unique = Array.from(
        new Map(allTxs.map((t) => [t.id, t])).values(),
      ).sort((a, b) => b.time - a.time);

      setTransactions(unique);
      saveTxCache(unique);
      // eslint-disable-next-line no-restricted-syntax -- UTC wall-clock sync-completed stamp (lastUpdated/lastSuccess), not a Kyiv day boundary
      const now2 = new Date();
      setLastUpdated(now2);
      setSyncState({
        status: "success",
        source: "network",
        lastSuccess: now2,
        lastError: "",
      });
    } catch (e) {
      const err = e as { name?: string; message?: string };
      if (err.name === "AuthError") {
        setError(
          "Неправильні дані входу PrivatBank. Перевір Merchant ID і токен.",
        );
        setSyncState((s) => ({
          ...s,
          status: "error",
          lastError: err.message ?? "",
        }));
        return;
      }
      const cached = loadTxCache();
      if (cached) {
        setTransactions(cached.txs);
        setLastUpdated(new Date(cached.timestamp));
        setSyncState((s) => ({
          ...s,
          status: "partial",
          source: "cache",
          lastError: err.message ?? "",
        }));
      } else {
        setSyncState((s) => ({
          ...s,
          status: "error",
          source: "none",
          lastError: err.message ?? "",
        }));
      }
      setError(failedCopy("завантажити операції PrivatBank"));
    } finally {
      setLoadingTx(false);
    }
  }, []);

  /** Тягне залишки й нормалізує їх у рахунки; кеш рятує від удару по банку на кожен маунт. */
  const loadAccounts = useCallback(async (): Promise<PrivatAccount[]> => {
    const cachedAccounts = loadBalanceCache();
    if (cachedAccounts) return cachedAccounts;

    const data = await apiFetch("/statements/balance/final", {
      country: "UA",
      showRest: "true",
    });
    const envelope = readPrivatEnvelope(data);
    if (!envelope.matched) warnOnUnknownEnvelope("balance/final", data);
    const accs = envelope.rows.map((r) =>
      normalizeAccount(r as Record<string, unknown>),
    );
    // Підозрілу порожнечу НЕ кешуємо. Інакше один промах конверта робить
    // стан липким: `loadBalanceCache` віддає `[]` наступним разам, і людина
    // бачить порожній список рахунків навіть тоді, коли Приват відповідає
    // нормально. Законна порожнеча (конверт упізнано, рахунків нуль)
    // кешується як і раніше.
    if (envelope.matched) saveBalanceCache(accs);
    return accs;
  }, []);

  /** Показує кеш або тягне свіже. Спільне для connect і для bootstrap. */
  const hydrate = useCallback(
    async (accs: PrivatAccount[]) => {
      setAccounts(accs);
      const cached = loadTxCache();
      if (cached) {
        setTransactions(cached.txs);
        setLastUpdated(new Date(cached.timestamp));
        setSyncState({
          status: "success",
          source: "cache",
          lastSuccess: new Date(cached.timestamp),
          lastError: "",
        });
        return;
      }
      await fetchTransactions(accs);
    },
    [fetchTransactions],
  );

  /**
   * Віддає креденшели серверу рівно один раз. Локально вони не осідають —
   * у цьому й суть F1: у браузері не лишається банківського токена.
   */
  const connect = useCallback(
    async (merchantIdInput: string, merchantToken: string) => {
      setConnecting(true);
      setError("");

      const cleanId = (merchantIdInput || "").trim();
      const cleanToken = (merchantToken || "").trim();
      if (!cleanId || !cleanToken) {
        setError("Введи Merchant ID та токен");
        setConnecting(false);
        return;
      }

      try {
        await privatApi.connect({ merchantId: cleanId, token: cleanToken });
        setMerchantId(cleanId);
        setConnected(true);
        await hydrate(await loadAccounts());
      } catch (e) {
        // Дві форми однієї й тієї ж помилки: `privatApi.connect` кидає
        // `ApiError`, а `apiFetch` нижче по стеку вже перетворив 401/403 на
        // звичайний Error з `name === "AuthError"`. Обидві мають давати
        // однакове повідомлення користувачу.
        const err = e as { name?: string; message?: string };
        if (err.name === "AuthError") {
          setError(
            "Неправильні дані входу PrivatBank. Перевір Merchant ID і токен.",
          );
        } else if (isApiError(e) && e.kind === "http") {
          setError(
            e.status === 401 || e.status === 403
              ? "Неправильні дані входу PrivatBank. Перевір Merchant ID і токен."
              : e.serverMessage || failedCopy("підключити PrivatBank"),
          );
        } else {
          setError(failedCopy("підключити PrivatBank"));
        }
      } finally {
        setConnecting(false);
      }
    },
    [hydrate, loadAccounts],
  );

  const refresh = useCallback(async () => {
    if (!connected) return;
    try {
      removeItem(PRIVAT_BALANCE_KEY);
      const accs = await loadAccounts();
      setAccounts(accs);
      await fetchTransactions(accs);
    } catch {
      setError(failedCopy("оновити дані PrivatBank"));
    }
  }, [connected, loadAccounts, fetchTransactions]);

  const disconnect = useCallback(async () => {
    try {
      await privatApi.disconnect();
    } catch {
      // Мережева помилка не має лишати UI у стані «підключено»: серверний
      // рядок або вже зник, або зникне на наступній спробі, а користувач
      // щойно попросив відключити банк.
    }
    setMerchantId("");
    setAccounts([]);
    setTransactions([]);
    setConnected(false);
    setError("");
    setSyncState({
      status: "idle",
      source: "none",
      lastSuccess: null,
      lastError: "",
    });
    removeItem(PRIVAT_CACHE_KEY);
    removeItem(PRIVAT_BALANCE_KEY);
  }, []);

  const clearCache = useCallback(() => {
    removeItem(PRIVAT_CACHE_KEY);
    removeItem(PRIVAT_BALANCE_KEY);
    setTransactions([]);
    setAccounts([]);
    setLastUpdated(null);
  }, []);

  const bootstrapped = useRef(false);
  useEffect(() => {
    if (!enabled || bootstrapped.current) return;
    bootstrapped.current = true;

    void (async () => {
      // Одноразовий перенос legacy-креденшелів із браузера на сервер. Без
      // нього кожен, хто підключив банк до цієї зміни, побачив би
      // «не підключено» і мусив би шукати токен наново.
      const legacy = readLegacyCreds();
      if (legacy) {
        try {
          await privatApi.connect({
            merchantId: legacy.id,
            token: legacy.token,
          });
        } catch {
          // Токен міг протухнути — тоді просто просимо підключитися заново.
        }
        // Стираємо в будь-якому разі: тримати банківський токен у браузері
        // не можна навіть тоді, коли перенос не вдався.
        clearLegacyCreds();
      }

      try {
        const status = await privatApi.status();
        if (!status.connected) return;
        setConnected(true);
        setMerchantId(status.merchantId ?? "");
        await hydrate(await loadAccounts());
      } catch {
        // Статус недоступний (офлайн / 401) — лишаємось у «не підключено»:
        // користувач побачить форму, а не порожній екран без пояснення.
      }
    })();
    // `hydrate`/`loadAccounts` стабільні (useCallback), а повторний запуск і
    // так відсікає guard `bootstrapped` — legacy-креденшели переносяться раз.
  }, [enabled, hydrate, loadAccounts]);

  return useMemo(
    () => ({
      merchantId,
      connected,
      accounts,
      transactions,
      connecting,
      loadingTx,
      error,
      lastUpdated,
      syncState,
      connect,
      refresh,
      disconnect,
      clearCache,
    }),
    [
      merchantId,
      connected,
      accounts,
      transactions,
      connecting,
      loadingTx,
      error,
      lastUpdated,
      syncState,
      connect,
      refresh,
      disconnect,
      clearCache,
    ],
  );
}
