import { memo, useRef, useMemo } from "react";
import {
  chartAxis,
  chartGrid,
  chartTick,
  statusColors,
  seriesExtent,
  fractionX,
  linearY,
  clampToDomain,
  buildPolylinePoints,
  buildAreaPolygonPoints,
} from "@shared/charts";
import { useChartScrub, useTweenedValues } from "@shared/hooks";
import { ChartScrubOverlay } from "@shared/components/charts";
import { ChartGoalLine } from "@shared/components/charts";
import { cn } from "@shared/lib/ui/cn";
import { formatMoney, formatNumberUk } from "@sergeant/shared";
import { HIDDEN_AMOUNT_MASK } from "../lib/balanceVisibility";

interface NetworthPoint {
  month: string;
  networth: number;
}

interface NetworthChartProps {
  data?: readonly NetworthPoint[];
  /**
   * Режим «Приховати суми»: підписи значень, скраб і sr-only список
   * замінюються маскою, форма лінії лишається. За замовчуванням суми видно.
   */
  showBalance?: boolean;
  /**
   * #2 — optional reference line (e.g. savings target, zero-net threshold).
   * Rendered as a dashed goal line with a "Ціль" label.
   */
  goalValue?: number;
}

// SVG-графік нетворсу повністю детермінований вхідним `data`.
// `memo` запобігає перерендеру при незвʼязаних оновленнях стану Overview.
function NetworthChartComponent({
  data,
  goalValue,
  showBalance = true,
}: NetworthChartProps) {
  if (!data || data.length < 2) return null;
  return (
    <NetworthChartInner
      data={data}
      goalValue={goalValue}
      showBalance={showBalance}
    />
  );
}

// Геометрія viewBox — константи модуля (стабільні, тож не потрапляють у deps).
const W = 300;
const H = 88;
const PAD = { left: 4, right: 4, top: 18, bottom: 22 };
// Підписи в одиницях viewBox. Картка ~288px завширшки при 300 одиницях
// (масштаб ≈0.96), тож 13 одиниць ≈ 12.5px на екрані 360px: не менше 12px.
// Задано через `style`, бо клас `text-style-caption` (0.75rem) перебиває
// атрибут `fontSize`, і колишні «8» насправді ніколи не діяли.
const LABEL_FONT = 13;
const NBSP = " ";
const MINUS = "−";

/** «1,5 тис. ₴», «1,25 млн ₴», «−300 ₴»: скорочення для країв графіка. */
function formatCompact(v: number): string {
  const abs = Math.abs(v);
  const sign = v < 0 && Math.round(abs) > 0 ? MINUS : "";
  let body: string;
  // Округлення ДО перевірки межі: 999,5 → 1000 → «1 тис.», а не «1 000 ₴».
  const rounded = Math.round(abs);
  if (rounded < 1000) {
    body = formatNumberUk(rounded);
  } else {
    const thousands = Math.round((abs / 1000) * 10) / 10;
    if (thousands < 1000) {
      body = `${formatNumberUk(thousands, { maximumFractionDigits: 1 })}${NBSP}тис.`;
    } else {
      body = `${formatNumberUk(Math.round((abs / 1e6) * 100) / 100, {
        maximumFractionDigits: 2,
      })}${NBSP}млн`;
    }
  }
  return `${sign}${body}${NBSP}₴`;
}

/** Точна сума в цілих гривнях з типографським мінусом. */
function formatExact(v: number): string {
  return formatMoney(Math.round(v)).replace(/^-/, MINUS);
}

// Inner render body: `data` is guaranteed non-empty (length >= 2) here, so
// every hook below runs unconditionally on every render of this component —
// the length guard lives in the wrapper above, satisfying rules-of-hooks
// without an early return interleaved with hook calls.
function NetworthChartInner({
  data,
  goalValue,
  showBalance,
}: {
  data: readonly NetworthPoint[];
  goalValue?: number | undefined;
  showBalance: boolean;
}) {
  const values = data.map((d) => d.networth);
  const { min, max, range } = seriesExtent(values);

  const chartW = W - PAD.left - PAD.right;
  const chartH = H - PAD.top - PAD.bottom;

  // `fractionX` (не `xAt`): цей чарт пише сирі float-и в `<polyline
  // points>`, і історична формула `i / (n - 1) * chartW` мусить лишитись
  // дослівною — інший порядок множення зрушив би останні біти координат.
  const px = (i: number) => fractionX(PAD.left, i, data.length, chartW);
  const py = (v: number) => linearY(v, min, range, PAD.top, chartH);

  // Month-label thinning: with 8-12+ points the 8px labels collide when
  // rendered on every tick. Keep spacing at ~24 viewBox units by only
  // labelling every Nth point, but always keep the first and last so the
  // series bounds stay legible.
  const MIN_LABEL_SPACING = 38;
  const pointSpacing = chartW / Math.max(1, data.length - 1);
  const labelStep = Math.max(
    1,
    Math.ceil(MIN_LABEL_SPACING / Math.max(1, pointSpacing)),
  );
  // The final label is forced, so a periodic label that lands closer than
  // labelStep points to the end would collide with it — suppress those.
  const showMonthLabel = (i: number) =>
    i === 0 ||
    i === data.length - 1 ||
    (i % labelStep === 0 && data.length - 1 - i >= labelStep);

  // Value-label placement for the first/last point: anchor above the point
  // by default, but clamp inside the viewBox and flip below the point when
  // it sits near the top edge so the label never overlaps the card header.
  const VALUE_LABEL_MIN_Y = 13;
  const NEAR_TOP_THRESHOLD = PAD.top + 8;
  const valueLabelPlacement = (i: number) => {
    const y = py(vAt(i));
    const nearTop = y < NEAR_TOP_THRESHOLD;
    return nearTop
      ? { y: y + 8, dominantBaseline: "hanging" as const }
      : { y: Math.max(y - 5, VALUE_LABEL_MIN_Y), dominantBaseline: undefined };
  };

  // V-18: tween the plotted y-values so the line/area morph smoothly when the
  // series changes (e.g. account filter, new month) instead of snapping. The
  // axis domain (min/max/range) stays anchored to the raw values, so only the
  // curve animates — the scale doesn't jitter mid-tween. Reduced-motion and
  // window-length changes fall back to an instant snap inside the hook.
  const plotValues = useTweenedValues(values);
  const vAt = (i: number) => plotValues[i] ?? data[i]?.networth ?? 0;

  const plotted = data.map((_, i) => ({ x: px(i), y: py(vAt(i)) }));
  const points = buildPolylinePoints(plotted);
  const areaPoints = buildAreaPolygonPoints(plotted, H - PAD.bottom);

  const lastValue = values.at(-1) ?? 0;
  const firstValue = values[0] ?? 0;
  const isPositive = lastValue >= firstValue;
  const color = isPositive ? statusColors.success : statusColors.danger;

  // Підпис на графіку: скорочення або маска. Точна сума — `formatExact`.
  const fmt = (v: number) =>
    showBalance ? formatCompact(v) : HIDDEN_AMOUNT_MASK;

  const MONTH_UK = [
    "Січ",
    "Лют",
    "Бер",
    "Квіт",
    "Трав",
    "Черв",
    "Лип",
    "Серп",
    "Вер",
    "Жовт",
    "Лист",
    "Груд",
  ];
  const monthLabel = (m: string) => {
    const monthPart = m.split("-")[1];
    const idx = parseInt(monthPart ?? "1", 10) - 1;
    return MONTH_UK[idx] || m;
  };

  // #1 — scrubbing
  const svgRef = useRef<SVGSVGElement>(null);
  const pointCount = data.length;
  const xPositions = useMemo(
    () =>
      Array.from({ length: pointCount }, (_, i) =>
        fractionX(PAD.left, i, pointCount, chartW),
      ),
    [pointCount, chartW],
  );

  const { activeIndex, scrubX, bind } = useChartScrub({
    svgRef,
    pointCount: data.length,
    xPositions,
    viewBoxWidth: W,
  });

  const activePoint = activeIndex !== null ? data[activeIndex] : null;
  const activeDotY =
    activeIndex !== null ? py(data[activeIndex]?.networth ?? 0) : undefined;

  // #2 — goal line y-position
  const goalY =
    goalValue !== undefined
      ? py(clampToDomain(goalValue, min, max))
      : undefined;

  const summaryId = "finyk-networth-summary";

  return (
    <div>
      {/* eslint-disable sergeant-design/no-cyrillic-jsx-literal -- chart a11y labels + sr-only summary */}
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        // `touch-pan-y`, не `touch-none`: остання глушила ВЕСЬ нативний
        // скрол, тобто палець, покладений на графік, не міг прокрутити
        // сторінку. Еталон — `MiniLineChart` (фікс #3), там це вже так і
        // закріплено тестом; тут лишався незакритий хвіст того ж фіксу.
        className="w-full overflow-visible touch-pan-y cursor-crosshair"
        role="img"
        aria-label="Графік капіталу за місяці"
        aria-describedby={summaryId}
        {...bind}
      >
        <defs>
          <linearGradient id="nwGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.28" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* Zero line if negative values exist */}
        {min < 0 && max > 0 && (
          <line
            x1={PAD.left}
            y1={py(0)}
            x2={W - PAD.right}
            y2={py(0)}
            className={chartGrid.horizontal.className}
            strokeDasharray={chartGrid.horizontal.strokeDasharray}
            strokeWidth={chartGrid.horizontal.strokeWidth}
          />
        )}

        {/* #2 — goal line */}
        {goalY !== undefined && (
          <ChartGoalLine
            y={goalY}
            x1={PAD.left}
            x2={W - PAD.right}
            label="Ціль"
            color={statusColors.warning}
            zone="above"
            zoneBottom={H - PAD.bottom}
            gradId="nw"
          />
        )}

        {/* Area fill */}
        <polygon points={areaPoints} fill="url(#nwGrad)" />

        {/* Line */}
        <polyline
          points={points}
          fill="none"
          stroke={color}
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Dots + labels */}
        {data.map((d, i) => (
          <g key={i}>
            <circle cx={px(i)} cy={py(vAt(i))} r="3" fill={color} />
            {/* Month label (thinned — see showMonthLabel above) */}
            {showMonthLabel(i) && (
              <text
                x={px(i)}
                y={H - 4}
                textAnchor={chartTick.textAnchor}
                style={{ fontSize: LABEL_FONT }}
                className={chartTick.className}
              >
                {monthLabel(d.month)}
              </text>
            )}
            {/* Value label for first and last (hide when scrubbing to avoid overlap) */}
            {(i === 0 || i === data.length - 1) &&
              activeIndex === null &&
              (() => {
                const { y, dominantBaseline } = valueLabelPlacement(i);
                return (
                  <text
                    x={px(i)}
                    y={y}
                    dominantBaseline={dominantBaseline}
                    textAnchor={i === 0 ? "start" : "end"}
                    style={{ fontSize: LABEL_FONT }}
                    fontWeight="600"
                    strokeWidth="3"
                    strokeLinejoin="round"
                    paintOrder="stroke"
                    className={cn(chartAxis.label.className, "stroke-panel")}
                    fill={color}
                  >
                    {fmt(d.networth)}
                  </text>
                );
              })()}
          </g>
        ))}

        {/* #1 — scrub crosshair + tooltip */}
        {activePoint && (
          <ChartScrubOverlay
            x={scrubX}
            top={PAD.top}
            bottom={H - PAD.bottom}
            dotY={activeDotY}
            dotColor={color}
            label={
              showBalance
                ? formatExact(activePoint.networth)
                : HIDDEN_AMOUNT_MASK
            }
            subLabel={monthLabel(activePoint.month)}
            viewBoxWidth={W}
            flipNearEdge={true}
          />
        )}
      </svg>
      <div id={summaryId} className="sr-only">
        {showBalance ? (
          <>
            <p>
              Динаміка капіталу. Поточне значення: {formatExact(lastValue)}.
              Зміна від першого місяця: {lastValue - firstValue > 0 ? "+" : ""}
              {formatExact(lastValue - firstValue)}.
            </p>
            <ul>
              {data.map((d) => (
                <li key={d.month}>
                  {monthLabel(d.month)}: {formatExact(d.networth)}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p>Динаміка капіталу. Суми приховано.</p>
        )}
      </div>
      {/* eslint-enable sergeant-design/no-cyrillic-jsx-literal */}
    </div>
  );
}

export const NetworthChart = memo(NetworthChartComponent);
