/**
 * Append-only журнал цілей КБЖВ і чистий резолвер ефективної цілі дня.
 *
 * W1-KBJU-APPEND. Тут ЛИШЕ типи і чисті функції; DOM-free (див. нижче).
 *
 * СТАН: cutover (стадія 3) ЗАВЕРШЕНО 2026-09-06, `METRICS_VERSION` 12 → 13.
 * Усі девʼять ретроспективних читачів беруть ціль звідси, а не з
 * `NutritionPrefs.dailyTarget*`: тижневий дайджест і coach-снапшот
 * (`averageKcalGoalForDays`), рекомендації (`resolveEffectiveGoal`),
 * тижневий графік і стрік (`resolveKcalGoalsForDays`), stories — через
 * агрегат дайджесту, плюс три mobile-дзеркала. Питання founder-а «чи має
 * редагування цілі перефарбовувати минуле» закрите ADR-0091 (ні), маркер
 * реконструкції знято зі скоупу ADR-0092.
 *
 * AI-DANGER: `prefs.dailyTarget*` після cutover-у НЕ є залишком і не
 * підлягає «дочищенню». Він лишається джерелом цілі на СЬОГОДНІ — hero-
 * кільце, денний план, пресети, чат-дії. Розподіл рівно такий: минуле
 * судиться журналом, сьогодні редагується в prefs, а запис у prefs
 * породжує сходинку журналу через `diffGoalPeriodOps`. Перевівши
 * сьогоднішніх читачів сюди, ти зламаєш редагування цілі: резолвер —
 * чиста функція над уже записаною історією, він не знає про незбережений
 * стан форми.
 *
 * DOM-free: жодного `window`/`localStorage`/React і жодного `new Date()` —
 * споживають і `apps/web`, і `apps/mobile`, і потенційно сервер.
 *
 * Модель
 * ------
 * Період — незмінний факт наміру: «з дня `effectiveFrom` і далі юзер хотів
 * ось такі цілі». Ефективна ціль дня `D` = ОСТАННІЙ період з
 * `effectiveFrom <= D`. Наступний період автоматично закриває попередній —
 * власного `effectiveTo` в рядку немає і бути не повинно: дві дати на
 * сходинку означали б два джерела істини про той самий кордон.
 *
 * AI-CONTEXT: чотири рішення тут навмисні, і ламати їх не можна.
 *
 * 1. **Дата ДО найранішого періоду → найраніша ціль з `origin: 'extended'`**
 *    (ADR-0091, поправка 2026-10-08; початково було `'unknown'`). До першої
 *    сходинки не діяла жодна інша ціль, тож розтягнення її назад нічого не
 *    перефарбовує, а запис заднім числом отримує норму. Дані не пишуться,
 *    `origin` лишається розрізнюваним. `'unknown'` залишився лише для
 *    порожнього журналу й некоректного ключа. Зміни ПІСЛЯ першої сходинки
 *    й далі діють тільки вперед.
 * 2. **`origin` доїжджає до консюмера незміненим — зокрема `'backfill'`.**
 *    Споживач мусить МОГТИ відрізнити реконструкцію (міграція 087
 *    припустила сьогоднішню ціль) від факту. Якщо резолвер «нормалізує»
 *    origin у 'manual', ця можливість зникає назавжди, і вибір founder-а
 *    між (a) малювати як звичайні / (b) з позначкою / (c) без відсотка
 *    стає нереалізовним.
 * 3. **`null` у полі цілі лишається `null`, не стає `0`.** «Ціль не
 *    задана» і «ціль нуль» — різні речі: нуль пофарбував би кожен день у
 *    провал. Консюмер сам вирішує не малювати відсоток.
 * 4. **Мʼяко видалений період (`deletedAt`) невидимий.** Це ретракція
 *    помилкового запису, а не редагування історії: тіло рядка ніхто не
 *    переписує, резолвер просто перестає його враховувати.
 *
 * Tie-break: кілька періодів з однаковим `effectiveFrom` (юзер поправив
 * ціль двічі за вечір) розвʼязуються по `createdAt` — виграє останній. За
 * рівних `createdAt` виграє останній у вхідному масиві: вхід приходить із
 * SQL з `ORDER BY`, і зберігати його порядок чесніше, ніж вигадувати
 * власний.
 *
 * Канон: docs/product/modules/nutrition.md §4 / §12
 * Аудит: docs/work/specs/audits/product-knowledge-nutrition.md § E-1 / H2
 */

/**
 * Звідки взявся період. Дзеркалить CHECK у `087_nutrition_goal_periods.sql`.
 *
 * `'backfill'` — РЕКОНСТРУКЦІЯ міграцією 087: ми не знаємо, що було
 * насправді, ми припустили тодішню поточну ціль.
 */
export type GoalOrigin = "manual" | "preset" | "tdee" | "backfill";

/**
 * `origin` ефективної цілі. Ширший за `GoalOrigin` на одне значення:
 * `'unknown'` означає «за цей день періоду НЕМАЄ» — день раніше за
 * найранішу відому сходинку.
 */
export type EffectiveGoalOrigin = GoalOrigin | "unknown" | "extended";

/** Один рядок `nutrition_goal_periods` у доменній формі (camelCase). */
export interface GoalPeriod {
  readonly id: string;
  /** Kyiv-локальний day key `YYYY-MM-DD`, з якого діє ціль. */
  readonly effectiveFrom: string;
  readonly kcal: number | null;
  readonly proteinG: number | null;
  readonly fatG: number | null;
  readonly carbsG: number | null;
  readonly waterMl: number | null;
  readonly origin: GoalOrigin;
  /** ISO-8601. Tie-break, коли в один день лягло кілька періодів. */
  readonly createdAt: string;
  /** ISO-8601 tombstone ретракції. Не `null` → період невидимий. */
  readonly deletedAt?: string | null;
}

/**
 * Ціль, що діяла конкретного дня.
 *
 * `origin: 'unknown'` + усі значення `null` — це НЕ «ціль 0», це «ми не
 * знаємо». Консюмер має показати день без відсотка від цілі, а не як
 * провалений.
 */
export interface EffectiveGoal {
  readonly kcal: number | null;
  readonly proteinG: number | null;
  readonly fatG: number | null;
  readonly carbsG: number | null;
  readonly waterMl: number | null;
  readonly origin: EffectiveGoalOrigin;
  /** `id` періоду, з якого взято значення; `null` для `'unknown'`. */
  readonly sourcePeriodId: string | null;
  /** `effectiveFrom` періоду-джерела; `null` для `'unknown'`. */
  readonly effectiveFrom: string | null;
}

const UNKNOWN_GOAL: EffectiveGoal = {
  kcal: null,
  proteinG: null,
  fatG: null,
  carbsG: null,
  waterMl: null,
  origin: "unknown",
  sourcePeriodId: null,
  effectiveFrom: null,
};

/** `YYYY-MM-DD` — той самий формат, що `nutrition_water_log.date_key`. */
const DAY_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

function isLive(p: GoalPeriod): boolean {
  return p.deletedAt == null;
}

/**
 * Порівняння day key-ів як РЯДКІВ.
 *
 * Це не лінь: `YYYY-MM-DD` з нулями попереду лексикографічно впорядкований
 * так само, як хронологічно. Парсити в `Date` було б і повільніше, і
 * небезпечніше — зʼявилась би залежність від таймзони середовища рівно в
 * тому місці, де вся суть у тому, що день уже зафіксований у Kyiv.
 */
function compareDayKeys(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Чи `candidate` пізніший за `best` за (effectiveFrom, createdAt, порядок). */
function beats(candidate: GoalPeriod, best: GoalPeriod): boolean {
  const byDay = compareDayKeys(candidate.effectiveFrom, best.effectiveFrom);
  if (byDay !== 0) return byDay > 0;
  // Однаковий день — виграє пізніший `createdAt`. За рівних (або
  // непарсабельних) `createdAt` виграє той, хто йде пізніше у вхідному
  // масиві: `>=` замість `>` саме для цього.
  const candMs = Date.parse(candidate.createdAt);
  const bestMs = Date.parse(best.createdAt);
  if (Number.isNaN(candMs) || Number.isNaN(bestMs)) return true;
  return candMs >= bestMs;
}

function toEffective(p: GoalPeriod): EffectiveGoal {
  return {
    kcal: p.kcal,
    proteinG: p.proteinG,
    fatG: p.fatG,
    carbsG: p.carbsG,
    waterMl: p.waterMl,
    origin: p.origin,
    sourcePeriodId: p.id,
    effectiveFrom: p.effectiveFrom,
  };
}

function toExtended(p: GoalPeriod): EffectiveGoal {
  return { ...toEffective(p), origin: "extended" };
}

/**
 * Ціль, що діяла в день `dateKey`.
 *
 * Вхід НЕ мусить бути відсортованим і МОЖЕ містити ретраговані періоди —
 * функція розбирається сама. Некоректний `dateKey` (не `YYYY-MM-DD`) дає
 * `'unknown'`, а не виняток: підсунути зіпсований ключ здатен будь-який
 * консюмер, і падати посеред рендера тижневого графіка — гірша поведінка,
 * ніж «цілі не знаю».
 *
 * @example
 *   resolveEffectiveGoal(periods, "2026-05-10").kcal; // → 1800
 */
export function resolveEffectiveGoal(
  periods: readonly GoalPeriod[],
  dateKey: string,
): EffectiveGoal {
  if (!DAY_KEY_RE.test(dateKey)) return UNKNOWN_GOAL;

  let best: GoalPeriod | null = null;
  let earliest: GoalPeriod | null = null;
  for (const p of periods) {
    if (!isLive(p)) continue;
    if (!DAY_KEY_RE.test(p.effectiveFrom)) continue;
    if (
      earliest === null ||
      compareDayKeys(p.effectiveFrom, earliest.effectiveFrom) < 0 ||
      (p.effectiveFrom === earliest.effectiveFrom && beats(p, earliest))
    ) {
      earliest = p;
    }
    // Період, що починається ПІСЛЯ цього дня, до нього не застосовується —
    // саме це й робить історію замороженою.
    if (compareDayKeys(p.effectiveFrom, dateKey) > 0) continue;
    if (best === null || beats(p, best)) best = p;
  }

  if (best !== null) return toEffective(best);
  return earliest === null ? UNKNOWN_GOAL : toExtended(earliest);
}

/**
 * Ефективні цілі для кожного дня діапазону `[fromKey, toKey]` включно.
 *
 * Повертає `Map<dateKey, EffectiveGoal>` — форма, яку хоче тижневий
 * дайджест і 7-денний графік: один прохід замість `resolveEffectiveGoal`
 * на день.
 *
 * Порожня мапа, коли діапазон перевернутий (`from > to`) або ключі
 * некоректні — знову ж таки без винятку.
 */
export function resolveEffectiveGoalsForRange(
  periods: readonly GoalPeriod[],
  fromKey: string,
  toKey: string,
): Map<string, EffectiveGoal> {
  const out = new Map<string, EffectiveGoal>();
  if (!DAY_KEY_RE.test(fromKey) || !DAY_KEY_RE.test(toKey)) return out;
  if (compareDayKeys(fromKey, toKey) > 0) return out;

  // Живі періоди, впорядковані за (effectiveFrom, createdAt). Далі йдемо
  // днями і посуваємо курсор — O(days + periods), без повторного скану
  // журналу на кожен день.
  const live = periods
    .filter((p) => isLive(p) && DAY_KEY_RE.test(p.effectiveFrom))
    .slice()
    .sort((a, b) => {
      const byDay = compareDayKeys(a.effectiveFrom, b.effectiveFrom);
      if (byDay !== 0) return byDay;
      const aMs = Date.parse(a.createdAt);
      const bMs = Date.parse(b.createdAt);
      if (Number.isNaN(aMs) || Number.isNaN(bMs)) return 0;
      return aMs - bMs;
    });

  // Дні до першої сходинки: переможець найранішого дня, `origin: 'extended'`.
  let first: GoalPeriod | undefined;
  for (const p of live) {
    if (first === undefined || p.effectiveFrom === first.effectiveFrom) {
      first = p;
    } else break;
  }

  let cursor = 0;
  let current: GoalPeriod | null = null;
  for (const dateKey of enumerateDayKeys(fromKey, toKey)) {
    while (
      cursor < live.length &&
      compareDayKeys(live[cursor]!.effectiveFrom, dateKey) <= 0
    ) {
      current = live[cursor]!;
      cursor += 1;
    }
    out.set(
      dateKey,
      current !== null
        ? toEffective(current)
        : first === undefined
          ? UNKNOWN_GOAL
          : toExtended(first),
    );
  }
  return out;
}

/**
 * Resolve the kcal target aligned with an ordered list of day keys.
 *
 * Consumers keep their own window order while this helper performs one
 * range resolution. Unknown history stays `null`; it is never replaced with
 * today's mutable preference.
 */
export function resolveKcalGoalsForDays(
  periods: readonly GoalPeriod[],
  dayKeys: readonly string[],
): Array<number | null> {
  if (dayKeys.length === 0) return [];
  const valid = dayKeys
    .filter((key) => DAY_KEY_RE.test(key))
    .slice()
    .sort();
  if (valid.length === 0) return dayKeys.map(() => null);
  const goals = resolveEffectiveGoalsForRange(
    periods,
    valid[0]!,
    valid[valid.length - 1]!,
  );
  return dayKeys.map((key) => goals.get(key)?.kcal ?? null);
}

/** Mean known kcal target for a window, or `null` when any day is unknown. */
export function averageKcalGoalForDays(
  periods: readonly GoalPeriod[],
  dayKeys: readonly string[],
): number | null {
  const targets = resolveKcalGoalsForDays(periods, dayKeys);
  if (
    targets.length === 0 ||
    targets.some((value) => value == null || value <= 0)
  ) {
    return null;
  }
  return Math.round(
    targets.reduce<number>((sum, value) => sum + (value ?? 0), 0) /
      targets.length,
  );
}

/**
 * Дні `[fromKey, toKey]` включно як `YYYY-MM-DD`.
 *
 * Рахуємо через `Date.UTC` і крок у добу. UTC тут БЕЗПЕЧНИЙ саме тому, що
 * ключ уже є Kyiv-локальним днем: ми лише перебираємо календарні мітки, а
 * не конвертуємо моменти часу, тож DST-переходи Києва на результат не
 * впливають (в UTC доба завжди 24 години).
 */
function* enumerateDayKeys(fromKey: string, toKey: string): Generator<string> {
  const [fy, fm, fd] = fromKey.split("-").map(Number) as [
    number,
    number,
    number,
  ];
  const [ty, tm, td] = toKey.split("-").map(Number) as [number, number, number];
  const endMs = Date.UTC(ty, tm - 1, td);
  let ms = Date.UTC(fy, fm - 1, fd);
  while (ms <= endMs) {
    const d = new Date(ms);
    yield `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(
      d.getUTCDate(),
    ).padStart(2, "0")}`;
    ms += 86_400_000;
  }
}

/**
 * Жорсткі стелі цілей: ті самі, що сервер застосовує в `applySyncGoals.ts`
 * (`GOAL_KCAL_MAX`, `GOAL_MACRO_G_MAX`, `GOAL_WATER_ML_MAX`). Це не «розумна
 * норма» (її тримає м'який `GOAL_BOUNDS` у `dailyPlanValidation.ts`), а межа,
 * за якою сервер відхилить період цілі, тож клієнт не має його й надсилати.
 */
export const GOAL_INPUT_MAX = {
  kcal: 20_000,
  protein_g: 1_000,
  fat_g: 1_000,
  carbs_g: 1_000,
  waterMl: 10_000,
} as const;

export type GoalInputField = keyof typeof GOAL_INPUT_MAX;

/**
 * Нормалізація введеної користувачем цілі: ціле число в `(0, стеля]`.
 * Приймає число або рядок (кома як десятковий роздільник теж). Порожнє,
 * нечислове, нульове й від'ємне → `null` («ціль не задана»); понад стелю
 * → стеля.
 */
export function normalizeGoalInput(
  field: GoalInputField,
  value: unknown,
): number | null {
  if (value == null || value === "") return null;
  const n =
    typeof value === "string"
      ? Number(value.trim().replace(",", "."))
      : Number(value);
  if (!Number.isFinite(n)) return null;
  const rounded = Math.round(n);
  if (rounded <= 0) return null;
  return Math.min(rounded, GOAL_INPUT_MAX[field]);
}
