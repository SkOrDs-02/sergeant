/**
 * Status: Active
 *
 * Зчитувач кольорових смужок підходів GymUp із пікселів оригінального скріна
 * (рішення власника 2026-12-13, спека `docs/work/specs/hubchat-attachments.md`
 * § Тренування). Модель ці кольори не читає надійно, тож важкість підходу
 * ставить код, а модель лише каже, на якому файлі стоїть підхід.
 *
 * Біля лівого краю кожного рядка підходу дві смужки: широка (0..1,8% ширини
 * екрана) це минуле тренування, вузька (2,2..3% ширини) поточне. Беремо
 * вузьку. Пʼять кольорів GymUp фіксовані: сірий = розминка, зелений,
 * жовтий, помаранчевий, червоний = RPE 6..9. Вузької смужки немає: важкість
 * не задано.
 *
 * Будь-який сумнів дає `null`, а не здогад: колір поза пʼятьма діапазонами,
 * жодного рядка. Тоді аркуш перегляду просить поставити важкість руками.
 */

export interface PixelSource {
  width: number;
  height: number;
  /** RGBA, рядок за рядком, як у `ImageData`. */
  data: Uint8ClampedArray | Uint8Array;
}

export interface SetBarMark {
  setType: "warmup" | null;
  rpe: number | null;
}

type BarClass = "grey" | "green" | "yellow" | "orange" | "red";
type PixelClass = BarClass | "bg" | "unknown";

const PALETTE: ReadonlyArray<readonly [BarClass, number, number, number]> = [
  ["grey", 127, 127, 127],
  ["green", 0, 211, 109],
  ["yellow", 255, 197, 0],
  ["orange", 255, 118, 0],
  ["red", 255, 65, 0],
];

const MARKS: Record<BarClass, SetBarMark> = {
  grey: { setType: "warmup", rpe: null },
  green: { setType: null, rpe: 6 },
  yellow: { setType: null, rpe: 7 },
  orange: { setType: null, rpe: 8 },
  red: { setType: null, rpe: 9 },
};

/** Частки ширини екрана, де стоять смужки (заміряно на 1290 px). */
const WIDE_X = 0.009;
const NARROW_XS = [0.024, 0.026, 0.028] as const;
/** Права межа зони смужок: далі зчитувачу пікселі не потрібні. */
export const SET_BARS_ZONE = 0.04;
/** Рядок підходу ~11% ширини; коротші відрізки це згладжені краї. */
const MIN_ROW = 0.03;
/** Відстань до кольору палітри, у межах якої піксель його. */
const MATCH_DIST = 60;

function classify(r: number, g: number, b: number): PixelClass {
  let best: BarClass | null = null;
  let bestDist = Infinity;
  for (const [name, pr, pg, pb] of PALETTE) {
    const d = Math.hypot(r - pr, g - pg, b - pb);
    if (d < bestDist) {
      bestDist = d;
      best = name;
    }
  }
  if (best && bestDist <= MATCH_DIST) return best;
  const hi = Math.max(r, g, b);
  const lo = Math.min(r, g, b);
  return hi < 100 && hi - lo < 40 ? "bg" : "unknown";
}

function pixelAt(img: PixelSource, x: number, y: number): PixelClass {
  const i = (y * img.width + x) * 4;
  return classify(img.data[i] ?? 0, img.data[i + 1] ?? 0, img.data[i + 2] ?? 0);
}

/**
 * Найчастіший клас серед зразків. Палітра має перевагу над фоном: вузька
 * смужка може не накрити один із трьох зразків на іншому масштабі.
 */
function narrowAt(
  img: PixelSource,
  xs: readonly number[],
  y: number,
): PixelClass {
  const counts = new Map<PixelClass, number>();
  for (const x of xs) {
    const c = pixelAt(img, x, y);
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  let best: PixelClass = "bg";
  let bestN = 0;
  for (const [c, n] of counts) {
    const isBar = c !== "bg" && c !== "unknown";
    const bestIsBar = best !== "bg" && best !== "unknown";
    if (n > bestN || (n === bestN && isBar && !bestIsBar)) {
      best = c;
      bestN = n;
    }
  }
  return best;
}

interface Segment {
  start: number;
  end: number;
  narrow: Map<PixelClass, number>;
}

function majority(counts: Map<PixelClass, number>): PixelClass {
  let best: PixelClass = "bg";
  let bestN = -1;
  for (const [c, n] of counts) {
    if (n > bestN) {
      best = c;
      bestN = n;
    }
  }
  return best;
}

/**
 * Позначки підходів зі скріна згори донизу, або `null`, коли скрін не
 * читається впевнено. Порожній масив: на скріні немає рядків підходів
 * (екран підсумку).
 */
export function readSetColorBars(img: PixelSource): SetBarMark[] | null {
  const { width, height } = img;
  if (width < 100 || height < 100) return null;
  const xWide = Math.round(width * WIDE_X);
  const xsNarrow = NARROW_XS.map((f) => Math.round(width * f));
  const minRow = Math.max(3, Math.round(width * MIN_ROW));

  const segments: Segment[] = [];
  let cur: Segment | null = null;
  let curWide: PixelClass = "bg";
  let curNarrow: PixelClass = "bg";
  for (let y = 0; y < height; y++) {
    const wide = pixelAt(img, xWide, y);
    const narrow = narrowAt(img, xsNarrow, y);
    const isBar = (c: PixelClass) => c !== "bg" && c !== "unknown";
    const inRow = isBar(wide) || isBar(narrow);
    if (cur && (!inRow || wide !== curWide || narrow !== curNarrow)) {
      segments.push(cur);
      cur = null;
    }
    if (!inRow) continue;
    if (!cur) {
      cur = { start: y, end: y, narrow: new Map() };
      curWide = wide;
      curNarrow = narrow;
    }
    cur.end = y;
    cur.narrow.set(narrow, (cur.narrow.get(narrow) ?? 0) + 1);
  }
  if (cur) segments.push(cur);

  const rows = segments.filter((s) => s.end - s.start + 1 >= minRow);
  if (rows.length === 0) return [];
  const heights = rows.map((s) => s.end - s.start + 1).sort((a, b) => a - b);
  const rowH = heights[Math.floor(heights.length / 2)] ?? 1;

  const marks: SetBarMark[] = [];
  for (const row of rows) {
    const cls = majority(row.narrow);
    if (cls === "unknown") return null;
    const mark: SetBarMark =
      cls === "bg" ? { setType: null, rpe: null } : MARKS[cls];
    // Без проміжку між рядками однакового кольору два підходи зливаються
    // в один відрізок подвійної висоти.
    const count = Math.max(1, Math.round((row.end - row.start + 1) / rowH));
    for (let i = 0; i < count; i++) marks.push({ ...mark });
  }
  return marks;
}
