import {
  CORRELATION_NOTABLE_R,
  deviceDayKey,
  getActiveModules,
  isActiveModule,
} from "@sergeant/shared";
import { webKVStore } from "@shared/lib/storage/storage";
import {
  buildDailySeries,
  computePairwiseCorrelations,
  isNotable,
  pairHolds,
  MIN_N,
  type DailyMetric,
  type DailySeries,
} from "../lib/chatActions/crossActions/dailySeries";
import { metricModule } from "./metricModules";

/**
 * Крос-модульні кореляції для weekly-digest → памʼять коуча (WP3).
 *
 * Рахуємо КОДОМ (не LLM) фіксований набір змістовних пар за 60 днів, переюзаючи
 * той самий обчислювальний примітив, що й chat-тул `get_daily_series`
 * (`buildDailySeries` + `computePairwiseCorrelations`). Повертаємо ≤3
 * людські one-liner-и лише для статистично помітних пар — коуч потім вставляє
 * їх у промпт без жодного додаткового виклику моделі.
 *
 * Anti-scope: це НЕ агентизує коуча. Коуч лишається single-shot без tool-use;
 * ми лише даємо йому якісніший snapshot.
 */

// Exported (2026-08-05, P2 anti-slop форма звʼязку — `CrossModuleLinkCard`):
// `crossModuleLinkTiers.ts` derives its 3-ступенева візуальна градація
// впевненості з ЦИХ САМИХ порогів замість того, щоб вигадувати нові —
// «епістемічний стандарт звʼязків» (product-overview.md §6) вимагає, щоб
// поріг мовчання був один на весь продукт, а не по одному на кожну поверхню.
export const WINDOW_DAYS = 60;
/**
 * Поріг помітності - зі спільного пакета з тієї ж причини, що й `MIN_N`:
 * його підписує сервер у промпті коуча, тож окрема копія тут розійшлася б
 * із текстом, який читає модель.
 */
export const NOTABLE_R = CORRELATION_NOTABLE_R;

/**
 * Поріг мовчання - один на весь продукт, тож він більше не оголошується тут.
 * Канонічне місце - `dailySeries.ts` (там же рахуються самі кореляції), а
 * цей ре-експорт лишається, бо на нього дивиться решта поверхонь:
 * `crossModuleLinkTiers.ts` виводить із нього драбину ступенів.
 *
 * До 2026-09-22 тут стояло власне `export const MIN_N = 10`, а чат-тул мав
 * своє число 4 - розбір у `dailySeries.ts` над самою константою.
 */
export { MIN_N };
const MAX_LINES = 3;

interface PairPhrase {
  a: DailyMetric;
  b: DailyMetric;
  /**
   * Метрика, за якою картка ділить дні на дві групи (`pairSplit`): та, з якої
   * починається фраза. Типово `a`.
   */
  by?: "b";
  pos: string;
  neg: string;
}

// Фрази в минулому часі й без «ти»: вони переказують записані дні. Теперішнє
// «коли тримаєш звички, витрачаєш менше» читалось як правило або порада.
//
// Їжу фрази називають «записано», а не «їси»: повноту журналу Sergeant не
// знає, тож говорить лише про те, що в ньому є (nutrition §5.2).
//
// Курований набір пар, де звʼязок має продуктовий сенс. Порядок метрик у
// `METRICS` нижче не має значення — пара шукається в обох напрямках.
const PAIRS: readonly PairPhrase[] = [
  {
    a: "workout_volume",
    b: "spending",
    pos: "більший обсяг тренувань збігається з більшими витратами",
    neg: "більший обсяг тренувань збігається з меншими витратами",
  },
  {
    a: "habit_rate",
    b: "kcal",
    pos: "коли звичок виконано більше, калорій записано більше",
    neg: "коли звичок виконано більше, калорій записано менше",
  },
  {
    a: "protein",
    b: "workout_volume",
    pos: "коли білка записано більше, обсяг тренувань був більшим",
    neg: "коли білка записано більше, обсяг тренувань був меншим",
  },
  {
    a: "weight",
    b: "kcal",
    by: "b",
    pos: "більше записаних калорій збігається з вищою вагою",
    neg: "більше записаних калорій збігається з нижчою вагою",
  },
  {
    a: "workout_volume",
    b: "wellbeing",
    pos: "коли обсяг тренувань був більшим, самопочуття було кращим",
    neg: "коли обсяг тренувань був більшим, самопочуття було гіршим",
  },
  {
    a: "habit_rate",
    b: "wellbeing",
    pos: "коли звичок виконано більше, самопочуття було кращим",
    neg: "коли звичок виконано більше, самопочуття було гіршим",
  },
  // Пари з `alcohol_spending` стали можливими лише після чекового спліту
  // (Silpo трек F): доти алкоголь був невіддільною частиною `groceries`,
  // тож поставити це питання не було на чому. Формулювання — про збіг, не
  // про причину: 60 днів і `r` не доводять причинності, і копія не має
  // вдавати, ніби доводять.
  {
    a: "alcohol_spending",
    b: "wellbeing",
    pos: "коли на алкоголь витрачено більше, самопочуття було кращим",
    neg: "коли на алкоголь витрачено більше, самопочуття було гіршим",
  },
  {
    a: "alcohol_spending",
    b: "kcal",
    pos: "коли на алкоголь витрачено більше, калорій записано більше",
    neg: "коли на алкоголь витрачено більше, калорій записано менше",
  },
  {
    a: "alcohol_spending",
    b: "habit_rate",
    pos: "коли на алкоголь витрачено більше, звичок виконано більше",
    neg: "коли на алкоголь витрачено більше, звичок виконано менше",
  },
  // Тютюн - другий чековий клас після алкоголю (spec silpo § трек F).
  // Мапінг у `receiptSplitSuggestion.ts` ловить і назви («цигарк», «тютюн»,
  // «снюс»), і бренди нагріваних стіків (heets / terea / glo), тож витрата
  // тримається окремо від решти покупок у супермаркеті.
  //
  // Пари ті самі, що в алкоголю, крім калорій: цигарки не їдять, і зв'язок
  // «курив - більше з'їв» був би вигаданою гіпотезою заради симетрії.
  // Замість неї - обсяг тренувань: у курця це найпряміший фізичний слід.
  {
    a: "smoking_spending",
    b: "wellbeing",
    pos: "коли на тютюн витрачено більше, самопочуття було кращим",
    neg: "коли на тютюн витрачено більше, самопочуття було гіршим",
  },
  {
    a: "smoking_spending",
    b: "habit_rate",
    pos: "коли на тютюн витрачено більше, звичок виконано більше",
    neg: "коли на тютюн витрачено більше, звичок виконано менше",
  },
  {
    a: "smoking_spending",
    b: "workout_volume",
    pos: "коли на тютюн витрачено більше, обсяг тренувань був більшим",
    neg: "коли на тютюн витрачено більше, обсяг тренувань був меншим",
  },
  {
    a: "wellbeing",
    b: "spending",
    pos: "коли самопочуття було кращим, витрачено більше",
    neg: "коли самопочуття було кращим, витрачено менше",
  },
  {
    a: "workout_volume",
    b: "water",
    pos: "коли обсяг тренувань був більшим, води записано більше",
    neg: "коли обсяг тренувань був більшим, води записано менше",
  },
  /*
   * Було `workouts × habit_rate` — замінено на обʼєм 2026-08-05.
   *
   * `workouts` існує лише в дні з тренуванням, і там воно майже завжди
   * дорівнює 1: розкиду в змінній практично немає, тож кореляція на ній —
   * шум, який при `MIN_N = 5` регулярно перетинав би поріг. Обʼєм тренування
   * у тих самих днях має справжній розкид.
   */
  {
    a: "workout_volume",
    b: "habit_rate",
    pos: "коли обсяг тренувань був більшим, звичок виконано більше",
    neg: "коли обсяг тренувань був більшим, звичок виконано менше",
  },

  // ─── Додано 2026-08-05: покриття всіх шести комбінацій модулів ──────────
  // До цього Фінік × Їжа не мала жодної пари — код бачив звʼязок, але не
  // мав речення, щоб його сказати.
  {
    a: "spending",
    b: "kcal",
    pos: "коли витрачено більше, калорій записано більше",
    neg: "коли витрачено більше, калорій записано менше",
  },
  {
    a: "spending",
    b: "habit_rate",
    by: "b",
    pos: "коли звичок виконано більше, витрачено більше",
    neg: "коли звичок виконано більше, витрачено менше",
  },
  {
    a: "workout_volume",
    b: "kcal",
    pos: "коли обсяг тренувань був більшим, калорій записано більше",
    neg: "коли обсяг тренувань був більшим, калорій записано менше",
  },
  {
    a: "kcal",
    b: "wellbeing",
    pos: "коли калорій записано більше, самопочуття було кращим",
    neg: "коли калорій записано більше, самопочуття було гіршим",
  },
  {
    a: "water",
    b: "wellbeing",
    pos: "коли води записано більше, самопочуття було кращим",
    neg: "коли води записано більше, самопочуття було гіршим",
  },
  {
    a: "weight",
    b: "habit_rate",
    by: "b",
    pos: "коли звичок виконано більше, вага була вищою",
    neg: "коли звичок виконано більше, вага була нижчою",
  },
];

/**
 * Метрики курованих пар без фраз — щоб стан мовчання міг показати прогрес по
 * тих самих парах, які колись заговорять, а не по довільній комбінації
 * метрик.
 */
export const CURATED_PAIRS: ReadonlyArray<{
  a: DailyMetric;
  b: DailyMetric;
}> = PAIRS.map((p) => ({ a: p.a, b: p.b }));

/** Метрика, за якою діляться дні пари; `a`, якщо пара не курована. */
export function splitMetric(a: DailyMetric, b: DailyMetric): DailyMetric {
  return PAIRS.find((p) => p.a === a && p.b === b)?.by === "b" ? b : a;
}

/**
 * Обидві фрази кожної курованої пари. Тримає приклад звʼязку на екрані
 * вітання (`coreMessages.hub.welcomeLinkExample`) на справжній парі:
 * сам екран цього модуля не імпортує, щоб не тягнути ряди метрик.
 */
export const CURATED_PAIR_PHRASES: readonly string[] = PAIRS.flatMap((p) => [
  p.pos,
  p.neg,
]);

const METRICS: DailyMetric[] = [
  "spending",
  "kcal",
  "protein",
  "workout_volume",
  "weight",
  "habit_rate",
  "wellbeing",
  "water",
  "workouts",
  "alcohol_spending",
  "smoking_spending",
];

/**
 * Помітна пара в структурованому вигляді — та сама знахідка, що й рядок
 * `correlationsFromSeries`, але до форматування в текст.
 *
 * AI-CONTEXT: винесено 2026-08-05, коли `CrossModuleLinkCard` (P2 анти-слоп)
 * отримав власну секцію на `/insights`. Картці потрібні `n` і `r` окремими
 * числами (з них рахується ступінь впевненості) плюс метрики полюсів (з них
 * будуються дві осі) — тобто рівно те, що стара функція склеювала в рядок і
 * викидала. Щоб поріг мовчання лишався ОДИН на продукт, обидва споживачі
 * читають цей самий список, а не два паралельні обчислення.
 */
export interface NotablePair {
  a: DailyMetric;
  b: DailyMetric;
  /** Людська фраза, уже обрана за знаком `r` (`pos` або `neg`). */
  phrase: string;
  /** Спільні дні з обома метриками (pairwise-complete). */
  n: number;
  /** Рангова кореляція без спільного тренду (`trendFreeSpearman`). */
  r: number;
  /**
   * Найслабша з перевірок пари: з неї, а не з `n` і `r`, береться
   * ступінь певності. Для пар без калорій і білка збігається з ними.
   */
  weakest: { n: number; r: number };
}

export interface ComparedPairs {
  notable: NotablePair[];
  /**
   * Помітні за всіма записами, але не без днів, де записано мало калорій.
   * Напряму про них не стверджуємо, картку не будуємо.
   */
  unsteady: { a: DailyMetric; b: DailyMetric }[];
}

/**
 * Чиста частина: з уже побудованих рядів дістає ВСІ помітні пари,
 * відсортовані за |r|, і окремо ті, що не витримали перевірок. Виокремлено
 * для юніт-тестів (не залежить від storage/годинника). Обрізання під
 * конкретну поверхню — на боці викликача.
 */
export function comparePairs(series: DailySeries): ComparedPairs {
  const byPair = new Map(
    computePairwiseCorrelations(series).map((c) => [`${c.a}|${c.b}`, c]),
  );

  const notable: NotablePair[] = [];
  const unsteady: ComparedPairs["unsteady"] = [];
  for (const p of PAIRS) {
    const c = byPair.get(`${p.a}|${p.b}`) ?? byPair.get(`${p.b}|${p.a}`);
    if (!c || !isNotable(c)) continue;
    if (!pairHolds(c)) {
      unsteady.push({ a: p.a, b: p.b });
      continue;
    }
    const all = [c, ...c.checks];
    notable.push({
      a: p.a,
      b: p.b,
      phrase: c.r > 0 ? p.pos : p.neg,
      n: c.n,
      r: c.r,
      weakest: {
        n: Math.min(...all.map((x) => x.n)),
        r: Math.sign(c.r) * Math.min(...all.map((x) => Math.abs(x.r))),
      },
    });
  }

  notable.sort((x, y) => Math.abs(y.r) - Math.abs(x.r));
  return { notable, unsteady };
}

export function notablePairsFromSeries(series: DailySeries): NotablePair[] {
  return comparePairs(series).notable;
}

/** Чи це теперішня фраза пари: збережена раніше могла мати старе формулювання. */
export function isCurrentPhrase(a: string, b: string, phrase: string): boolean {
  return PAIRS.some(
    (p) => p.a === a && p.b === b && (p.pos === phrase || p.neg === phrase),
  );
}

/**
 * Чиста частина: з уже побудованих рядів дістає до 3 one-liner-ів про помітні
 * пари, відсортовані за |r|. Виокремлено для юніт-тестів (не залежить від
 * storage/годинника).
 */
export function correlationsFromSeries(series: DailySeries): string[] {
  return correlationsFromPairs(notablePairsFromSeries(series));
}

/**
 * Той самий формат, але з уже порахованих пар - щоб викликач, якому пари
 * потрібні й для іншого (запис тижневої перевірки), не будував 60-денні
 * ряди вдруге.
 */
export function correlationsFromPairs(pairs: NotablePair[]): string[] {
  return pairs
    .slice(0, MAX_LINES)
    .map((p) => `${p.phrase} (r=${p.r.toFixed(2)}, ${p.n} дн)`);
}

/**
 * Зсув ключа дня `YYYY-MM-DD` на N календарних днів.
 *
 * AI-CONTEXT: раніше початок вікна рахувався як `getKyivDayKey(now - 59 *
 * DAY_MS)`, тобто відніманням МІЛІСЕКУНД від моменту часу. Це не те саме, що
 * відняти 59 календарних днів: Київ переходить на літній час, і на переході
 * доба триває 23 або 25 годин. Вікно, яке перетинає перехід, давало 61 ключ
 * замість 60 — наприклад, для моменту одразу після півночі 1 квітня початок
 * випадав на 31 січня замість 1 лютого.
 *
 * Ключ дня — це вже календарна дата без зони, тож арифметика робиться на
 * ній самій через UTC-полудень: UTC не має переходів, і зсув на добу завжди
 * рівно одна доба.
 */
export function shiftDayKey(dayKey: string, deltaDays: number): string {
  // UTC-полудень навмисно: це не читання «зараз», а чиста календарна
  // арифметика над готовим ключем дня.
  const d = new Date(`${dayKey}T12:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

/**
 * Ряди за вікно аналізу — спільна основа для дайджест-рядків і для секції
 * звʼязків на `/insights`. Обидві поверхні мусять дивитись на ОДНЕ вікно,
 * інакше та сама пара показала б різні `n` у різних місцях.
 *
 * Метрики вимкнених модулів у ряди не входять: людина прибрала модуль, тож
 * картки про нього немає ні тут, ні в дайджесті.
 */
export function buildCrossModuleSeries(now: number = Date.now()): DailySeries {
  // Кінець вікна — сьогодні за годинником пристрою: вісь рядів спільна для
  // грошей і решти, межу доби кожної метрики ріже її читач (`dailySeries.ts`,
  // рішення власника 2026-10-01, f6).
  const to = deviceDayKey(now);
  const active = getActiveModules(webKVStore);
  return buildDailySeries(
    METRICS.filter((m) => isActiveModule(active, metricModule(m))),
    { from: shiftDayKey(to, -(WINDOW_DAYS - 1)), to, today: to },
  );
}

/**
 * Повертає до 3 one-liner-ів про помітні крос-модульні звʼязки за останні 60
 * днів, відсортовані за |r|. Порожній масив, якщо нічого не набралося.
 */
export function buildDigestCorrelations(now: number = Date.now()): string[] {
  return correlationsFromSeries(buildCrossModuleSeries(now));
}
