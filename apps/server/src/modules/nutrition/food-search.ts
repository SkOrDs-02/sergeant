import type { Request, Response } from "express";
import {
  FoodSearchProductSchema,
  FoodSearchSuccessSchema,
  type FoodSearchProduct,
} from "@sergeant/shared/schemas";
import { env } from "../../env.js";
import { FoodSearchQuerySchema } from "../../http/schemas.js";
import { parseQuery } from "../../http/validate.js";
import { getSessionUser } from "../../auth.js";
import {
  normalizeOFFSearch,
  normalizeUSDASearch,
  translateFirstToken,
  type OFFSearchProduct,
  type USDASearchFood,
} from "../../lib/normalizers/index.js";
import {
  isSilpoConnectedUser,
  searchSilpoProducts,
  type SilpoSearchProduct,
} from "../silpo/foodSource.js";
import { NUTRITION_AI_TIMEOUTS_MS } from "./timeouts.js";
import { logger } from "../../obs/logger.js";
import { AppError } from "../../obs/errors.js";
import { recordExternalHttp } from "../../lib/externalHttp.js";
import { elapsedMs } from "../../lib/timing.js";
import { searchCatalog } from "./productCatalog.js";
import { searchGenericFoods } from "./genericFoods.js";
import { tryConsumeUpstreamBudget } from "./upstreamBudget.js";

/**
 * Best-effort session peek. `/api/food-search` is deliberately session-less
 * (open, cached, PERF-007 typeahead) — this must NEVER turn it into an
 * auth-gated route. `getSessionUser` throws on a lookup failure (see its
 * docstring in `auth.ts`); catching here keeps that failure mode identical
 * to "no session" instead of a 500 on an endpoint that never required auth.
 */
async function resolveOptionalUserId(req: Request): Promise<string | null> {
  try {
    const user = await getSessionUser(req);
    return user?.id ?? null;
  } catch {
    return null;
  }
}

// AI-CONTEXT: повнотекстовий пошук OFF живе в search-a-licious. Старий
// `world.openfoodfacts.org/api/v2/search` параметр `search_terms` ігнорує і
// на будь-який запит віддає ті самі топові товари країни (живий замір
// 2026-12-13: «гречка», «йогурт», «ковбаса» давали Nutella і Coca-Cola), тож
// токен-фільтр нижче викидав усе і OFF у пошуку нічого не додавав.
const OFF_SEARCH = "https://search.openfoodfacts.org/search";
const OFF_FIELDS =
  "code,product_name,product_name_uk,brands,nutriments,serving_quantity";
const USDA_SEARCH = "https://api.nal.usda.gov/fdc/v1/foods/search";

// Deterministic fallback id based on product content — used when the upstream
// record has no stable code (OFF `code` / USDA `fdcId`). Avoids embedding
// request-time `Date.now()` into search-result ids, which would cause React
// to churn keys and break any client-side dedup/caching across searches.
export function stableId(
  prefix: string,
  parts: Array<string | null | undefined>,
) {
  const canonical = parts
    .map((p) => (p ? String(p).trim().toLowerCase() : ""))
    .join("|");
  let hash = 0;
  for (let i = 0; i < canonical.length; i++) {
    hash = ((hash << 5) - hash + canonical.charCodeAt(i)) | 0;
  }
  return `${prefix}_${(hash >>> 0).toString(36)}`;
}

export function hasErrorName(e: unknown, name: string): boolean {
  return !!e && typeof e === "object" && (e as { name?: string }).name === name;
}

// SSOT for the `/api/food-search` response shape lives in
// `@sergeant/shared/schemas/nutrition` (AGENTS.md Hard Rule #3).
// Server derives its normalised row type via `z.infer<>` and asserts
// the outgoing payload against `FoodSearchSuccessSchema` before
// `res.json(...)` so drift from the api-client types surfaces at
// test time.
type NormalizedSearchProduct = FoodSearchProduct;

export function normalizeOFFProduct(
  product: OFFSearchProduct | null | undefined,
): NormalizedSearchProduct | null {
  return normalizeOFFSearch(product, stableId);
}

// USDA nutrient IDs: 1008=Energy(kcal), 1003=Protein, 1004=Fat, 1005=Carbs
export function normalizeUSDAProduct(
  food: USDASearchFood | null | undefined,
): NormalizedSearchProduct | null {
  return normalizeUSDASearch(food, stableId);
}

/**
 * Не-2xx від апстріму — це збій, а не «нічого не знайдено» (аудит
 * 2026-10-01, rel-21). Статус несемо в помилці, щоб метрика відрізнила 429
 * від решти, а лог — показав код.
 */
function upstreamHttpError(source: string, status: number): Error {
  const error = new Error(`${source} upstream HTTP ${status}`);
  error.name = "UpstreamHttpError";
  (error as Error & { status?: number }).status = status;
  return error;
}

/**
 * 200 із тілом не тієї форми (не масив там, де чекали масив) це теж «апстрім
 * не відповів», а не «нічого не знайдено»: порожня видача жила б у публічному
 * кеші.
 */
function upstreamShapeError(source: string): Error {
  const error = new Error(`${source} upstream returned an unexpected body`);
  error.name = "UpstreamShapeError";
  return error;
}

/**
 * Рядки сирої видачі апстріму. Не-обʼєкти (`null`, числа, рядки) відкидаємо
 * поштучно: один зіпсований елемент не мусить губити решту живої видачі.
 */
function upstreamRows<T>(raw: unknown, source: string): T[] {
  if (raw == null) return [];
  if (!Array.isArray(raw)) throw upstreamShapeError(source);
  return raw.filter(
    (row): row is T =>
      typeof row === "object" && row !== null && !Array.isArray(row),
  );
}

function failureOutcome(e: unknown): "timeout" | "rate_limited" | "error" {
  if (hasErrorName(e, "TimeoutError") || hasErrorName(e, "AbortError")) {
    return "timeout";
  }
  if ((e as { status?: number } | null)?.status === 429) return "rate_limited";
  return "error";
}

/**
 * Один upstream-пошук з метрикою `external_http_requests_total{upstream}` (як
 * у barcode) і логом збою. Збій НЕ кидається далі: повертає `null`, щоб
 * handler міг порахувати, скільки апстрімів упало, і відрізнити «база лежить»
 * від порожньої видачі. У лозі лише джерело й причина, без тексту запиту.
 */
async function trackedSearch<T>(
  upstream: "off" | "usda",
  run: () => Promise<T[]>,
): Promise<T[] | null> {
  const start = process.hrtime.bigint();
  try {
    const rows = await run();
    recordExternalHttp(upstream, "ok", elapsedMs(start));
    return rows;
  } catch (e) {
    const outcome = failureOutcome(e);
    recordExternalHttp(upstream, outcome, elapsedMs(start));
    logger.warn({
      msg: "food_search_upstream_failed",
      upstream,
      outcome,
      err: e instanceof Error ? e.message : String(e),
    });
    return null;
  }
}

/**
 * Резолвиться порожнім масивом, щойно спрацював `signal`, навіть якщо `work`
 * ще висить. Гілка Сільпо ходить у MCP (initialize + кілька tools/call із
 * ретраями) і не мусить тримати відповідь довше за дедлайн, у який вже
 * вклалися OFF і USDA.
 */
function resolveEmptyOnAbort<T>(
  work: Promise<T[]>,
  signal: AbortSignal,
): Promise<T[]> {
  if (signal.aborted) {
    work.catch(() => undefined);
    return Promise.resolve([]);
  }
  return new Promise<T[]>((resolve) => {
    const onAbort = () => resolve([]);
    signal.addEventListener("abort", onAbort, { once: true });
    work
      .then(resolve, () => resolve([]))
      .finally(() => {
        signal.removeEventListener("abort", onAbort);
      });
  });
}

/**
 * Хіт search-a-licious. Відрізняється від `OFFSearchProduct` лише брендами:
 * тут це масив тегів таксономії (`["xx:Галичина"]`), а не рядок.
 */
type OFFSearchHit = Omit<OFFSearchProduct, "brands"> & {
  brands?: string | string[];
};

function offBrands(brands: OFFSearchHit["brands"]): string | undefined {
  if (typeof brands === "string") return brands;
  if (!Array.isArray(brands)) return undefined;
  const names = brands
    .filter((b): b is string => typeof b === "string")
    .map((b) => b.replace(/^[a-z]{2}:/, "").trim())
    .filter(Boolean);
  return names.length ? names.join(", ") : undefined;
}

// search-a-licious розбирає `q` як запит Lucene: «кефір (», `"`, `:` чи
// голе «AND» дають HTTP 400. Службові символи пошуку не додають, тож
// замінюємо їх пробілом, а регістр знижуємо, щоб AND/OR/NOT лишились словами.
// Ту саму нормалізацію бере токен-фільтр результатів, інакше запит «(кефір)»
// піде в OFF як «кефір», а фільтр шукатиме в назвах «(кефір)».
function normalizeSearchTerms(searchTerms: string): string {
  return searchTerms
    .replace(/[+\-!(){}[\]^"~*?:\\/&|]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

async function fetchOFF(
  searchTerms: string,
  lc: string,
  signal: AbortSignal,
): Promise<OFFSearchProduct[]> {
  const q = normalizeSearchTerms(searchTerms);
  if (!q) return [];
  const url = new URL(OFF_SEARCH);
  url.searchParams.set("q", q);
  url.searchParams.set("langs", lc === "en" ? "en" : `${lc},en`);
  url.searchParams.set("page_size", "20");
  url.searchParams.set("fields", OFF_FIELDS);

  const r = await fetch(url.toString(), {
    headers: {
      "User-Agent": "Sergeant-NutritionApp/1.0 (https://sergeant.com.ua)",
    },
    signal,
  });
  if (!r.ok) throw upstreamHttpError("OFF", r.status);
  const data = (await r.json()) as { hits?: unknown } | null;
  return upstreamRows<OFFSearchHit>(data?.hits, "OFF").map(
    ({ brands, ...rest }) => {
      const brand = offBrands(brands);
      return brand ? { ...rest, brands: brand } : rest;
    },
  );
}

function usdaApiKey(): string {
  return (
    process.env["USDA_FDC_API_KEY"] || process.env["USDA_API_KEY"] || "DEMO_KEY"
  );
}

async function fetchUSDA(
  query: string,
  signal: AbortSignal,
): Promise<USDASearchFood[]> {
  const apiKey = usdaApiKey();
  const url = new URL(USDA_SEARCH);
  url.searchParams.set("query", query);
  url.searchParams.set("pageSize", "10");
  url.searchParams.set("dataType", "Foundation,SR Legacy");
  url.searchParams.set("api_key", apiKey);

  const r = await fetch(url.toString(), { signal });
  if (!r.ok) throw upstreamHttpError("USDA", r.status);
  const data = (await r.json()) as { foods?: unknown } | null;
  return upstreamRows<USDASearchFood>(data?.foods, "USDA");
}

// Ті самі фізичні межі, що CHECK-и `product_catalog` (міграція 123): на 100 г
// не буває відʼємного чи понад 1000 ккал, а білків, жирів і вуглеводів понад 100 г.
// Макро з допуском: OFF через округлення інколи віддає 100.x г на 100 г, і
// такий продукт не має зникати з видачі.
const MAX_KCAL_100G = 1000;
const MAX_MACRO_100G = 105;
const MAX_DEFAULT_GRAMS = 10_000;

/**
 * Нормалізує один рядок апстріму й пропускає лише придатний до відповіді.
 *
 * AI-CONTEXT: апстрім це чужі дані. Один рядок із `serving_quantity: "abc"`
 * (NaN), числовою назвою чи відʼємними КБЖВ раніше валив
 * `FoodSearchSuccessSchema.parse` усієї відповіді, тобто 500 на запит, де решта
 * рядків була справною. Тепер непридатний рядок випадає, а зіпсована порція
 * замінюється на 100 г.
 */
function acceptRow(
  build: () => NormalizedSearchProduct | null,
): NormalizedSearchProduct | null {
  let row: NormalizedSearchProduct | null;
  try {
    row = build();
  } catch {
    return null;
  }
  if (!row) return null;
  const grams = row.defaultGrams;
  const parsed = FoodSearchProductSchema.safeParse({
    ...row,
    defaultGrams:
      Number.isFinite(grams) && grams > 0 && grams <= MAX_DEFAULT_GRAMS
        ? grams
        : 100,
  });
  if (!parsed.success) return null;
  const { kcal, protein_g, fat_g, carbs_g } = parsed.data.per100;
  const inBounds = (v: number, max: number) => v >= 0 && v <= max;
  if (
    !inBounds(kcal, MAX_KCAL_100G) ||
    !inBounds(protein_g, MAX_MACRO_100G) ||
    !inBounds(fat_g, MAX_MACRO_100G) ||
    !inBounds(carbs_g, MAX_MACRO_100G)
  ) {
    return null;
  }
  return parsed.data;
}

/** USDA пропущено за глобальним бюджетом (rel-35): «не питали», а не «порожньо». */
const USDA_SKIPPED = "budget_exhausted";

/**
 * Спільний з barcode бюджет на ключ USDA (rel-35). Вичерпаний бюджет дає
 * `USDA_SKIPPED` без виклику: handler рахує його неавторитетним, як збій
 * апстріму, щоб пропуск не виглядав порожньою видачею і не кешувався
 * публічно.
 */
async function searchUSDABudgeted(
  query: string,
  signal: AbortSignal,
): Promise<USDASearchFood[] | null | typeof USDA_SKIPPED> {
  const keyed = usdaApiKey() !== "DEMO_KEY";
  if (!(await tryConsumeUpstreamBudget("usda", { keyed }))) return USDA_SKIPPED;
  return trackedSearch("usda", () => fetchUSDA(query, signal));
}

/**
 * «Бази лежать»: 503 і no-store, щоб повтор через хвилину пройшов каскад
 * знову, а не віддавався з кешу (той самий принцип, що G5 у barcode).
 */
function sourcesUnavailable(res: Response): AppError {
  res.setHeader("Cache-Control", "no-store");
  return new AppError(
    "Бази продуктів зараз не відповідають, це не означає, що продукту немає. Спробуй ще раз за хвилину або введи вручну.",
    { status: 503, code: "UPSTREAM_UNAVAILABLE" },
  );
}

/**
 * GET /api/food-search?q=… — каскадний пошук через Open Food Facts + USDA
 * (+ Silpo як четверте джерело, лише для юзера зі звʼязаним акаунтом —
 * `modules/silpo/foodSource.ts`). CORS і rate-limit виставляє роутер.
 */
export default async function handler(
  req: Request,
  res: Response,
): Promise<void> {
  const { q: query, limit } = parseQuery(FoodSearchQuerySchema, req);

  const signal = AbortSignal.timeout(NUTRITION_AI_TIMEOUTS_MS.foodSearch);

  // ── Tier-1: власні джерела ────────────────────────────────────────────────
  //
  // Той самий ярус, що й у lookup-у штрихкодів, з однією відмінністю: тут
  // hit НЕ завжди зупиняє каскад. Скан штрихкоду має рівно одну правильну
  // відповідь, а пошук — тим кращий, чим більше релевантних варіантів.
  // Тому назовні не йдемо лише тоді, коли своїх результатів уже повний
  // ліміт: це і є найчастіший випадок («молоко», «хліб», «яйця»), і саме
  // там економія квоти має значення.
  //
  // Помилка БД не фатальна, як і в штрихкодах: власні джерела
  // прискорюють, а не замінюють зовнішні.
  //
  // Два власні джерела питаємо паралельно — вони незалежні й обидва
  // локальні. `generic_foods` (базова їжа без штрихкоду) навмисно перед
  // каталогом у видачі: на запит «огірок» людина хоче овоч, а не
  // «Огірки консервовані Верес» — брендована картка релевантна тоді,
  // коли її шукають назвою бренду, і тоді вона й так підніметься.
  const [genericProducts, catalogProducts] = await Promise.all([
    searchGenericFoods(query, limit).catch(
      (e: unknown): NormalizedSearchProduct[] => {
        logger.warn(
          { err: e instanceof Error ? e.message : String(e) },
          "generic_foods search failed",
        );
        return [];
      },
    ),
    searchCatalog(query, limit).catch(
      (e: unknown): NormalizedSearchProduct[] => {
        logger.warn(
          { err: e instanceof Error ? e.message : String(e) },
          "product_catalog search failed, falling through to upstreams",
        );
        return [];
      },
    ),
  ]);

  const ownSeen = new Set<string>();
  const ownProducts = [...genericProducts, ...catalogProducts].filter((p) => {
    const key = `${p.name.toLowerCase()}|${(p.brand ?? "").toLowerCase()}`;
    if (ownSeen.has(key)) return false;
    ownSeen.add(key);
    return true;
  });

  if (ownProducts.length >= limit) {
    res.status(200).json(
      FoodSearchSuccessSchema.parse({
        products: ownProducts.slice(0, limit),
      }),
    );
    return;
  }

  try {
    const enTerm = translateFirstToken(query);
    // Cheap guard (single indexed SELECT, zero cost for the anonymous
    // majority) decides both whether to fan the Silpo source into the
    // cascade below AND whether this response may hit the shared public
    // cache (see the `Cache-Control` override near the end of this
    // handler) — a Silpo-augmented response is per-user and must never be
    // served from a CDN/browser cache to a different caller. Gated on the
    // kill switch FIRST: with `SILPO_ENABLED` off (the default) this
    // session-less endpoint must not pay a per-request session lookup for a
    // source that can never activate.
    const userId = env.SILPO_ENABLED ? await resolveOptionalUserId(req) : null;
    const silpoConnected = userId ? await isSilpoConnectedUser(userId) : false;

    const [ukOffRaw, enOffRaw, usdaResult, silpoProducts] = await Promise.all([
      trackedSearch("off", () => fetchOFF(query, "uk", signal)),
      enTerm
        ? trackedSearch("off", () => fetchOFF(enTerm, "en", signal))
        : Promise.resolve<OFFSearchProduct[] | null>([]),
      enTerm
        ? searchUSDABudgeted(enTerm, signal)
        : Promise.resolve<USDASearchFood[] | null>([]),
      // Uses the original (Ukrainian) query, not `enTerm` — Silpo's catalog
      // is a Ukrainian retailer, mirroring the OFF `uk` branch above.
      // `searchSilpoProducts` never throws (see its docstring); `.catch` is
      // defense-in-depth so a bug there can never break this cascade.
      // Той самий 8-секундний дедлайн, що й в OFF/USDA (rel-22): сигнал
      // іде до самого fetch у MCP-клієнті, а race гарантує, що відповідь не
      // чекає на Сільпо довше за дедлайн.
      silpoConnected
        ? resolveEmptyOnAbort(
            searchSilpoProducts(userId, query, { signal }).catch(
              (): SilpoSearchProduct[] => [],
            ),
            signal,
          )
        : Promise.resolve<SilpoSearchProduct[]>([]),
    ]);

    // `null` = апстрім відповів збоєм (не-2xx, мережа, таймаут). Порожній
    // масив = апстрім відповів «нічого немає». Ці два стани різні. USDA,
    // пропущений за бюджетом, рахуємо як збій: його не питали.
    const usdaSkipped = usdaResult === USDA_SKIPPED;
    const usdaRawOrNull = usdaSkipped ? null : usdaResult;
    const attempted = enTerm ? 3 : 1;
    const failed = [ukOffRaw, enOffRaw, usdaRawOrNull].filter(
      (r) => r === null,
    ).length;
    if (
      failed === attempted &&
      ownProducts.length === 0 &&
      silpoProducts.length === 0
    ) {
      throw sourcesUnavailable(res);
    }
    const ukOff = ukOffRaw ?? [];
    const enOff = enOffRaw ?? [];
    const usdaRaw = usdaRawOrNull ?? [];

    const offProducts = [...ukOff, ...enOff]
      .map((p) => acceptRow(() => normalizeOFFProduct(p)))
      .filter((p): p is NormalizedSearchProduct => p != null);

    const usdaProducts = usdaRaw
      .map((p) => acceptRow(() => normalizeUSDAProduct(p)))
      .filter((p): p is NormalizedSearchProduct => p != null);

    // OFF (з українськими назвами) йде першим, USDA — як fallback, Silpo —
    // останнє джерело, вже нормалізоване у `searchSilpoProducts`
    // (структурно == `FoodSearchProduct`). Silpo лишається в UPSTREAM, а не
    // серед власних джерел: попри те, що пошук відпрацював на боці Сільпо,
    // це зовнішній каталог без наших воріт Атвотера, тож токен-фільтр нижче
    // для нього — потрібний захист від шуму, а не втрата влучних збігів.
    const upstreamProducts: NormalizedSearchProduct[] = [
      ...offProducts,
      ...usdaProducts,
      ...silpoProducts,
    ];

    const qTokens = normalizeSearchTerms(query)
      .split(" ")
      .filter((t) => t.length >= 2);
    const enTokens = enTerm
      ? normalizeSearchTerms(enTerm)
          .split(" ")
          .filter((t) => t.length > 0)
      : [];
    const allTokens = [...qTokens, ...enTokens];

    const seen = new Set<string>();
    const seenIds = new Set<string>();
    const keyOf = (p: NormalizedSearchProduct) =>
      `${(p.name || "").toLowerCase()}|${(p.brand || "").toLowerCase()}`;
    // Той самий `id` під різними назвами (uk і en гілки OFF) дав би клієнту два
    // рядки з однаковим React-ключем.
    const isDuplicate = (p: NormalizedSearchProduct): boolean => {
      const key = keyOf(p);
      if (seen.has(key) || seenIds.has(p.id)) return true;
      seen.add(key);
      seenIds.add(p.id);
      return false;
    };

    // AI-CONTEXT: токен-фільтр застосовується ЛИШЕ до upstream-результатів.
    // Власні джерела вже відібрали релевантне в самій БД, причому кількома
    // каналами — підрядком, синонімом і trigram-схожістю. Прогнати їх через
    // `includes(token)` означало б викинути саме те, заради чого ці канали
    // й потрібні: на запит «малоко» каталог знаходить «Молоко…», а на
    // «помідор» базова їжа знаходить «Томат» — буквального токена запиту
    // в назві немає в обох випадках, і фільтр мовчки зʼїв би влучний
    // результат.
    const ownFirst = ownProducts.filter((p) => !isDuplicate(p));

    const upstreamFiltered = upstreamProducts.filter((p) => {
      if (isDuplicate(p)) return false;
      if (!allTokens.length) return true;
      const n = (p.name || "").toLowerCase();
      return allTokens.some((t) => n.includes(t));
    });

    // Каталог попереду: це вже перевірені воротами Атвотера картки, тоді
    // як upstream віддає сире.
    // Рішення P11 (аудит 2026-09-29): на кириличний запит англійська назва
    // USDA зайва, щойно у видачі є хоч одна назва кирилицею.
    const cyrillic = /[а-яіїєґ]/i;
    const merged = [...ownFirst, ...upstreamFiltered];
    const hideEnglishUsda =
      cyrillic.test(query) && merged.some((p) => cyrillic.test(p.name || ""));
    const usdaRows = new Set<NormalizedSearchProduct>(usdaProducts);
    const products = (
      hideEnglishUsda
        ? merged.filter((p) => !usdaRows.has(p) || cyrillic.test(p.name || ""))
        : merged
    ).slice(0, limit);

    if (usdaSkipped) {
      // Пропуск за бюджетом (rel-35) робить видачу неповною: порожня — це не
      // «нічого не знайдено», а непорожня не має жити в публічному кеші
      // роутера (PERF-007) довше за вікно бюджету.
      if (products.length === 0) throw sourcesUnavailable(res);
      res.setHeader("Cache-Control", "no-store");
    }

    if (silpoConnected) {
      // Overrides the router's `stale-while-revalidate, public` header
      // (PERF-007) — a Silpo-augmented response reflects THIS user's
      // linked account and must not be reused for anyone else's identical
      // query via a shared/CDN cache.
      res.setHeader(
        "Cache-Control",
        "private, no-store, no-cache, must-revalidate",
      );
    }
    res.status(200).json(FoodSearchSuccessSchema.parse({ products }));
  } catch (e: unknown) {
    // Очікувані operational-помилки (503 «бази лежать») віддає errorHandler.
    if (e instanceof AppError) throw e;
    if (hasErrorName(e, "TimeoutError") || hasErrorName(e, "AbortError")) {
      // Спільний конверт `errorHandler`: `{error, message, code, requestId}`.
      const message = "Сервіс недоступний (таймаут). Спробуй пізніше.";
      res.status(504).json({
        error: message,
        message,
        code: "FOOD_SEARCH_TIMEOUT",
        requestId: (req as Request & { requestId?: string }).requestId,
      });
      return;
    }
    // Решту віддає errorHandler: стабільний 500 з requestId і подією в
    // Sentry, без внутрішнього тексту помилки у відповіді.
    throw e;
  }
}
