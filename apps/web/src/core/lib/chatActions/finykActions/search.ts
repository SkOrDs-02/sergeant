// Chat-action executors run outside React. Manual expenses and per-tx
// category overrides come from the canonical SQLite warm cache; bank
// transactions now come from the Mono mirror reader.
import { getKyivDayKey } from "@shared/lib/time/kyivTime";
import { finykChatWrite } from "./dualWriteBridge";
import { applyManualCategory, resolveManualExpenseId } from "./manualCategory";
import { FINYK_COLD_CACHE_MESSAGE, warmFinykCache } from "./warmCache";
import {
  finykCategoryExists,
  finykTransactionExists,
  finykTransactionLabel,
  normalizeFinykId,
  unknownCategoryMessage,
  unknownTransactionMessage,
} from "./entityLookup";
import { resolveExpenseCategoryMeta } from "../../../../modules/finyk/utils";
import { formatNumberUk } from "@sergeant/shared";
import { manualLinkKey } from "@sergeant/finyk-domain/domain/debtLinkKeys";
import { stripRefundMarker } from "@sergeant/finyk-domain/lib/refundCredits";
import { getCachedFinykSqliteState } from "../../../../modules/finyk/lib/sqliteReader";
import { getVisibleFinykMonoMirrorState } from "../../../../modules/finyk/lib/monoMirrorReader";
import type {
  BatchCategorizeAction,
  ChangeCategoryAction,
  FindTransactionAction,
  ChatActionResult,
} from "../types";

export type FinykSearchTx = {
  id: string;
  date: string;
  amount: number;
  description: string;
  /** Явний id категорії (override / серверний слаг / збережена), не резолвнутий. */
  category?: string | undefined;
  /** MCC банківського рядка; ручні витрати його не мають. */
  mcc?: number | undefined;
  type?: string | undefined;
  /**
   * Origin of the row, tagged at read time. Manual expenses (грн) come
   * from the SQLite `manualExpenses` slice; bank rows (kopiykas) from
   * the `finyk_tx_cache` LS bundle. Drives kopiyka normalisation and
   * income/expense direction — never re-derive it from the `m_` id
   * prefix (AI/server manual expenses use a server UUID).
   */
  source?: "manual" | "bank" | undefined;
};

/**
 * Resolve a row's source. Prefers the read-time `source` tag; falls
 * back to the `type` field (manual rows carry income/expense), NOT the
 * `m_` id prefix — AI/server-created manual expenses use a server UUID.
 */
export function txSourceOf(tx: FinykSearchTx): "manual" | "bank" {
  if (tx.source) return tx.source;
  return tx.type === "income" || tx.type === "expense" ? "manual" : "bank";
}

/**
 * Чи лежить операція в наборі hidden/excluded id.
 *
 * Ручний запис має дві форми id: чат-тули показують сирий, а список Операцій
 * (масове приховування, «Не враховувати») і канонічний всесвіт пишуть
 * `manual_<id>`. Старі чат-записи могли лягти під сирим, тож звіряємо обидві.
 */
export function hasFinykTxKey(
  keys: ReadonlySet<string>,
  id: string,
  source: "manual" | "bank",
): boolean {
  return keys.has(id) || (source === "manual" && keys.has(manualLinkKey(id)));
}

export function toIsoDay(value: unknown): string {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)) {
    // Голий `YYYY-MM-DD` уже є календарним ключем.
    if (value.length === 10) return value;
    // Ручна витрата зберігає UTC-мить ("2026-11-22T23:52:01Z" = 01:52
    // 23-го за Києвом). UTC-префікс дав би вчорашній день, тож беремо
    // київську добу миті, як список Операцій (`manualExpenseToTransaction`
    // → `time` → `getKyivDayKey`), інакше чат і список розходяться.
    const ms = Date.parse(value);
    if (Number.isFinite(ms)) return getKyivDayKey(new Date(ms));
    return value.slice(0, 10);
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    const ms = value > 10_000_000_000 ? value : value * 1000;
    // Bucket the transaction instant by its Europe/Kyiv calendar day so
    // date filters compare against the user's civil day, not the host's.
    return getKyivDayKey(new Date(ms));
  }
  return "";
}

export function toDisplayAmount(
  tx: FinykSearchTx,
  source: "manual" | "bank",
): number {
  const amount = Number(tx.amount);
  if (!Number.isFinite(amount)) return 0;
  return source === "manual" ? Math.abs(amount) : Math.abs(amount) / 100;
}

/** Суми з точністю до копійки порівнюємо без похибки віднімання гривень. */
export function matchesAmountTolerance(
  actual: number,
  expected: number,
  tolerance: number,
): boolean {
  const actualMinor = Math.round(actual * 100);
  const expectedMinor = Math.round(expected * 100);
  if (
    Number.isSafeInteger(actualMinor) &&
    Number.isSafeInteger(expectedMinor) &&
    actualMinor / 100 === actual &&
    expectedMinor / 100 === expected
  ) {
    return Math.abs(actualMinor - expectedMinor) / 100 <= tolerance;
  }
  return Math.abs(actual - expected) <= tolerance;
}

function normalizeText(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase();
}

/**
 * Unified read of Finyk transactions for the search/categorize tools.
 *
 * Manual expenses come from the canonical SQLite `manualExpenses` slice
 * (the finyk module reads the same overlay; the legacy
 * `finyk_manual_expenses_v1` LS key is drained + tombstoned on boot, so
 * an AI/server-created expense would otherwise be invisible here). Bank
 * rows stay on the `finyk_tx_cache` LS bundle — it has no SQLite canon.
 * Per-tx category overrides and hidden-tx ids also come from SQLite.
 */
function readSearchTransactions(): FinykSearchTx[] {
  const sqlite = getCachedFinykSqliteState();
  const manual = sqlite.manualExpenses as ReadonlyArray<{
    id?: string;
    date?: string;
    description?: string;
    amount?: number | string;
    category?: string;
    type?: string;
  }>;
  const txCategories = sqlite.txCategories;
  const hidden = new Set(sqlite.hiddenTransactions);
  const bankTxs = getVisibleFinykMonoMirrorState().transactions as Array<{
    id?: string;
    time?: number | string;
    date?: string;
    description?: string;
    merchant?: string;
    amount?: number | string;
    category?: string;
    type?: string;
  }>;

  const manualTxs = manual.map((tx): FinykSearchTx | null => {
    const id = String(tx.id || "").trim();
    if (!id || hasFinykTxKey(hidden, id, "manual")) return null;
    const amount = Number(tx.amount);
    return {
      id,
      date: toIsoDay(tx.date),
      amount: Number.isFinite(amount) ? amount : 0,
      description: String(tx.description || ""),
      // Як у списку Операцій: override живе під `manual_<id>`, інакше поле запису.
      category:
        stripRefundMarker(txCategories[manualLinkKey(id)]) || tx.category || "",
      type: tx.type,
      source: "manual",
    };
  });
  const cachedTxs = bankTxs.map((tx): FinykSearchTx | null => {
    const id = String(tx.id || "").trim();
    if (!id || hidden.has(id)) return null;
    const amount = Number(tx.amount);
    return {
      id,
      date: toIsoDay(tx.date || tx.time),
      amount: Number.isFinite(amount) ? amount : 0,
      description: String(tx.description || tx.merchant || ""),
      category: stripRefundMarker(txCategories[id]) || tx.category || "",
      type: tx.type,
      source: "bank",
    };
  });

  return [...manualTxs, ...cachedTxs].filter(
    (tx): tx is FinykSearchTx => tx !== null,
  );
}

function matchesFinykSearch(
  tx: FinykSearchTx,
  filters: {
    query?: string | undefined;
    amount?: number | undefined;
    amountTolerance: number;
    dateFrom?: string | undefined;
    dateTo?: string | undefined;
  },
): boolean {
  const query = normalizeText(filters.query);
  if (query) {
    const haystack = normalizeText(
      [tx.id, tx.description, tx.category, tx.type].filter(Boolean).join(" "),
    );
    if (!haystack.includes(query)) return false;
  }
  if (filters.amount !== undefined) {
    const source = txSourceOf(tx);
    if (
      !matchesAmountTolerance(
        toDisplayAmount(tx, source),
        filters.amount,
        filters.amountTolerance,
      )
    )
      return false;
  }
  if (filters.dateFrom && tx.date && tx.date < filters.dateFrom) return false;
  if (filters.dateTo && tx.date && tx.date > filters.dateTo) return false;
  return true;
}

function clampLimit(value: unknown, fallback: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(1, Math.floor(parsed)));
}

/** Нотатка (до 80 символів) і теги операції; порожньо, коли їх немає. */
function annotationsOf(tx: FinykSearchTx): string {
  const sqlite = getCachedFinykSqliteState();
  const key = txSourceOf(tx) === "manual" ? manualLinkKey(tx.id) : tx.id;
  const note = sqlite.txNotes?.[key]?.trim();
  const tags = sqlite.txTags?.[key] ?? [];
  const shortNote =
    note && note.length > 80 ? `${note.slice(0, 79).trimEnd()}…` : note;
  return `${shortNote ? ` · нотатка: ${shortNote}` : ""}${tags.length > 0 ? ` · теги: ${tags.join(", ")}` : ""}`;
}

function formatTxList(items: FinykSearchTx[]): string {
  return items
    .map((tx) => {
      const category = tx.category ? ` · ${tx.category}` : "";
      const desc = tx.description ? ` · ${tx.description}` : "";
      const source = txSourceOf(tx);
      // Позначка «вручну» — єдиний сигнал моделі, що запис можна видалити
      // (`delete_transaction`), а не лише приховати: id ручного запису буває
      // будь-якого формату (`m_…`, `mx_…`, серверний UUID), тож за префіксом
      // модель їх не розрізнить (прогін prod-2026-11-30, P7c). Той самий формат
      // чекають кейси стенда (`toolSelectionCases/followUp.ts`).
      const origin = source === "manual" ? " · вручну" : "";
      return `${tx.id}: ${tx.date || "без дати"} · ${formatNumberUk(toDisplayAmount(tx, source))} грн${desc}${category}${origin}${annotationsOf(tx)}`;
    })
    .join("; ");
}

export function changeCategory(action: ChangeCategoryAction): ChatActionResult {
  const rawTxId = normalizeFinykId(action.input.tx_id);
  const categoryId = normalizeFinykId(action.input.category_id);
  const cache = warmFinykCache();
  if (!cache) return FINYK_COLD_CACHE_MESSAGE;
  const manualId = resolveManualExpenseId(cache, rawTxId);
  const txId = manualId ?? rawTxId;
  // Validate before writing: an override keyed by a hallucinated tx id is
  // invisible in every screen, so the model would report a success that
  // never happened.
  if (!finykTransactionExists(txId)) return unknownTransactionMessage(txId);
  if (!finykCategoryExists(categoryId))
    return unknownCategoryMessage(categoryId);
  const cat = resolveExpenseCategoryMeta(categoryId, cache.customCategories);
  const label = finykTransactionLabel(txId);
  const result = `Категорію операції${label ? ` ${label}` : ""} змінено на ${cat?.label || categoryId} (id:${txId})`;
  // bv-chat-category: ручний запис тримає категорію у власному полі, override
  // під сирим id жоден екран не читає (`manualCategory.ts`).
  if (manualId) {
    return { result, undo: applyManualCategory(cache, [txId], categoryId) };
  }
  // data-08: база — канонічні override-и з SQLite, а не порожній kv (інакше
  // undo не знав попереднього override-у й видаляв його замість відновлення).
  const cats = { ...cache.txCategories } as Record<string, string>;
  // B39: reversible overwrite (canon §8 / founder decision) — snapshot the
  // previous override BEFORE writing. `undefined` means "no override was
  // set" (category came from the base rules), so undo removes the key
  // instead of writing back an `undefined` string.
  const prevCategoryId = cats[txId];
  cats[txId] = categoryId;
  void finykChatWrite("finyk_tx_cats", cats);
  return {
    result,
    undo: () => {
      const current = {
        ...(warmFinykCache()?.txCategories ?? {}),
      } as Record<string, string>;
      if (prevCategoryId === undefined) {
        delete current[txId];
      } else {
        current[txId] = prevCategoryId;
      }
      void finykChatWrite("finyk_tx_cats", current);
    },
  };
}

export function findTransaction(
  action: FindTransactionAction,
): ChatActionResult {
  const input = action.input;
  const amount =
    input.amount != null && Number.isFinite(Number(input.amount))
      ? Number(input.amount)
      : undefined;
  const amountTolerance =
    input.amount_tolerance != null &&
    Number.isFinite(Number(input.amount_tolerance))
      ? Math.abs(Number(input.amount_tolerance))
      : 0.01;
  const query = String(input.query || "").trim();
  if (!query && amount === undefined && !input.date_from && !input.date_to) {
    return "Потрібен query, amount або date-фільтр для пошуку операції.";
  }
  const limit = clampLimit(input.limit, 5, 10);
  const matches = readSearchTransactions()
    .filter((tx) =>
      matchesFinykSearch(tx, {
        query,
        amount,
        amountTolerance,
        dateFrom: input.date_from,
        dateTo: input.date_to,
      }),
    )
    .slice(0, limit);
  if (matches.length === 0) return "Операцій за цими фільтрами не знайдено.";
  return `Знайдено ${matches.length} операц.: ${formatTxList(matches)}`;
}

export function batchCategorize(
  action: BatchCategorizeAction,
): ChatActionResult {
  const input = action.input;
  const pattern = String(input.pattern || "").trim();
  const categoryId = normalizeFinykId(input.category_id);
  if (!pattern) return "Для batch_categorize потрібен pattern.";
  if (!categoryId) return "Для batch_categorize потрібен category_id.";
  const cache = warmFinykCache();
  if (!cache) return FINYK_COLD_CACHE_MESSAGE;
  if (!finykCategoryExists(categoryId))
    return unknownCategoryMessage(categoryId);
  const amount =
    input.amount != null && Number.isFinite(Number(input.amount))
      ? Number(input.amount)
      : undefined;
  const amountTolerance =
    input.amount_tolerance != null &&
    Number.isFinite(Number(input.amount_tolerance))
      ? Math.abs(Number(input.amount_tolerance))
      : 0.01;
  const limit = clampLimit(input.limit, 20, 50);
  const matches = readSearchTransactions()
    .filter((tx) =>
      matchesFinykSearch(tx, {
        query: pattern,
        amount,
        amountTolerance,
        dateFrom: input.date_from,
        dateTo: input.date_to,
      }),
    )
    .slice(0, limit);
  if (matches.length === 0) {
    return `Не знайшов операцій за pattern "${pattern}".`;
  }
  const preview = formatTxList(matches);
  // Людина бачить назву категорії; сирий id лишається моделі в `(id:…)`,
  // який показ вирізає (`chatDisplayText.ts`).
  const catLabel =
    resolveExpenseCategoryMeta(categoryId, cache.customCategories)?.label ||
    categoryId;
  const target = `«${catLabel}» (id:${categoryId})`;
  if (input.dry_run !== false) {
    return `Dry-run: ${matches.length} операц. буде перенесено в ${target}: ${preview}`;
  }
  const manualIds = matches
    .filter((tx) => txSourceOf(tx) === "manual")
    .map((tx) => tx.id);
  const bankIds = matches
    .filter((tx) => txSourceOf(tx) !== "manual")
    .map((tx) => tx.id);
  if (manualIds.length > 0) applyManualCategory(cache, manualIds, categoryId);
  if (bankIds.length > 0) {
    // Кеш уже пропатчено записом ручних (`finykChatWrite`), тож беремо свіжий.
    const base = warmFinykCache()?.txCategories ?? cache.txCategories;
    const cats = { ...base } as Record<string, string>;
    for (const id of bankIds) cats[id] = categoryId;
    void finykChatWrite("finyk_tx_cats", cats);
  }
  return `Категорію ${matches.length} операц. змінено на ${target}: ${preview}`;
}
