/**
 * Last validated: 2026-12-16
 * Status: Active
 *
 * Запис позицій у кошик Сільпо під ЖИВУ специфікацію тул.
 *
 * 2026-12-16 Сільпо мовчки розділили `silpo_add_or_update_cart_products` на
 * `silpo_add_cart_products` і `silpo_update_cart_products` (41 тула замість
 * 40; документація ще показує стару назву). Запис падав `-32602 Tool ? not
 * found`, а людина бачила «Сільпо тимчасово недоступний». Тому тут назву тули
 * й імена аргументів беремо з `tools/list` тієї ж авторизації, а не з
 * фікстури: стару тулу кличемо, поки вона є, нові — коли лишились лише вони.
 */
import { z } from "zod";
import {
  callMcpTool,
  type McpError,
  type McpResult,
  type McpToolsList,
} from "./mcpClient.js";
import type { SelectionRef } from "./cartNormalize.js";
import { asciiRefusalHint } from "./mcpProtocolContext.js";

export const LEGACY_WRITE_TOOL = "silpo_add_or_update_cart_products";
export const ADD_TOOL = "silpo_add_cart_products";
export const UPDATE_TOOL = "silpo_update_cart_products";

export interface WriteLine {
  ref: SelectionRef;
  quantity: number;
}

export interface WriteGroup {
  tool: string;
  /** `inputSchema` з `tools/list`; `undefined` — список не дістали. */
  schema: unknown;
  lines: WriteLine[];
  /**
   * Тула оновлення для повтору по одному: якщо відхилена пачка встигла
   * частково лягти в кошик, повтор через add подвоїв би кількість.
   */
  update?: { tool: string; schema: unknown };
}

const NAME_RE = /^[A-Za-z0-9_]{1,64}$/;

const ObjectSchemaShape = z
  .object({
    properties: z.record(z.string(), z.unknown()).optional().catch(undefined),
    required: z.array(z.string()).optional().catch(undefined),
    items: z.unknown().optional(),
    type: z.unknown().optional(),
  })
  .passthrough();

function shapeOf(schema: unknown) {
  const parsed = ObjectSchemaShape.safeParse(schema);
  return parsed.success ? parsed.data : null;
}

function propNames(schema: unknown): string[] | null {
  const shape = shapeOf(schema);
  return shape?.properties ? Object.keys(shape.properties) : null;
}

/** Масив позицій у схемі: `products`, а якщо його нема, перше поле-масив. */
function arrayProp(schema: unknown): { name: string; items: unknown } | null {
  const props = shapeOf(schema)?.properties;
  if (!props) return null;
  const preferred = props["products"];
  if (preferred !== undefined) {
    return { name: "products", items: shapeOf(preferred)?.items };
  }
  for (const [name, value] of Object.entries(props)) {
    if (shapeOf(value)?.type === "array") {
      return { name, items: shapeOf(value)?.items };
    }
  }
  return null;
}

/** Поле id кошика: `shoppingCartId`, інакше перше `*cart*id*`. */
function cartIdProp(schema: unknown): string | null {
  const props = propNames(schema);
  if (!props) return "shoppingCartId";
  if (props.includes("shoppingCartId")) return "shoppingCartId";
  return props.find((p) => /cart.*id/i.test(p)) ?? null;
}

/**
 * Аргументи виклику під схему тули. Шлемо лише ті поля позиції, які схема
 * знає; без схеми (список не дістали) — стару форму, яку Сільпо приймали.
 * `addQuantity: false` (REPLACE) — лише коли поле є в схемі.
 */
export function buildWriteArgs(
  schema: unknown,
  shoppingCartId: string,
  lines: readonly WriteLine[],
): Record<string, unknown> {
  const array = arrayProp(schema);
  const itemProps = array ? propNames(array.items) : null;
  const want = (key: string) => itemProps === null || itemProps.includes(key);
  const products = lines.map(({ ref, quantity }) => {
    const item: Record<string, unknown> = {};
    if (want("productId")) item["productId"] = ref.productId;
    // `silpo_update_cart_products` (2026-12-16) називає товар `id`, а не
    // `productId`; без цього поля Сільпо відкидав кожен рядок оновлення.
    else if (itemProps?.includes("id")) item["id"] = ref.productId;
    if (want("companyId")) item["companyId"] = ref.companyId;
    if (want("branchId")) item["branchId"] = ref.branchId;
    if (want("quantity")) item["quantity"] = quantity;
    if (want("addQuantity")) item["addQuantity"] = false;
    return item;
  });
  const args: Record<string, unknown> = {
    [array?.name ?? "products"]: products,
  };
  const cartKey = cartIdProp(schema);
  if (cartKey) args[cartKey] = shoppingCartId;
  return args;
}

/**
 * Форма схеми тули для Sentry: імена полів і обовʼязкові поля, без описів і
 * значень. Лише ідентифікатори API Сільпо (Hard Rule #21).
 */
export function describeSchemaShape(tool: string, schema: unknown): string {
  const clean = (xs: readonly string[] | null | undefined) =>
    xs ? xs.filter((x) => NAME_RE.test(x)).join(",") || "-" : "?";
  const array = arrayProp(schema);
  return [
    `tool=${tool}`,
    `props=${clean(propNames(schema))}`,
    `req=${clean(shapeOf(schema)?.required)}`,
    `arr=${array && NAME_RE.test(array.name) ? array.name : "?"}`,
    `item.props=${clean(array ? propNames(array.items) : null)}`,
    `item.req=${clean(array ? shapeOf(array.items)?.required : null)}`,
  ].join(" ");
}

/** Кількість тул і імена з «cart» — для Sentry, коли запис не знайшов тулу. */
export function summarizeTools(list: McpResult<McpToolsList>): string {
  if (!list.ok) return `list_failed=${list.error.kind}`;
  const names = list.data.tools
    .map((t) => t.name)
    .filter((n) => /^[a-z0-9_]{1,64}$/.test(n));
  const cart = names.filter((n) => n.includes("cart")).sort();
  const more = list.data.nextCursor ? " more=1" : "";
  return `total=${list.data.tools.length}${more} cart=${cart.join(",") || "-"}`;
}

/** `-32602 Tool <name> not found`: так MCP-сервер каже про тулу, якої сесія не бачить. */
export function looksLikeToolNotFound(error: McpError): boolean {
  if (error.rpcCode !== undefined && error.rpcCode !== -32602) return false;
  return /\btool\b.*\bnot found\b/i.test(
    `${error.issues ?? ""} ${error.message}`,
  );
}

/** id товарів, що вже лежать у кошику (`shipments[].products[]`). */
export function cartProductIds(raw: unknown): Set<string> {
  const ids = new Set<string>();
  const cart = (raw as { cart?: unknown } | null)?.cart;
  const shipments = (cart as { shipments?: unknown } | null)?.shipments;
  if (!Array.isArray(shipments)) return ids;
  for (const s of shipments) {
    const products = (s as { products?: unknown } | null)?.products;
    if (!Array.isArray(products)) continue;
    for (const p of products) {
      const line = p as { productId?: unknown; id?: unknown } | null;
      const id = line?.productId ?? line?.id;
      if (typeof id === "string") ids.add(id);
    }
  }
  return ids;
}

/**
 * Які тули кликати. Стара `add_or_update` є (або список не дістали) — одна
 * група, як і раніше. Лишились нові — товари, що вже в кошику, оновлюємо,
 * решту додаємо; без `update` усе йде в `add`.
 */
export async function planWriteGroups(opts: {
  accessToken: string;
  shoppingCartId: string;
  lines: WriteLine[];
  tools: McpResult<McpToolsList>;
}): Promise<McpResult<WriteGroup[]>> {
  const { accessToken, shoppingCartId, lines, tools } = opts;
  const schemas = tools.ok
    ? new Map(
        tools.data.tools.map((t) => [
          t.name,
          (t as { inputSchema?: unknown }).inputSchema,
        ]),
      )
    : null;
  if (!schemas || schemas.has(LEGACY_WRITE_TOOL) || !schemas.has(ADD_TOOL)) {
    return {
      ok: true,
      data: [
        {
          tool: LEGACY_WRITE_TOOL,
          schema: schemas?.get(LEGACY_WRITE_TOOL),
          lines,
        },
      ],
    };
  }
  let existing = new Set<string>();
  if (schemas.has(UPDATE_TOOL)) {
    const detail = await callMcpTool({
      accessToken,
      toolName: "silpo_get_shopping_cart_by_id",
      args: { shoppingCartId },
      schema: z.unknown(),
    });
    if (!detail.ok) return detail;
    existing = cartProductIds(detail.data);
  }
  const toUpdate = lines.filter((l) => existing.has(l.ref.productId));
  const toAdd = lines.filter((l) => !existing.has(l.ref.productId));
  const groups: WriteGroup[] = [];
  if (toUpdate.length > 0) {
    groups.push({
      tool: UPDATE_TOOL,
      schema: schemas.get(UPDATE_TOOL),
      lines: toUpdate,
    });
  }
  if (toAdd.length > 0) {
    groups.push({
      tool: ADD_TOOL,
      schema: schemas.get(ADD_TOOL),
      lines: toAdd,
      ...(schemas.has(UPDATE_TOOL)
        ? { update: { tool: UPDATE_TOOL, schema: schemas.get(UPDATE_TOOL) } }
        : {}),
    });
  }
  return { ok: true, data: groups };
}

/**
 * Відмова тули (`tool_error`) з назвою тули й безпечною підказкою з тексту
 * відмови: лише слова з білого списку, решта `?` (Hard Rule #21).
 */
export function annotateToolError(error: McpError, tool: string): McpError {
  if (error.kind !== "tool_error") return error;
  return {
    ...error,
    tool: error.tool ?? tool,
    issues: error.issues ?? asciiRefusalHint(error.message) ?? "msg: -",
  };
}

export interface LineRefusals {
  refused: WriteLine[];
  /** Різні підказки відмов, до трьох. */
  hints: string[];
}

/**
 * Пачку відхилено як `tool_error`: пишемо її по одному товару, щоб решта
 * все одно потрапила в кошик, а відмова назвала конкретні рядки. Інший вид
 * збою (мережа, протокол) обриває запис і повертається як є.
 */
export async function writeLinesOneByOne(opts: {
  accessToken: string;
  shoppingCartId: string;
  group: WriteGroup;
  lines: readonly WriteLine[];
}): Promise<McpResult<LineRefusals>> {
  const refused: WriteLine[] = [];
  const hints = new Set<string>();
  const update = opts.group.update;
  let landed = new Set<string>();
  if (update) {
    const detail = await callMcpTool({
      accessToken: opts.accessToken,
      toolName: "silpo_get_shopping_cart_by_id",
      args: { shoppingCartId: opts.shoppingCartId },
      schema: z.unknown(),
    });
    if (!detail.ok) {
      return {
        ok: false,
        error: annotateToolError(detail.error, "silpo_get_shopping_cart_by_id"),
      };
    }
    landed = cartProductIds(detail.data);
  }
  for (const line of opts.lines) {
    const target =
      update && landed.has(line.ref.productId) ? update : opts.group;
    const r = await callMcpTool({
      accessToken: opts.accessToken,
      toolName: target.tool,
      args: buildWriteArgs(target.schema, opts.shoppingCartId, [line]),
      schema: z.unknown(),
    });
    if (r.ok) continue;
    if (r.error.kind !== "tool_error") {
      return { ok: false, error: annotateToolError(r.error, target.tool) };
    }
    refused.push(line);
    if (hints.size < 3)
      hints.add(asciiRefusalHint(r.error.message) ?? "msg: -");
  }
  return { ok: true, data: { refused, hints: [...hints] } };
}
