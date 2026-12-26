/**
 * Last validated: 2026-12-26
 * Status: Active
 *
 * Виконавець `apply_receipt_to_pantry` (рішення 2026-12-04): та сама логіка,
 * що й аркуш «Додати з чека в комору» (`modules/nutrition/lib/receiptPantry`),
 * але за один виклик: чек тягнеться з сервера за `receipt_id` (його віддає
 * `list_finyk_items` з `kind=receipts`), їстівне лягає в комору, збіги зі
 * списку покупок закреслюються. Повторне застосування чесно відмовляє.
 *
 * AI-CONTEXT: це не `add_to_pantry` по одному продукту: рядки та ж
 * `buildSilpoReplenishRows` (хімія й аптека без галочки, згортання бренду,
 * «вже в коморі» не дублюється). Асинхронний: мережа, тож виконавець живе в
 * async-гілці `serverActions.ts`.
 */
import { formatNumberUk } from "@sergeant/shared";
import { apiClient } from "../../../shared/api";
import { NUTRITION_STILL_LOADING } from "../../../modules/nutrition/lib/nutritionStillLoading";
import { loadPantries } from "../../../modules/nutrition/lib/nutritionStorage";
import {
  applyReceiptToPantry,
  buildReceiptPantryRows,
  findShoppingMatches,
  isReceiptPantryApplied,
} from "../../../modules/nutrition/lib/receiptPantry";
import {
  isReceiptAppliedAnywhere,
  reportReceiptPantryApplied,
} from "../../../modules/nutrition/lib/receiptPantryServerMark";
import type { ApplyReceiptToPantryAction, ChatActionResult } from "./types";

const LIST_CAP = 12;

function capped(names: readonly string[]): string {
  const shown = names.slice(0, LIST_CAP).join(", ");
  return names.length > LIST_CAP
    ? `${shown} (показано ${LIST_CAP} з ${formatNumberUk(names.length)})`
    : shown;
}

export async function applyReceiptToPantryChat(
  action: ApplyReceiptToPantryAction,
): Promise<ChatActionResult> {
  const id = Number(action.input?.receipt_id);
  if (!Number.isInteger(id) || id <= 0) {
    return "Потрібен receipt_id (id з list_finyk_items kind=receipts).";
  }
  if (isReceiptPantryApplied(id)) {
    return `Чек id:${id} уже додано в комору, повторно не додаю.`;
  }
  let receipt;
  try {
    receipt = (await apiClient.finyk.getReceipt(id)).receipt;
  } catch {
    return `Не вдалося отримати чек id:${id}. (для моделі: перелічи чеки через list_finyk_items kind=receipts і візьми id звідти)`;
  }
  if (isReceiptAppliedAnywhere(receipt)) {
    return `Чек id:${id} уже додано в комору з іншого пристрою, повторно не додаю.`;
  }
  const rows = buildReceiptPantryRows({
    items: receipt.items,
    pantries: loadPantries(),
  });
  const chosen = rows.filter((r) => r.checked);
  if (chosen.length === 0) {
    return `У чеку id:${id} нема продуктів, які варто класти в комору.`;
  }
  const matches = findShoppingMatches(chosen);
  const out = applyReceiptToPantry({
    receiptId: receipt.id,
    purchasedAt: receipt.purchasedAt,
    rows: chosen,
    crossOut: matches,
    source: "chat_tool",
  });
  if (!out.ok) {
    return out.reason === "stillLoading"
      ? NUTRITION_STILL_LOADING
      : `У чеку id:${id} нема що додавати.`;
  }
  reportReceiptPantryApplied(receipt.id);
  // Поруч обидві кількості: з «3 шт» могли купити одну, і людина має це
  // побачити, бо пункт уже закреслено.
  const crossed =
    out.crossedOut.length > 0
      ? ` Закреслено в списку покупок: ${capped(
          matches.map((m) =>
            m.needed
              ? `${m.name} (у списку ${m.needed}, у чеку ${m.bought})`
              : m.name,
          ),
        )}.`
      : "";
  return `Додано в комору з чека «${receipt.store}» (${formatNumberUk(out.added.length)}): ${capped(out.added)}.${crossed}`;
}
