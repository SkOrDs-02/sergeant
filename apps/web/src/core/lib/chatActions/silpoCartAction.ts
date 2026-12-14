/**
 * Last validated: 2026-12-14
 * Status: Active
 *
 * Виконавець `add_to_silpo_cart` (рішення власника 2026-12-14): кошик Сільпо
 * з чату. Той самий шлях, що аркуш «У кошик Сільпо» (`useSilpoCart`):
 * `cartPreview` (лише пошук) → дефолтний кандидат кожного рядка (перший
 * ДОСТУПНИЙ у філії) → `cartApply` рівно з цими позиціями.
 *
 * AI-DANGER: запис у ЗОВНІШНІЙ кошик. Згоду людини дає гейт підтвердження
 * (`TOOL_RISK.add_to_silpo_cart = "destructive"`) ДО виклику цього коду,
 * а діалог показує, що саме піде в кошик (`silpoCartConfirmSummary`). Тут
 * нічого не додається понад те, що названо: відсутні у філії й не знайдені
 * товари пропускаються й чесно перелічуються в результаті. Оформлення,
 * оплата й доставка лишаються в Сільпо (канон Їжі §8 п.2), `undo` немає.
 *
 * Без `items` джерело — «Купити» розрахованого списку покупок (комору
 * віднято, `calculateShoppingList`), а не сирий список: у кошик не їде те,
 * що картка показує як «Вже вдома».
 */
import { buildPlacedItems, type PantryItem } from "@sergeant/nutrition-domain";
import { formatMoneyFromKopecks } from "@sergeant/shared";
import { isApiError } from "@sergeant/api-client";
import { apiClient } from "../../../shared/api";
import type { SilpoCartMatchDto } from "../../../shared/api";
import { loadPantries } from "../../../modules/nutrition/lib/nutritionStorage";
import { loadShoppingList } from "../../../modules/nutrition/lib/shoppingListStorage";
import { getShoppingPantryMathEnabled } from "../../../modules/nutrition/lib/shoppingPantryMathToggle";
import {
  collectUncheckedShoppingItems,
  toSilpoPreviewItems,
  type SilpoCartSourceItem,
} from "../../../modules/nutrition/lib/silpoCartItems";
import {
  formatCartLineQty,
  isWeightedMatch,
  seedQty,
} from "../../../modules/nutrition/lib/silpoCartQty";
import { calculateShoppingList } from "../../../modules/nutrition/lib/shoppingToBuy";
import type { AddToSilpoCartAction, ChatActionResult } from "./types";

/** Стеля одного виклику: preview шле до 100, але чат не набирає кошик «на все». */
export const SILPO_CHAT_ITEMS_MAX = 60;
/** Стеля кількості одного товару з чату: 20 упаковок уже більше за тиждень. */
const QTY_MAX = 20;
/** Стеля ваги одного вагового товару з чату, кг. */
const WEIGHT_MAX_KG = 10;
const LIST_CAP = 20;

/** Той самий рядок, що й в аркуші кошика: `need` («300 г») лише для кількості. */
export type SilpoChatCartItem = SilpoCartSourceItem;

function clampQty(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(QTY_MAX, Math.round(n));
}

/**
 * Що саме покладемо в кошик: з `items` моделі або з «Купити» списку покупок.
 * Ту саму функцію кличе діалог згоди, тож людина погоджується рівно на цей
 * перелік.
 */
export function resolveSilpoCartItems(
  input: AddToSilpoCartAction["input"] | undefined,
  pantryItems: readonly PantryItem[] = buildPlacedItems(loadPantries()),
): SilpoChatCartItem[] {
  const raw = input?.items;
  if (Array.isArray(raw) && raw.length > 0) {
    const out: SilpoChatCartItem[] = [];
    for (const entry of raw) {
      if (!entry || typeof entry !== "object") continue;
      const rec = entry as Record<string, unknown>;
      const name = String(rec["name"] ?? "").trim();
      if (!name) continue;
      out.push({
        name: name.slice(0, 120),
        quantity: clampQty(rec["quantity"]),
      });
    }
    return out.slice(0, SILPO_CHAT_ITEMS_MAX);
  }
  const calculated = calculateShoppingList(
    loadShoppingList(),
    pantryItems,
    getShoppingPantryMathEnabled(),
  );
  // Той самий збір, що й у кнопки «У кошик Сільпо»: список після комори.
  return collectUncheckedShoppingItems(calculated)
    .map((i) => ({
      ...i,
      name: i.name.slice(0, 120),
      ...(i.quantity != null ? { quantity: clampQty(i.quantity) } : {}),
    }))
    .slice(0, SILPO_CHAT_ITEMS_MAX);
}

/** Опис для діалогу згоди: скільки товарів і які саме. */
export function silpoCartConfirmSummary(
  input: Record<string, unknown>,
): string | undefined {
  const items = resolveSilpoCartItems(input as AddToSilpoCartAction["input"]);
  if (items.length === 0) return "У списку покупок нічого купувати.";
  const shown = items
    .slice(0, 8)
    .map((i) =>
      i.quantity != null && i.quantity > 1
        ? `${i.name} ×${i.quantity}`
        : i.need
          ? `${i.name} ${i.need}`
          : i.name,
    )
    .join(", ");
  const more = items.length > 8 ? ` і ще ${items.length - 8}` : "";
  return `Товарів: ${items.length}. ${shown}${more}. Оформлення й оплата лишаються в Сільпо.`;
}

function pickDefaultMatch(
  matches: readonly SilpoCartMatchDto[],
): SilpoCartMatchDto | undefined {
  return matches.find((m) => m.available) ?? matches[0];
}

/**
 * Відмова починається з «Не вдалося»: картка чату читає провал за префіксом
 * (`isFailureResult`), інакше під «Сільпо не підключено» стояло б «Виконано».
 */
function errorMessage(err: unknown): string {
  const code =
    isApiError(err) && err.body && typeof err.body === "object"
      ? (err.body as { code?: unknown }).code
      : undefined;
  switch (code) {
    case "SILPO_NOT_CONNECTED":
      return "Не вдалося покласти в кошик: Сільпо не підключено. Підключити можна в Налаштуваннях, розділ «Сільпо».";
    case "SILPO_REAUTH_REQUIRED":
      return "Не вдалося покласти в кошик: вхід у Сільпо застарів. Увійди в Сільпо знову в Налаштуваннях.";
    case "SILPO_RATE_LIMITED":
      return "Не вдалося покласти в кошик: Сільпо просить зачекати. Спробуй за хвилину.";
    default:
      return "Не вдалося покласти в кошик: Сільпо зараз недоступне. Спробуй трохи пізніше.";
  }
}

function money(kop: number): string {
  return formatMoneyFromKopecks(kop);
}

export async function addToSilpoCartChat(
  action: AddToSilpoCartAction,
): Promise<ChatActionResult> {
  const items = resolveSilpoCartItems(action.input);
  if (items.length === 0) {
    return "Немає що класти в кошик: у списку покупок нічого купувати. (для моделі: запропонуй скласти список через build_shopping_list або назви товари в items)";
  }

  let preview;
  try {
    preview = await apiClient.silpo.cartPreview(toSilpoPreviewItems(items));
  } catch (err) {
    return errorMessage(err);
  }

  const selections: Array<{ lagerId: string; quantity: number }> = [];
  const added: string[] = [];
  const unmatched: string[] = [];
  const unavailable: string[] = [];
  preview.results.forEach((r, idx) => {
    const item = items[idx];
    const query = item?.name ?? r.query;
    const match = r.unmatched ? undefined : pickDefaultMatch(r.matches);
    if (!match) {
      unmatched.push(query);
      return;
    }
    if (!match.available) {
      unavailable.push(match.name);
      return;
    }
    // Як в аркуші кошика: ваговий товар у кілограмах з потреби списку,
    // фасований в упаковках за `displayRatio` (`seedQty`).
    const seeded = seedQty(match, item?.need, item?.quantity);
    const quantity = Math.min(
      isWeightedMatch(match) ? WEIGHT_MAX_KG : QTY_MAX,
      seeded,
    );
    selections.push({ lagerId: match.lagerId, quantity });
    added.push(
      `${match.name} ×${formatCartLineQty(quantity)} ${match.unit} (${money(Math.round(match.priceKop * quantity))})`,
    );
  });

  const tail = [
    unavailable.length > 0
      ? ` Немає у твоїй філії, не клав: ${unavailable.slice(0, LIST_CAP).join(", ")}.`
      : "",
    unmatched.length > 0
      ? ` Без збігу в Сільпо: ${unmatched.slice(0, LIST_CAP).join(", ")}.`
      : "",
  ].join("");

  if (selections.length === 0) {
    return `Не вдалося нічого покласти в кошик Сільпо.${tail}`;
  }

  let cart;
  try {
    cart = await apiClient.silpo.cartApply(selections);
  } catch (err) {
    return errorMessage(err);
  }

  const shown = added.slice(0, LIST_CAP).join("; ");
  const more =
    added.length > LIST_CAP ? ` і ще ${added.length - LIST_CAP}` : "";
  const total =
    cart.totalKop != null ? ` Разом у кошику: ${money(cart.totalKop)}.` : "";
  return `Поклав у кошик Сільпо (${added.length}): ${shown}${more}.${total}${tail} Оформлення й оплата в застосунку чи на сайті Сільпо.`;
}
