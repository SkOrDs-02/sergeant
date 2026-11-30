/**
 * Last validated: 2026-11-29
 * Status: Active
 */

/**
 * Підписи осей мініграфіків — HTML поверх SVG, а не `<text>`: viewBox
 * стискається до ширини картки, і `fontSize="10"` у координатах давав на
 * екрані 7-9px. HTML-підпис живе в CSS-пікселях ролі `text-style-caption`
 * (≥12px). Та сама схема, що у `WeeklyVolumeChart` / `ExerciseProgressChart`.
 *
 * Обгортка-батько мусить бути `relative`, мати ту саму пропорцію, що й
 * viewBox (інакше `meet` дає летербокс і відсотки роз'їжджаються), а SVG
 * в ній — `block`.
 */

interface YTick {
  y: number;
  lab: string;
}

/** Підписи осі Y, притиснуті праворуч до `rightX` (координата viewBox). */
export function ChartYAxisLabels({
  ticks,
  viewBoxW,
  viewBoxH,
  rightX,
}: {
  ticks: readonly YTick[];
  viewBoxW: number;
  viewBoxH: number;
  rightX: number;
}) {
  return (
    <>
      {ticks.map((t, i) => (
        <span
          key={i}
          aria-hidden
          className="pointer-events-none absolute -translate-y-1/2 whitespace-nowrap text-style-caption font-medium tabular-nums text-muted"
          style={{
            top: `${(t.y / viewBoxH) * 100}%`,
            right: `${100 - (rightX / viewBoxW) * 100}%`,
          }}
        >
          {t.lab}
        </span>
      ))}
    </>
  );
}

/** Підписи осі X уздовж нижнього краю; `x` — координата центру у viewBox. */
export function ChartXAxisLabels({
  items,
  viewBoxW,
}: {
  items: ReadonlyArray<{ x: number; text: string }>;
  viewBoxW: number;
}) {
  return (
    <>
      {items.map((it, i) => (
        <span
          key={i}
          aria-hidden
          className="pointer-events-none absolute bottom-0 -translate-x-1/2 whitespace-nowrap text-style-caption font-semibold text-muted"
          style={{ left: `${(it.x / viewBoxW) * 100}%` }}
        >
          {it.text}
        </span>
      ))}
    </>
  );
}
