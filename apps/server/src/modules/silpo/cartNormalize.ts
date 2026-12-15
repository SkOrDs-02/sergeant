import { z } from "zod";
import { foldApostrophes, safeSilpoHref } from "@sergeant/shared";

/**
 * Pure (no I/O, no logger) parsing/normalization for the "build a Silpo cart
 * from a shopping list" flow (spec `docs/work/specs/
 * silpo-mcp-integration.md` § Track G). Split out of `cart.ts` per Hard Rule
 * #18 (module-size discipline) — everything here is a plain function, unit
 * tested directly without mocking `mcpClient`/`db`.
 *
 * Every raw schema stays `.passthrough()` per `mcpClient.ts`'s contract-belt
 * convention (spec § "Дрейф схеми tools"): a hit/line that doesn't parse is
 * DROPPED by the caller, never thrown.
 */

// ─────────────────────────── Opaque cart-selection token ────────────────────

/**
 * `silpo_add_or_update_cart_products` requires `{productId, companyId,
 * branchId, quantity}` per line — but `SilpoCartMatchDtoSchema` (Hard Rule
 * #3, `@sergeant/shared`) only exposes a single `lagerId` string per match,
 * so the client can echo a selection back on `/cart/apply` without the
 * server keeping any preview-session state. `lagerId` is that triplet,
 * base64url-encoded as JSON — an OPAQUE token from the client's point of
 * view (never parsed/constructed client-side, only echoed).
 */
export interface SelectionRef {
  productId: string;
  companyId: string;
  branchId: string;
}

export function encodeLagerId(ref: SelectionRef): string {
  return Buffer.from(JSON.stringify(ref), "utf8").toString("base64url");
}

/** Returns `null` (never throws) for a malformed/tampered/foreign token — the caller maps that to a 400, not a crash. */
export function decodeLagerId(token: string): SelectionRef | null {
  try {
    const parsed: unknown = JSON.parse(
      Buffer.from(token, "base64url").toString("utf8"),
    );
    if (
      parsed !== null &&
      typeof parsed === "object" &&
      typeof (parsed as Record<string, unknown>)["productId"] === "string" &&
      typeof (parsed as Record<string, unknown>)["companyId"] === "string" &&
      typeof (parsed as Record<string, unknown>)["branchId"] === "string"
    ) {
      return parsed as SelectionRef;
    }
    return null;
  } catch {
    return null;
  }
}

// ─────────────────────────────── Shared helpers ──────────────────────────────

/** Same UAH→kopiykas convention as `receipts.ts::uahToKop` (reimplemented locally to keep this module import-free of `receipts.ts`). */
function uahToKop(uah: number): number {
  return Math.round(uah * 100);
}

/**
 * `"500г"` → `"г"`, `"10 шт"` → `"шт"`, `"1,5л"` → `"л"`. Falls back to
 * `"кг"`/`"шт"` from the catalog `weighted` flag when `displayRatio` is
 * absent or unparseable — mirrors `foodSource.ts::parseDisplayRatio`'s
 * regex, reimplemented locally (that helper isn't exported for reuse).
 */
export function deriveUnit(
  displayRatio: string | null | undefined,
  weighted: boolean | undefined,
): string {
  if (displayRatio) {
    const m = /^([\d.,]+)\s*(.+)$/.exec(displayRatio.trim());
    const unit = m?.[2]?.trim();
    if (unit) return unit;
  }
  return weighted ? "кг" : "шт";
}

/** Крок із хіта: число або числовий рядок («0.1», «0,5»), інакше `null`. */
export function parseCatalogStep(value: unknown): number | null {
  const n =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Number(value.trim().replace(",", "."))
        : Number.NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

// ──────────────────── Raw shapes — silpo_find_products_batch ────────────────

/**
 * `queries[].products[]` hit (спайк §0 shape, see `tools-list.json`).
 *
 * Кожне поле з `.catch(undefined)`: поле незнайомої форми стає «немає», а
 * не валить увесь хіт. Хіт без потрібного для запису поля далі відкидає
 * `evaluateCartMatch` із названою причиною (`no_price` тощо), а не
 * безіменна `schema`. Живий каталог не збігається з типами `tools-list.json`
 * (2026-12-14: суворий `step` дав «Не знайшлось у Сільпо» на кожен рядок).
 */
export const RawCartCatalogHitSchema = z
  .object({
    id: z.string().optional().catch(undefined),
    name: z.string().optional().catch(undefined),
    price: z.number().optional().catch(undefined), // UAH
    /**
     * Ціна ДО акції, UAH. Приходить у тому самому хіті
     * `silpo_find_products_batch`, який ми вже робимо для прев'ю — тобто
     * знижка не коштує жодного додаткового MCP-виклику.
     */
    oldPrice: z.number().nullable().optional().catch(undefined),
    /**
     * Наявність у філії. Теж приходить у хіті пошуку, і теж досі
     * викидалась — через що в кошик можна було покласти те, чого немає,
     * і дізнатись про це вже в застосунку Сільпо.
     */
    available: z.boolean().optional().catch(undefined),
    stock: z.number().optional().catch(undefined),
    companyId: z.string().nullable().optional().catch(undefined),
    branchId: z.string().nullable().optional().catch(undefined),
    weighted: z.boolean().optional().catch(undefined),
    /**
     * Мінімальний крок кількості в кошику; для вагових це кілограми.
     * Свідомо `unknown`: це лише підказка степеру, і хіт не можна відкидати
     * через її форму.
     */
    step: z.unknown().optional().catch(undefined),
    displayRatio: z.string().nullable().optional().catch(undefined),
  })
  .passthrough();
export type RawCartCatalogHit = z.infer<typeof RawCartCatalogHitSchema>;

export const BatchEnvelopeSchema = z
  .object({
    queries: z
      .array(
        z
          .object({
            query: z.string().optional(),
            totalFound: z.number().optional(),
            products: z.array(z.unknown()).optional(),
          })
          .passthrough(),
      )
      .optional(),
  })
  .passthrough();
export type RawBatchQuery = NonNullable<
  z.infer<typeof BatchEnvelopeSchema>["queries"]
>[number];

/**
 * Мінімальна знижка, яку варто показувати: 1%. Нижче цього клієнтське
 * `Math.round(...)` дає «−0%», тобто значок, який нічого не повідомляє,
 * але виглядає як акція.
 */
const MIN_PROMO_FRACTION = 0.01;

function isNotablePromo(
  oldPrice: number | null | undefined,
  price: number,
): oldPrice is number {
  if (oldPrice == null || oldPrice <= price) return false;
  // price === 0 (промо-подарунок) — знижка 100%, показуємо.
  if (price <= 0) return true;
  return (oldPrice - price) / oldPrice >= MIN_PROMO_FRACTION;
}

export interface CartMatch {
  lagerId: string;
  name: string;
  priceKop: number;
  /**
   * Ціна до акції в копійках, або `null` коли акції немає.
   *
   * Заповнюється лише коли знижка ПОМІТНА — щонайменше
   * {@link MIN_PROMO_FRACTION}. Спершу тут стояло просто «строго більша за
   * поточну», і цього виявилось замало: різниця в десять копійок на сотні
   * гривень проходила гейт, а `Math.round` у клієнті перетворював її на
   * «−0%». Сільпо шле і рівний `oldPrice` (технічний слід перецінки), і
   * такі копійчані хвости, тож поріг має жити тут — один раз, а не в
   * кожного споживача DTO.
   */
  oldPriceKop: number | null;
  /**
   * `false` — товару немає у філії. Позиція лишається у видачі (людина має
   * бачити, що продукт існує, просто закінчився), але прев'ю не відмічає
   * її за замовчуванням.
   *
   * Дефолт `true`: поле опційне, і мовчазна відсутність не мусить читатись
   * як «немає в наявності» — це зробило б увесь список сірим на першому ж
   * дрейфі схеми.
   */
  available: boolean;
  unit: string;
  displayRatio: string | null;
  /**
   * Ваговий товар (мʼясо, риба на вагу). Тоді `priceKop` це ціна за
   * кілограм, кількість у кошику теж у кілограмах, а `displayRatio` лише
   * одиниця, за яку Сільпо показує ціну на сайті («100г»), а не вміст
   * упаковки. Звірено 2026-12-14: філе стегна Епікур, на сайті 32,40 ₴ за
   * 100 г, у хіті `price` 324. Немає поля = Сільпо його не дав (невідомо).
   */
  weighted?: boolean;
  /** Крок кількості з каталогу (`step`), `null` коли Сільпо його не дав. */
  step: number | null;
}

/**
 * Чому хіт не став матчем. Окремий тип, а не рядок, бо за ним лічать у
 * логах (`cart.ts`): «скільки хітів і чому відпало» мусить мати закритий
 * набір причин, інакше лічильник розповзається на довільні тексти.
 */
export type CartHitDropReason =
  "no_id" | "no_name" | "no_price" | "no_company_id" | "no_branch_id";

export interface NormalizeCartMatchOptions {
  /**
   * Філія, у якій робився пошук. Tool віддає `branchId` nullable, а пошук
   * ішов саме по цій філії, тож `null` у хіті безпечно читати як «ця сама».
   * `companyId` так підставити не можна — у контексті запиту його немає.
   */
  fallbackBranchId?: string | undefined;
}

export type CartMatchOutcome =
  | { ok: true; match: CartMatch; branchFilled: boolean }
  | { ok: false; reason: CartHitDropReason };

/**
 * Normalizes one catalog hit into a client-facing match, or says why not.
 * A hit missing any field the CART-WRITE path needs
 * (`id`/`companyId`/`branchId` → the `lagerId` triplet, `name`, `price`) is
 * dropped — a hit usable only for display but not for `/cart/apply` is worse
 * than no hit (it would 400 later with no way for the user to know why).
 * Never throws.
 */
export function evaluateCartMatch(
  raw: RawCartCatalogHit,
  opts: NormalizeCartMatchOptions = {},
): CartMatchOutcome {
  if (!raw.id) return { ok: false, reason: "no_id" };
  if (!raw.name) return { ok: false, reason: "no_name" };
  if (raw.price === undefined) return { ok: false, reason: "no_price" };
  if (!raw.companyId) return { ok: false, reason: "no_company_id" };
  const branchFilled = !raw.branchId && !!opts.fallbackBranchId;
  const branchId = raw.branchId || opts.fallbackBranchId;
  if (!branchId) return { ok: false, reason: "no_branch_id" };
  return {
    ok: true,
    branchFilled,
    match: {
      lagerId: encodeLagerId({
        productId: raw.id,
        companyId: raw.companyId,
        branchId,
      }),
      name: raw.name,
      priceKop: uahToKop(raw.price),
      oldPriceKop: isNotablePromo(raw.oldPrice, raw.price)
        ? uahToKop(raw.oldPrice)
        : null,
      // `stock: 0` — теж «немає», навіть коли прапорець мовчить.
      available: raw.available !== false && raw.stock !== 0,
      unit: deriveUnit(raw.displayRatio, raw.weighted),
      displayRatio: raw.displayRatio ?? null,
      // Відсутній прапорець лишається невідомим, а не `false`: клієнт рахує
      // упаковки лише за явного «не ваговий».
      ...(raw.weighted !== undefined ? { weighted: raw.weighted } : {}),
      step: parseCatalogStep(raw.step),
    },
  };
}

/** {@link evaluateCartMatch} без причини відмови: матч або `null`. */
export function normalizeCartMatch(
  raw: RawCartCatalogHit,
  opts: NormalizeCartMatchOptions = {},
): CartMatch | null {
  const outcome = evaluateCartMatch(raw, opts);
  return outcome.ok ? outcome.match : null;
}

/**
 * Ключ, за яким текст запиту зіставляється з рядком списку: NFC, єдиний
 * апостроф, схлопнуті пробіли, без регістру. Сільпо ехоїть `query` не
 * обовʼязково дослівно (регістр, пробіли, форма апострофа чи Unicode-форма
 * літер можуть змінитись), а точне `===` тоді мовчки віддавало рядок як
 * «не знайдено», хоча хіти були.
 */
export function queryMatchKey(text: string): string {
  return foldApostrophes(text.normalize("NFC"))
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

// ──────────────────── Raw shapes — cart read (get_my_shopping_cart) ─────────

export const CartRefSchema = z
  .object({
    shoppingCartId: z.string().optional(),
    // З грудня 2026 документація Сільпо описує `exists: false` для людини без
    // активного кошика (тоді кошик створює `silpo_create_shopping_cart`). У
    // фікстурі `tools-list.json` поля ще немає, тож читаємо поблажливо.
    exists: z.boolean().optional().catch(undefined),
  })
  .passthrough();

// ───────────────── Raw shapes — get_shopping_cart_by_id (`cart`) ────────────

const RawCartProductLineSchema = z
  .object({
    name: z.string().optional(),
    price: z.number().optional(), // UAH, unit price
    quantity: z.number().optional(),
    subtotal: z.number().optional(), // UAH, line total
  })
  .passthrough();

const RawCartCalculationSchema = z
  .object({
    total: z.number().optional(), // UAH, before discounts
    totalAfterDiscounts: z.number().optional(), // UAH, what the user pays
  })
  .passthrough();

const RawCartSchema = z
  .object({
    shipments: z
      .array(
        z.object({ products: z.array(z.unknown()).optional() }).passthrough(),
      )
      .optional(),
    calculation: RawCartCalculationSchema.optional(),
  })
  .passthrough();

export const CartDetailEnvelopeSchema = z
  .object({
    cart: z.unknown().optional(),
    checkoutWebLink: z.string().optional(),
  })
  .passthrough();

export interface CartItem {
  name: string;
  quantity: number;
  priceKop: number;
  subtotalKop: number;
}

export interface NormalizedCart {
  items: CartItem[];
  totalKop: number | null;
  cartUrl: string | null;
}

export interface CartDetailNormalizeResult {
  cart: NormalizedCart;
  /** Count of `shipments[].products[]` lines dropped for missing fields — the caller logs this, never throws on it. */
  itemsDropped: number;
}

/**
 * Normalizes the FULL `{success, cart, checkoutWebLink}` envelope returned
 * by `silpo_get_shopping_cart_by_id`. Returns `null` only when the envelope
 * itself (or its `cart` object) is unparseable — a genuine schema-drift the
 * caller must surface as a degraded (never crashing) error. Individual line
 * items that don't parse are dropped and counted in `itemsDropped` instead.
 */
export function normalizeCartDetail(
  raw: unknown,
): CartDetailNormalizeResult | null {
  const envelope = CartDetailEnvelopeSchema.safeParse(raw);
  if (!envelope.success) return null;

  const cartParsed = RawCartSchema.safeParse(envelope.data.cart);
  if (!cartParsed.success) return null;

  const rawLines = (cartParsed.data.shipments ?? []).flatMap(
    (s) => s.products ?? [],
  );

  let itemsDropped = 0;
  const items: CartItem[] = [];
  for (const rawLine of rawLines) {
    const parsed = RawCartProductLineSchema.safeParse(rawLine);
    if (!parsed.success) {
      itemsDropped++;
      continue;
    }
    const { name, price, quantity, subtotal } = parsed.data;
    if (!name || price === undefined || quantity === undefined) {
      itemsDropped++;
      continue;
    }
    items.push({
      name,
      quantity,
      priceKop: uahToKop(price),
      subtotalKop: uahToKop(subtotal ?? price * quantity),
    });
  }

  const calc = cartParsed.data.calculation;
  const totalUah = calc?.totalAfterDiscounts ?? calc?.total;

  return {
    cart: {
      items,
      totalKop: totalUah !== undefined ? uahToKop(totalUah) : null,
      // sec-29: upstream-рядок іде клієнту в `<a href>`. Лише https на
      // хостах Сільпо; `javascript:`, чужий хост чи сміття — `null`
      // (кнопку «Відкрити кошик» клієнт тоді ховає), а не помилка кошика.
      cartUrl: safeSilpoHref(envelope.data.checkoutWebLink),
    },
    itemsDropped,
  };
}

/** Той самий UUID-патерн, що в `inputSchema` тул кошика (`tools-list.json`). */
const SILPO_UUID_RE =
  /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/;

/**
 * Форма запиту `silpo_add_or_update_cart_products` без жодного значення:
 * скільки рядків, скільки id не проходять UUID-патерн тули, скільки дробових
 * кількостей. Йде в Sentry поруч із `issues`, коли Сільпо відкинув запит, щоб
 * відрізнити «наші id не того формату» від «не та кількість» (Hard Rule #21:
 * лише лічильники).
 */
export function describeApplyArgs(
  shoppingCartId: string,
  lines: Array<{ ref: SelectionRef; quantity: number }>,
  cartExists?: boolean,
): string {
  const notUuid = (pick: (ref: SelectionRef) => string) =>
    lines.filter(({ ref }) => !SILPO_UUID_RE.test(pick(ref))).length;
  const fractional = lines.filter(
    ({ quantity }) => !Number.isInteger(quantity),
  ).length;
  return [
    `lines=${lines.length}`,
    `cartIdUuid=${SILPO_UUID_RE.test(shoppingCartId) ? 1 : 0}`,
    `cartExists=${cartExists === undefined ? "?" : cartExists ? 1 : 0}`,
    `productIdNotUuid=${notUuid((r) => r.productId)}`,
    `companyIdNotUuid=${notUuid((r) => r.companyId)}`,
    `branchIdNotUuid=${notUuid((r) => r.branchId)}`,
    `fractionalQty=${fractional}`,
  ].join(" ");
}
