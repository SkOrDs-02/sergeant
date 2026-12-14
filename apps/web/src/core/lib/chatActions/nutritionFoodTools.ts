import { formatNumberUk } from "@sergeant/shared";
import { toggleFavoriteId } from "@sergeant/nutrition-domain";
import { foodSearchApi } from "../../../shared/api";
import {
  getFoodById,
  searchFoods,
} from "../../../modules/nutrition/lib/foodDb/foodDb";
import { ensureSeedFoodsOnce } from "../../../modules/nutrition/lib/foodDb/seedFoodsOnce";
import { resolveFavoriteFoods } from "../../../modules/nutrition/lib/favoriteFoods";
import {
  loadLatestNutritionPrefs,
  patchNutritionPrefs,
} from "../../../modules/nutrition/lib/nutritionStorage";
import { NUTRITION_STILL_LOADING } from "../../../modules/nutrition/lib/nutritionStillLoading";
import type {
  ChatActionResult,
  FavoriteFoodAction,
  QueryFoodsAction,
} from "./types";

/**
 * Продукти в чаті: пошук тими самими джерелами, що й аркуш «Додати прийом»
 * (локальна база з власними й вбудованими продуктами, далі `foodSearchApi`),
 * і керування улюбленими через `favoriteFoodIds` у prefs Їжі (як
 * `useNutritionFavorites`). Обидва async, тож ідуть через
 * `ASYNC_CHAT_ACTION_NAMES` у `serverActions.ts`.
 */

const DEFAULT_LIMIT = 8;
const MAX_LIMIT = 20;
const MAX_QUERY_LEN = 80;

interface FoodHit {
  id: string;
  name: string;
  brand: string;
  per100: {
    kcal?: number | null;
    protein_g?: number | null;
    fat_g?: number | null;
    carbs_g?: number | null;
  };
}

const num = (v: number | null | undefined): string =>
  formatNumberUk(Math.round((v ?? 0) * 10) / 10);

function foodLine(hit: FoodHit, favorites: ReadonlySet<string>): string {
  const brand = hit.brand ? ` (${hit.brand})` : "";
  const fav = favorites.has(hit.id) ? ", улюблений" : "";
  const p = hit.per100;
  return `- ${hit.name}${brand} (id:${hit.id}): ${num(p.kcal)} ккал, Б ${num(p.protein_g)} / Ж ${num(p.fat_g)} / В ${num(p.carbs_g)} на 100 г${fav}`;
}

function favoriteIds(): string[] {
  return loadLatestNutritionPrefs().favoriteFoodIds ?? [];
}

export async function queryFoods(
  input: QueryFoodsAction["input"],
): Promise<string> {
  const q = String(input?.query ?? "").trim();
  if (!q) return "Потрібен запит: назва продукту.";
  if (q.length > MAX_QUERY_LEN)
    return "Запит задовгий, скороти назву продукту.";
  const rawLimit = Number(input?.limit);
  const limit =
    Number.isFinite(rawLimit) && rawLimit >= 1
      ? Math.min(Math.floor(rawLimit), MAX_LIMIT)
      : DEFAULT_LIMIT;

  await ensureSeedFoodsOnce();
  const hits: FoodHit[] = await searchFoods(q, limit);
  let serverFailed = false;
  if (hits.length < limit) {
    try {
      const data = await foodSearchApi.search(q);
      const seen = new Set(hits.map((h) => h.id));
      const products = "products" in data ? data.products : [];
      for (const p of products) {
        if (hits.length >= limit) break;
        if (seen.has(p.id)) continue;
        seen.add(p.id);
        hits.push({
          id: p.id,
          name: p.name,
          brand: p.brand ?? "",
          per100: p.per100,
        });
      }
    } catch {
      serverFailed = true;
    }
  }
  if (hits.length === 0) {
    return serverFailed
      ? `Локально "${q}" не знайдено, онлайн-база теж не відповіла. Скажи про це людині й запропонуй ввести КБЖВ вручну.`
      : `Продуктів за запитом "${q}" не знайдено.`;
  }
  const favorites = new Set(favoriteIds());
  const note = serverFailed
    ? "\n(онлайн-база не відповіла, лише локальні)"
    : "";
  return `Продукти (${hits.length}):\n${hits.map((h) => foodLine(h, favorites)).join("\n")}${note}`;
}

async function foodName(id: string): Promise<string> {
  const food = (await getFoodById(id)) ?? (await resolveFavoriteFoods([id]))[0];
  return food ? food.name : `продукт id:${id}`;
}

async function listFavorites(): Promise<string> {
  const ids = favoriteIds();
  if (ids.length === 0) return "Улюблених продуктів немає.";
  const foods = await resolveFavoriteFoods(ids);
  const known = new Set(foods.map((f) => f.id));
  const lines = foods.map((f) => foodLine(f, new Set()));
  const orphans = ids.filter((id) => !known.has(id));
  if (orphans.length > 0) {
    lines.push(`- ще ${orphans.length} зовнішніх без локальної картки`);
  }
  return `Улюблені продукти (${ids.length}):\n${lines.join("\n")}`;
}

export async function favoriteFood(
  input: FavoriteFoodAction["input"],
): Promise<ChatActionResult> {
  const action = String(input?.action ?? "").trim();
  if (action === "list") return listFavorites();
  if (action !== "add" && action !== "remove") {
    return "action має бути add, remove або list.";
  }
  const id = String(input?.food_id ?? "").trim();
  if (!id) return "Потрібен food_id (з query_foods).";

  const before = favoriteIds();
  const has = before.includes(id);
  const name = await foodName(id);
  if (action === "add" && has) return `"${name}" уже в улюблених.`;
  if (action === "remove" && !has) return `"${name}" не було в улюблених.`;

  const next = toggleFavoriteId(before, id);
  if (!patchNutritionPrefs({ favoriteFoodIds: next })) {
    return NUTRITION_STILL_LOADING;
  }
  return {
    result:
      action === "add"
        ? `"${name}" додано в улюблені продукти`
        : `"${name}" прибрано з улюблених продуктів`,
    undo: () => {
      patchNutritionPrefs({ favoriteFoodIds: before });
    },
  };
}
