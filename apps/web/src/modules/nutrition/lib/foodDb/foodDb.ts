/**
 * Last validated: 2026-06-15
 * Status: Active
 */
import type { Macros } from "../macros";
import type { SeedFood } from "./seedFoodsUk";
import {
  SERGEANT_STORE,
  migrateLegacyDbOnce,
  openSergeantDb,
} from "../../../../shared/lib/idb/sergeantDb";
import {
  clampNonNegative,
  generatePrefixedId,
  type NullableMacros,
} from "@sergeant/shared";

/**
 * Lazy-loader для 1600+ seed-продуктів. Статичний import затягував весь
 * масив у initial bundle (~300 KB min+gz), хоча він потрібен лише при
 * першому відкритті Харчування (або якщо база порожня). `import()`
 * ізолює ці дані у власний chunk, який vite/rollup вантажить на вимогу.
 */
async function loadSeedFoods(): Promise<readonly SeedFood[]> {
  const mod = await import("./seedFoodsUk");
  return mod.SEED_FOODS_UK;
}

/**
 * Pre-PR-#010 the food catalogue + barcode lookup lived in a dedicated
 * `hub_nutrition_food_db` IndexedDB. PR #010 folds them into the shared
 * `sergeant-db` under the `nutrition_foods` (keyPath="id",
 * index="by_norm") and `nutrition_barcodes` (out-of-line) object stores.
 * Both old stores are migrated lazily on the first read/write of this
 * app session and the legacy DB is then dropped.
 */
const LEGACY_DB_NAME = "hub_nutrition_food_db";
const LEGACY_STORE_PRODUCTS = "products";
const LEGACY_STORE_BARCODES = "barcodes";
const STORE_PRODUCTS = SERGEANT_STORE.NUTRITION_FOODS;
const STORE_BARCODES = SERGEANT_STORE.NUTRITION_BARCODES;

/** Власна порція продукту: «1 скибка = 30 г». */
export interface FoodPortion {
  id: string;
  name: string;
  grams: number;
}

export type FoodOrigin = "user" | "seed";

export interface FoodProduct {
  id: string;
  name: string;
  brand: string;
  norm: string;
  defaultGrams: number;
  per100: Macros;
  /** Власні порції; порожній масив - лише грами. */
  portions: FoodPortion[];
  /**
   * Звідки продукт: створила людина чи вбудований. Відсутнє в записах до
   * менеджера власних продуктів, `listUserFoods` класифікує їх за `norm`.
   */
  origin?: FoodOrigin | undefined;
  /**
   * Штрихкод, під яким людина поділилась продуктом у спільній базі
   * (spec nutrition-shared-products Р2, Р7): редагування в «Мої продукти»
   * оновлює внесок, видалення відкликає. Немає - продукт лише свій.
   */
  sharedBarcode?: string | undefined;
  updatedAt: number;
}

export interface FoodProductInput {
  id?: unknown;
  name?: unknown;
  brand?: unknown;
  norm?: unknown;
  defaultGrams?: unknown;
  per100?: unknown;
  portions?: unknown;
  origin?: unknown;
  sharedBarcode?: unknown;
  updatedAt?: unknown;
}

export type UpsertFoodResult =
  { ok: true; product: FoodProduct } | { ok: false; error: string };

function normText(s: unknown): string {
  return String(s || "")
    .trim()
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/\s+/g, " ");
}

function normalizeMacros(per100: unknown): Macros {
  const m =
    per100 && typeof per100 === "object"
      ? (per100 as Record<string, unknown>)
      : {};
  return {
    kcal: clampNonNegative(m["kcal"]),
    protein_g: clampNonNegative(m["protein_g"]),
    fat_g: clampNonNegative(m["fat_g"]),
    carbs_g: clampNonNegative(m["carbs_g"]),
  };
}

/** Межа назви порції («скибка», «батон»). */
export const PORTION_NAME_MAX_LEN = 24;
/** Стеля грамів однієї порції; та сама, що для ваги запису. */
export const PORTION_MAX_GRAMS = 10_000;

/**
 * Приводить сире значення зі сховища до списку валідних порцій: відсутнє чи
 * не-масив стає `[]`, елементи з порожньою назвою чи грамами поза межами
 * відкидаються. Міграції сховища немає: старі продукти читаються цим же шляхом.
 */
export function normalizePortions(raw: unknown): FoodPortion[] {
  if (!Array.isArray(raw)) return [];
  const out: FoodPortion[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const name = String(r["name"] ?? "").trim();
    const grams = Number(r["grams"]);
    if (!name || name.length > PORTION_NAME_MAX_LEN) continue;
    if (!Number.isFinite(grams) || grams <= 0 || grams > PORTION_MAX_GRAMS)
      continue;
    const id = r["id"] != null ? String(r["id"]).trim() : "";
    out.push({ id: id || generatePrefixedId("portion"), name, grams });
  }
  return out;
}

function withPortions(p: FoodProduct): FoodProduct {
  return { ...p, portions: normalizePortions(p.portions) };
}

const ensureMigrated = (): Promise<void> =>
  migrateLegacyDbOnce({
    legacyDbName: LEGACY_DB_NAME,
    copy: async (legacyDb, sergeantDb) => {
      // Products store: keyPath="id" — entries carry their own keys, so
      // we just put() them as-is into the new keyPath store.
      if (legacyDb.objectStoreNames.contains(LEGACY_STORE_PRODUCTS)) {
        const tx = legacyDb.transaction(LEGACY_STORE_PRODUCTS, "readonly");
        const all = await new Promise<FoodProduct[]>((resolve, reject) => {
          const r = tx.objectStore(LEGACY_STORE_PRODUCTS).getAll();
          r.onsuccess = () =>
            resolve(Array.isArray(r.result) ? (r.result as FoodProduct[]) : []);
          r.onerror = () => reject(r.error);
        });
        const writeTx = sergeantDb.transaction(STORE_PRODUCTS, "readwrite");
        const writeStore = writeTx.objectStore(STORE_PRODUCTS);
        for (const product of all) writeStore.put(product);
        await txDone(writeTx);
      }
      // Barcodes store: out-of-line keys (the barcode string is the
      // key, the food id is the value), so copy keys+values together.
      if (legacyDb.objectStoreNames.contains(LEGACY_STORE_BARCODES)) {
        const tx = legacyDb.transaction(LEGACY_STORE_BARCODES, "readonly");
        const store = tx.objectStore(LEGACY_STORE_BARCODES);
        const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
          const r = store.getAllKeys();
          r.onsuccess = () => resolve(Array.isArray(r.result) ? r.result : []);
          r.onerror = () => reject(r.error);
        });
        const values = await new Promise<unknown[]>((resolve, reject) => {
          const r = store.getAll();
          r.onsuccess = () => resolve(Array.isArray(r.result) ? r.result : []);
          r.onerror = () => reject(r.error);
        });
        const writeTx = sergeantDb.transaction(STORE_BARCODES, "readwrite");
        const writeStore = writeTx.objectStore(STORE_BARCODES);
        for (let i = 0; i < keys.length; i++) {
          writeStore.put(values[i], keys[i]);
        }
        await txDone(writeTx);
      }
    },
  });

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export function makeFoodProduct(partial: unknown): FoodProduct {
  const p =
    partial && typeof partial === "object"
      ? (partial as FoodProductInput)
      : ({} as FoodProductInput);
  const name = String(p.name || "").trim();
  const brand = p.brand != null ? String(p.brand).trim() : "";
  const id =
    p.id && String(p.id).trim()
      ? String(p.id).trim()
      : generatePrefixedId("food");
  const norm = normText([name, brand].filter(Boolean).join(" "));
  const defaultGrams =
    p.defaultGrams != null ? clampNonNegative(p.defaultGrams) : 100;
  return {
    id,
    name,
    brand,
    norm,
    defaultGrams: defaultGrams > 0 ? defaultGrams : 100,
    per100: normalizeMacros(p.per100),
    portions: normalizePortions(p.portions),
    origin: p.origin === "seed" ? "seed" : "user",
    ...(typeof p.sharedBarcode === "string" &&
    /^\d{8,14}$/.test(p.sharedBarcode)
      ? { sharedBarcode: p.sharedBarcode }
      : {}),
    updatedAt: Date.now(),
  };
}

/**
 * Seed-продукт отримує детермінований id `gen_<slug>` (як у серверному
 * пошуку), а не випадковий `food_<uuid>`: прийом зберігає лише `foodId`, і
 * випадковий id існував тільки на пристрої-авторі. Наявні локальні записи не
 * перейменовуються (їхні прийоми вже посилаються на старі id).
 */
function seedToProduct(seed: SeedFood): FoodProduct {
  return makeFoodProduct({
    ...(seed.slug ? { id: `gen_${seed.slug}` } : {}),
    name: seed.name,
    per100: seed.per100,
    origin: "seed",
  });
}

export async function ensureSeedFoods(): Promise<boolean> {
  try {
    await ensureMigrated();
    const db = await openSergeantDb();
    if (!db) return false;
    const tx = db.transaction(STORE_PRODUCTS, "readonly");
    const store = tx.objectStore(STORE_PRODUCTS);
    const count = await new Promise<number>((resolve, reject) => {
      const r = store.count();
      r.onsuccess = () => resolve(r.result || 0);
      r.onerror = () => reject(r.error);
    });

    const seeds = await loadSeedFoods();

    if (count === 0) {
      return await replaceAllFoodsFromList(seeds.map(seedToProduct));
    }

    // Merge: додати тільки ті seeds, яких ще немає в базі
    const existing = await listFoods(5000);
    const byNorm = new Map(
      existing.map((x) => [normText(x.norm || x.name), x]),
    );
    const existingIds = new Set(existing.map((x) => x.id));
    for (const seed of seeds) {
      if (byNorm.has(normText(seed.name))) continue;
      const product = seedToProduct(seed);
      // Людина могла перейменувати seed-запис: його `gen_` id вже зайнятий,
      // і `put` затер би її правку.
      if (existingIds.has(product.id)) continue;
      await upsertFood(product);
    }
    return true;
  } catch {
    return false;
  }
}

export async function listFoods(limit = 500): Promise<FoodProduct[]> {
  try {
    await ensureMigrated();
    const db = await openSergeantDb();
    if (!db) return [];
    const tx = db.transaction(STORE_PRODUCTS, "readonly");
    const store = tx.objectStore(STORE_PRODUCTS);
    const items = await new Promise<FoodProduct[]>((resolve, reject) => {
      const r = store.getAll();
      r.onsuccess = () =>
        resolve(Array.isArray(r.result) ? (r.result as FoodProduct[]) : []);
      r.onerror = () => reject(r.error);
    });
    await txDone(tx);
    return items
      .map(withPortions)
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .slice(0, Math.max(1, Number(limit) || 500));
  } catch {
    return [];
  }
}

/**
 * Один продукт за його id, або `null`, якщо його вже немає.
 *
 * Існує заради редагування прийому: страва зберігає `foodId` і
 * `amount_g`, але не `per100`, тож без цього читання аркуш редагування не
 * може ні показати вагу порції, ні перерахувати макроси під іншу вагу
 * (browser-QA 2026-09-02). `listFoods()` для цього не годиться: він тягне
 * весь стор і ріже за лімітом, тобто для великого каталогу міг би просто
 * не знайти потрібний рядок.
 */
export async function getFoodById(
  id: string | number,
): Promise<FoodProduct | null> {
  const key = String(id ?? "").trim();
  if (!key) return null;
  try {
    await ensureMigrated();
    const db = await openSergeantDb();
    if (!db) return null;
    const tx = db.transaction(STORE_PRODUCTS, "readonly");
    const store = tx.objectStore(STORE_PRODUCTS);
    const found = await new Promise<FoodProduct | null>((resolve, reject) => {
      const r = store.get(key);
      r.onsuccess = () =>
        resolve((r.result as FoodProduct | undefined) ?? null);
      r.onerror = () => reject(r.error);
    });
    await txDone(tx);
    return found ? withPortions(found) : null;
  } catch {
    return null;
  }
}

export async function searchFoods(
  query: string,
  limit = 20,
): Promise<FoodProduct[]> {
  const q = normText(query);
  if (!q) return [];
  const [all, seedNorms] = await Promise.all([listFoods(2000), seedNormSet()]);
  const tokens = q.split(" ").filter(Boolean).slice(0, 6);
  const scored: Array<{ score: number; p: FoodProduct }> = [];
  for (const p of all) {
    const hay = normText(p?.norm || p?.name || "");
    let ok = true;
    for (const t of tokens) {
      if (!hay.includes(t)) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    const score = hay.startsWith(q) ? 0 : hay.includes(q) ? 1 : 2;
    scored.push({ score, p });
  }
  scored.sort(
    (a, b) => a.score - b.score || (b.p.updatedAt || 0) - (a.p.updatedAt || 0),
  );
  return scored
    .slice(0, Math.max(1, Number(limit) || 20))
    .map((x) => withOrigin(x.p, seedNorms));
}

async function seedNormSet(): Promise<Set<string>> {
  return new Set((await loadSeedFoods()).map((s) => normText(s.name)));
}

/**
 * `origin` для запису, створеного до менеджера власних продуктів: збіг
 * `norm` із вбудованим означає сід. Одне правило на список «Мої продукти»
 * і на підпис джерела в пошуку аркуша, інакше старий сід у пошуку
 * підписувався б «Мій продукт».
 */
function withOrigin(f: FoodProduct, seedNorms: Set<string>): FoodProduct {
  if (f.origin) return f;
  return {
    ...f,
    origin: seedNorms.has(normText(f.norm || f.name)) ? "seed" : "user",
  };
}

export async function upsertFood(product: unknown): Promise<UpsertFoodResult> {
  const p = makeFoodProduct(product);
  if (!p.name) return { ok: false, error: "Назва продукту порожня" };
  try {
    await ensureMigrated();
    const db = await openSergeantDb();
    if (!db) return { ok: false, error: "Не вдалося зберегти продукт" };
    const tx = db.transaction(STORE_PRODUCTS, "readwrite");
    tx.objectStore(STORE_PRODUCTS).put(p);
    await txDone(tx);
    return { ok: true, product: p };
  } catch {
    return { ok: false, error: "Не вдалося зберегти продукт" };
  }
}

/**
 * Продукти, які створила людина (для менеджера «Мої продукти» і бекапу).
 * Записи без `origin` (до менеджера) вважаються вбудованими, якщо `norm`
 * збігається з назвою одного зі `SEED_FOODS_UK`, інакше своїми.
 */
export async function listUserFoods(): Promise<FoodProduct[]> {
  const seedNorms = await seedNormSet();
  const all = await listFoods(100000);
  return all
    .map((f) => withOrigin(f, seedNorms))
    .filter((f) => f.origin === "user");
}

/**
 * Видаляє продукт і його штрихкоди в одній транзакції. Записи щоденника
 * лишаються: макроси в них знімок.
 */
export async function deleteFood(id: string): Promise<boolean> {
  const key = String(id ?? "").trim();
  if (!key) return false;
  try {
    await ensureMigrated();
    const db = await openSergeantDb();
    if (!db) return false;
    const tx = db.transaction([STORE_PRODUCTS, STORE_BARCODES], "readwrite");
    tx.objectStore(STORE_PRODUCTS).delete(key);
    const barcodes = tx.objectStore(STORE_BARCODES);
    const cursorReq = barcodes.openCursor();
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (!cursor) return;
      if (cursor.value === key) cursor.delete();
      cursor.continue();
    };
    await txDone(tx);
    return true;
  } catch {
    return false;
  }
}

export function macrosForGrams(per100: unknown, grams: unknown): Macros {
  const g = clampNonNegative(grams);
  const k = g / 100;
  const m = normalizeMacros(per100);
  return {
    kcal: Math.round(m.kcal * k * 10) / 10,
    protein_g: Math.round(m.protein_g * k * 10) / 10,
    fat_g: Math.round(m.fat_g * k * 10) / 10,
    carbs_g: Math.round(m.carbs_g * k * 10) / 10,
  };
}

/**
 * Те саме, що `macrosForGrams`, але невідомий нутрієнт лишається `null`.
 *
 * `macrosForGrams` зводить відсутнє значення до `0` (`normalizeMacros`), і
 * для форми прийому це різні речі: `null` - «не вказано» (порожнє поле,
 * у журнал їде `null`), `0` - «рівно нуль». Продукт без білка в `per100`
 * після зміни ваги не має отримувати «0 г білка».
 */
export function macrosForGramsNullable(
  per100: unknown,
  grams: unknown,
): NullableMacros {
  const k = clampNonNegative(grams) / 100;
  const m =
    per100 && typeof per100 === "object"
      ? (per100 as Record<string, unknown>)
      : {};
  const scale = (key: string): number | null => {
    const v = m[key];
    if (typeof v !== "number" || !Number.isFinite(v)) return null;
    return Math.round(clampNonNegative(v) * k * 10) / 10;
  };
  return {
    kcal: scale("kcal"),
    protein_g: scale("protein_g"),
    fat_g: scale("fat_g"),
    carbs_g: scale("carbs_g"),
  };
}

export async function bindBarcodeToFood(
  barcode: string,
  foodId: string,
): Promise<boolean> {
  const bc = String(barcode || "").trim();
  const id = String(foodId || "").trim();
  if (!bc || !id) return false;
  if (!/^\d{8,14}$/.test(bc)) return false;
  try {
    await ensureMigrated();
    const db = await openSergeantDb();
    if (!db) return false;
    const tx = db.transaction(STORE_BARCODES, "readwrite");
    tx.objectStore(STORE_BARCODES).put(id, bc);
    await txDone(tx);
    return true;
  } catch {
    return false;
  }
}

/**
 * Привʼязка штрихкоду до свого продукту з підтвердженням людини (OD-27 Х-5).
 * Код, уже привʼязаний до ІНШОГО продукту, не перезаписується: привʼязка
 * мовчки забрала б його в того продукту. Штрихкодів у продукту може бути
 * кілька (сховище «код → продукт»), тож новий код не витісняє наявний.
 */
export async function bindBarcodeToFoodIfFree(
  barcode: string,
  foodId: string,
): Promise<boolean> {
  const bc = String(barcode || "").trim();
  const id = String(foodId || "").trim();
  if (!id || !/^\d{8,14}$/.test(bc)) return false;
  try {
    await ensureMigrated();
    const db = await openSergeantDb();
    if (!db) return false;
    const tx = db.transaction(STORE_BARCODES, "readwrite");
    const store = tx.objectStore(STORE_BARCODES);
    const current = await new Promise<string>((resolve, reject) => {
      const r = store.get(bc);
      r.onsuccess = () => resolve(String(r.result || ""));
      r.onerror = () => reject(r.error);
    });
    if (current && current !== id) {
      await txDone(tx);
      return false;
    }
    if (!current) store.put(id, bc);
    await txDone(tx);
    return true;
  } catch {
    return false;
  }
}

export async function lookupFoodByBarcode(
  barcode: string,
): Promise<FoodProduct | null> {
  const bc = String(barcode || "").trim();
  if (!/^\d{8,14}$/.test(bc)) return null;
  try {
    await ensureMigrated();
    const db = await openSergeantDb();
    if (!db) return null;
    const tx = db.transaction([STORE_BARCODES, STORE_PRODUCTS], "readonly");
    const id = await new Promise<string>((resolve, reject) => {
      const r = tx.objectStore(STORE_BARCODES).get(bc);
      r.onsuccess = () => resolve(String(r.result || ""));
      r.onerror = () => reject(r.error);
    });
    if (!id) {
      return null;
    }
    const product = await new Promise<FoodProduct | null>((resolve, reject) => {
      const r = tx.objectStore(STORE_PRODUCTS).get(String(id));
      r.onsuccess = () => resolve((r.result as FoodProduct) || null);
      r.onerror = () => reject(r.error);
    });
    await txDone(tx);
    return product ? withPortions(product) : null;
  } catch {
    return null;
  }
}

/** Додає продукти зі списку, яких ще немає за `id` чи нормалізованою назвою. */
export async function importFoodsMissing(list: unknown[]): Promise<void> {
  const existing = await listFoods(100000);
  const ids = new Set(existing.map((f) => f.id));
  const norms = new Set(existing.map((f) => normText(f.norm || f.name)));
  for (const raw of list) {
    const p = makeFoodProduct(raw);
    if (!p.name || ids.has(p.id) || norms.has(normText(p.norm))) continue;
    await upsertFood(p);
    ids.add(p.id);
    norms.add(normText(p.norm));
  }
}

export async function replaceAllFoodsFromList(list: unknown): Promise<boolean> {
  try {
    const foods = Array.isArray(list)
      ? (list as unknown[]).map((x) => makeFoodProduct(x)).filter((x) => x.name)
      : [];
    await ensureMigrated();
    const db = await openSergeantDb();
    if (!db) return false;
    const tx = db.transaction([STORE_PRODUCTS, STORE_BARCODES], "readwrite");
    const s = tx.objectStore(STORE_PRODUCTS);
    s.clear();
    for (const p of foods) s.put(p);
    tx.objectStore(STORE_BARCODES).clear();
    await txDone(tx);
    return true;
  } catch {
    return false;
  }
}
