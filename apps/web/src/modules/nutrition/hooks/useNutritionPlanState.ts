/**
 * Last validated: 2026-08-10
 * Status: Active
 * Стан денного і тижневого планів + їхня персистенція.
 *
 * Винесено з `useNutritionUiState`, бо це єдиний шматок того хука, який
 * має власне сховище — решта полів там справді ефемерні (busy-прапорці,
 * відкриті діалоги). Історія і межі рішення — у `../lib/planStorage`.
 *
 * **Крос-девайс (2026-11-29).** План лежить у синк-сховищі (`planStorage`), тож
 * після кожного оновлення кеша Їжі (`useNutritionSqliteReadTick`: pull чужого
 * плану, прогрів кеша) стан перечитується з нього. Ефекти запису цього не
 * множать: `saveDayPlan`/`saveWeekPlan` не пишуть план, що збігається з
 * наявним, тож гідрація не породжує ні нового `savedAt`, ні синк-оп-а.
 * Легасі-слот localStorage переноситься в сховище при монтуванні, на кожен тік і
 * коли завершився перший pull (відкрився гейт запису).
 *
 * **Чому lazy-ініціалізація `useState`, а не гідрація в `useEffect`.**
 * Ефект гідрації відпрацював би ПІСЛЯ першого прогону ефекту запису, і
 * той записав би початковий `null` поверх збереженого плану. Вийшло б
 * вікно (нехай і в один кадр), у якому сховище вже порожнє — тобто той
 * самий баг, тільки рідший і тому гірший для дебагу. Ініціалізатор
 * `useState` читає сховище ще до першого рендера, тож перший запис
 * збігається з тим, що вже лежить у сховищі, і жодного вікна немає.
 */
import {
  useEffect,
  useRef,
  useSyncExternalStore,
  type Dispatch,
  type SetStateAction,
} from "react";

import { useSqliteTickOverlay } from "@shared/hooks/useSqliteTickOverlay";

import {
  getInitialPullVersion,
  subscribeInitialPull,
} from "../../../core/syncEngine/initialPullState.js";

import {
  loadDayPlan,
  loadWeekPlan,
  migrateLegacyPlans,
  saveDayPlan,
  saveWeekPlan,
} from "../lib/planStorage";
import { isNutritionPlanCacheWarm } from "../lib/nutritionPlanStore";
import { useNutritionSqliteReadTick } from "../lib/sqliteReadGate";
import type {
  NutritionDayPlan,
  NutritionWeekPlan,
} from "./useNutritionUiState";

export interface UseNutritionPlanStateResult {
  weekPlan: NutritionWeekPlan | null;
  setWeekPlan: Dispatch<SetStateAction<NutritionWeekPlan | null>>;
  weekPlanRaw: string;
  setWeekPlanRaw: Dispatch<SetStateAction<string>>;
  dayPlan: NutritionDayPlan | null;
  setDayPlan: Dispatch<SetStateAction<NutritionDayPlan | null>>;
  /**
   * Коли денний план згенеровано (unix ms), `null` — якщо плану немає або
   * запис зі старої версії без мітки. Картка підписує ним несьогоднішній
   * план: план не протухає, тож мусить чесно казати свій вік.
   */
  dayPlanSavedAt: number | null;
}

export function useNutritionPlanState(): UseNutritionPlanStateResult {
  const tick = useNutritionSqliteReadTick();
  // Кеш ще не прогрітий -> `undefined`: лишаємо те, що є (легасі-слот уже в
  // початковому стані), а не затираємо порожнім дефолтом.
  const warm = () => isNutritionPlanCacheWarm();

  const [dayPlan, setDayPlan] = useSqliteTickOverlay<NutritionDayPlan | null>(
    tick,
    () => (warm() ? (loadDayPlan()?.plan ?? null) : undefined),
    () => loadDayPlan()?.plan ?? null,
  );
  const [dayPlanSavedAt, setDayPlanSavedAt] = useSqliteTickOverlay<
    number | null
  >(
    tick,
    () => (warm() ? (loadDayPlan()?.savedAt ?? null) : undefined),
    () => loadDayPlan()?.savedAt ?? null,
  );

  const [weekPlan, setWeekPlan] =
    useSqliteTickOverlay<NutritionWeekPlan | null>(
      tick,
      () => (warm() ? (loadWeekPlan()?.plan ?? null) : undefined),
      () => loadWeekPlan()?.plan ?? null,
    );
  const [weekPlanRaw, setWeekPlanRaw] = useSqliteTickOverlay<string>(
    tick,
    () => (warm() ? (loadWeekPlan()?.raw ?? "") : undefined),
    () => loadWeekPlan()?.raw ?? "",
  );

  // Легасі-слот localStorage -> синк-сховище. Ідемпотентно; без слота нічого
  // не робить, поки гейт запису закритий. Гейт (`isNutritionSingletonWritable`)
  // відкривається завершенням першого pull, яке може настати ПІСЛЯ останнього
  // тіку кеша: тому, окрім тіку, перенесення чекає й на цю подію.
  const pullVersion = useSyncExternalStore(
    subscribeInitialPull,
    getInitialPullVersion,
    getInitialPullVersion,
  );
  useEffect(() => {
    migrateLegacyPlans();
  }, [tick, pullVersion]);

  // Перший прогін ефекту пропускається — і це не мікрооптимізація. Стан на
  // маунті вже дорівнює тому, що лежить у сховищі (його звідти й прочитали).
  // Запис такого ж плану й так нічого не пише (`saveDayPlan` порівнює з
  // наявним), але пропуск гарантує, що маунт взагалі не торкається сховища.
  const dayPlanPristine = useRef(true);
  useEffect(() => {
    if (dayPlanPristine.current) {
      dayPlanPristine.current = false;
      return;
    }
    // Мітка йде зі сховища, а не з окремого `Date.now()` тут — інакше вони
    // розійшлися б, і підпис у картці показував би не те, що збережено.
    setDayPlanSavedAt(saveDayPlan(dayPlan));
  }, [dayPlan, setDayPlanSavedAt]);

  // Обидва поля тижневого плану пишуться одним записом: `plan` і `raw` — це
  // два представлення однієї відповіді LLM, і розʼїхавшись вони дали б картку,
  // де структура з одного покоління, а сирий текст із іншого.
  const weekPlanPristine = useRef(true);
  useEffect(() => {
    if (weekPlanPristine.current) {
      weekPlanPristine.current = false;
      return;
    }
    saveWeekPlan(weekPlan, weekPlanRaw);
  }, [weekPlan, weekPlanRaw]);

  return {
    weekPlan,
    setWeekPlan,
    weekPlanRaw,
    setWeekPlanRaw,
    dayPlan,
    setDayPlan,
    dayPlanSavedAt,
  };
}
