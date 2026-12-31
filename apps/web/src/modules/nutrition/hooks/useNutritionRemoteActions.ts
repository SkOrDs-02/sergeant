import { readTodayProteinGoal } from "../lib/trainingDayProtein";
import {
  useCallback,
  useEffect,
  useRef,
  type Dispatch,
  type SetStateAction,
} from "react";
import { useMutation } from "@tanstack/react-query";
import { hapticSuccess } from "@shared/lib/adapters/haptic";
import { nutritionApi } from "@shared/api";
import type { AccessDenial } from "@shared/lib/api/accessDenial";
import { useAccessGuard } from "../../../core/access/useCanUse";
import { isQuotaError } from "../../../core/billing/quotaError";
import { deviceDayKey, deviceTimeOfDay } from "@sergeant/nutrition-domain";
import type {
  NutritionDayMeal,
  NutritionRecipe as ApiNutritionRecipe,
  NutritionWeekPlan as ApiNutritionWeekPlan,
} from "@shared/api";
import { formatNutritionError } from "../lib/nutritionErrors";
import { setAiRequestActive } from "../lib/aiRequestActivity";
import { notifyAiQuotaExceeded } from "../lib/aiRequestControl";
import { loadDayPlan, saveDayPlan, saveWeekPlan } from "../lib/planStorage";
import {
  adaptShoppingCategories,
  assertPantryModeAvailable,
  emptyDayPlanErrorMessage,
  findRegenTarget,
  mergeDayPlan,
  missingRegeneratedMealMessage,
  pantryPayload,
  STALE_DAY_PLAN_MESSAGE,
  toNumber,
  type PantryMode,
} from "../lib/remoteActionsHelpers";
import { writeRecipeCache } from "../lib/recipeCache";
import {
  equipmentRequest,
  recipeEquipmentRequest,
} from "../lib/equipmentRequest";
import { stableRecipeId } from "../lib/recipeIds";
import { SHOPPING_RECIPES_MAX, toShoppingRecipe } from "../lib/shoppingRecipes";
import { newMealId } from "../lib/mealId";
import type { Meal, NutritionLogLike } from "../lib/nutritionStorage";
import type { PantryItem } from "../lib/pantryTextParser";
import type {
  NutritionDayPlan as UiNutritionDayPlan,
  NutritionRecipe as UiNutritionRecipe,
  NutritionWeekPlan as UiNutritionWeekPlan,
} from "./useNutritionUiState";
import type { ShoppingCategory } from "../lib/shoppingListStorage";
import { failedCopy } from "@shared/i18n/failedCopy";
import { isAbortError, useAiRequestSlot } from "./useAiRequestSlot";

type AnySetter<T = unknown> =
  Dispatch<SetStateAction<T>> | ((value: T) => void);

const AI_QUOTA_CODE = "AI_QUOTA";

/** 429 вичерпаного тижневого ліміту: відкриваємо paywall, як для фото. */
function reportQuota(err: unknown): void {
  if (isQuotaError(err, AI_QUOTA_CODE)) notifyAiQuotaExceeded();
}

/**
 * Minimal shape of `useNutritionPantries()` that this hook consumes.
 * The full return type of that hook is bigger — we only need the parsed
 * pantry items here, so requiring the whole thing would over-couple.
 */
export interface RemoteActionsPantry {
  effectiveItems: PantryItem[];
}

/**
 * Subset of `NutritionPrefs` that the remote actions hook reads when
 * building request payloads. Kept narrow on purpose so tests can pass
 * a mock that only fills the fields that matter.
 */
export interface RemoteActionsPrefs {
  goal: string;
  servings?: number | string | null;
  timeMinutes?: number | string | null;
  exclude?: string | null;
  recipeMealType?: "any" | "breakfast" | "lunch" | "dinner" | "snack";
  recipePantryMode?: "prefer" | "only" | "ignore";
  /** Кухонна техніка; порожні списки означають «не вказано». */
  kitchenEquipment?: readonly string[] | undefined;
  kitchenEquipmentCustom?: readonly string[] | undefined;
  dailyTargetKcal: number | null;
  dailyTargetProtein_g: number | null;
  dailyTargetFat_g: number | null;
  dailyTargetCarbs_g: number | null;
  trainingDayProteinEnabled: boolean;
}

/**
 * Subset of `useNutritionLog()` return used by `addMealFromPlan`.
 */
export interface RemoteActionsLog {
  nutritionLog: NutritionLogLike;
  /** День, під яким запис ляже зараз (годинник пристрою або явний вибір). */
  getActiveDate: () => string;
  /** Повертає день, під яким запис ЛЯГ. */
  handleAddMeal: (meal: Partial<Meal>) => string;
}

/**
 * Subset of `useShoppingList()` used by `generateShoppingList`.
 */
export interface RemoteActionsShopping {
  setGeneratedList: (categories: ShoppingCategory[] | null | undefined) => void;
}

export interface UseNutritionRemoteActionsParams {
  setBusy: AnySetter<boolean>;
  setErr: AnySetter<string>;
  setStatusText: AnySetter<string>;
  /**
   * Куди покласти причину, з якої дію НЕ запустили (A3, поставка 2).
   * Окремо від `setErr` навмисно: `setErr` несе текст помилки, що вже
   * сталась, а це — причина, з якої запиту не було взагалі.
   */
  setDenial: (denial: AccessDenial) => void;
  pantry: RemoteActionsPantry;
  prefs: RemoteActionsPrefs;
  /** Разовий вибір «сьогодні готую в…» лише для рецептів. */
  preferredEquipment?: string | null | undefined;
  recipes: UiNutritionRecipe[];
  setRecipes: (value: UiNutritionRecipe[]) => void;
  setRecipesRaw: (value: string) => void;
  setRecipesTried: (value: boolean) => void;
  /** Поточне «рецепти вже пробували»: після скасування запиту вертаємо його. */
  recipesTried?: boolean;
  recipeCacheKey: string;
  /**
   * Технічна частина ключа кешу (підпис техніки й разового вибору). Відповідь
   * рецептів іде на екран, лише коли вона збігається з тією, що була на старті
   * запиту; решта налаштувань (комора, ціль, порції) відповідь не відкидає.
   */
  equipmentKey?: string;
  weekPlan: UiNutritionWeekPlan | null;
  setWeekPlan: (value: UiNutritionWeekPlan | null) => void;
  /** Потрібен для відкату: структура і сирий текст мають вертатись разом. */
  weekPlanRaw: string;
  setWeekPlanRaw: (value: string) => void;
  setWeekPlanBusy: AnySetter<boolean>;
  setDayPlan: Dispatch<SetStateAction<UiNutritionDayPlan | null>>;
  setDayPlanBusy: AnySetter<boolean>;
  log: RemoteActionsLog;
  shopping: RemoteActionsShopping;
  setShoppingBusy: AnySetter<boolean>;
}

/**
 * Payload the api-client returns from `recommendRecipes` before we tag
 * each recipe with a stable id. Keeping it local avoids reaching into
 * the api-client types for a structural detail that is only used at
 * this boundary.
 */
type RecipeFromApi = ApiNutritionRecipe & { id?: unknown };

/**
 * Режим комори з prefs. Один вибір користувача («Як враховувати комору» в
 * «Меню») керує ВСІМА трьома генераторами: рецепти, денний план, тижневий.
 */
function pantryModeOf(prefs: RemoteActionsPrefs): PantryMode {
  return prefs.recipePantryMode ?? "prefer";
}

export function useNutritionRemoteActions({
  // shared state
  setBusy,
  setErr,
  setStatusText,
  setDenial,
  // pantry + prefs
  pantry,
  prefs,
  preferredEquipment,
  // recipes
  recipes,
  setRecipes,
  setRecipesRaw,
  setRecipesTried,
  recipesTried = false,
  recipeCacheKey,
  equipmentKey = "",
  // week plan
  weekPlan,
  setWeekPlan,
  weekPlanRaw,
  setWeekPlanRaw,
  setWeekPlanBusy,
  // day plan
  setDayPlan,
  setDayPlanBusy,
  // log + shopping
  log,
  shopping,
  setShoppingBusy,
}: UseNutritionRemoteActionsParams) {
  // Один pre-gate на всі чотири AI-дії нижче. До цієї поставки жодна з
  // них гейта не мала: анонім доходив до запиту й отримував 401 уже
  // після того, як вклав у дію роботу.
  const guard = useAccessGuard(setDenial);

  // Актуальна техніка екрана на момент відповіді (не з замикання запиту):
  // відповідь під іншу техніку у видимий стан не потрапляє, лише в кеш.
  // Решта ключа (комора, ціль, порції) відповідь не відкидає: синк комори
  // під час генерації не має губити результат.
  const equipmentKeyRef = useRef(equipmentKey);
  const recipesRef = useRef(recipes);
  useEffect(() => {
    equipmentKeyRef.current = equipmentKey;
    recipesRef.current = recipes;
  }, [equipmentKey, recipes]);

  // Кожен тип запиту має лічильник живих запитів і токен покоління: `busy`
  // гасне, лише коли жодного не лишилось (раніше `onSettled` першого знімав
  // його, поки другий ще йшов), а скасований запит не пише результат і не
  // показує помилку.
  const recipesSlot = useAiRequestSlot("recipes", (isBusy) => {
    setAiRequestActive("recipes", isBusy);
    setBusy(isBusy);
    if (!isBusy) setStatusText("");
  });
  const weekPlanSlot = useAiRequestSlot("weekPlan", setWeekPlanBusy);
  const dayPlanSlot = useAiRequestSlot("dayPlan", setDayPlanBusy);
  const shoppingSlot = useAiRequestSlot("shopping", setShoppingBusy);

  // ─── Recipes ────────────────────────────────────────────────────────────
  const recipesMutation = useMutation({
    mutationFn: () => {
      const items = pantry.effectiveItems;
      const mode = pantryModeOf(prefs);
      assertPantryModeAvailable(items, mode);
      const signal = recipesSlot.signal();
      // Порожня техніка: поля в запиті немає (відповідь як до фічі).
      const equipment = recipeEquipmentRequest(prefs, preferredEquipment);
      return nutritionApi.recommendRecipes(
        {
          pantry: pantryPayload(items, mode, 40),
          preferences: {
            goal: prefs.goal,
            servings: toNumber(prefs.servings, 1),
            timeMinutes: toNumber(prefs.timeMinutes, 25),
            exclude: String(prefs.exclude || ""),
            mealType: prefs.recipeMealType ?? "any",
            pantryMode: mode,
            ...(equipment ? { equipment } : {}),
            locale: "uk-UA",
          },
        },
        signal ? { signal } : undefined,
      );
    },
    onMutate: () => {
      const token = recipesSlot.begin();
      setStatusText("Генерую рецепти…");
      setErr("");
      // Попередні рецепти НЕ стираємо до відповіді: невдалий запит лишає їх
      // на місці (раніше `setRecipes([])` тут губив їх назавжди).
      setRecipesTried(true);
      // Ключ кешу фіксуємо на старті: якщо людина піде з екрана під час
      // генерації, разовий вибір приладу скинеться, і ключ останнього
      // рендера вже інший: добірка під аерогриль лягла б під «Будь-чим».
      return {
        token,
        wasTried: recipesTried,
        cacheKey: recipeCacheKey,
        equipmentKey,
      };
    },
    onSuccess: (data, _vars, ctx) => {
      if (!recipesSlot.isCurrent(ctx?.token)) return;
      const list: UiNutritionRecipe[] = Array.isArray(data?.recipes)
        ? (data.recipes as RecipeFromApi[]).map((r) => ({
            ...r,
            id: r?.id ? String(r.id) : stableRecipeId(r),
          }))
        : [];
      const raw = typeof data?.rawText === "string" ? data.rawText : "";
      const requestKey = ctx?.cacheKey ?? recipeCacheKey;
      writeRecipeCache(requestKey, { recipes: list, recipesRaw: raw });
      // Людина могла змінити техніку чи разовий вибір, поки йшов запит:
      // тоді добірка лягає лише в кеш, а екран лишається під поточну техніку.
      if ((ctx?.equipmentKey ?? equipmentKey) === equipmentKeyRef.current) {
        setRecipes(list);
        setRecipesRaw(raw);
      } else {
        // Відкинута відповідь не є спробою: без цього екран казав би
        // «Рецептів не повернулося…» про добірку, якої не показано. Якщо
        // екран уже очищено зміною техніки, прапорець лишається скинутим.
        setRecipesTried(
          recipesRef.current.length > 0 ? (ctx?.wasTried ?? false) : false,
        );
      }
    },
    onError: (err, _vars, ctx) => {
      if (isAbortError(err)) {
        // Скасування - не спроба: без цього екран казав «Рецептів не
        // повернулося…» про запит, якого не було. Вертаємо стан до запиту.
        // Перевірка стоїть ДО `isCurrent`: `cancel()` знецінює токен, тож
        // після неї ця гілка була недосяжною.
        setRecipesTried(ctx?.wasTried ?? false);
        return;
      }
      if (!recipesSlot.isCurrent(ctx?.token)) return;
      reportQuota(err);
      setErr(formatNutritionError(err, failedCopy("підібрати рецепти")));
    },
    onSettled: (_data, _err, _vars, ctx) => recipesSlot.release(ctx?.token),
  });

  const recommendRecipes = useCallback(
    () => guard("recipes", () => recipesMutation.mutate()),
    [guard, recipesMutation],
  );

  // ─── Week plan ──────────────────────────────────────────────────────────
  const weekPlanMutation = useMutation({
    mutationFn: () => {
      const mode = pantryModeOf(prefs);
      assertPantryModeAvailable(pantry.effectiveItems, mode);
      const signal = weekPlanSlot.signal();
      const equipment = equipmentRequest(prefs);
      return nutritionApi.weekPlan(
        {
          pantry: pantryPayload(pantry.effectiveItems, mode, 50),
          pantryMode: mode,
          ...(equipment ? { equipment } : {}),
          preferences: { goal: prefs.goal },
          // Ті самі цілі КБЖВ, що й у денному плані: без них тижневий план
          // приходив без калорій і кількостей, а список покупок — порожнім.
          targets: {
            kcal: prefs.dailyTargetKcal,
            protein_g: prefs.dailyTargetProtein_g,
            fat_g: prefs.dailyTargetFat_g,
            carbs_g: prefs.dailyTargetCarbs_g,
          },
          locale: "uk-UA",
        },
        signal ? { signal } : undefined,
      );
    },
    onMutate: () => {
      const token = weekPlanSlot.begin();
      setErr("");
      // Знімок для відкату. `plan` і `raw` — два представлення ОДНІЄЇ
      // відповіді LLM, тож і зберігаються, і вертаються разом. Раніше тут
      // лежав лише `plan`, і невдала генерація лишала структуру старого
      // покоління поряд із сирим текстом нового. Доки стан жив у памʼяті,
      // розбіжність помирала на розмонтуванні; відколи план пишеться у
      // сховище — вона переживає перезапуск.
      return {
        token,
        prevWeekPlan: weekPlan,
        prevWeekPlanRaw: weekPlanRaw,
      };
    },
    onSuccess: (data, _vars, ctx) => {
      if (!weekPlanSlot.isCurrent(ctx?.token)) return;
      const plan = (data?.plan ?? null) as
        (ApiNutritionWeekPlan & Record<string, unknown>) | null;
      const raw = typeof data?.rawText === "string" ? data.rawText : "";
      // Пишемо у сховище прямо тут, а не лише ефектом змонтованого екрана:
      // відповідь, що прийшла після виходу з модуля, інакше пропадала б
      // (ефект живе в `useNutritionPlanState` розмонтованого `NutritionApp`).
      saveWeekPlan(plan, raw);
      setWeekPlan(plan);
      setWeekPlanRaw(raw);
      hapticSuccess();
    },
    onError: (err, _vars, ctx) => {
      if (!weekPlanSlot.isCurrent(ctx?.token)) return;
      // Rollback to previous week plan on failure
      if (ctx) {
        setWeekPlan(ctx.prevWeekPlan);
        setWeekPlanRaw(ctx.prevWeekPlanRaw);
      }
      reportQuota(err);
      setErr(formatNutritionError(err, failedCopy("скласти план на тиждень")));
    },
    onSettled: (_data, _err, _vars, ctx) => weekPlanSlot.release(ctx?.token),
  });

  const fetchWeekPlan = useCallback(
    () => guard("week-plan", () => weekPlanMutation.mutate()),
    [guard, weekPlanMutation],
  );

  // Макро замінюваної страви (L4): нова має закрити приблизно те саме.
  const replaceMealMacros = (
    index: number | undefined,
  ): {
    replaceMeal?: {
      kcal: number | null;
      protein_g: number | null;
      fat_g: number | null;
      carbs_g: number | null;
    };
  } => {
    if (index == null) return {};
    const m = (
      loadDayPlan()?.plan as { meals?: NutritionDayMeal[] } | null | undefined
    )?.meals?.[index];
    if (!m) return {};
    // Межі схеми (kcal ≤ 10 000, макро ≤ 1000): значення поза ними йдуть як
    // `null`, щоб заміна не могла дати 400 (R3).
    const within = (v: number | null | undefined, max: number) =>
      v != null && Number.isFinite(v) && v >= 0 && v <= max ? v : null;
    return {
      replaceMeal: {
        kcal: within(m.kcal, 10_000),
        protein_g: within(m.protein_g, 1000),
        fat_g: within(m.fat_g, 1000),
        carbs_g: within(m.carbs_g, 1000),
      },
    };
  };

  const existingMealNames = (): string[] =>
    (
      (loadDayPlan()?.plan as { meals?: NutritionDayMeal[] } | null | undefined)
        ?.meals ?? []
    )
      .map((m) =>
        String(m?.name ?? "")
          .trim()
          .slice(0, 120),
      )
      .filter(Boolean)
      .slice(0, 12);

  // ─── Day plan ───────────────────────────────────────────────────────────
  const dayPlanMutation = useMutation({
    mutationFn: ({
      type: regenerateMealType,
      index: regenerateMealIndex,
      name: regenerateMealName,
    }: {
      type: string | null | undefined;
      index?: number | undefined;
      name?: string | undefined;
    }) => {
      const mode = pantryModeOf(prefs);
      assertPantryModeAvailable(pantry.effectiveItems, mode);
      const signal = dayPlanSlot.signal();
      const equipment = equipmentRequest(prefs);
      return nutritionApi
        .dayPlan(
          {
            pantry: pantryPayload(pantry.effectiveItems, mode, 50),
            pantryMode: mode,
            ...(equipment ? { equipment } : {}),
            targets: {
              kcal: prefs.dailyTargetKcal,
              // План саме на сьогодні, тож ціль із надбавкою за тренування.
              protein_g: readTodayProteinGoal(prefs, prefs.dailyTargetProtein_g)
                .proteinGoalG,
              fat_g: prefs.dailyTargetFat_g,
              carbs_g: prefs.dailyTargetCarbs_g,
            },
            ...(regenerateMealType
              ? {
                  regenerateMealType,
                  // Назви решти плану, щоб нова страва не дублювала сусідню (V1).
                  existingMeals: existingMealNames(),
                  ...replaceMealMacros(regenerateMealIndex),
                }
              : {}),
            locale: "uk-UA",
          },
          signal ? { signal } : undefined,
        )
        .then((data) => {
          const plan = data?.plan;
          if (!plan || !Array.isArray(plan.meals) || plan.meals.length === 0) {
            throw new Error(emptyDayPlanErrorMessage(mode));
          }
          // Часткова перегенерація без страви потрібного типу — це збій, а не
          // «видали страву»: попередня лишається, людина бачить причину.
          if (
            regenerateMealType &&
            !plan.meals.some((m) => m.type === regenerateMealType)
          ) {
            throw new Error(missingRegeneratedMealMessage(regenerateMealType));
          }
          return {
            plan,
            regenerateMealType,
            regenerateMealIndex,
            regenerateMealName,
          };
        });
    },
    onMutate: () => {
      const token = dayPlanSlot.begin();
      setErr("");
      // Поточний план у стані НЕ чіпаємо ні тут, ні в `onError`: до відповіді
      // він лишається видимим, а збій нічого відкочувати не змушує (раніше
      // `onError` ставив `null` і стирав увесь день після невдалої заміни
      // однієї страви).
      return { token };
    },
    onSuccess: (
      { plan, regenerateMealType, regenerateMealIndex, regenerateMealName },
      _vars,
      ctx,
    ) => {
      if (!dayPlanSlot.isCurrent(ctx?.token)) return;
      // Заміна одного рядка: якщо за час запиту план змінився (pull із синку)
      // і рядка вже немає, нічого не зливаємо, а кажемо про це (D1).
      const stored = loadDayPlan()?.plan as
        { meals?: NutritionDayMeal[] } | null | undefined;
      if (
        regenerateMealType &&
        regenerateMealIndex != null &&
        stored?.meals?.length &&
        findRegenTarget(
          stored.meals,
          regenerateMealType,
          regenerateMealIndex,
          regenerateMealName,
        ) < 0
      ) {
        setErr(STALE_DAY_PLAN_MESSAGE);
        return;
      }
      // Спершу сховище: ефект запису живе в змонтованому екрані і не
      // спрацює, якщо людина вийшла з модуля під час запиту.
      saveDayPlan(
        mergeDayPlan(
          loadDayPlan()?.plan ?? null,
          plan,
          regenerateMealType,
          regenerateMealIndex,
          regenerateMealName,
        ),
      );
      setDayPlan((prev) =>
        mergeDayPlan(
          prev,
          plan,
          regenerateMealType,
          regenerateMealIndex,
          regenerateMealName,
        ),
      );
    },
    onError: (err, _vars, ctx) => {
      if (!dayPlanSlot.isCurrent(ctx?.token)) return;
      if (isAbortError(err)) return;
      reportQuota(err);
      setErr(formatNutritionError(err, failedCopy("скласти план на день")));
    },
    onSettled: (_data, _err, _vars, ctx) => dayPlanSlot.release(ctx?.token),
  });

  const fetchDayPlan = useCallback(
    (
      regenerateMealType?: string | null,
      regenerateMealIndex?: number,
      regenerateMealName?: string,
    ) =>
      guard("day-plan", () =>
        dayPlanMutation.mutate({
          type: regenerateMealType,
          index: regenerateMealIndex,
          name: regenerateMealName,
        }),
      ),
    [guard, dayPlanMutation],
  );

  // ─── Add meal from plan (local-only; no network) ────────────────────────
  interface PlanMealInput {
    type?: string;
    name?: string;
    kcal?: number | null;
    protein_g?: number | null;
    fat_g?: number | null;
    carbs_g?: number | null;
  }
  /**
   * Записати страву з денного плану в журнал.
   *
   * Повертає `{ id, dateKey }` — куди саме ліг запис, щоб сторінка могла
   * запропонувати «Скасувати». Сам тост ЖИВЕ НЕ ТУТ: за рішенням власника
   * 2026-09-11 тости нутриції належать рівню `NutritionApp`, де вже є
   * `useToast()`, а дата-хуки лишаються без презентації (той самий доказ
   * у коментарі `NutritionApp.tsx` про `pantryRef`).
   *
   * Доти цей шлях був ЄДИНИМ із трьох, що писав у журнал мовчки: аркуш
   * прийому і рядок пошуку вже мали «Скасувати», а тап по страві з плану —
   * ні, тож помилковий тап коштував ручного пошуку запису й видалення
   * (залишок знахідки PR-N1, аудит 2026-09-13).
   */
  const addMealFromPlan = useCallback(
    (meal: PlanMealInput): { id: string; dateKey: string } => {
      const id = newMealId();
      const typeLabels: Record<string, string> = {
        breakfast: "Сніданок",
        lunch: "Обід",
        dinner: "Вечеря",
        snack: "Перекус",
      };
      // Тільки коли користувач переглядає сьогодні, ставимо поточний час —
      // інакше для минулих/майбутніх днів сьогоднішній час виглядав би як баг
      // (запис "вчора 09:30 ранку" створений увечері). Див. H5 з аудиту.
      const now = new Date();
      // ADR-0078: активний день — device-local day key, під яким запис
      // лягає в лог (useNutritionLog) — порівняння з київським ключем
      // розсинхронізувало б цю перевірку, щойно tz пристрою != Kyiv.
      // `getActiveDate`, а не `selectedDate`: той міг відстати від годинника,
      // а запис іде за поточним днем.
      const isToday = log.getActiveDate() === deviceDayKey(now);
      // ADR-0078: час доби беремо з того самого годинника, що й день-ключ
      // вище (`deviceDayKey`). Київський настінний час поруч із девайсовим
      // днем дає пару, з якої `composeEatenAt` складав неіснуючий момент.
      const time = isToday ? deviceTimeOfDay(now) : "";
      const dateKey = log.handleAddMeal({
        id,
        time,
        mealType: (meal.type || "snack") as Meal["mealType"],
        label: (meal.type ? typeLabels[meal.type] : undefined) || "Прийом їжі",
        name: meal.name || "Страва",
        macros: {
          kcal: meal.kcal ?? null,
          protein_g: meal.protein_g ?? null,
          fat_g: meal.fat_g ?? null,
          carbs_g: meal.carbs_g ?? null,
        },
        source: "manual",
        macroSource: "recipeAI",
      });
      return { id, dateKey };
    },
    [log],
  );

  // ─── Shopping list ──────────────────────────────────────────────────────
  interface ShoppingRequestBody {
    pantryItems: PantryItem[];
    /** Комору віднімає клієнт (`applyPantryToShoppingList`), не модель. */
    pantryHandledByClient: true;
    locale: string;
    weekPlan?: UiNutritionWeekPlan;
    recipes?: UiNutritionRecipe[] | ReturnType<typeof toShoppingRecipe>[];
  }
  const shoppingMutation = useMutation({
    mutationFn: ({
      source,
      selected,
    }: {
      source: string;
      selected?: unknown[] | undefined;
    }) => {
      const body: ShoppingRequestBody = {
        pantryItems: pantry.effectiveItems.slice(0, 50),
        pantryHandledByClient: true,
        locale: "uk-UA",
      };
      const weekPlanDays = Array.isArray(weekPlan?.days) ? weekPlan.days : [];
      if (source === "weekplan" && weekPlan && weekPlanDays.length > 0) {
        body.weekPlan = weekPlan;
      } else if (selected !== undefined) {
        // Вибір із переліку «Мої рецепти» + «Згенеровані»: список складається
        // з позначених, а не з усього, що лежить у памʼяті.
        if (selected.length === 0) {
          throw new Error("Немає рецептів чи тижневого плану для генерації.");
        }
        body.recipes = selected
          .slice(0, SHOPPING_RECIPES_MAX)
          .map(toShoppingRecipe);
      } else if (recipes.length > 0) {
        body.recipes = recipes;
      } else {
        throw new Error("Немає рецептів чи тижневого плану для генерації.");
      }
      const signal = shoppingSlot.signal();
      return nutritionApi
        .shoppingList(body, signal ? { signal } : undefined)
        .then((data) => {
          if (!Array.isArray(data?.categories))
            throw new Error("Не вдалося згенерувати список покупок.");
          const categories = adaptShoppingCategories(data.categories).filter(
            (category) => category.items.length > 0,
          );
          if (categories.length === 0) {
            // Сервер віддає повну потребу, тож порожня відповідь — збій моделі,
            // а не «усе вдома» (це показує картка після віднімання комори).
            throw new Error(
              "Сержант не зміг скласти список з цього плану. Спробуй ще раз.",
            );
          }
          return categories;
        });
    },
    onMutate: () => {
      const token = shoppingSlot.begin();
      setErr("");
      return { token };
    },
    onSuccess: (categories, _vars, ctx) => {
      if (!shoppingSlot.isCurrent(ctx?.token)) return;
      shopping.setGeneratedList(categories);
      hapticSuccess();
    },
    onError: (err, _vars, ctx) => {
      if (!shoppingSlot.isCurrent(ctx?.token)) return;
      if (isAbortError(err)) return;
      reportQuota(err);
      setErr(formatNutritionError(err, failedCopy("скласти список покупок")));
    },
    onSettled: (_data, _err, _vars, ctx) => shoppingSlot.release(ctx?.token),
  });

  const generateShoppingList = useCallback(
    (source: string, selected?: unknown[]) =>
      guard("shopping-list", () =>
        shoppingMutation.mutate({ source, selected }),
      ),
    [guard, shoppingMutation],
  );

  return {
    recommendRecipes,
    fetchWeekPlan,
    fetchDayPlan,
    addMealFromPlan,
    generateShoppingList,
  };
}
