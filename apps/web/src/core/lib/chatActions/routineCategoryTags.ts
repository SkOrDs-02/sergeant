import {
  applyCreateCategory,
  applyCreateTag,
  type Habit,
  type RoutineState,
} from "@sergeant/routine-domain";

/**
 * Категорія й теги звички з `edit_habit`: за НАЗВАМИ (ідентифікаторів людина
 * не знає). Наявну назву беремо без урахування регістру, нову створюємо тим
 * самим редʼюсером, що й екран налаштувань Рутини. Порожній рядок знімає
 * категорію, `[]` знімає всі теги.
 */

const same = (a: string, b: string): boolean =>
  a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();

export interface HabitCategoryTagsResult {
  /** Стан зі створеними категорією й тегами (звички в ньому не змінено). */
  state: RoutineState;
  changes: string[];
}

/**
 * Записує `categoryId` і `tagIds` у `habit` (мутує переданий обʼєкт) і
 * повертає стан зі створеними сутностями; рядок = помилка, нічого не змінено.
 */
export function applyHabitCategoryTags(
  state: RoutineState,
  habit: Habit,
  input: { category?: unknown; tags?: unknown },
): HabitCategoryTagsResult | string {
  let next = state;
  const changes: string[] = [];
  const { category, tags } = input;
  if (category != null && typeof category !== "string") {
    return "Категорія має бути рядком. Нічого не змінено.";
  }
  if (tags != null && !Array.isArray(tags)) {
    return "Теги мають бути масивом назв. Нічого не змінено.";
  }
  if (typeof category === "string") {
    const name = category.trim();
    if (!name) {
      habit.categoryId = null;
      changes.push("категорію знято");
    } else {
      next = applyCreateCategory(next, name);
      const cat = next.categories.find((c) => same(c.name, name));
      if (!cat) return "Не вдалося створити категорію. Нічого не змінено.";
      habit.categoryId = cat.id;
      changes.push(`категорія → "${cat.name}"`);
    }
  }
  if (Array.isArray(tags)) {
    const names = [
      ...new Set(
        tags.map((t) => String(t ?? "").trim()).filter((t) => t.length > 0),
      ),
    ];
    const ids: string[] = [];
    for (const name of names) {
      next = applyCreateTag(next, name);
      const tag = next.tags.find((t) => same(t.name, name));
      if (tag && !ids.includes(tag.id)) ids.push(tag.id);
    }
    habit.tagIds = ids;
    changes.push(
      ids.length > 0 ? `теги → ${names.join(", ")}` : "теги прибрано",
    );
  }
  return { state: next, changes };
}
