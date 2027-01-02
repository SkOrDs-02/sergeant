// Читання й правка налаштувань Фініка з чату: підписки, активи, правила
// мерчантів, приховані й виключені зі статистики операції (L15 аудиту
// 2026-12-03). Усі id, які потребують записи, віддає `list_finyk_items`.
// Status: Active.
import { formatNumberUk } from "@sergeant/shared";
import { rawManualId } from "@sergeant/finyk-domain/domain/debtLinkKeys";
import {
  buildFinykFlowSchedule,
  type FlowSubscriptionInput,
} from "@sergeant/finyk-domain/domain/flowSchedule";
import {
  getLastTxForSubscription,
  normalizeBillingMonth,
  normalizeSubscriptionPeriod,
  normalizeSubscriptionShape,
} from "@sergeant/finyk-domain/domain/subscriptionUtils";
import { toKyivISODate } from "@sergeant/shared";
import { readFinykStatsContext } from "../../../../modules/finyk/lib/lsStats";
import { resolveExpenseCategoryMeta } from "../../../../modules/finyk/utils";
import { readReceiptLinks } from "../../../../modules/finyk/lib/receiptLinks";
import { isReceiptPantryApplied } from "../../../../modules/nutrition/lib/receiptPantry";
import { finykChatWrite } from "./dualWriteBridge";
import { finykTransactionLabel, normalizeFinykId } from "./entityLookup";
import { FINYK_COLD_CACHE_MESSAGE, warmFinykCache } from "./warmCache";
import type {
  ChatActionResult,
  EditAssetAction,
  EditSubscriptionAction,
  ListFinykItemsAction,
} from "../types";

const KINDS = [
  "subscriptions",
  "assets",
  "merchant_rules",
  "hidden",
  "receipts",
] as const;
const LIST_CAP = 30;

interface SubRow {
  id: string;
  name?: string;
  amount?: unknown;
  expectedAmount?: unknown;
  dayOfMonth?: unknown;
  billingDay?: unknown;
  keyword?: unknown;
  linkedTxId?: unknown;
  [k: string]: unknown;
}

function subAmountUah(sub: SubRow): number | null {
  // Канонічна сума перша, як у `normalizeSubscriptionShape`: інакше чат і
  // Планування показували б різне для рядка з обома полями.
  const minor = Number(sub.expectedAmount);
  if (Number.isFinite(minor) && minor > 0) return minor / 100;
  const direct = Number(sub.amount);
  return Number.isFinite(direct) && direct > 0 ? direct : null;
}

function subDay(sub: SubRow): number | null {
  const day = Number(sub.billingDay ?? sub.dayOfMonth);
  return Number.isInteger(day) && day >= 1 && day <= 31 ? day : null;
}

function dayKeyDdMm(key: string): string {
  const [, m, d] = key.split("-");
  return `${d}.${m}`;
}

function ddmm(ms: number): string {
  const [, m, d] = toKyivISODate(ms).split("-");
  return `${d}.${m}`;
}

function daysWord(n: number): string {
  if (n === 0) return "сьогодні";
  if (n < 0) return `прострочено на ${-n} дн.`;
  return `через ${n} дн.`;
}

/** «наступне списання DD.MM (через N дн.)» і «останнє списання DD.MM». */
function chargeHints(subs: SubRow[]): string[] {
  let txs: ReturnType<typeof readFinykStatsContext>["txs"] = [];
  try {
    txs = readFinykStatsContext().txs;
  } catch {
    txs = [];
  }
  const flowTxs = txs.map((t) => ({
    id: String(t.id ?? ""),
    amount: Number(t.amount) || 0,
    time: t.time,
    description: t.description,
  }));
  // Старі підписки чату (`dayOfMonth`, `amount`) у канонічній формі, як у вебі.
  const canon = subs.map((raw): FlowSubscriptionInput => {
    const s = normalizeSubscriptionShape(raw);
    const day = Number(s.billingDay);
    const expected = Number(s.expectedAmount);
    return {
      id: s.id,
      billingDay: Number.isInteger(day) ? day : undefined,
      expectedAmount: expected > 0 ? expected : undefined,
      keyword: typeof s.keyword === "string" ? s.keyword : undefined,
      linkedTxId: typeof s.linkedTxId === "string" ? s.linkedTxId : undefined,
      currency: typeof s["currency"] === "string" ? s["currency"] : undefined,
      period: normalizeSubscriptionPeriod(s["period"]),
      billingMonth: normalizeBillingMonth(s["billingMonth"]),
    };
  });
  const flows = buildFinykFlowSchedule({
    subscriptions: canon,
    manualDebts: [],
    transactions: flowTxs,
    nowMs: Date.now(),
  }).subscriptionFlows;
  return canon.map((s, i) => {
    const flow = flows[i];
    const parts: string[] = [];
    if (flow) {
      parts.push(
        `наступне списання ${dayKeyDdMm(flow.dueDayKey)} (${daysWord(flow.daysLeft)})`,
      );
    }
    const last = getLastTxForSubscription(s, flowTxs);
    if (last?.time) parts.push(`останнє списання ${ddmm(last.time * 1000)}`);
    return parts.length ? ` · ${parts.join(", ")}` : "";
  });
}

function capped(rows: string[], total: number): string {
  const more =
    total > rows.length ? ` (показано ${rows.length} з ${total})` : "";
  return `${rows.join("; ")}${more}`;
}

/**
 * Чеки, зіскановані на цьому пристрої (`txRef → receiptId`, локальний кеш
 * розгортки): id для `apply_receipt_to_pantry`. Найновіші id першими.
 */
function listReceipts(): string {
  const entries = Object.entries(readReceiptLinks()).sort(
    (a, b) => b[1] - a[1],
  );
  if (entries.length === 0)
    return "Чеків, зісканованих на цьому пристрої, немає.";
  const rows = entries.slice(0, LIST_CAP).map(([txRef, receiptId]) => {
    const label = finykTransactionLabel(txRef);
    return `чек id:${receiptId}${label ? ` ${label}` : ""}${isReceiptPantryApplied(receiptId) ? " · уже в коморі" : ""}`;
  });
  return `Чеки: ${capped(rows, entries.length)}. (для моделі: щоб покласти продукти чека в комору й закреслити куплене в списку покупок, виклич apply_receipt_to_pantry з цим receipt_id)`;
}

export function listFinykItems(action: ListFinykItemsAction): ChatActionResult {
  const kind = String(action.input?.kind ?? "").trim();
  if (!(KINDS as readonly string[]).includes(kind)) {
    return `Потрібен kind: ${KINDS.join(", ")}.`;
  }
  if (kind === "receipts") return listReceipts();
  const cache = warmFinykCache();
  if (!cache) return FINYK_COLD_CACHE_MESSAGE;

  if (kind === "subscriptions") {
    const subs = cache.subscriptions as SubRow[];
    if (subs.length === 0) return "Підписок немає.";
    const shown = subs.slice(0, LIST_CAP);
    const hints = chargeHints(shown);
    const rows = shown.map((s, i) => {
      const amount = subAmountUah(s);
      const day = subDay(s);
      return `${s.name || "без назви"} (id:${s.id})${amount !== null ? ` · ${formatNumberUk(amount)} грн` : ""}${day ? ` · ${day}-го числа` : ""}${hints[i] ?? ""}`;
    });
    return `Підписки: ${capped(rows, subs.length)}`;
  }
  if (kind === "assets") {
    const assets = cache.manualAssets;
    if (assets.length === 0) return "Ручних активів немає.";
    const rows = assets
      .slice(0, LIST_CAP)
      .map(
        (a) =>
          `${a.name || "без назви"} (id:${a.id}) · ${formatNumberUk(Number(a.amount) || 0)} ${a.currency || "UAH"}`,
      );
    return `Активи: ${capped(rows, assets.length)}`;
  }
  if (kind === "merchant_rules") {
    const rules = cache.merchantRules ?? [];
    if (rules.length === 0) return "Правил магазинів немає.";
    const rows = rules.slice(0, LIST_CAP).map((r) => {
      const cat =
        resolveExpenseCategoryMeta(r.categoryId, cache.customCategories)
          ?.label || r.categoryId;
      return `${r.label} (id:${r.id}) → ${cat}`;
    });
    return `Правила магазинів: ${capped(rows, rules.length)}`;
  }
  const hidden = cache.hiddenTransactions;
  const excluded = cache.excludedStatTxIds ?? [];
  if (hidden.length === 0 && excluded.length === 0) {
    return "Прихованих і виключених зі статистики операцій немає.";
  }
  const line = (key: string) => {
    const label = finykTransactionLabel(rawManualId(key));
    return `${key}${label ? ` ${label}` : ""}`;
  };
  const parts: string[] = [];
  if (hidden.length > 0) {
    parts.push(
      `Приховані: ${capped(hidden.slice(0, LIST_CAP).map(line), hidden.length)}`,
    );
  }
  if (excluded.length > 0) {
    parts.push(
      `Не враховуються в статистиці: ${capped(excluded.slice(0, LIST_CAP).map(line), excluded.length)}`,
    );
  }
  return `${parts.join(". ")}. (для моделі: щоб повернути, hide_transaction з mode=restore і цим id)`;
}

function readUndoCache() {
  const cache = warmFinykCache();
  if (!cache) throw new Error(FINYK_COLD_CACHE_MESSAGE);
  return cache;
}

export function editSubscription(
  action: EditSubscriptionAction,
): ChatActionResult {
  const id = normalizeFinykId(action.input.sub_id);
  if (!id) return "Потрібен sub_id (id з list_finyk_items).";
  const cache = warmFinykCache();
  if (!cache) return FINYK_COLD_CACHE_MESSAGE;
  const subs = cache.subscriptions as SubRow[];
  const prev = subs.find((s) => s.id === id);
  if (!prev) {
    return `Не знайшов підписку (id:${id}). (для моделі: перелічи їх через list_finyk_items kind=subscriptions і візьми id звідти)`;
  }
  const title = prev.name || "без назви";
  if (action.input.remove === true) {
    void finykChatWrite(
      "finyk_subs",
      subs.filter((s) => s.id !== id),
    );
    return {
      result: `Підписку «${title}» видалено (id:${id})`,
      undo: () => {
        const cur = readUndoCache().subscriptions as SubRow[];
        if (cur.some((s) => s.id === id)) return;
        void finykChatWrite("finyk_subs", [...cur, prev]);
      },
    };
  }
  const { name, amount, day_of_month, keyword } = action.input;
  const patch: Record<string, unknown> = {};
  const changed: string[] = [];
  let clearKeyword = false;
  if (typeof name === "string" && name.trim()) {
    patch["name"] = name.trim();
    changed.push("назва");
  }
  if (amount != null && amount !== "") {
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) return "Сума має бути додатною.";
    const amountMinor = Math.round(amt * 100);
    if (amountMinor < 1) {
      return "Сума підписки після округлення має бути не меншою за 1 копійку.";
    }
    if (!Number.isSafeInteger(amountMinor)) {
      return "Сума підписки завелика для точного запису в копійках.";
    }
    // Канонічна сума в копійках; стару гривневу `amount` нижче знімаємо,
    // щоб вона не розходилась з новою.
    patch["expectedAmount"] = amountMinor;
    changed.push(`сума ${formatNumberUk(amountMinor / 100)} грн`);
  }
  if (day_of_month != null && day_of_month !== "") {
    const day = Number(day_of_month);
    if (!Number.isInteger(day) || day < 1 || day > 31) {
      return "День місяця має бути від 1 до 31.";
    }
    patch["billingDay"] = day;
    changed.push(`день ${day}`);
  }
  if (typeof keyword === "string") {
    const kw = keyword.trim();
    if (kw) {
      patch["keyword"] = kw;
      changed.push(`ключове слово «${kw}»`);
    } else {
      clearKeyword = true;
      changed.push("ключове слово знято");
    }
  }
  if (changed.length === 0) {
    return "Не вказано, що змінити: потрібне хоч одне з name, amount, day_of_month, keyword або remove=true.";
  }
  void finykChatWrite(
    "finyk_subs",
    subs.map((s) => {
      if (s.id !== id) return s;
      const next: SubRow = { ...s, ...patch };
      if (clearKeyword) delete next.keyword;
      // Старі поля чату (`amount` у гривнях, `dayOfMonth`) поступаються
      // канонічним, щойно ті змінено.
      if ("expectedAmount" in patch) delete next.amount;
      if ("billingDay" in patch) delete next.dayOfMonth;
      return next;
    }),
  );
  return {
    result: `Підписку «${title}» оновлено: ${changed.join(", ")} (id:${id})`,
    undo: () => {
      const cur = readUndoCache().subscriptions as SubRow[];
      void finykChatWrite(
        "finyk_subs",
        cur.map((s) => (s.id === id ? prev : s)),
      );
    },
  };
}

export function editAsset(action: EditAssetAction): ChatActionResult {
  const id = normalizeFinykId(action.input.asset_id);
  if (!id) return "Потрібен asset_id (id з list_finyk_items).";
  const cache = warmFinykCache();
  if (!cache) return FINYK_COLD_CACHE_MESSAGE;
  const assets = cache.manualAssets;
  const prev = assets.find((a) => a.id === id);
  if (!prev) {
    return `Не знайшов актив (id:${id}). (для моделі: перелічи їх через list_finyk_items kind=assets і візьми id звідти)`;
  }
  const title = prev.name || "без назви";
  if (action.input.remove === true) {
    void finykChatWrite(
      "finyk_assets",
      assets.filter((a) => a.id !== id),
    );
    return {
      result: `Актив «${title}» видалено (id:${id})`,
      undo: () => {
        const cur = readUndoCache().manualAssets;
        if (cur.some((a) => a.id === id)) return;
        void finykChatWrite("finyk_assets", [...cur, prev]);
      },
    };
  }
  const { name, amount } = action.input;
  const patch: Record<string, unknown> = {};
  const changed: string[] = [];
  if (typeof name === "string" && name.trim()) {
    patch["name"] = name.trim();
    changed.push("назва");
  }
  if (amount != null && amount !== "") {
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0)
      return "Сума активу має бути додатною.";
    patch["amount"] = amt;
    changed.push(`сума ${formatNumberUk(amt)} ${prev.currency || "UAH"}`);
  }
  if (changed.length === 0) {
    return "Не вказано, що змінити: потрібне хоч одне з name, amount або remove=true.";
  }
  void finykChatWrite(
    "finyk_assets",
    assets.map((a) => (a.id === id ? { ...a, ...patch } : a)),
  );
  return {
    result: `Актив «${title}» оновлено: ${changed.join(", ")} (id:${id})`,
    undo: () => {
      const cur = readUndoCache().manualAssets;
      void finykChatWrite(
        "finyk_assets",
        cur.map((a) => (a.id === id ? prev : a)),
      );
    },
  };
}
