import { z } from "zod";
import * as Sentry from "@sentry/node";
import { query as defaultQuery } from "../../db.js";
import { logger } from "../../obs/logger.js";
import { ValidationError } from "../../obs/errors.js";
import { callMcpTool, listMcpTools, type McpResult } from "./mcpClient.js";
import {
  annotateToolError,
  buildWriteArgs,
  describeSchemaShape,
  looksLikeToolNotFound,
  planWriteGroups,
  summarizeTools,
  writeLinesOneByOne,
  type WriteLine,
} from "./cartWrite.js";
import { callWithFreshAccessToken, type QueryFn } from "./tokenStore.js";
import { resolveBranchContext } from "./branchContext.js";
import { silpoErrorToAppError } from "./receipts.js";
import {
  BatchEnvelopeSchema,
  CartRefSchema,
  RawCartCatalogHitSchema,
  decodeLagerId,
  describeApplyArgs,
  evaluateCartMatch,
  normalizeCartDetail,
  queryMatchKey,
  type CartHitDropReason,
  type CartMatch,
  type NormalizedCart,
  type RawBatchQuery,
  type SelectionRef,
} from "./cartNormalize.js";

/**
 * "Зібрати кошик у Сільпо зі списку покупок" (Track G — spec
 * `docs/work/specs/silpo-mcp-integration.md`). Three entry
 * points: `previewCart` (search only, no write), `applyCart` (confirm-
 * before-write — adds EXACTLY the passed `{lagerId, quantity}` pairs, never
 * more), `getCart` (read current state). All three THROW a mapped
 * `AppError` (via `silpoErrorToAppError`, reused from `receipts.ts`) on any
 * connection/upstream failure — same convention as `pullAndSyncReceipts`:
 * this is an explicit user-triggered action, so a clean 4xx/5xx is correct,
 * not a swallowed staleness banner (that principle governs BACKGROUND
 * degradation like `foodSource.ts`, not a button the user just pressed).
 */

// ────────────────────────── Preview (search, no write) ──────────────────────

export interface CartPreviewInput {
  name: string;
  quantity?: number | undefined;
}

export interface CartPreviewResult {
  query: string;
  matches: CartMatch[];
  unmatched: boolean;
}

/** `silpo_find_products_batch` caps `products` at 30 per call — chunk larger shopping lists (route allows up to 100 items). */
const BATCH_CHUNK_SIZE = 30;
/** Top candidate + up to 2 alternatives, per spec. */
const MATCHES_PER_QUERY = 3;
/**
 * Скільки хітів просимо в Сільпо на ОДИН запит. Більше за
 * {@link MATCHES_PER_QUERY} навмисно: `normalizeCartMatch` відкидає хіти без
 * `companyId`/`branchId` (tool віддає їх nullable), і з `limit: 3` три
 * непридатні хіти поспіль давали «Не знайшлось у Сільпо» для товару, який у
 * Сільпо є. Беремо запас і лишаємо перші три ПРИДАТНІ. Менше за дефолт tool-а
 * (30), тож відповідь на 30 запитів не розростається.
 */
const SEARCH_LIMIT_PER_QUERY = 10;

interface PreviewFetch {
  queries: RawBatchQuery[];
  /** Філія, по якій шукали: нею заповнюється `null` branchId у хіті. */
  branchId: string;
}

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

function makeFetchPreviewQueries(
  userId: string,
  names: string[],
): (accessToken: string) => Promise<McpResult<PreviewFetch>> {
  return async (accessToken) => {
    const ctx = await resolveBranchContext(userId, accessToken);
    if (!ctx.ok) return ctx;

    // Чанки йдуть паралельно, не послідовно: список на 100 позицій — це 4
    // виклики по 30, і послідовно вони складались у чотири RTT підряд перед
    // тим, як людина побачить превʼю. Порядок результатів зберігає
    // `Promise.all`, а `buildPreviewResults` матчить за текстом запиту, і
    // лише як крайній випадок за порядком (див. його doc). Стеля
    // паралелізму — сам розмір списку (роут ріже його на 100 позиціях =
    // максимум 4 одночасні виклики), тож окремий семафор тут був би
    // зайвою деталлю.
    const batches = await Promise.all(
      chunk(names, BATCH_CHUNK_SIZE).map((group) =>
        callMcpTool({
          accessToken,
          toolName: "silpo_find_products_batch",
          args: {
            branchId: ctx.data.branchId,
            deliveryType: ctx.data.deliveryType,
            timeslotStart: ctx.data.timeslotStart,
            timeslotEnd: ctx.data.timeslotEnd,
            products: group,
            limit: SEARCH_LIMIT_PER_QUERY,
          },
          schema: BatchEnvelopeSchema,
        }),
      ),
    );

    const allQueries: RawBatchQuery[] = [];
    for (const batch of batches) {
      // Перша ж невдача — загальна: превʼю з дірою гірше за чесну помилку,
      // бо людина підтверджує запис у кошик саме за цим списком.
      if (!batch.ok) return batch;
      allQueries.push(...(batch.data.queries ?? []));
    }
    return {
      ok: true,
      data: { queries: allQueries, branchId: ctx.data.branchId },
    };
  };
}

type DropCounts = Partial<Record<CartHitDropReason | "schema", number>>;

/**
 * Підсумок прев'ю для діагностики: лише лічильники й імена ключів схеми,
 * жодних назв товарів чи значень із каталогу (Hard Rule #21).
 */
export interface PreviewStats {
  /** Скільки хітів Сільпо віддало по всіх рядках. */
  received: number;
  kept: number;
  dropped: DropCounts;
  /** Рядки, для яких у відповіді не знайшлось запису `queries[]`. */
  missingQueries: number;
  /** Ключі першого запису `queries[]` і першого хіта: видно дрейф формату. */
  queryKeys: string[];
  hitKeys: string[];
}

export interface BuildPreviewOptions {
  /** Філія пошуку — підставляється замість `null` branchId у хіті. */
  fallbackBranchId?: string | undefined;
  /** Куди скласти підсумок для діагностики; заповнюється на місці. */
  stats?: PreviewStats;
}

export function emptyPreviewStats(): PreviewStats {
  return {
    received: 0,
    kept: 0,
    dropped: {},
    missingQueries: 0,
    queryKeys: [],
    hitKeys: [],
  };
}

function keysOf(value: unknown): string[] {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? Object.keys(value).sort()
    : [];
}

/**
 * Matches request items back to raw `queries[]` entries and keeps the first
 * {@link MATCHES_PER_QUERY} USABLE hits of each.
 *
 * Matching is by query text, not by array index (each raw entry consumed at
 * most once): a provider-side reorder or a duplicate shopping-list line must
 * never silently swap results across two different lines. The text is
 * compared through {@link queryMatchKey} (NFC, apostrophes, whitespace,
 * case) because Silpo does not necessarily echo `query` verbatim, and an
 * exact `===` used to turn such a line into «не знайшлось» despite hits.
 *
 * Positional fallback is the last resort and deliberately narrow: only when
 * the batch returned exactly as many queries as were asked (so the order is
 * plausibly preserved), and only between the items and the raw entries that
 * NOBODY claimed by text — paired in order. An entry claimed by text is never
 * touched, so a fallback cannot steal a result from a line that matched. A
 * line with no corresponding raw entry (schema drift / dropped by Silpo)
 * degrades to `unmatched: true`, never a crash.
 *
 * Логи — лише лічильники й індекси рядків: назви товарів зі списку покупок
 * в лог не йдуть (Hard Rule #21).
 */
export function buildPreviewResults(
  items: CartPreviewInput[],
  rawQueries: RawBatchQuery[],
  opts: BuildPreviewOptions = {},
): CartPreviewResult[] {
  const names = items.map((item) => item.name.trim());
  const consumed = rawQueries.map(() => false);
  const assigned: Array<RawBatchQuery | undefined> = names.map(() => undefined);

  // Прохід 1: за текстом запиту.
  names.forEach((name, i) => {
    const key = queryMatchKey(name);
    const idx = rawQueries.findIndex(
      (q, j) =>
        !consumed[j] && q.query !== undefined && queryMatchKey(q.query) === key,
    );
    if (idx >= 0) {
      consumed[idx] = true;
      assigned[i] = rawQueries[idx];
    }
  });

  // Прохід 2: за порядком, лише коли кількість збіглась, і лише між тим, що
  // за текстом не взяв ніхто (лишки рівні за кількістю, бо загальні рівні).
  let positionalFallbacks = 0;
  if (rawQueries.length === names.length) {
    const freeRaw: number[] = [];
    consumed.forEach((taken, j) => {
      if (!taken) freeRaw.push(j);
    });
    let next = 0;
    names.forEach((_, i) => {
      if (assigned[i]) return;
      const j = freeRaw[next++];
      if (j === undefined) return;
      consumed[j] = true;
      assigned[i] = rawQueries[j];
      positionalFallbacks++;
    });
  }
  if (positionalFallbacks > 0) {
    logger.warn({
      msg: "silpo_cart_preview_query_positional_fallback",
      items: names.length,
      rawQueries: rawQueries.length,
      positionalFallbacks,
    });
  }

  const stats = opts.stats;
  if (stats) {
    stats.queryKeys = keysOf(rawQueries[0]);
    const firstHit = rawQueries.find((q) => (q.products?.length ?? 0) > 0)
      ?.products?.[0];
    stats.hitKeys = keysOf(firstHit);
  }

  return names.map((name, itemIndex) => {
    const found = assigned[itemIndex];
    if (!found) {
      if (stats) stats.missingQueries++;
      logger.warn({
        msg: "silpo_cart_preview_query_missing",
        itemIndex,
        items: names.length,
        rawQueries: rawQueries.length,
      });
      return { query: name, matches: [], unmatched: true };
    }

    const matches: CartMatch[] = [];
    const received = found.products?.length ?? 0;
    const dropped: DropCounts = {};
    let examined = 0;
    let branchFilled = 0;
    const drop = (reason: CartHitDropReason | "schema") => {
      dropped[reason] = (dropped[reason] ?? 0) + 1;
    };
    for (const raw of found.products ?? []) {
      examined++;
      const parsed = RawCartCatalogHitSchema.safeParse(raw);
      if (!parsed.success) {
        drop("schema");
        continue;
      }
      const outcome = evaluateCartMatch(parsed.data, {
        fallbackBranchId: opts.fallbackBranchId,
      });
      if (!outcome.ok) {
        drop(outcome.reason);
        continue;
      }
      if (outcome.branchFilled) branchFilled++;
      matches.push(outcome.match);
      if (matches.length >= MATCHES_PER_QUERY) break;
    }

    if (stats) {
      stats.received += received;
      stats.kept += matches.length;
      for (const [reason, n] of Object.entries(dropped)) {
        const key = reason as keyof DropCounts;
        stats.dropped[key] = (stats.dropped[key] ?? 0) + (n ?? 0);
      }
    }

    const droppedTotal = examined - matches.length;
    if (droppedTotal > 0 || branchFilled > 0) {
      // `warn`, коли рядок лишився без жодного матчу попри наявні хіти
      // (саме так виглядав «Хліб — Не знайшлось»); `info`, коли відпала лише
      // частина або лише добудовано branchId.
      const level = matches.length === 0 && received > 0 ? "warn" : "info";
      logger[level]({
        msg: "silpo_cart_preview_hits_dropped",
        itemIndex,
        received,
        examined,
        kept: matches.length,
        dropped,
        branchFilled,
      });
    }

    return { query: name, matches, unmatched: matches.length === 0 };
  });
}

/** `POST /api/silpo/cart/preview` orchestration — search only, never writes. */
export async function previewCart(
  userId: string,
  items: CartPreviewInput[],
  deps: { query?: QueryFn } = {},
): Promise<CartPreviewResult[]> {
  const names = items.map((i) => i.name.trim());
  const call = await callWithFreshAccessToken(
    userId,
    makeFetchPreviewQueries(userId, names),
    { query: deps.query ?? defaultQuery },
  );
  if (!call.ok) throw silpoErrorToAppError(call.error);
  const stats = emptyPreviewStats();
  const results = buildPreviewResults(items, call.data.queries, {
    fallbackBranchId: call.data.branchId,
    stats,
  });
  if (items.length > 0 && stats.kept === 0) reportEmptyPreview(items, stats);
  return results;
}

/**
 * Прев'ю без жодного матчу: людина бачить «Не знайшлось у Сільпо» на кожен
 * рядок, а pino-лог до Sentry не доходить. 2026-12-14 так прод простояв
 * кілька годин без жодного сліду. Лише лічильники й імена ключів.
 */
function reportEmptyPreview(
  items: CartPreviewInput[],
  stats: PreviewStats,
): void {
  logger.warn({
    msg: "silpo_cart_preview_empty",
    items: items.length,
    ...stats,
  });
  try {
    Sentry.captureMessage("Silpo cart preview found nothing", {
      level: "warning",
      tags: { integration: "silpo", kind: "preview_empty" },
      fingerprint: ["silpo-cart-preview-empty"],
      extra: { items: items.length, ...stats },
    });
  } catch {
    /* Sentry ніколи не має ламати прев'ю */
  }
}

/** Частину товарів Сільпо не взяв: лише форма й безпечні підказки (Hard Rule #21). */
function reportPartialRefusal(extra: Record<string, string>): void {
  logger.warn({ msg: "silpo_cart_apply_partial", ...extra });
  try {
    Sentry.captureMessage("Silpo cart apply partially refused", {
      level: "warning",
      tags: { integration: "silpo", kind: "apply_partial" },
      fingerprint: ["silpo-cart-apply-partial"],
      extra,
    });
  } catch {
    /* Sentry ніколи не має ламати запис у кошик */
  }
}

// ───────────────────────────── Cart read (shared) ────────────────────────────

async function fetchNormalizedCart(
  accessToken: string,
  shoppingCartId: string,
): Promise<McpResult<NormalizedCart>> {
  const detail = await callMcpTool({
    accessToken,
    toolName: "silpo_get_shopping_cart_by_id",
    args: { shoppingCartId },
    // Permissive on purpose: `normalizeCartDetail` does the real (degrading,
    // never-throwing) parsing below — `callMcpTool` would otherwise reject
    // the whole call on the FIRST unrecognized field.
    schema: z.unknown(),
  });
  if (!detail.ok) return detail;

  const normalized = normalizeCartDetail(detail.data);
  if (!normalized) {
    logger.warn({ msg: "silpo_cart_detail_unparseable" });
    return {
      ok: false,
      error: {
        kind: "schema_drift",
        message: "Не вдалося розібрати відповідь кошика Сільпо",
      },
    };
  }
  if (normalized.itemsDropped > 0) {
    logger.warn({
      msg: "silpo_cart_items_dropped",
      count: normalized.itemsDropped,
    });
  }
  return { ok: true, data: normalized.cart };
}

/** `GET /api/silpo/cart`. An account with no cart yet (no prior search/order) degrades to an empty cart, not an error. */
export async function getCart(
  userId: string,
  deps: { query?: QueryFn } = {},
): Promise<NormalizedCart> {
  const call = await callWithFreshAccessToken(
    userId,
    async (accessToken) => {
      const cartRef = await callMcpTool({
        accessToken,
        toolName: "silpo_get_my_shopping_cart",
        args: {},
        schema: CartRefSchema,
      });
      if (!cartRef.ok) return cartRef;
      const shoppingCartId = cartRef.data.shoppingCartId;
      if (!shoppingCartId) {
        const empty: NormalizedCart = { items: [], totalKop: 0, cartUrl: null };
        return { ok: true, data: empty };
      }
      return fetchNormalizedCart(accessToken, shoppingCartId);
    },
    { query: deps.query ?? defaultQuery },
  );
  if (!call.ok) throw silpoErrorToAppError(call.error);
  return call.data;
}

// ──────────────────────── Apply (confirm-before-write) ───────────────────────

export interface CartSelectionInput {
  lagerId: string;
  quantity: number;
}

/** Скільки позицій іде в один виклик тули запису в кошик. */
export const APPLY_CHUNK_SIZE = 20;

/** Дедлайн `tools/list` перед записом: зависання Сільпо не тримає відповідь. */
const TOOLS_LIST_DEADLINE_MS = 5_000;

/**
 * Один товар один раз: два рядки списку, що зійшлись на той самий товар,
 * дають суму кількостей (REPLACE-запис інакше лишив би лише останню). Кількість
 * округлюється до грама чи тисячної штуки, щоб у Сільпо не їхав float-шум
 * на кшталт 0.30000000000000004.
 */
export function mergeApplyLines(
  decoded: Array<{ ref: SelectionRef; quantity: number }>,
): Array<{ ref: SelectionRef; quantity: number }> {
  const byProduct = new Map<string, { ref: SelectionRef; quantity: number }>();
  for (const line of decoded) {
    const key = `${line.ref.productId}|${line.ref.companyId}|${line.ref.branchId}`;
    const prev = byProduct.get(key);
    byProduct.set(key, {
      ref: line.ref,
      quantity: (prev?.quantity ?? 0) + line.quantity,
    });
  }
  return [...byProduct.values()].map((l) => ({
    ref: l.ref,
    quantity: Math.round(l.quantity * 1000) / 1000 || l.quantity,
  }));
}

function makeApplySelections(
  decoded: Array<{ ref: SelectionRef; quantity: number }>,
): (accessToken: string) => Promise<McpResult<NormalizedCart>> {
  return async (accessToken) => {
    const cartRef = await callMcpTool({
      accessToken,
      toolName: "silpo_get_my_shopping_cart",
      args: {},
      schema: CartRefSchema,
    });
    if (!cartRef.ok) return cartRef;
    const shoppingCartId = cartRef.data.shoppingCartId;
    if (!shoppingCartId) {
      return {
        ok: false,
        error: {
          kind: "schema_drift",
          message: "Silpo MCP не повернув ідентифікатор кошика",
        },
      };
    }

    // REPLACE, not accumulate: confirm-before-write means exactly these
    // positions land in the cart, nothing on top of whatever was there.
    // Тула й імена полів ідуть із живого `tools/list` (див. `cartWrite.ts`).
    //
    // Пачками по APPLY_CHUNK_SIZE: 2026-12-15 запис 35 позицій одним викликом
    // Сільпо відкинув як -32602, а їхній пошук має стелю 30 на виклик.
    const lines = mergeApplyLines(decoded);
    const tools = await listMcpTools(
      accessToken,
      AbortSignal.timeout(TOOLS_LIST_DEADLINE_MS),
    );
    const plan = await planWriteGroups({
      accessToken,
      shoppingCartId,
      lines,
      tools,
    });
    if (!plan.ok) {
      return {
        ok: false,
        error: annotateToolError(plan.error, "silpo_get_shopping_cart_by_id"),
      };
    }
    const refused: WriteLine[] = [];
    const hints = new Set<string>();
    let refusedTool = "";
    let refusedSchema: unknown;
    for (const group of plan.data) {
      const total = Math.ceil(group.lines.length / APPLY_CHUNK_SIZE);
      for (let i = 0; i < group.lines.length; i += APPLY_CHUNK_SIZE) {
        const chunk = group.lines.slice(i, i + APPLY_CHUNK_SIZE);
        const write = () =>
          callMcpTool({
            accessToken,
            toolName: group.tool,
            args: buildWriteArgs(group.schema, shoppingCartId, chunk),
            schema: z.unknown(),
          });
        let result = await write();
        // «Tool not found» може бути наслідком закешованої сесії: callMcpTool
        // після protocol_error її скидає, тож повтор іде через свіжий initialize.
        const retried =
          !result.ok &&
          result.error.kind === "protocol_error" &&
          looksLikeToolNotFound(result.error);
        if (retried) result = await write();
        if (result.ok) continue;
        if (result.error.kind === "tool_error") {
          const oneByOne = await writeLinesOneByOne({
            accessToken,
            shoppingCartId,
            group,
            lines: chunk,
          });
          if (!oneByOne.ok) return oneByOne;
          refused.push(...oneByOne.data.refused);
          for (const h of oneByOne.data.hints) hints.add(h);
          refusedTool ||= group.tool;
          refusedSchema ??= group.schema;
          continue;
        }
        if (result.error.kind !== "protocol_error") return result;
        const argsShape = `${describeApplyArgs(
          shoppingCartId,
          chunk,
          cartRef.data.exists,
        )} chunk=${i / APPLY_CHUNK_SIZE + 1}/${total} merged=${decoded.length - lines.length}${retried ? " retried=1" : ""}`;
        return {
          ok: false,
          error: {
            ...result.error,
            argsShape,
            toolsSeen: summarizeTools(tools),
            schemaShape: describeSchemaShape(group.tool, group.schema),
          },
        };
      }
    }

    if (refused.length > 0) {
      const extra = {
        tool: refusedTool,
        issues: [...hints].slice(0, 3).join(" | ").slice(0, 300),
        argsShape: `${describeApplyArgs(shoppingCartId, refused, cartRef.data.exists)} refused=${refused.length}/${lines.length}`,
        schemaShape: describeSchemaShape(refusedTool, refusedSchema),
      };
      // Усе відхилено: це збій, людина бачить банер. Частина пройшла: кошик
      // із прийнятими товарами людина бачить у відповіді, а відмову
      // пишемо в Sentry, щоб знати, які рядки Сільпо не бере.
      if (refused.length === lines.length) {
        return {
          ok: false,
          error: {
            kind: "tool_error",
            message: "Silpo refused every cart line",
            ...extra,
          },
        };
      }
      reportPartialRefusal(extra);
    }

    // Tool contract mandates verifying via `silpo_get_shopping_cart_by_id`
    // immediately after a write (see `tools-list.json` description) — this
    // ALSO gives us the post-write state the route needs to return.
    return fetchNormalizedCart(accessToken, shoppingCartId);
  };
}

/**
 * `POST /api/silpo/cart/apply`. Decodes every `lagerId` BEFORE touching the
 * network — a malformed/tampered token is a client input error (400
 * `VALIDATION`), not an upstream failure, so it never goes through the
 * `McpError` → 502/503 mapping.
 */
export async function applyCart(
  userId: string,
  selections: CartSelectionInput[],
  deps: { query?: QueryFn } = {},
): Promise<NormalizedCart> {
  const decoded = selections.map((sel) => {
    const ref = decodeLagerId(sel.lagerId);
    if (!ref) {
      throw new ValidationError("Некоректний ідентифікатор товару Сільпо", {
        cause: { lagerId: sel.lagerId },
      });
    }
    return { ref, quantity: sel.quantity };
  });

  const call = await callWithFreshAccessToken(
    userId,
    makeApplySelections(decoded),
    { query: deps.query ?? defaultQuery },
  );
  if (!call.ok) throw silpoErrorToAppError(call.error);
  return call.data;
}

/**
 * `POST /api/silpo/cart/clear` — спорожнити зовнішній кошик.
 *
 * Навіщо, якщо є апка Сільпо: `applyCart` пише REPLACE-ом рівно вибрані
 * позиції, тож помилковий список лишається в кошику цілком. Один тап тут
 * дешевший, ніж вручну знімати десяток позицій у чужому інтерфейсі.
 *
 * ponytail: тільки повне очищення, БЕЗ per-item `silpo_remove_cart_products`
 * і `silpo_update_shopping_cart`. Поштучне редагування дублює апку Сільпо,
 * куди людина йде одразу після `apply` (checkout усе одно там) — а наш
 * степер живе на прев'ю ДО запису. Зʼявиться сценарій «зняти одну позицію,
 * не виходячи з Sergeant» — саме тоді й додавай, tool у MCP є.
 *
 * Порожній кошик — не помилка: акаунт без жодного пошуку/замовлення не має
 * `shoppingCartId` взагалі, і «очистити нічого» це успіх, той самий degrade,
 * що в `getCart`.
 */
export async function clearCart(
  userId: string,
  deps: { query?: QueryFn } = {},
): Promise<NormalizedCart> {
  const empty: NormalizedCart = { items: [], totalKop: 0, cartUrl: null };

  const call = await callWithFreshAccessToken(
    userId,
    async (accessToken) => {
      const cartRef = await callMcpTool({
        accessToken,
        toolName: "silpo_get_my_shopping_cart",
        args: {},
        schema: CartRefSchema,
      });
      if (!cartRef.ok) return cartRef;
      const shoppingCartId = cartRef.data.shoppingCartId;
      if (!shoppingCartId) return { ok: true as const, data: empty };

      const cleared = await callMcpTool({
        accessToken,
        toolName: "silpo_clear_shopping_cart",
        args: { shoppingCartId },
        schema: z.unknown(),
      });
      if (!cleared.ok) return cleared;

      // Той самий post-write verify, що й в `applyCart`: контракт tool-а
      // вимагає перечитати кошик після запису, і це ж дає стан для роута.
      return fetchNormalizedCart(accessToken, shoppingCartId);
    },
    { query: deps.query ?? defaultQuery },
  );
  if (!call.ok) throw silpoErrorToAppError(call.error);
  return call.data;
}
