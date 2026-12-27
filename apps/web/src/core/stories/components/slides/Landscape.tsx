/** Статус — Active. Крапка й три шеврони Sergeant стають сонцем і хребтами. */
import type { WeekSeason } from "../../weekSeason";
import { useId } from "react";
import { brandColors, chartPalette } from "@sergeant/design-tokens";

const { stone, cyan, rose, lime, emerald, teal } = brandColors;
const ink = stone[800];
const paper = stone[100];
const gold = chartPalette[7];
const pigments = {
  spring: [rose[200], rose[400], teal[300], teal[700]],
  summer: [gold, lime[400], emerald[300], emerald[700]],
  autumn: [gold, rose[500], rose[300], rose[800]],
  winter: [cyan[100], cyan[300], chartPalette[5], cyan[800]],
  neutral: [stone[100], stone[300], stone[400], stone[600]],
} as const;
type Season = keyof typeof pigments;

const flock: [number, number, number][] = [
  [49, 112, 0.53],
  [77, 96, 0.7],
  [106, 72, 1.05],
  [133, 52, 0.65],
  [110, 36, 0.45],
  [93, 25, 0.33],
  [92, 101, 0.4],
];

function Specimen({ season }: { season: Season }) {
  const [light, accent] = pigments[season];
  if (season === "spring") {
    return (
      <g>
        {Array.from({ length: 5 }, (_, i) => (
          <path
            key={i}
            transform={`rotate(${i * 72})`}
            d="M0 1C-4-1-11-15-2-15L0-12 2-15C10-16 6-4 0 1"
            fill={i % 2 ? paper : light}
          />
        ))}
        <circle r="4" fill={accent} />
        <circle r="1.5" fill={gold} />
      </g>
    );
  }
  if (season === "summer") {
    return (
      <g>
        {Array.from({ length: 24 }, (_, i) => (
          <path
            key={i}
            transform={`rotate(${i * 15})`}
            d="M0-6Q-5-11 0-20Q5-12 0-6"
            fill={i % 2 ? light : "rgb(var(--c-chart-warning))"}
          />
        ))}
        <circle r="9.5" fill={ink} />
        {Array.from({ length: 14 }, (_, i) => (
          <path
            key={i}
            transform={`rotate(${(i * 360) / 14})`}
            d="M0-8v1M1-6v1"
            stroke={light}
            strokeWidth="1.2"
          />
        ))}
      </g>
    );
  }
  if (season === "autumn") {
    return (
      <g>
        <path
          d="M0 6L-13 8-11 4-19-2-14-3-16-11-5-6-8-20-4-17 0-27 5-13 8-16 6-6 17-11 15-5 21-5 13 2 15 7Z"
          fill="currentColor"
        />
        <path d="M0 13V-19M-14-6L0 3 15-6" stroke={ink} fill="none" />
      </g>
    );
  }
  return (
    <g fill={light}>
      <path d="M0 5L-15-8-1 1-12-13 0-1-7-16 1-4 1-20 3-4 10-18 5-3 16-14 6 0 19-7 4 4Z" />
      <g fill={rose[400]}>
        <circle cy="2" r="4" />
        <circle cx="-4" cy="8" r="3" />
        <circle cx="4" cy="9" r="4" />
      </g>
      <path d="M-4 1Q0-7 4 1M0 8Q4 2 8 8" />
    </g>
  );
}

export function Landscape({ week }: { week: WeekSeason | null }) {
  const season = week?.season ?? "neutral";
  const growth = week?.growth ?? 0.5;
  const sunHeight = week?.sunHeight ?? 0.5;
  const altitude = 21 - sunHeight * 37;
  const snowDepth = 1 + Math.sin(Math.PI * (0.15 + growth * 0.75)) * 0.55;
  const bloomSize =
    season === "winter" ? snowDepth * 0.8 : 0.76 + growth * 0.42;
  const id = useId().replaceAll(":", "");
  const [sun, bloom, mist, shadow] = pigments[season];
  const pine = `#${id}-fir`;
  const flower = `#${id}-plant`;
  const hatch = `url(#${id}-hatch)`;
  return (
    <svg
      viewBox="0 0 390 442"
      xmlns="http://www.w3.org/2000/svg"
      focusable="false"
      aria-hidden="true"
    >
      <defs>
        <path
          id={pine.slice(1)}
          d="M0-92L-4-72-2-74-9-60-4-64-13-49-5-53-17-35-7-39-21-19-8-23-25-5-12-8-23-1-2-4-2 5 2 5 2-5 23-2 15-8 26-5 8-23 20-19 7-40 18-34 6-53 13-50 5-64 9-60 2-75 5-72Z"
        />
        <g id={flower.slice(1)}>
          <Specimen season={season} />
        </g>
        <pattern
          id={`${id}-hatch`}
          width="4"
          height="5"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(38)"
        >
          <path d="M0 0V5" stroke={ink} strokeWidth="2.5" />
        </pattern>
        <clipPath id={`${id}-ridge`}>
          <ellipse cx="195" cy="190" rx="327" ry="226" />
        </clipPath>
      </defs>

      {/* Небо і сім птахів. */}
      <g transform={`translate(0 ${altitude})`}>
        <g className="ws-solar">
          <circle cx="195" cy="65" r="44" fill={sun} />
          <path
            fill={ink}
            d="M130 78L189 79 145 81ZM250 85L211 86 241 88ZM161 93L208 94 170 96Z"
          />
        </g>
      </g>
      <path
        fill={sun}
        transform={`translate(${(growth - 0.5) * 24} 0)`}
        d="M15 132L70 129 146 130 96 132ZM104 121L151 118 171 119ZM216 114L270 111 281 113ZM255 100L311 96 375 98 305 99ZM309 90L327 88 352 89Z"
      />
      {flock.map(([x, y, s]) => (
        <path
          key={x}
          transform={`translate(${x + (growth - 0.5) * 18} ${y}) scale(${s}) rotate(-12)`}
          d="M-18-5Q-5-6 0 0Q5-10 17-12Q6-6 0 5Q-8-3-18-5"
          fill={paper}
        />
      ))}
      {season === "winter" &&
        Array.from({ length: 64 }, (_, i) => (
          <circle
            key={i}
            cx={((157 * i) % 539) - 75}
            cy={((47 * i + 7 * i * i) % 173) + 5}
            r={(i % 4 === 0 ? 1.5 : 0.75) * snowDepth * 0.85}
            fill={paper}
          />
        ))}

      <g clipPath={`url(#${id}-ridge)`}>
        <path
          fill={shadow}
          d="M-890 215L-477 110-330 185-212 113-95 180-36 142 67 182 97 162 176 206 299 144 342 156 447 111 538 169 622 137 713 173 839 112 1290 221V298H-890Z"
        />
        <path
          fill={mist}
          d="M-650 204L-384 131-282 199-210 151-93 214-46 167 0 198 195 122 390 203 469 148 548 202 643 145 728 181 847 159 1000 226V283H-650Z"
        />
        <path fill={sun} d="M-30 245L55 207 195 122 326 202 427 252 195 180Z" />
        <path
          fill={shadow}
          d="M195 122L238 149 230 151 284 178 267 177 351 223 311 211 224 169 209 166 217 165 181 152 206 156 183 143Z"
        />
        <path
          fill={paper}
          d="M195 122L147 152 161 148 131 173 173 145 168 155 192 135 197 145 199 133 222 144Z"
        />
        <path fill={ink} d="M-12 249L195 157 398 250V268L195 194-13 266Z" />
        <path fill={mist} d="M-48 281L195 174 433 279V306H-48Z" />
        <path fill={hatch} d="M-45 281L195 174 160 207 126 218 107 250Z" />
        <path fill={shadow} d="M-32 286L195 215 362 251 422 282 195 267Z" />
        <path fill={ink} d="M-40 286L195 202 418 283V310H-40Z" />
        <path fill={shadow} d="M-40 300L195 219 416 294V329H-40Z" />
        <path
          fill={hatch}
          d="M195 219L418 295 309 293 238 263 259 265 201 238 219 239Z"
        />

        {/* Озеро. */}
        <path fill={mist} d="M-58 283H448L295 400H101Z" />
        <path
          fill={sun}
          d="M176 284H223L193 288 230 291 186 295 224 298 174 301 204 303 160 307 216 310 189 314 230 320 168 325 222 328 160 334 208 335 177 341 222 344 150 351 248 361 144 359 172 355 134 353 173 345 161 342 136 338 178 331 146 327 196 319 165 316 179 311 154 308 180 303 165 299 199 297 175 293 200 291 177 287Z"
        />
        <path
          fill={shadow}
          d="M52 287H171L91 290ZM90 295H153L140 297ZM251 290H346L240 294ZM239 301L340 300 282 306ZM108 311H144L113 314ZM171 316H196L178 318ZM242 319L286 316 271 320ZM197 338L254 335 237 340ZM110 340H161L145 344Z"
        />

        {[0, 1].map((side) => (
          <g
            key={side}
            transform={side ? "translate(390 0) scale(-1 1)" : undefined}
          >
            <g fill={ink}>
              <path d="M-170 215L-69 235-11 246 67 257 165 283 45 289 122 319 79 323 181 374 259 404H-170Z" />
              {Array.from({ length: 28 }, (_, i) => {
                const x = 153 - i * 11;
                const height = (i * (side ? 11 : 7)) % 17;
                return (
                  <use
                    key={i}
                    href={pine}
                    transform={`translate(${x} ${285 - Math.min(i, 18) * 2.3}) scale(${0.09 + (Math.min(i, 21) * (height + 6)) / 480})`}
                  />
                );
              })}
              <use href={pine} transform="translate(19 286) scale(1.75)" />
              <use
                href={pine}
                transform={
                  side
                    ? "translate(63 277) scale(0.94)"
                    : "translate(43 281) scale(1.18)"
                }
              />
            </g>
            <path
              fill={shadow}
              d="M-104 276L-21 284 65 299 35 301 105 320 86 321 159 367 72 349 94 359 30 334-31 304 8 315Z"
            />
            <path fill={hatch} d="M-14 312L24 290 36 325 60 317 100 352Z" />
          </g>
        ))}
      </g>

      {/* Передній план має окрему графічну форму для кожної пори року. */}
      {season !== "neutral" && (
        <g>
          <path
            stroke={bloom}
            strokeWidth="2"
            fill="none"
            d="M-1 261Q22 283 62 350T126 394M67 358Q47 332 69 288M32 304L35 266M106 390Q75 368 90 333M371 256Q337 296 320 365L265 395M339 329L331 271M315 370L289 333M352 308L371 250"
          />
          {[
            [-1, 261, 28],
            [36, 268, -22],
            [24, 309, -14],
            [67, 294, 36],
            [75, 339, 23],
            [105, 377, 32],
            [126, 394, 69],
            [370, 256, 4],
            [328, 279, -16],
            [371, 311, 38],
            [342, 326, 6],
            [292, 340, -28],
            [311, 370, 43],
            [265, 395, -22],
          ].map(([x, y, a], i) => (
            <g key={i} transform={`translate(${x} ${y}) rotate(${a})`}>
              <path
                d="M0 22Q-23 19-22 2Q-1 4 0 22M1 25Q21 23 22 8Q6 9 1 25"
                fill={season === "winter" ? shadow : bloom}
              />
              <g
                className="ws-petal"
                style={{ animationDelay: `${(i % 7) * 70}ms` }}
              >
                <use
                  href={flower}
                  color={i % 2 ? sun : bloom}
                  transform={`scale(${bloomSize * (i === 1 || i === 10 ? 1.52 : i % 3 === 0 ? 0.6 : i % 2 ? 0.85 : 1)})`}
                />
              </g>
            </g>
          ))}
        </g>
      )}
    </svg>
  );
}
