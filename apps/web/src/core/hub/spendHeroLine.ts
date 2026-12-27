/**
 * Геометрія лінії hero «Витрати сьогодні» (redesign v3): накопичені витрати
 * дня від 06:00 до 23:00 проти пунктиру плану дня. Чиста функція, щоб
 * межі вікна й масштаб перевірялись без DOM.
 *
 * Last validated: 2026-10-09
 * Status: Active
 */

export const LINE_W = 350;
export const LINE_H = 56;
/** 06:00 і 23:00 у хвилинах від початку доби. */
export const DAY_FROM = 6 * 60;
export const DAY_TO = 23 * 60;
const TOP = 6;
const BOTTOM = LINE_H - 2;

export interface SpendLine {
  /** Ступінчаста лінія накопичених витрат до «зараз». */
  path: string;
  /** Точка «зараз» на лінії. */
  now: { x: number; y: number };
  /** Висота пунктиру плану, `null` без плану. */
  planY: number | null;
}

const x = (minute: number) =>
  ((Math.min(DAY_TO, Math.max(DAY_FROM, minute)) - DAY_FROM) /
    (DAY_TO - DAY_FROM)) *
  LINE_W;

/**
 * @param points `[хвилина від початку доби, сума]` у порядку часу.
 * @param nowMinute хвилина «зараз»; витрати до 06:00 лягають у старт лінії.
 */
export function buildSpendLine(
  points: ReadonlyArray<readonly [number, number]>,
  nowMinute: number,
  dayPlan: number | null,
): SpendLine {
  // Пік накопиченої суми, а не підсумок: з поверненнями (від'ємні точки) пік
  // більший за підсумок, і лінія інакше вилітала б за viewBox.
  let running = 0;
  let peak = 0;
  for (const [, a] of points) {
    running += a;
    if (running > peak) peak = running;
  }
  // Масштаб від більшого з плану й піку, щоб перевищення не вилітало за верх.
  const max = Math.max(Math.max(dayPlan ?? 0, peak) * 1.05, 1);
  const y = (v: number) => BOTTOM - (v / max) * (BOTTOM - TOP);

  let sum = 0;
  let d = `M0 ${y(0).toFixed(1)}`;
  for (const [minute, amount] of points) {
    if (minute > nowMinute) break;
    sum += amount;
    d += ` H${x(minute).toFixed(1)} V${y(sum).toFixed(1)}`;
  }
  const nowX = x(nowMinute);
  d += ` H${nowX.toFixed(1)}`;

  return {
    path: d,
    now: { x: nowX, y: y(sum) },
    planY: dayPlan && dayPlan > 0 ? y(dayPlan) : null,
  };
}

/**
 * Межа, ближче за яку мітка «зараз» ховає крайню мітку (06:00 чи 23:00),
 * щоб не налізти на неї. Частка ширини лінії.
 *
 * Мітка «HH:MM» займає ~36 px, картка на 320-393 px екрані дає лінії
 * 288-330 px: крайня мітка забирає 11-12.5% ширини, половина центрованої
 * ще 5.5-6.3%, плюс зазор. Із межею 0.14 о 20:35 (частка 0.86) «20:35»
 * лягав на «23:00» (візуальний аудит 2026-12-14), тому 0.22.
 */
export const NOW_LABEL_EDGE = 0.22;

/**
 * Ближче за цю частку центрована мітка вилізла б за край лінії (половина
 * мітки ~6.3% на 288 px), тож вона притискається до краю. Між цією межею і
 * {@link NOW_LABEL_EDGE} мітка стоїть під точкою, а сховано лише крайню.
 */
export const NOW_LABEL_CLAMP = 0.07;

export interface NowLabelPlacement {
  /** Позиція мітки «зараз» у відсотках ширини, під точкою на лінії. */
  leftPct: number;
  align: "start" | "center" | "end";
  showStart: boolean;
  showEnd: boolean;
}

/**
 * Де стоїть підпис часу «зараз» під лінією. Раніше він завжди стояв по
 * центру між 06:00 і 23:00, тож о 23:11 рядок читався «06:00 23:11 23:00»,
 * а о 08:00 підпис був далеко від точки (browser-QA 2026-12-08). Тепер він
 * під точкою, біля краю ховає крайню мітку, а
 * впритул до краю займає її місце. `fontScale` розсуває межі: при шрифті
 * 200% мітки вдвічі ширші, а лінія та сама.
 */
export function placeNowLabel(nowX: number, fontScale = 1): NowLabelPlacement {
  const edge = NOW_LABEL_EDGE * fontScale;
  const clamp = NOW_LABEL_CLAMP * fontScale;
  const share = Math.min(1, Math.max(0, nowX / LINE_W));
  if (share <= clamp)
    return { leftPct: 0, align: "start", showStart: false, showEnd: true };
  if (share >= 1 - clamp)
    return { leftPct: 100, align: "end", showStart: true, showEnd: false };
  return {
    leftPct: Math.round(share * 1000) / 10,
    align: "center",
    showStart: share > edge,
    showEnd: share < 1 - edge,
  };
}
