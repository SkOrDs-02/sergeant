/**
 * Гнучкий стрік — pure.
 *
 * AI-CONTEXT: канон [`routine.md §4`] дослівно обіцяє «гнучкий всюди —
 * додати заморозки», а `streakForHabit` реалізує ПРОТИЛЕЖНЕ: `break` на
 * першому дні без відмітки. Аудит називає цей розрив головним у модулі
 * (напруга 1, E-3, G1). Тут — обіцяна семантика; старий `streakForHabit`
 * лишається недоторканим, доки всі споживачі не перемкнені.
 *
 * Три механізми мʼякості, і вони НЕ взаємозамінні:
 *
 * 1. **Планована пауза** (`Habit.pauseIntervals`) — дні випадають із
 *    розкладу взагалі: не ламають стрік і не подовжують його. Це те, що
 *    founder називає «дні не рахуються».
 * 2. **Пропуск із причиною** (`state.skips`) — день був запланований,
 *    людина не змогла й сказала чому. Нейтральний: стрік переживає,
 *    але не росте. «Не зміг» ≠ провал (канон §5).
 * 3. **Grace-бюджет** — мовчазний пропуск, який стрік усе одно переживає.
 *    Це єдиний із трьох, що прощає БЕЗ участі користувача, тому він
 *    єдиний обмежений квотою.
 *
 * **Числа квоти ратифіковані власником 2026-11-18** (OD-29, Р-4 (а), канон
 * `routine.md` § Журнал рішень): 1 заморозка на старті серії, ще 1 за кожні
 * 7 виконаних днів, стеля 4, два мовчазні пропуски поспіль не прощаються.
 * До цього 7 / 4 / 1 були інженерним дефолтом, а стартової одиниці не було.
 * Зміна будь-якої з констант рухає видиме число, тож іде разом із бампом
 * `METRICS_VERSION`.
 */

import { dateKeyMinusDays } from "./dateKeys.js";
import {
  dateKeyInPauseInterval,
  habitCountsTowardMetrics,
  habitScheduledOnDate,
} from "./schedule.js";
import { flexibleMaxStreakDays } from "./flexStreakAllTime.js";
import { maxStreakAllTime, streakForHabit } from "./streaks.js";
import type { Habit, HabitSkip } from "./types.js";
import { isFlexibleHabit, weekDoneCountExcludingDate } from "./weeklyTarget.js";

/**
 * Скільки заморозок серія має ще до першого виконаного дня.
 *
 * Бюджет похідний від історії, а не збережений: окремого лічильника в стані
 * немає, тож «одна на старті» означає одну на старті КОЖНОЇ серії, включно з
 * першою серією нової звички і новою серією після обриву. Одна, а не більше:
 * правило двох пропусків поспіль діє раніше за бюджет, тож стартова одиниця
 * прощає рівно один збій дня, а тримати «серію» без відміток не дає.
 */
export const GRACE_START_BUDGET = 1;

/**
 * Скільки виконаних днів «оплачують» ще одну заморозку понад стартову.
 *
 * Решта бюджету заробляється самою серією: без цього механізм прощення
 * дозволяв би тримати «стрік» майже нічого не роблячи.
 */
export const GRACE_EARN_EVERY_DAYS = 7;

/**
 * Стеля бюджету незалежно від довжини стріку.
 *
 * Без стелі річний стрік накопичив би ~52 заморозки й перестав би щось
 * означати: людина могла б не робити нічого місяць і зберегти цифру.
 */
export const MAX_GRACE_BUDGET = 4;

/**
 * Скільки мовчазних пропусків підряд бюджет ще прощає.
 *
 * Один — це збій дня. Два підряд — це зупинка, і саме так її треба
 * назвати. Правило діє ДО бюджету: навіть із чотирма невитраченими
 * заморозками два порожні дні поспіль ламають стрік.
 */
export const MAX_CONSECUTIVE_GRACE = 1;

/** Стан одного дня всередині вікна стріку. */
export type StreakDayKind =
  /** запланований і відмічений */
  | "done"
  /** запланований, є позначка «не зміг з причиною» */
  | "skip"
  /** день заявленої паузи */
  | "pause"
  /** не запланований розкладом (вихідний звички) */
  | "off"
  /** запланований, порожній, у минулому */
  | "miss"
  /** сьогодні: заплановано, ще не відмічено — день не закінчився */
  | "pending";

export interface FlexibleStreakOptions {
  /** Пропуски цієї звички: `dateKey → HabitSkip`. */
  skipsForHabit?: Record<string, HabitSkip> | undefined;
  /** Перевизначення квоти — лише для тестів і what-if. */
  graceStartBudget?: number | undefined;
  graceEarnEveryDays?: number | undefined;
  maxGraceBudget?: number | undefined;
}

/** Один день вікна серії — дата + тип, готовий для рендеру «полотна». */
export interface FlexibleStreakDayCell {
  /** `YYYY-MM-DD`. */
  key: string;
  kind: StreakDayKind;
}

export interface FlexibleStreakBreakdown {
  /**
   * Число, яке показуємо користувачу: **виконані** дні у поточній серії.
   * Дні паузи, пропуски з причиною й прощені бюджетом дні у нього НЕ
   * входять — вони серію зберігають, але не подовжують.
   */
  days: number;
  /** Скільки заморозок серія вже витратила. */
  graceUsed: number;
  /** Скільки лишилось при поточній довжині. */
  graceRemaining: number;
  /** Увесь бюджет поточної серії (стартові + зароблені), у межах стелі. */
  graceBudget: number;
  /** Частина бюджету, що дана на старті серії. */
  graceFromStart: number;
  /** Частина бюджету, зароблена виконаними днями серії. */
  graceFromDays: number;
  /** Стеля бюджету. */
  graceMax: number;
  /**
   * Скільки ще виконаних днів до наступної заморозки; `null` — бюджет уже
   * на стелі або серії для звички не існує (`once`).
   */
  daysToNextGrace: number | null;
  /** Днів заявленої паузи всередині вікна серії. */
  pauseDays: number;
  /** Днів «не зміг з причиною» всередині вікна серії. */
  skipDays: number;
  /**
   * Сьогодні заплановано й ще не відмічено. Стрік від цього НЕ падає:
   * день не закінчився. Старий `streakForHabit` тут віддавав 0 — тобто
   * до першої відмітки щоранку показував «серія обірвалась».
   */
  todayPending: boolean;
  /** День, на якому серія обірвалась (`null` — дійшли до початку історії). */
  brokenOn: string | null;
  /**
   * Дні поточної серії, у хронологічному порядку (найдавніший → сьогодні) —
   * саме той матеріал, з якого рахуються `days`/`graceUsed`/`pauseDays`/
   * `skipDays` вище. Призначення — UI-полотно з типами дня (кожен
   * `StreakDayKind` — окремий візуальний стан, не лише число). `"miss"`
   * усередині цього вікна за визначенням прощений бюджетом: день, який
   * бюджет не потягнув, стає межею вікна (`brokenOn`) і в нього не
   * потрапляє.
   */
  window: FlexibleStreakDayCell[];
}

/**
 * Розібрана поточна серія звички — з провенансом кожного мʼякого дня.
 *
 * Прохід іде від `todayKey` назад і зупиняється на першому дні, який не
 * переживає навіть максимальний бюджет (два мовчазні пропуски поспіль),
 * або на початку історії звички.
 *
 * Бюджет застосовується ПІСЛЯ проходу, бо він залежить від довжини
 * серії, а довжина — від бюджету. Розвʼязується ітерацією до нерухомої
 * точки: не по кишені найдавніший прощений пропуск ⇒ серія ріжеться на
 * ньому ⇒ вона коротшає ⇒ бюджет меншає ⇒ повторюємо. Кожен крок лише
 * скорочує вікно, тож цикл скінченний.
 */
export function flexibleStreakBreakdown(
  habit: Habit,
  completionsForHabit: string[] | undefined,
  todayKey: string,
  opts: FlexibleStreakOptions = {},
): FlexibleStreakBreakdown {
  const done = new Set(completionsForHabit || []);
  const skips = opts.skipsForHabit || {};
  const earnEvery = opts.graceEarnEveryDays ?? GRACE_EARN_EVERY_DAYS;
  const maxGrace = opts.maxGraceBudget ?? MAX_GRACE_BUDGET;
  const startGrace = Math.min(
    maxGrace,
    Math.max(0, opts.graceStartBudget ?? GRACE_START_BUDGET),
  );
  const budgetFor = (doneDays: number) =>
    graceBudgetForDays(doneDays, startGrace, earnEvery, maxGrace);

  const empty: FlexibleStreakBreakdown = {
    days: 0,
    graceUsed: 0,
    graceRemaining: 0,
    graceBudget: 0,
    graceFromStart: 0,
    graceFromDays: 0,
    graceMax: maxGrace,
    daysToNextGrace: null,
    pauseDays: 0,
    skipDays: 0,
    todayPending: false,
    brokenOn: null,
    window: [],
  };

  // `once` серії не має за визначенням (канон §7 п.2, рішення 2026-08-30):
  // разова подія — не послідовність днів, тож і полотну нема чого показати.
  if (!habitCountsTowardMetrics(habit)) return empty;

  // Нижня межа проходу — найдавніша відома дата звички. Без неї рідкі
  // рекурентності (monthly) крутили б цикл до safety-cap.
  let earliest: string | null = null;
  for (const k of done) if (earliest === null || k < earliest) earliest = k;
  for (const k of Object.keys(skips)) {
    if (earliest === null || k < earliest) earliest = k;
  }
  if (done.size === 0 && Object.keys(skips).length === 0) {
    // Немає жодної відмітки — але сьогоднішній запланований день усе одно
    // «в очікуванні», а не провал.
    return {
      ...empty,
      ...budgetFor(0),
      graceRemaining: budgetFor(0).graceBudget,
      // Той самий предикат, що й у циклі нижче: без `weekDoneCount` гнучка
      // звичка з добраною ціллю висіла б «в очікуванні» в дні, коли робити
      // вже нічого не треба.
      todayPending: habitScheduledOnDate(habit, todayKey, {
        weekDoneCount: isFlexibleHabit(habit)
          ? weekDoneCountExcludingDate(completionsForHabit, todayKey)
          : undefined,
      }),
    };
  }
  const startKey = habit.startDate || earliest || todayKey;
  const minKey = earliest && earliest < startKey ? earliest : startKey;

  const kinds: StreakDayKind[] = [];
  const keys: string[] = [];
  let brokenOn: string | null = null;
  let consecutiveMiss = 0;

  // Той самий safety-cap на биті дати, що й у `streakForHabit`.
  for (let i = 0, dayOffset = 0; i < 20 * 366; i++, dayOffset++) {
    const key = dateKeyMinusDays(todayKey, dayOffset);
    if (key < minKey) break;

    if (dateKeyInPauseInterval(habit.pauseIntervals, key)) {
      kinds.push("pause");
      keys.push(key);
      continue;
    }
    // Гнучка звичка («N разів на тиждень») перестає бути запланованою в
    // день, коли тижневу ціль уже добрано — той самий предикат, що вже
    // діє в стрічці (`calendarEvents.ts`) і в heatmap (`heatmap/grid.ts`).
    // Без `weekDoneCount` `habitScheduledOnDate` для `flexible` завжди
    // істинний, тож кожен день понад ціль ставав «miss»: він зʼїдав
    // grace-бюджет, а другий підряд рвав серію. Людина з ціллю «3 рази»,
    // яка зробила рівно 3, бачила обірваний стрік — покарання за те, що
    // вона виконала план (PR-R4, аудит 2026-09-13).
    //
    // Це НЕ останній call-site того самого класу — просто останній, що
    // рухає число стріку. Без `weekDoneCount` лишаються ще три, кожен зі
    // своїм наслідком і кожен поза цим PR: `chatActions/routineActions.ts`
    // (гнучка звичка з добраною ціллю потрапляє в «пропущені» у відповіді
    // чату), `apps/mobile/.../useCalendarAggregates.ts` (`canBulkMark`
    // пропонує «відмітити все», коли робити вже нічого не треба) і
    // `apps/server/src/lib/reminders/due.ts` (нагадування про добрану
    // ціль). Перші два — презентація, третій — пуш; жоден не входить у
    // METRICS_VERSION, тому й не тягне за собою підняття версії.
    //
    // Окремо: у `streaks.ts` виклики без `weekDoneCount` теж є, і чіпати
    // їх НЕ треба. `streakForHabit` і `bestStreakForHabit` до них просто не
    // доходять для гнучкої звички — обидва раніше роблять
    // `if (isFlexibleHabit(habit)) return weeklyGoalStreakWeeks(...)`, тобто
    // рахують серію в ТИЖНЯХ, а не в днях. А `flexibleCompletionForDays`
    // передає `weekDoneCount: 0` навмисно: йому потрібні всі кандидатні дні,
    // тижневу ціль він застосовує сам нижче.
    const weekDone = isFlexibleHabit(habit)
      ? weekDoneCountExcludingDate(completionsForHabit, key)
      : undefined;
    if (!habitScheduledOnDate(habit, key, { weekDoneCount: weekDone })) {
      kinds.push("off");
      keys.push(key);
      continue;
    }
    if (done.has(key)) {
      kinds.push("done");
      keys.push(key);
      consecutiveMiss = 0;
      continue;
    }
    if (skips[key]) {
      kinds.push("skip");
      keys.push(key);
      consecutiveMiss = 0;
      continue;
    }
    if (dayOffset === 0) {
      // Сьогодні ще не закінчилось — це не пропуск.
      kinds.push("pending");
      keys.push(key);
      continue;
    }
    consecutiveMiss += 1;
    if (consecutiveMiss > MAX_CONSECUTIVE_GRACE) {
      brokenOn = key;
      break;
    }
    kinds.push("miss");
    keys.push(key);
  }

  // Позиції мовчазних пропусків, від найсвіжішого до найдавнішого.
  const missPositions: number[] = [];
  for (let i = 0; i < kinds.length; i++) {
    if (kinds[i] === "miss") missPositions.push(i);
  }

  let cut = kinds.length;
  for (;;) {
    let daysInside = 0;
    for (let i = 0; i < cut; i++) if (kinds[i] === "done") daysInside += 1;
    const affordable = budgetFor(daysInside).graceBudget;
    const inside = missPositions.filter((p) => p < cut);
    if (inside.length <= affordable) break;
    // Найдавніший пропуск, який уже не по кишені, обриває серію на собі.
    const firstUnaffordable = inside[affordable];
    if (firstUnaffordable === undefined) break;
    brokenOn = keys[firstUnaffordable] ?? brokenOn;
    cut = firstUnaffordable;
  }

  // Сьогоднішнє очікування живе поза вікном серії: воно стосується дня,
  // який ще не має результату, а не того, що серія накопичила.
  const todayPending = kinds[0] === "pending";

  // Хвіст без жодної відмітки у вікно серії не входить. Без цього обрізання
  // прохід, що дійшов до початку історії, «витрачав» заморозку на порожнечу
  // ДО першої відмітки — число `days` від цього не мінялось, але `graceUsed`
  // показував витрату, якої користувач не робив.
  let lastDone = -1;
  for (let i = cut - 1; i >= 0; i--) {
    if (kinds[i] === "done") {
      lastDone = i;
      break;
    }
  }
  cut = lastDone + 1;

  let days = 0;
  let graceUsed = 0;
  let pauseDays = 0;
  let skipDays = 0;
  for (let i = 0; i < cut; i++) {
    const k = kinds[i];
    if (k === "done") days += 1;
    else if (k === "miss") graceUsed += 1;
    else if (k === "pause") pauseDays += 1;
    else if (k === "skip") skipDays += 1;
  }

  // Серія обірвалась рівно там, де вікно впирається в мовчазний пропуск.
  // Якщо за вікном — початок історії звички, обриву не було.
  brokenOn = kinds[cut] === "miss" ? (keys[cut] ?? null) : null;

  const budget = budgetFor(days);

  // Той самий [0, cut) зріз, з якого щойно порахували `days`/`graceUsed`/…,
  // але для UI-полотна — хронологічно, найдавніший день ліворуч.
  const window: FlexibleStreakDayCell[] = [];
  for (let i = cut - 1; i >= 0; i--) {
    const k = keys[i];
    const kind = kinds[i];
    if (k !== undefined && kind !== undefined) window.push({ key: k, kind });
  }

  return {
    days,
    graceUsed,
    graceRemaining: Math.max(0, budget.graceBudget - graceUsed),
    ...budget,
    pauseDays,
    skipDays,
    todayPending,
    brokenOn,
    window,
  };
}

/**
 * Бюджет заморозок серії з `doneDays` виконаними днями: стартова одиниця
 * плюс одна за кожні `earnEvery` днів, усе в межах `maxGrace`.
 */
function graceBudgetForDays(
  doneDays: number,
  startGrace: number,
  earnEvery: number,
  maxGrace: number,
): Pick<
  FlexibleStreakBreakdown,
  | "graceBudget"
  | "graceFromStart"
  | "graceFromDays"
  | "graceMax"
  | "daysToNextGrace"
> {
  const earnedRaw = earnEvery > 0 ? Math.floor(doneDays / earnEvery) : 0;
  const graceFromDays = Math.min(Math.max(0, maxGrace - startGrace), earnedRaw);
  const graceBudget = startGrace + graceFromDays;
  const daysToNextGrace =
    graceBudget < maxGrace && earnEvery > 0
      ? earnEvery - (doneDays % earnEvery)
      : null;
  return {
    graceBudget,
    graceFromStart: startGrace,
    graceFromDays,
    graceMax: maxGrace,
    daysToNextGrace,
  };
}

/** Гнучкий аналог `streakForHabit` — лише число серії. */
export function flexibleStreakForHabit(
  habit: Habit,
  completionsForHabit: string[] | undefined,
  todayKey: string,
  opts: FlexibleStreakOptions = {},
): number {
  return flexibleStreakBreakdown(habit, completionsForHabit, todayKey, opts)
    .days;
}

/**
 * Гнучкий аналог `maxActiveStreak` по всіх неархівних звичках.
 *
 * AI-CONTEXT: звички «N разів на тиждень» (`isFlexibleHabit`) у цей ДЕННИЙ
 * агрегат не входять (рішення власника 2026-10-19, аудит 2026-10-01 logic-11,
 * варіант A; спека `routine-flexible-weekly-frequency.md`, PR-3.5: гнучкі
 * звички виключаються з денної моделі). Їхня серія міряється ТИЖНЯМИ
 * (`weeklyGoalStreakWeeks`), а `flexibleStreakBreakdown` для них дає кількість
 * виконаних ДНІВ: «6 днів» за шість понеділків і обнулення в середу, поки
 * тиждень ще триває. Це число живить хаб, героя, тост віхи й картку рекорду,
 * тож змішувати одиниці тут не можна. Наслідок: людина лише з гнучкими
 * звичками має тут 0, а свою тижневу серію бачить у картці звички.
 */
export function flexibleMaxActiveStreak(
  habits: Habit[],
  completions: Record<string, string[]>,
  todayKey: string,
  skips: Record<string, Record<string, HabitSkip>> = {},
): number {
  let m = 0;
  for (const h of habits) {
    if (h.archived) continue;
    if (isFlexibleHabit(h)) continue;
    m = Math.max(
      m,
      flexibleStreakForHabit(h, completions[h.id] || [], todayKey, {
        skipsForHabit: skips[h.id],
      }),
    );
  }
  return m;
}

/**
 * Гнучкий аналог `maxStreakAllTime` — найдовша серія за всю історію
 * звички, з тими самими трьома механізмами мʼякості, а не лише «поточна».
 *
 * Без цього «найкраща серія сьогодні» (`flexibleMaxActiveStreak`) могла
 * показувати БІЛЬШЕ, ніж «за весь час» (`maxStreakAllTime`) — неможливе для
 * користувача сусідство двох чисел на одній картці (unification audit
 * 2026-08-31, finding 1.22): 7 виконаних днів, один прощений пропуск, ще
 * 5 виконаних днів давали поточну серію 12 проти рекорду 7.
 *
 * Семантика — «`flexibleStreakBreakdown` з якорем на кожному виконаному дні»
 * (будь-яка найдовша серія за визначенням закінчується на «done»), але
 * обчислюється одним проходом (`flexibleMaxStreakDays`): раніше 5 років
 * відміток коштували ~2 с на звичку, а `longestStreakAcrossHabits` на 10
 * звичках ~20 с. Дублікати ключів не рахуються двічі.
 */
export function flexibleMaxStreakAllTime(
  habit: Habit,
  completionsForHabit: string[] | undefined,
  opts: FlexibleStreakOptions = {},
): number {
  if (!habitCountsTowardMetrics(habit)) return 0;
  const maxGrace = opts.maxGraceBudget ?? MAX_GRACE_BUDGET;
  const startGrace = Math.min(
    maxGrace,
    Math.max(0, opts.graceStartBudget ?? GRACE_START_BUDGET),
  );
  const earnEvery = opts.graceEarnEveryDays ?? GRACE_EARN_EVERY_DAYS;
  return flexibleMaxStreakDays(
    habit,
    completionsForHabit,
    opts.skipsForHabit || {},
    (doneDays) =>
      graceBudgetForDays(doneDays, startGrace, earnEvery, maxGrace).graceBudget,
  );
}

/**
 * Гнучкий аналог `maxStreakAllTime` по всіх неархівних звичках.
 *
 * Гнучкі звички («N разів на тиждень») виключені з денного агрегату, як і в
 * `flexibleMaxActiveStreak`: інакше «Макс. серія» і «Серія сьогодні» знову
 * мали б різні одиниці (logic-11).
 */
export function flexibleMaxStreakAllTimeAcrossHabits(
  habits: Habit[],
  completions: Record<string, string[]>,
  skips: Record<string, Record<string, HabitSkip>> = {},
): number {
  let m = 0;
  for (const h of habits) {
    if (h.archived) continue;
    if (isFlexibleHabit(h)) continue;
    m = Math.max(
      m,
      flexibleMaxStreakAllTime(h, completions[h.id] || [], {
        skipsForHabit: skips[h.id],
      }),
    );
  }
  return m;
}

/**
 * Найдовша серія однієї звички за ТИМ САМИМ правилом, що й поточна на тій
 * самій картці (FULL-20261126-ROUTINE-1): «Поточна серія 13 · Найдовша 10»
 * з'являлось, бо поточна йшла гнучким правилом (прощені пропуски), а найдовша
 * жорстким `maxStreakAllTime`, яке рве серію на першому порожньому дні.
 *
 * Одиниці як у поточної: денна звичка — дні (`flexibleMaxStreakAllTime`),
 * гнучка «N разів на тиждень» — тижні (`maxStreakAllTime` → тижнева серія,
 * поточна для неї — `streakForHabit`). Поверх цього стоїть підлога «не менше
 * за поточну на `todayKey`»: інваріант «найдовша >= поточна» гарантується
 * побудовою, а не лише тим, що якорі по виконаних днях зазвичай її покривають.
 */
export function longestStreakForHabit(
  habit: Habit,
  completionsForHabit: string[] | undefined,
  todayKey: string,
  opts: FlexibleStreakOptions = {},
): number {
  if (!habitCountsTowardMetrics(habit)) return 0;
  // Майбутні відмітки (>todayKey) не належать історії: інакше «найдовша»
  // могла б бути більшою за те, що людина вже зробила, а поточна лишалась би
  // меншою. Дублікати ключів прибирає `Set`.
  const upToToday = [...collectDoneKeys(completionsForHabit, todayKey)];
  if (isFlexibleHabit(habit)) {
    const weeklyOpts = { skipsForHabit: opts.skipsForHabit };
    return Math.max(
      maxStreakAllTime(habit, upToToday, weeklyOpts),
      streakForHabit(habit, upToToday, todayKey, weeklyOpts),
    );
  }
  return Math.max(
    flexibleMaxStreakAllTime(habit, upToToday, opts),
    flexibleStreakBreakdown(habit, upToToday, todayKey, opts).days,
  );
}

function collectDoneKeys(
  completions: readonly string[] | undefined,
  todayKey: string,
): Set<string> {
  const out = new Set<string>();
  for (const key of completions ?? []) {
    if (typeof key === "string" && /^\d{4}-\d{2}-\d{2}$/.test(key)) {
      if (key <= todayKey) out.add(key);
    }
  }
  return out;
}

/**
 * `longestStreakForHabit` по всіх неархівних звичках, у парі з
 * `flexibleMaxActiveStreak` (той самий денний агрегат: гнучкі «N на тиждень»
 * виключені, одиниці не змішуються). За побудовою не менше за нього.
 */
export function longestStreakAcrossHabits(
  habits: Habit[],
  completions: Record<string, string[]>,
  todayKey: string,
  skips: Record<string, Record<string, HabitSkip>> = {},
): number {
  let m = 0;
  for (const h of habits) {
    if (h.archived) continue;
    if (isFlexibleHabit(h)) continue;
    m = Math.max(
      m,
      longestStreakForHabit(h, completions[h.id] || [], todayKey, {
        skipsForHabit: skips[h.id],
      }),
    );
  }
  return m;
}
