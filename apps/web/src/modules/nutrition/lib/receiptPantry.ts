/**
 * Last validated: 2026-12-26
 * Status: Active
 *
 * «Куплене з чека Фініка → комора» (рішення 2026-12-04, спека
 * `docs/work/specs/receipt-scan.md` § «Комора»). Чиста побудова рядків
 * аркуша з позицій будь-якого чека, зіставлення зі списком покупок і запис
 * підтвердженого в комору. Той самий шлях викликають аркуш
 * (`ReceiptPantrySheet`) і інструмент чату `apply_receipt_to_pantry`.
 *
 * AI-CONTEXT: рядки будує ТА САМА `buildSilpoReplenishRows`, що й для чеків
 * Сільпо (їстівне через `mapReceiptItemToCategory`, згортання бренду, «вже в
 * коморі»); тут лише адаптер позицій Фініка до її входу. У чека Фініка немає
 * одиниці: ціле `qty` лягає як «шт», дробове як «кг» (вага з каси).
 *
 * AI-CONTEXT: запис іде через `persistPantries` + `replenish`-події
 * (ADR-0077), нічого не мутує в журналі. Повторне застосування чека
 * відсікає локальна позначка на пристрої ({@link isReceiptPantryApplied}),
 * а між пристроями серверна `receipts.pantry_applied_at` (міграція 183,
 * `receiptPantryServerMark.ts`). Якщо серверну позначку поставити не вдалось,
 * дубль покупки злиття в комору відкидає за ключем джерела: назва +
 * кількість + день покупки.
 */
import {
  DEFAULT_PLACE_ID,
  buildPantryIndex,
  buildPlacedItems,
  canonicalFoodKey,
  findPantryMatch,
  mergeItemsIntoPlacesDetailed,
  newPantryItemId,
  resolvePlaceForItem,
  updatePantry,
  type Pantry,
} from "@sergeant/nutrition-domain";
import { saveReceiptResult, getReceiptResult } from "./receiptPantryHistory";
import { mapReceiptItemToCategory } from "@sergeant/finyk-domain/domain";
import type { SilpoReceiptItemDto } from "@shared/api";
import { formatReceiptQty } from "@shared/lib/format/receiptQty";
import { safeReadLS, safeWriteLS } from "@shared/lib/storage/storage";
import { normalizeIncomingItems } from "../hooks/usePantryReplenishWrite";
import {
  appendNutritionPantryEvent,
  loadActivePantryId,
  loadPantries,
  persistPantries,
} from "./nutritionStorage";
import { loadShoppingList, persistShoppingList } from "./shoppingListStorage";
import { getShoppingPantryMathEnabled } from "./shoppingPantryMathToggle";
import { calculateShoppingList } from "./shoppingToBuy";
import {
  buildSilpoReplenishRows,
  rowsToPantryItems,
  type SilpoReplenishRow,
} from "./silpoReplenish";
import type { PantryItem } from "./pantryTextParser";

/** Позиція чека Фініка (`GET/POST /api/finyk/receipts`), потрібні поля. */
export interface FinykReceiptItemLike {
  id: number;
  name: string;
  qty: number;
  priceKopiykas: number;
}

export interface FinykReceiptLike {
  id: number;
  store: string;
  purchasedAt: string;
  items: readonly FinykReceiptItemLike[];
  /** Серверна позначка «вже в коморі» (міграція 183); старий API не віддає. */
  pantryAppliedAt?: string | null | undefined;
}

/** Ключ позначки «чек уже застосовано до комори» (device-local). */
export const RECEIPT_PANTRY_APPLIED_KEY = "nutrition_receipt_pantry_applied_v1";
const APPLIED_CAP = 200;

type AppliedMap = Record<string, string>;

function readApplied(): AppliedMap {
  const raw = safeReadLS<AppliedMap>(RECEIPT_PANTRY_APPLIED_KEY);
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
}

export function isReceiptPantryApplied(receiptId: number): boolean {
  return Object.prototype.hasOwnProperty.call(readApplied(), String(receiptId));
}

export function markReceiptPantryApplied(receiptId: number): void {
  const next: AppliedMap = {
    ...readApplied(),
    [String(receiptId)]: new Date().toISOString(),
  };
  const keys = Object.keys(next);
  if (keys.length > APPLIED_CAP) {
    // Найстаріші відпадають: чек, якому пів року, вдруге не сканують.
    keys
      .sort((a, b) => String(next[a]).localeCompare(String(next[b])))
      .slice(0, keys.length - APPLIED_CAP)
      .forEach((k) => delete next[k]);
  }
  safeWriteLS(RECEIPT_PANTRY_APPLIED_KEY, next);
}

/** Позиції чека Фініка у формі, яку їсть побудова рядків Сільпо. */
export function receiptItemsToRows(
  items: readonly FinykReceiptItemLike[],
): SilpoReceiptItemDto[] {
  return items.map((it) => ({
    id: it.id,
    name: it.name,
    qty: it.qty,
    unit: Number.isInteger(it.qty) ? "шт" : "кг",
    priceKop: it.priceKopiykas,
    categorySlug: null,
    barcode: null,
    pantryClaimedAt: null,
  }));
}

/** Скільки позицій чека виглядають як їжа (для вирішення, чи пропонувати). */
export function countEdibleReceiptItems(
  items: readonly FinykReceiptItemLike[],
): number {
  return receiptItemsToRows(items).filter(
    (r) => mapReceiptItemToCategory(r) === "groceries",
  ).length;
}

export interface BuildReceiptPantryRowsParams {
  items: readonly FinykReceiptItemLike[];
  pantries: readonly Pantry[];
  checkedState?: Readonly<Record<number, boolean>>;
  keepFullState?: Readonly<Record<number, boolean>>;
}

export function buildReceiptPantryRows({
  items,
  pantries,
  checkedState = {},
  keepFullState = {},
}: BuildReceiptPantryRowsParams): SilpoReplenishRow[] {
  return buildSilpoReplenishRows({
    items: receiptItemsToRows(items),
    pantryIndex: buildPantryIndex(buildPlacedItems(pantries)),
    checkedState,
    keepFullState,
  });
}

export interface ShoppingMatch {
  categoryName: string;
  itemId: string;
  name: string;
  /** Id позиції чека, що збіглась. */
  rowItemId: number;
  /** Скільки треба, як це показує список. Порожньо, коли кількості немає. */
  needed: string;
  /** Скільки куплено: сума рядків чека з цим продуктом, окремо за одиницями. */
  bought: string;
}

/**
 * Пункти списку покупок (ще не викреслені), які збіглись із позначеними
 * рядками. Кілька рядків чека на один пункт дають один збіг.
 *
 * AI-CONTEXT: «треба» і «куплено» лише стоять поруч, різницю тут не рахуємо
 * (рішення власника 2026-12-26): літри від штук не віднімаються, а чи
 * лишити пункт відкритим, вирішує людина.
 */
export function findShoppingMatches(
  checkedRows: readonly SilpoReplenishRow[],
): ShoppingMatch[] {
  type Candidate = {
    name: string;
    categoryName: string;
    id: string;
    quantity: string;
  };
  const candidates: Candidate[] = [];
  const list = loadShoppingList();
  for (const cat of list.categories) {
    for (const it of cat.items) {
      if (!it.checked) {
        candidates.push({
          name: it.name,
          categoryName: cat.name,
          id: it.id,
          quantity: it.quantity,
        });
      }
    }
  }
  if (candidates.length === 0) return [];
  const index = buildPantryIndex(candidates);
  const hits = new Map<string, { hit: Candidate; rows: SilpoReplenishRow[] }>();
  for (const row of checkedRows) {
    const hit = findPantryMatch<Candidate>(row.item.name, index);
    if (!hit) continue;
    const entry = hits.get(hit.id);
    if (entry) entry.rows.push(row);
    else hits.set(hit.id, { hit, rows: [row] });
  }
  if (hits.size === 0) return [];
  // Та сама кількість «купити», що й на екрані списку, а не сира.
  const shown = new Map<string, string>();
  const calculated = calculateShoppingList(
    list,
    buildPlacedItems(loadPantries()),
    getShoppingPantryMathEnabled(),
  );
  for (const cat of calculated.categories) {
    for (const it of cat.items) shown.set(it.id, it.quantity);
  }
  return [...hits.values()].map(({ hit, rows }) => ({
    categoryName: hit.categoryName,
    itemId: hit.id,
    name: hit.name,
    rowItemId: rows[0]?.item.id ?? 0,
    needed: (shown.get(hit.id) ?? hit.quantity ?? "").trim(),
    bought: boughtLabel(rows),
  }));
}

function boughtLabel(rows: readonly SilpoReplenishRow[]): string {
  const byUnit = new Map<string, number>();
  for (const { item } of rows) {
    const unit = item.unit ?? "";
    byUnit.set(unit, (byUnit.get(unit) ?? 0) + (item.qty ?? 0));
  }
  return [...byUnit]
    .map(([unit, qty]) => formatReceiptQty(qty, unit))
    .filter(Boolean)
    .join(" + ");
}

export interface ApplyReceiptResult {
  ok: true;
  /** Назви позицій, що лягли в комору. */
  added: string[];
  /** Назви пунктів списку покупок, які викреслено. */
  crossedOut: string[];
}

export type ApplyReceiptOutcome =
  ApplyReceiptResult | { ok: false; reason: "stillLoading" | "nothing" };

export interface ApplyReceiptParams {
  receiptId: number;
  purchasedAt: string;
  /** Підтверджені людиною рядки (вже відфільтровані за `checked`). */
  rows: readonly SilpoReplenishRow[];
  /** Пункти списку, які закрити; за замовчуванням усі збіги. */
  crossOut?: readonly ShoppingMatch[] | undefined;
  source: "manual" | "chat_tool";
}

/**
 * Пише підтверджені рядки в комору одним проходом, викреслює збіги зі
 * списку покупок і ставить позначку «чек застосовано». Нічого не робить, коли
 * рядків немає або сховище ще не гідровано.
 */
export function applyReceiptToPantry({
  receiptId,
  purchasedAt,
  rows,
  crossOut,
  source,
}: ApplyReceiptParams): ApplyReceiptOutcome {
  if (
    rows.length === 0 ||
    isReceiptPantryApplied(receiptId) ||
    getReceiptResult(receiptId, purchasedAt)
  )
    return { ok: false, reason: "nothing" };
  const pantries = loadPantries();
  const placed = buildPlacedItems(pantries);
  const placeOf = (name: unknown): string =>
    resolvePlaceForItem(placed, name) || DEFAULT_PLACE_ID;
  const items: PantryItem[] = normalizeIncomingItems(
    rowsToPantryItems(rows, purchasedAt),
  ).map((it) => ({ ...it, id: it.id || newPantryItemId() }));
  if (items.length === 0) return { ok: false, reason: "nothing" };

  const detail = mergeItemsIntoPlacesDetailed(pantries, items, placeOf);
  // Кількість, що не злилась через несумісні одиниці, лягає окремим рядком.
  let next = detail.pantries;
  items.forEach((item, i) => {
    const r = detail.results[i];
    if (r?.outcome !== "dropped" || r.rowId == null) return;
    const place = r.pantryId ?? DEFAULT_PLACE_ID;
    next = updatePantry(next, place, (p) => ({
      ...p,
      items: [
        ...(Array.isArray(p.items) ? p.items : []),
        {
          ...item,
          id: r.rowId as string,
          qty: r.addedInRowUnit,
          unit: r.rowUnit,
        },
      ],
    }));
  });
  if (!persistPantries(undefined, undefined, next, loadActivePantryId())) {
    return { ok: false, reason: "stillLoading" };
  }
  items.forEach((item, i) => {
    const r = detail.results[i];
    if (!r || r.outcome === "noop") return;
    if (item.qty == null || !Number.isFinite(item.qty)) return;
    if (r.addedInRowUnit == null) return;
    appendNutritionPantryEvent({
      id: null,
      pantryId: r.pantryId ?? placeOf(item.name),
      itemId: r.rowId,
      itemKey: canonicalFoodKey(item.name),
      kind: "replenish",
      deltaQty: r.addedInRowUnit,
      absQty: null,
      unit: r.rowUnit,
      source,
      mealId: null,
    });
  });

  const matches = crossOut ?? findShoppingMatches(rows);
  const crossedOut: string[] = [];
  let shoppingFailed = false;
  if (matches.length > 0) {
    const ids = new Set(matches.map((m) => m.itemId));
    const list = loadShoppingList();
    const categories = list.categories.map((cat) => ({
      ...cat,
      items: cat.items.map((it) => {
        if (!ids.has(it.id) || it.checked) return it;
        crossedOut.push(it.name);
        return { ...it, checked: true };
      }),
    }));
    if (
      crossedOut.length > 0 &&
      !persistShoppingList({ ...list, categories })
    ) {
      crossedOut.length = 0;
      shoppingFailed = true;
    }
  }
  markReceiptPantryApplied(receiptId);
  const added = rows.map((r) =>
    r.keepFull ? r.item.name : (r.genericName ?? r.item.name),
  );
  saveReceiptResult(receiptId, purchasedAt, {
    added,
    crossedOut,
    shoppingFailed,
  });
  return { ok: true, added, crossedOut };
}
