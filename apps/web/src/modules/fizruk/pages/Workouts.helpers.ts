/**
 * Last validated: 2026-06-05
 * Status: Active
 */
import type {
  ExerciseHistoryEntry,
  InjuryMark,
  Workout,
} from "@sergeant/fizruk-domain";
import {
  isSetCompleted,
  PRIMARY_GROUP_ORDER,
  collectStrengthSessionPoints,
  latestClearedInjuryAtForExercise,
} from "@sergeant/fizruk-domain";
import type {
  ExerciseLocation,
  RawExerciseDef,
} from "@sergeant/fizruk-domain/data";
import { matchesExerciseLocation } from "@sergeant/fizruk-domain/data";
import { deviceDayKey, pluralUa } from "@sergeant/shared";
import type { LastExerciseItem } from "./Workouts.types";
import { MAX_PLAUSIBLE_SESSION_MS } from "../lib/sessionDuration";

/**
 * Render order for primary muscle groups in the catalog browser.
 * Anything not in the list falls to the end alphabetically, see
 * `buildGroupedExercises` below.
 */
export const MUSCLE_GROUP_ORDER: readonly string[] = PRIMARY_GROUP_ORDER;

export interface GroupedExercises {
  id: string;
  label: string;
  items: RawExerciseDef[];
  total: number;
}

/**
 * Group an exercise list by `primaryGroup`, preserving the canonical
 * `MUSCLE_GROUP_ORDER`. Each bucket is capped at 80 items in the
 * rendered slice (the `total` count keeps the original size visible).
 */
export function buildGroupedExercises(
  list: readonly RawExerciseDef[],
  equipmentFilter: readonly string[],
  primaryGroupsUk: Record<string, string>,
  locationFilter: ExerciseLocation | "" = "",
): GroupedExercises[] {
  const eqSet = equipmentFilter.length > 0 ? new Set(equipmentFilter) : null;
  const pool = list.filter(
    (ex) =>
      (!eqSet || (ex.equipment ?? []).some((e) => eqSet.has(e))) &&
      matchesExerciseLocation(ex, locationFilter),
  );
  const m = new Map<string, RawExerciseDef[]>();
  for (const ex of pool) {
    const gid = ex.primaryGroup || "full_body";
    const bucket = m.get(gid);
    if (bucket) bucket.push(ex);
    else m.set(gid, [ex]);
  }
  const entries = Array.from(m.entries()).sort((a, b) => {
    const ai = MUSCLE_GROUP_ORDER.indexOf(a[0]);
    const bi = MUSCLE_GROUP_ORDER.indexOf(b[0]);
    return (
      (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi) ||
      a[0].localeCompare(b[0])
    );
  });
  return entries.map(([gid, items]) => ({
    id: gid,
    label: primaryGroupsUk[gid] || gid,
    items: items.slice(0, 80),
    total: items.length,
  }));
}

/**
 * Walk all completed (non-active) workouts and pick the most recent
 * occurrence of every exercise. The resulting map is keyed by
 * `exerciseId` and lets the catalog show "last weight × reps" hints.
 */
export function collectLastByExerciseId(
  workouts: readonly Workout[],
  activeWorkoutId: string | null,
  injuryMarks: readonly InjuryMark[],
): Record<string, LastExerciseItem> {
  const out: Record<string, LastExerciseItem> = {};
  const programDay = workouts.find((w) => w.id === activeWorkoutId)?.programRef;
  const matches: Record<string, LastExerciseItem> = {};
  const historyByEx: Record<string, ExerciseHistoryEntry[]> = {};
  for (const w of workouts || []) {
    if (w.id === activeWorkoutId) continue;
    for (const it of w.items || []) {
      const exId = it.exerciseId;
      if (!exId) continue;
      (historyByEx[exId] ??= []).push({ workout: w, item: it });
      const source = {
        ...it,
        _startedAt: w.startedAt,
        _programRef: w.programRef,
      };
      // Слот позначає день у фіксованому розкладі програми. Заміна вправи його не змінює.
      if (
        programDay &&
        w.endedAt &&
        w.programRef?.programId === programDay.programId &&
        w.programRef.slot === programDay.slot &&
        it.sets?.some((set) => isSetCompleted(set, it)) &&
        w.startedAt > (matches[exId]?._startedAt ?? "")
      )
        matches[exId] = source;
      const existing = out[exId];
      if (
        !existing ||
        (w.startedAt || "").localeCompare(existing._startedAt || "") > 0
      ) {
        out[exId] = { ...source };
      }
    }
  }
  // Сесії для режиму повернення в підказці наступного підходу (`logic-04`):
  // та сама збірка, що й на сторінці вправи (`collectStrengthSessionPoints`).
  // Зняття позначки травми — другий привід мʼякого режиму (E-5, ADR-0083),
  // як на сторінці вправи. Перевірка за мʼязами запису і за зоною з реєстру
  // (через `exerciseId`).
  for (const [exId, entry] of Object.entries(out)) {
    if (matches[exId]) entry._sameDay = matches[exId];
    entry._sessions = collectStrengthSessionPoints(historyByEx[exId] ?? []);
    entry._injuryClearedAt = latestClearedInjuryAtForExercise(
      entry,
      injuryMarks,
    );
  }
  return out;
}

/**
 * Format active-workout duration as `mm:ss`. Returns `null` when the
 * timestamps are missing/invalid (so the caller can render a blank
 * instead of `NaN:NaN`). `endedAt` is optional — when missing, `now`
 * (a live tick from `Date.now()`) is used so the UI keeps updating.
 */
export function formatActiveDuration(
  startedAt: string | null | undefined,
  endedAt: string | null | undefined,
  now: number,
): string | null {
  if (!startedAt) return null;
  const start = Date.parse(startedAt);
  const end = endedAt ? Date.parse(endedAt) : now;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start)
    return null;
  const sec = Math.floor((end - start) / 1000);
  const totalMin = Math.floor(sec / 60);
  const ss = String(sec % 60).padStart(2, "0");
  if (totalMin >= 60) {
    const hh = Math.floor(totalMin / 60);
    const mm = String(totalMin % 60).padStart(2, "0");
    return `${hh}:${mm}:${ss}`;
  }
  const mm = String(totalMin).padStart(2, "0");
  return `${mm}:${ss}`;
}

/**
 * Default retro-workout date — today's calendar date in `YYYY-MM-DD` за
 * годинником ПРИСТРОЮ (ADR-0078, рішення власника 2026-09-29). Name kept
 * for call-site stability.
 */
export function todayLocalDateString(): string {
  // AI-DANGER: day boundary is the DEVICE clock — the same one that
  // `defaultPastWorkoutFields` uses for time-of-day and the "in the future"
  // check, and that `dashboardKpis` uses for the daily streak. До 2026-09-29
  // тут стояв Europe/Kyiv; повернення до `getKyivDayKey()` знову дасть
  // форму, що пропонує «завтра» користувачу поза Києвом. НЕ
  // `toISOString().slice(0,10)` — це UTC, а не пристрій.
  return deviceDayKey();
}

/** Дефолтні поля форми «Внести проведене заняття». */
export interface PastWorkoutDefaults {
  /** `YYYY-MM-DD`. */
  date: string;
  /** `HH:MM`. */
  start: string;
  /** `HH:MM`. */
  end: string;
}

/** Найчастіший час тренування — вечір; його ж людина найрідше правитиме. */
const EVENING_START = "18:00";
const EVENING_END = "19:00";
const EVENING_END_MIN = 19 * 60;
/** Мінімальне вікно, щоб «година тому» ще вміщалась у сьогоднішню добу. */
const MIN_TODAY_WINDOW_MIN = 65;

function hhmm(totalMinutes: number): string {
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/**
 * Дата й час, з якими форма ретро-запису відкривається.
 *
 * AI-DANGER: дефолт мусить бути ВАЛІДНИМ вводом. До 2026-09-03 форма
 * підставляла «сьогодні, 18:00 → 19:00» незалежно від годинника, тож усім,
 * хто відкривав її до сьомої вечора, кнопка «Записати» була вимкнена одразу
 * при відкритті — `times.inFuture` спрацьовував на власних дефолтах форми
 * (browser-QA 2026-09-02). Людина бачила заповнену форму й мертву кнопку і
 * не мала підказки, що правити треба ЧАС, а не заняття.
 *
 * Три гілки, усі дають мить у минулому:
 *
 *   - **вечір уже настав** (≥ 19:00) → лишається 18:00 → 19:00, тобто той
 *     самий дефолт, що й був, із тією ж мотивацією;
 *   - **день у розпалі** → година, що щойно скінчилась: кінець — «зараз» із
 *     округленням униз до пʼяти хвилин, початок на годину раніше;
 *   - **глибока ніч** (до 01:05, коли годинної діри в сьогодні ще немає) →
 *     учорашній вечір.
 *
 * AI-DANGER: дата й час беруться з ОДНОГО годинника — пристроєвого. Змішати
 * їх не можна: `buildPastWorkoutTimes` парсить пару як настінний час
 * пристрою, тож київський день-ключ поруч із пристроєвою годиною дає
 * майбутнє для будь-якого хоста західніше Києва. Приклад із ревʼю: 18:30 у
 * Нью-Йорку 3 вересня — у Києві вже 4-те, і форма відкривалась би з
 * «4 вересня, 17:30 → 18:30», тобто майже на добу вперед, знову з мертвою
 * кнопкою. Це рівно той дефект, який ця функція й лікує.
 *
 * Пристроєвий календар тут доречний і поза цією парою: доба тренування
 * належить пристрою (ADR-0078), а Київ у Фізруку лишається тільки для
 * звітів.
 */
export function defaultPastWorkoutTimes(
  // eslint-disable-next-line no-restricted-syntax -- потрібен настінний годинник пристрою, тим самим читанням, що і в `buildPastWorkoutTimes`; параметр існує, щоб тест міг запнути годинник.
  now: Date = new Date(),
): PastWorkoutDefaults {
  const today = deviceDayKey(now);
  /* eslint-disable-next-line sergeant-design/prefer-kyiv-time -- беремо годину-хвилину з годинника ПРИСТРОЮ: саме з ним потім звіряється `inFuture`. */
  const nowMin = now.getHours() * 60 + now.getMinutes();

  if (nowMin >= EVENING_END_MIN) {
    return { date: today, start: EVENING_START, end: EVENING_END };
  }

  if (nowMin >= MIN_TODAY_WINDOW_MIN) {
    const endMin = Math.floor(nowMin / 5) * 5;
    return { date: today, start: hhmm(endMin - 60), end: hhmm(endMin) };
  }

  const yesterday = new Date(now.getTime());
  /* eslint-disable-next-line sergeant-design/prefer-kyiv-time -- відлік доби назад від миті, яку показує годинник людини; київська межа тут дала б інший день для не-київського хоста. */
  yesterday.setDate(yesterday.getDate() - 1);
  return {
    date: deviceDayKey(yesterday),
    start: EVENING_START,
    end: EVENING_END,
  };
}

/** Результат розбору форми «Внести проведене заняття». */
export interface PastWorkoutTimes {
  /** ISO-мітка початку. */
  startedAt: string;
  /** ISO-мітка завершення — завжди пізніша за `startedAt`. */
  endedAt: string;
  /**
   * `true`, коли кінець переповз на наступну добу (сесія через північ).
   * Форма показує це підписом: додавати добу мовчки не можна — людина
   * має бачити, що «23:40 → 00:20» вона щойно записала як 40 хвилин, а
   * не як мінус 23 години.
   */
  crossesMidnight: boolean;
  /**
   * `true`, коли перенос через північ дав неправдоподібно довгу сесію.
   *
   * «18:00 → 16:00» формально означає добу мінус дві години, тобто 22-годинне
   * тренування — насправді це майже завжди описка в одному з полів. Мовчки
   * приймати такий перенос двічі погано: у журнал лягає сесія на 22 години, а
   * на СЬОГОДНІШНІЙ даті кінець ще й переїжджає в завтра, тож людина отримує
   * «завершення ще не настало» — повідомлення про наслідок, а не про причину.
   */
  implausiblyLong: boolean;
  /**
   * `true`, коли кінець ще не настав. Завершене тренування в майбутньому —
   * не «проведене»: воно потрапило б у стрік і статистику за день, якого ще
   * не було. `max` на полі дати цього НЕ ловить: він обмежує лише добу, тож
   * «сьогодні 23:00», введене о десятій ранку, проходить. Найтихіший випадок —
   * сесія через північ на сьогоднішній даті: перенос на завтра робить кінець
   * майбутнім завжди.
   */
  inFuture: boolean;
}

/**
 * Стеля тривалості для сесії, ЯКУ довелось перенести через північ. Свідомо
 * щедра: нічний похід чи довгий заїзд у 8-10 годин мають проходити. Усе, що
 * довше, — не тренування через північ, а описка в одному з полів, і форма
 * має сказати саме це.
 */
const MAX_ROLLOVER_SESSION_MS = MAX_PLAUSIBLE_SESSION_MS;

/** `YYYY-MM-DD` + `HH:MM` → локальний `datetime-local`-рядок. */
function joinLocal(dateKey: string, time: string): string {
  return `${dateKey}T${time}`;
}

/**
 * Збирає пару ISO-міток із того, що людина ввела у формі.
 *
 * Час читається як **настінний годинник пристрою** — так само, як у
 * `WorkoutTimeEditor` (`datetime-local` → `datetimeLocalValueToIso`).
 * Це навмисно: обидва контроли правлять ту саму сутність, і якби ретро-форма
 * рахувала київський час, а редактор — пристроєвий, та сама сесія показувала б
 * різні години залежно від того, звідки її відкрили. Київ лишається лише для
 * ДЕФОЛТНОЇ дати (`todayLocalDateString`), бо це межа доби, а не мить.
 *
 * `null` — коли ввід неповний або нерозбірний; форма тоді просто не пускає далі.
 */
export function buildPastWorkoutTimes(
  dateKey: string,
  startTime: string,
  endTime: string,
  // eslint-disable-next-line no-restricted-syntax -- порівнюємо мить із миттю (кінець проти «зараз»), а не межі доби; київський календар тут ні до чого. Параметр існує, щоб тест міг запнути годинник.
  now: Date = new Date(),
): PastWorkoutTimes | null {
  if (!dateKey || !startTime || !endTime) return null;

  const startMs = Date.parse(joinLocal(dateKey, startTime));
  let endMs = Date.parse(joinLocal(dateKey, endTime));
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) return null;

  const crossesMidnight = endMs <= startMs;
  if (crossesMidnight) {
    const next = new Date(startMs);
    /* eslint-disable-next-line sergeant-design/prefer-kyiv-time -- ADR-0078:
       додається доба до МОМЕНТУ, який людина щойно ввела своїм годинником,
       а не до межі київської доби. Поля-конструктори `Date` самі коректно
       перекочують через DST; київський календар тут дав би зсув для
       не-київського хоста рівно там, де його не має бути. */
    next.setDate(next.getDate() + 1);
    const [hh, mm] = endTime.split(":").map(Number);
    next.setHours(hh ?? 0, mm ?? 0, 0, 0);
    endMs = next.getTime();
  }

  return {
    startedAt: new Date(startMs).toISOString(),
    endedAt: new Date(endMs).toISOString(),
    crossesMidnight,
    implausiblyLong:
      crossesMidnight && endMs - startMs > MAX_ROLLOVER_SESSION_MS,
    inFuture: endMs > now.getTime(),
  };
}

/**
 * Той самий результат, але з тривалості замість поля «Завершення» —
 * короткий запис заняття питає «скільки хвилин», а не «о котрій закінчив».
 *
 * `crossesMidnight` тут інформаційний: кінець рахується додаванням
 * мілісекунд до введеної миті, тож переносу через північ як окремої
 * гілки не існує — доба перекочується сама.
 */
export function buildActivityWorkoutTimes(
  dateKey: string,
  startTime: string,
  durationMin: number,
  // eslint-disable-next-line no-restricted-syntax -- порівнюємо мить із миттю (кінець проти «зараз»), а не межі доби.
  now: Date = new Date(),
): PastWorkoutTimes | null {
  if (!dateKey || !startTime) return null;
  if (!Number.isFinite(durationMin) || durationMin <= 0) return null;
  const startMs = Date.parse(`${dateKey}T${startTime}`);
  if (Number.isNaN(startMs)) return null;
  const endMs = startMs + durationMin * 60_000;
  const start = new Date(startMs);
  const end = new Date(endMs);
  return {
    startedAt: start.toISOString(),
    endedAt: end.toISOString(),
    /* eslint-disable-next-line sergeant-design/prefer-kyiv-time -- ADR-0078:
       доба тренування належить ПРИСТРОЮ. Підпис «завершення наступного дня»
       має збігатись із тим, що людина бачить на своєму годиннику; київська
       межа дала б їй «наступний день» там, де її власний ще не скінчився. */
    crossesMidnight: start.getDate() !== end.getDate(),
    implausiblyLong: endMs - startMs > MAX_ROLLOVER_SESSION_MS,
    inFuture: endMs > now.getTime(),
  };
}

/**
 * Скільки разів кожна вправа вже лежить в активному тренуванні.
 *
 * Каталог у сесії відкривається аркушем, який навмисно НЕ закривається
 * після додавання (за один захід беруть кілька вправ). Через це успішний
 * тап був єдиною гілкою без зворотного звʼязку: помилки тостяться, а
 * успіх мовчав, і рядок мав лише `hover`/`active` підсвітку, яка на
 * тачі зникає разом із пальцем — власник вирішив, що екран зламано
 * (звіт 2026-09-12). Лічильник, а не булеве «додано», бо `addItem`
 * дублі не блокує: повторний тап мусить бути видимим як «×2».
 */
export function countItemsByExerciseId(
  items: ReadonlyArray<{ exerciseId?: string | undefined }> | null | undefined,
): Record<string, number> {
  const acc: Record<string, number> = {};
  for (const item of items ?? []) {
    const id = item?.exerciseId;
    if (!id) continue;
    acc[id] = (acc[id] ?? 0) + 1;
  }
  return acc;
}

/**
 * Підпис кнопки «Готово» в аркуші каталогу. Поки нічого не додано —
 * просто «Готово»; далі кнопка несе біжучий підсумок, щоб додавання
 * було видимим навіть коли щойно доданий рядок поїхав за екран.
 */
export function formatAddExerciseDoneLabel(
  total: number,
  copy: {
    addExerciseDone: string;
    exercisesOne: string;
    exercisesFew: string;
    exercisesMany: string;
  },
): string {
  if (total <= 0) return copy.addExerciseDone;
  const word = pluralUa(total, {
    one: copy.exercisesOne,
    few: copy.exercisesFew,
    many: copy.exercisesMany,
  });
  return `${copy.addExerciseDone} · ${total} ${word}`;
}
