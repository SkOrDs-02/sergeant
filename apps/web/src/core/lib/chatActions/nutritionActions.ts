import {
  formatNumberUk,
  generatePrefixedId,
  pluralUa,
  type UaPluralForms,
} from "@sergeant/shared";
import {
  buildPlacedItems,
  canonicalFoodKey,
  deviceTimeOfDay,
  isMealTypeId,
  isValidDayKey,
  matchFoodName,
  mealTypeByHour,
  mealTypeByNow,
  todayISODate,
} from "@sergeant/nutrition-domain";
import { mealGramsFromInput, pantryOfferHint } from "./nutritionPantryOffer";
import { suggestMealText, planMealsText } from "./nutritionAdvice";
import { handleNutritionExtraAction } from "./nutritionExtraActions";
import { recordBodyWeight } from "../../profile/recordBodyWeight";
import {
  deleteFizrukDailyLogEntry,
  persistFizrukDailyLog,
  readFizrukDailyLog,
} from "./fizrukActions/shared";
import { measurementRangeMessage } from "./fizrukActions/measurementValidation";
// AI-CONTEXT: chat-action executors run outside React, so they must write
// through the module's canonical storage wrappers — NOT raw `lsSet`. After
// Stage 8 (#057n-tombstone) the `nutrition_log/prefs/pantries` LS keys are no
// longer read (SQLite warm-cache is the source of truth); water/shopping still
// dual-write LS+SQLite. Going through these wrappers keeps AI writes visible in
// the module UI and mirrored to SQLite for cross-device sync.
import {
  addLogEntry,
  appendNutritionPantryEvent,
  loadNutritionLog,
  loadLatestNutritionPrefs,
  loadPantries,
  patchNutritionPrefs,
  persistNutritionLog,
  persistPantries,
  removeLogEntry,
  type Meal,
  type NutritionPrefs,
} from "../../../modules/nutrition/lib/nutritionStorage";
import { NUTRITION_STILL_LOADING } from "../../../modules/nutrition/lib/nutritionStillLoading";
import {
  loadWaterLog,
  saveWaterLog,
} from "../../../modules/nutrition/lib/waterStorage";
import {
  loadShoppingList,
  persistShoppingList,
} from "../../../modules/nutrition/lib/shoppingListStorage";
import type {
  LogMealAction,
  LogWaterAction,
  AddToShoppingListAction,
  ConsumeFromPantryAction,
  SetDailyPlanAction,
  LogWeightAction,
  SuggestMealAction,
  CopyMealFromDateAction,
  PlanMealsForDayAction,
  ChatAction,
  ChatActionResult,
} from "./types";

/** Стеля ккал одного запису: вище це майже напевно помилка вводу. */
const MAX_MEAL_KCAL = 10_000;

/** «1 позицію / 2 позиції / 5 позицій» у підсумку очищення комори. */
const PANTRY_ITEM_FORMS: UaPluralForms = {
  one: "позицію",
  few: "позиції",
  many: "позицій",
};

/**
 * «8:30» / «08:30» / «8.30» → «08:30»; усе інше (порожньо, «вранці», 25:00)
 * → null, і запис отримує поточний час.
 */
function normalizeMealTime(raw: unknown): string | null {
  const match = /^(\d{1,2})[:.](\d{2})$/.exec(String(raw ?? "").trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, "0")}:${match[2]}`;
}

/** Лог води з новою сумою дня; нуль чи менше прибирає ключ дня. */
function withWaterDay(
  log: ReturnType<typeof loadWaterLog>,
  dateKey: string,
  total: number,
): ReturnType<typeof loadWaterLog> {
  if (total > 0) return { ...log, [dateKey]: total };
  const { [dateKey]: _removed, ...rest } = log;
  void _removed;
  return rest;
}

export function handleNutritionAction(
  action: ChatAction,
): ChatActionResult | undefined {
  switch (action.name) {
    case "log_meal": {
      const {
        name,
        kcal,
        protein_g,
        fat_g,
        carbs_g,
        amount_g,
        meal_type,
        time,
        date: mealDate,
      } = (action as LogMealAction).input;
      const mealName = String(name ?? "").trim();
      if (!mealName) return "Потрібна назва страви.";
      const kcalN = kcal == null || kcal === "" ? NaN : Number(kcal);
      if (!Number.isFinite(kcalN) || kcalN < 0 || kcalN > MAX_MEAL_KCAL) {
        return `Калорії мають бути числом від 0 до ${formatNumberUk(MAX_MEAL_KCAL)}. Уточни в людини й повтори, нічого не записано.`;
      }
      // День запису: device-local (ADR-0078), як і в `log_water`. Без `date`
      // запис іде на сьогодні; невалідна чи майбутня дата не мовчки
      // перетворюється на «сьогодні», бо це був би запис не в той день.
      const todayKey = todayISODate();
      let dayKey = todayKey;
      if (mealDate != null && String(mealDate).trim() !== "") {
        const d = String(mealDate).trim();
        if (!isValidDayKey(d)) return "Дата має бути у форматі YYYY-MM-DD.";
        if (d > todayKey) {
          return "Не можу записати їжу на майбутній день. Назви сьогоднішню чи минулу дату.";
        }
        dayKey = d;
      }
      const grams = mealGramsFromInput(amount_g);
      // Без явного прийому й часу запис ставав «Перекусом о 00:00»:
      // `normalizeMeal` бере `snack` і порожній час за замовчуванням
      // (фідбек власника 2026-11-30, «написав, що поснідав»). Названі
      // людиною прийом і час — від моделі (`meal_type`, `time`); інакше той
      // самий дефолт, що й у ручному додаванні: прийом за годиною, час
      // пристрою. Прийом за годиною береться з НАЗВАНОГО часу, якщо він є:
      // «їв о 8:30» без слова «сніданок» — це сніданок, а не обід.
      const now = new Date();
      const named = normalizeMealTime(time);
      const mealTime = named ?? deviceTimeOfDay(now);
      const mealType = isMealTypeId(meal_type)
        ? meal_type
        : named
          ? mealTypeByHour(Number(named.slice(0, 2)))
          : mealTypeByNow(now);
      const mealId = generatePrefixedId("m");
      const macroNum = (v: unknown): number => {
        const n = Number(v);
        return Number.isFinite(n) && n > 0 ? n : 0;
      };
      // `addLogEntry` runs the entry through `normalizeMeal`, filling the
      // canonical Meal shape (mealType/source/macroSource/…) the chat input
      // omits. `persistNutritionLog` mirrors to SQLite via the dual-write
      // pipeline so the module UI (which reads the warm cache) sees it.
      const saved = persistNutritionLog(
        addLogEntry(loadNutritionLog(), dayKey, {
          id: mealId,
          name: mealName,
          amount_g: grams,
          mealType,
          time: mealTime,
          // Оцінка Сержанта, не ручний підсумок: аркуш редагування дає
          // такому запису поле ваги з пропорційним перерахунком.
          macroSource: "chatAI",
          macros: {
            kcal: kcalN,
            protein_g: macroNum(protein_g),
            fat_g: macroNum(fat_g),
            carbs_g: macroNum(carbs_g),
          },
        }),
      );
      // data-04: до гідратації запис відхиляється — не рапортуємо успіх.
      if (!saved) return NUTRITION_STILL_LOADING;
      // Пропозиція списати з комори — факт для моделі, не тост (2026-11-19).
      const dayNote = dayKey === todayKey ? "" : ` (${dayKey})`;
      const result = `Прийом їжі "${mealName}" записано${dayNote}: ${formatNumberUk(Math.round(kcalN))} ккал${pantryOfferHint(mealName, grams)}`;
      return {
        result,
        // `removeLogEntry` is idempotent (filters by id, drops the day when it
        // empties); a double undo re-persists an unchanged log → diff is a
        // no-op, so this is safe to call twice.
        undo: () => {
          persistNutritionLog(
            removeLogEntry(loadNutritionLog(), dayKey, mealId),
          );
        },
      };
    }
    case "log_water": {
      const { amount_ml, date: waterDate } = (action as LogWaterAction).input;
      const raw = Math.trunc(Number(amount_ml));
      if (!Number.isFinite(raw) || raw === 0) {
        return "Некоректна кількість води.";
      }
      const today = todayISODate();
      const dateKey =
        waterDate && /^\d{4}-\d{2}-\d{2}$/.test(waterDate) ? waterDate : today;
      const log = loadWaterLog();
      const prev = Number(log[dateKey]) || 0;
      // Відʼємне значення зменшує день, але не нижче нуля: реально знято
      // `ml`, а не запитане, тож undo повертає рівно знятий обсяг.
      if (raw < 0 && prev === 0) {
        return `За ${dateKey} води не записано, зменшувати нічого.`;
      }
      const ml = raw < 0 ? -Math.min(prev, -raw) : raw;
      const total = prev + ml;
      // data-04: до гідратації запис відхиляється — не рапортуємо успіх.
      if (!saveWaterLog(withWaterDay(log, dateKey, total))) {
        return NUTRITION_STILL_LOADING;
      }
      return {
        result:
          ml > 0
            ? `Додано ${formatNumberUk(ml)} мл води (разом за ${dateKey}: ${formatNumberUk(total)} мл)`
            : `Зменшено воду на ${formatNumberUk(-ml)} мл (разом за ${dateKey}: ${formatNumberUk(total)} мл)`,
        // Undo віднімає рівно свої ml від поточного значення, а не
        // відновлює prev — інакше паралельні +log_water між додаванням
        // і undo втратилися б. Якщо після віднімання лишився 0 — чистимо key.
        undo: () => {
          const cur = loadWaterLog();
          const after = (Number(cur[dateKey]) || 0) - ml;
          saveWaterLog(withWaterDay(cur, dateKey, after));
        },
      };
    }
    case "add_to_shopping_list": {
      const { name, quantity, note, category } = (
        action as AddToShoppingListAction
      ).input;
      const itemName = (name || "").trim();
      if (!itemName) return "Потрібна назва продукту.";
      const catName = (category && String(category).trim()) || "Інше";
      const list = loadShoppingList();
      const categories = list.categories.slice();
      let cat = categories.find((c) => c.name === catName);
      if (!cat) {
        cat = { name: catName, items: [] };
        categories.push(cat);
      }
      const items = cat.items.slice();
      const lower = itemName.toLowerCase();
      const itemIdx = items.findIndex(
        (it) =>
          String(it.name || "")
            .trim()
            .toLowerCase() === lower,
      );
      const qty = (quantity && String(quantity).trim()) || "";
      const notTxt = (note && String(note).trim()) || "";
      let action_msg = "додано";
      let createdId: string | null = null;
      const existing = itemIdx >= 0 ? items[itemIdx] : undefined;
      if (existing) {
        items[itemIdx] = {
          ...existing,
          quantity: qty || existing.quantity || "",
          note: notTxt || existing.note || "",
        };
        action_msg = "оновлено";
      } else {
        createdId = `si_${Date.now()}_${crypto.randomUUID()}`;
        items.push({
          id: createdId,
          name: itemName,
          quantity: qty,
          note: notTxt,
          checked: false,
        });
      }
      cat.items = items;
      if (!persistShoppingList({ ...list, categories })) {
        return NUTRITION_STILL_LOADING;
      }
      const result = `Продукт "${itemName}" ${action_msg} у список покупок${qty ? ` (${qty})` : ""} [${catName}]`;
      if (!createdId) {
        // "оновлено" гілка — undo-флоу недоступний без снапшота,
        // який може переписати паралельні редагування. Повертаємо
        // простий string — в follow-up можна додати вручну ("оновлено”
        // рідко буває, більшість турнів в LLM — додають).
        return result;
      }
      const newId = createdId;
      return {
        result,
        undo: () => {
          const cur = loadShoppingList();
          const cats = cur.categories.slice();
          const ci = cats.findIndex((c) => c.name === catName);
          const cat = ci >= 0 ? cats[ci] : undefined;
          if (!cat) return;
          const its = cat.items.filter((it) => it.id !== newId);
          if (its.length === 0) {
            cats.splice(ci, 1);
          } else {
            cats[ci] = { ...cat, items: its };
          }
          persistShoppingList({ ...cur, categories: cats });
        },
      };
    }
    case "consume_from_pantry": {
      const { name } = (action as ConsumeFromPantryAction).input;
      const rawName = (name || "").trim();
      if (!rawName) return "Потрібна назва продукту.";
      // Шукаємо в УСІХ місцях, не в «активному»: активної комори більше
      // немає, і пошук в одній полиці означав би «не знайдено» для всього,
      // що лежить у холодильнику чи морозилці.
      const pantries = loadPantries();
      // Ключ той самий, що в пропозиції після `log_meal` (`matchFoodName`):
      // інакше чат запропонував би позицію, яку потім сам не знайде.
      const key = matchFoodName(rawName);
      const placed = buildPlacedItems(pantries).find(
        (it) => matchFoodName(it.name) === key,
      );
      if (!placed) {
        return `Продукт "${rawName}" у коморі не знайдено.`;
      }
      const activeId = placed.pantryId;
      const idx = pantries.findIndex((p) => p.id === activeId);
      const pantry = pantries[idx];
      if (!pantry) return `Продукт "${rawName}" у коморі не знайдено.`;
      const items = Array.isArray(pantry.items) ? pantry.items : [];
      const itemIdx = placed.localIdx;
      // `placed` прийшов саме з цього масиву, тож індекс валідний; сама
      // позиція — те, що ми вже знайшли.
      const item = placed;
      const stock = Number(item.qty);
      const hasStock = Number.isFinite(stock) && stock > 0;

      // W1-PANTRY-APPEND стадія 2, ADR-0077 §6 (E-2). `qty` в інпуті опційна:
      // без неї (продукт закінчився / кількість невідома) позиція йде цілком,
      // як було до розширення контракту. Запит на кількість, що дорівнює
      // залишку або перевищує його, теж прибирає позицію — лишати нуль-рядок
      // у коморі гірше, ніж прибрати: він виглядає як наявний продукт.
      const askedRaw = (action as ConsumeFromPantryAction).input.qty;
      const asked = askedRaw == null ? NaN : Number(askedRaw);
      const partial =
        hasStock && Number.isFinite(asked) && asked > 0 && asked < stock;

      const consumed = partial ? asked : hasStock ? stock : 0;
      const next = [...pantries];
      if (partial) {
        const nextItems = items.map((it, i) =>
          i === itemIdx ? { ...it, qty: stock - asked } : it,
        );
        next[idx] = { ...pantry, items: nextItems };
      } else {
        next[idx] = { ...pantry, items: items.filter((_, i) => i !== itemIdx) };
      }
      // rel-16: `false` = комору ще не гідровано, запис відхилено; без цього
      // рядка нижче «прибрано з комори» рапортувалось би без запису.
      if (!persistPantries(undefined, undefined, next, activeId)) {
        return NUTRITION_STILL_LOADING;
      }

      // Дельта — рівно те, що фактично зникло з `qty`, а не те, що попросили:
      // якщо просили більше за наявне, журнал має записати наявне. Без
      // відомого залишку (наприклад «сіль» без кількості) подія не несе
      // сенсу — не емітимо.
      if (consumed > 0) {
        appendNutritionPantryEvent({
          id: null,
          pantryId: activeId,
          itemId: item.id ?? null,
          itemKey: canonicalFoodKey(rawName),
          kind: "consume",
          deltaQty: -consumed,
          absQty: null,
          unit: item.unit ?? null,
          source: "chat_tool",
          mealId: null,
        });
      }

      if (partial) {
        const left = stock - asked;
        const unit = item.unit ? ` ${item.unit}` : "";
        return `Списано ${formatNumberUk(asked)}${unit} «${rawName}», лишилось ${formatNumberUk(left)}${unit} у коморі "${pantry.name}"`;
      }
      return `Продукт "${rawName}" прибрано з комори "${pantry.name}"`;
    }
    case "clear_pantry": {
      // «Очистити комору» очищає ВСІ місця: комора одна, місця це її
      // полиці, і лишити холодильник повним після цієї команди означало б
      // збрехати про виконану дію.
      const pantries = loadPantries();
      const items = buildPlacedItems(pantries);
      if (items.length === 0) {
        return "Комора і так порожня.";
      }

      if (
        !persistPantries(
          undefined,
          undefined,
          pantries.map((p) => ({ ...p, items: [] })),
          null,
        )
      ) {
        return NUTRITION_STILL_LOADING;
      }

      // Подія на позицію — `adjust` з `absQty: 0`, а не `consume` з дельтою.
      // Чекпойнт каже «тепер нуль» і не потребує знати попередній залишок:
      // у коморі бувають позиції без кількості («сіль»), для яких дельта
      // просто не існує, а журнал усе одно має зійтися (ADR-0077).
      for (const item of items) {
        appendNutritionPantryEvent({
          id: null,
          pantryId: item.pantryId,
          itemId: item.id ?? null,
          itemKey: canonicalFoodKey(String(item.name || "")),
          kind: "adjust",
          deltaQty: null,
          absQty: 0,
          unit: item.unit ?? null,
          source: "chat_tool",
          mealId: null,
        });
      }

      const n = items.length;
      return `Комору очищено: прибрано ${n} ${pluralUa(n, PANTRY_ITEM_FORMS)}`;
    }
    case "set_daily_plan": {
      const { kcal, protein_g, fat_g, carbs_g, water_ml } = (
        action as SetDailyPlanAction
      ).input;
      // Лише змінені поля: решту prefs (шаблони страв, нагадування…)
      // `patchNutritionPrefs` бере з актуального кешу (data-04).
      const next: Partial<NutritionPrefs> = {};
      const parts: string[] = [];
      const num = (val: unknown): number | null => {
        const n = Number(val);
        return val != null && val !== "" && Number.isFinite(n) && n > 0
          ? n
          : null;
      };
      const kcalN = num(kcal);
      if (kcalN !== null) {
        next.dailyTargetKcal = kcalN;
        parts.push(`ккал ${formatNumberUk(kcalN)}`);
      }
      const proteinN = num(protein_g);
      if (proteinN !== null) {
        next.dailyTargetProtein_g = proteinN;
        parts.push(`білок ${formatNumberUk(proteinN)} г`);
      }
      const fatN = num(fat_g);
      if (fatN !== null) {
        next.dailyTargetFat_g = fatN;
        parts.push(`жири ${formatNumberUk(fatN)} г`);
      }
      const carbsN = num(carbs_g);
      if (carbsN !== null) {
        next.dailyTargetCarbs_g = carbsN;
        parts.push(`вуглеводи ${formatNumberUk(carbsN)} г`);
      }
      const waterN = num(water_ml);
      if (waterN !== null) {
        next.waterGoalMl = waterN;
        parts.push(`вода ${formatNumberUk(waterN)} мл`);
      }
      if (parts.length === 0) return "Немає полів для оновлення плану.";
      // Знімок ЛИШЕ змінюваних полів до запису: undo повертає саме їх
      // (решта prefs, змінена між дією й відкатом, не чіпається).
      const before = loadLatestNutritionPrefs();
      const prevFields: Partial<NutritionPrefs> = {};
      for (const key of Object.keys(next) as Array<keyof NutritionPrefs>) {
        (prevFields as Record<string, unknown>)[key] = before[key];
      }
      if (!patchNutritionPrefs(next)) return NUTRITION_STILL_LOADING;
      return {
        result: `Щоденний план оновлено: ${parts.join(", ")}`,
        // Відкат цілі лишає `adaptiveGoalEnabled` вимкненим: ручна зміна
        // цілі вимикає адаптивну, а `patchNutritionPrefs` без origin
        // трактує і відкат як ручну зміну.
        undo: () => {
          patchNutritionPrefs(prevFields);
        },
      };
    }
    case "log_weight": {
      const { weight_kg, note } = (action as LogWeightAction).input;
      const n = Number(weight_kg);
      if (!Number.isFinite(n) || n <= 0)
        return "Вага має бути додатним числом (кг).";
      // Та сама канонічна межа, що в `log_wellbeing` / `log_measurement`
      // (ADR-0080): інакше 1000 кг перезаписує профіль і КБЖВ-цілі, а сервер
      // реджектить рядок щоденного логу, тож він ніколи не синхронізується.
      const weightRange = measurementRangeMessage("weightKg", n);
      if (weightRange) return weightRange;
      const entry = {
        id: `dl_${Date.now().toString(36)}_${crypto.randomUUID()}`,
        at: new Date().toISOString(),
        weightKg: n,
        sleepHours: null,
        energyLevel: null,
        moodScore: null,
        note: note ? String(note).trim().slice(0, 500) : "",
      };
      // Weight is a Fizruk daily-log entry: persist through the shared helper
      // so it dual-writes to SQLite and mirrors to Profile/Nutrition biometrics.
      // W1-WEIGHT-SOT стадія 2: дзеркалення — через спільний funnel.
      persistFizrukDailyLog([entry, ...readFizrukDailyLog()]);
      recordBodyWeight({ weightKg: n, at: entry.at });
      // Як `log_wellbeing`: відкат прибирає запис щоденника, профільну вагу
      // не чіпає.
      return {
        result: `Вагу записано: ${formatNumberUk(n)} кг`,
        undo: () => deleteFizrukDailyLogEntry(entry),
      };
    }
    case "suggest_meal":
      return suggestMealText((action as SuggestMealAction).input || {});
    case "copy_meal_from_date": {
      const { source_date, meal_index } = (action as CopyMealFromDateAction)
        .input;
      if (!source_date || !/^\d{4}-\d{2}-\d{2}$/.test(source_date))
        return "Потрібна дата-джерело у форматі YYYY-MM-DD.";
      const nutritionLog = loadNutritionLog();
      const sourceDay = nutritionLog[source_date];
      if (
        !sourceDay ||
        !Array.isArray(sourceDay.meals) ||
        sourceDay.meals.length === 0
      )
        return `За ${source_date} немає записів їжі.`;
      const todayKey = todayISODate();
      let copied: Meal[];
      if (meal_index != null && meal_index !== "") {
        const idx = Number(meal_index);
        const meal = sourceDay.meals[idx];
        if (idx < 0 || idx >= sourceDay.meals.length || !meal)
          return `Індекс ${idx} поза межами (є ${sourceDay.meals.length} записів).`;
        copied = [meal];
      } else {
        copied = sourceDay.meals;
      }
      let nextLog = nutritionLog;
      const createdIds: string[] = [];
      for (const m of copied) {
        const id = `m_${Date.now()}_${crypto.randomUUID()}`;
        createdIds.push(id);
        nextLog = addLogEntry(nextLog, todayKey, { ...m, id });
      }
      persistNutritionLog(nextLog);
      const totalKcal = copied.reduce((s, m) => s + (m?.macros?.kcal ?? 0), 0);
      return {
        result: `Скопійовано ${copied.length} ${pluralUa(copied.length, { one: "прийом", few: "прийоми", many: "прийомів" })} з ${source_date} (${formatNumberUk(Math.round(totalKcal))} ккал)`,
        undo: () => {
          persistNutritionLog(
            createdIds.reduce(
              (log, id) => removeLogEntry(log, todayKey, id),
              loadNutritionLog(),
            ),
          );
        },
      };
    }
    case "plan_meals_for_day":
      return planMealsText((action as PlanMealsForDayAction).input || {});
    // ── Кросмодульні ───────────────────────────────────────────
    default:
      return handleNutritionExtraAction(action);
  }
}
