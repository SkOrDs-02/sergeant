/** Статус — Active. Векторні ілюстрації до тижневого дайджесту. */
import { useId } from "react";

const ink = "#192522",
  pale = "#FFEFCE",
  amber = "#FFB736",
  warm = "#E86C41",
  sun = "#FFDC75",
  white = "#FFFBEE",
  mint = "#8DE5C5",
  dark = "#164941",
  leaf = "#499875",
  sky = "#77C8D0",
  coral = "#FF8E7D",
  scarlet = "#CE4438",
  plum = "#732F3D";
type Kind = "finyk" | "fizruk" | "strength" | "nutrition" | "routine" | "final";
type Props = { kind: Kind; season?: string };
const times = (n: number, fn: (i: number) => React.ReactNode) =>
  Array.from({ length: n }, (_, i) => <g key={i}>{fn(i)}</g>);
const p = (c: string, d: string) => <path fill={c} d={d} />;
const cut = (c: string, d: string, w = 1) => (
  <path fill="none" stroke={c} strokeWidth={w} d={d} />
);
const at = (x: number, y: number, s = 1, a = 0) =>
  "translate(" + x + " " + y + ") rotate(" + a + ") scale(" + s + ")";
const circle = (x: number, y: number, r: number, c: string) => (
  <circle cx={x} cy={y} r={r} fill={c} />
);
const flock = (x: number, y: number, s = 1, c = white) => (
  <g transform={at(x, y, s)}>
    {(
      [
        [0, 13, 0.8],
        [26, 0, 1],
        [43, 12, 0.55],
        [56, 5, 0.45],
        [12, -8, 0.4],
      ] as const
    ).map(([u, v, z], i) => (
      <g key={i} transform={at(u, v, z, -8)}>
        {p(c, "M-9-4Q-3-4 0 0Q3-6 10-7Q3-4 0 3Q-4-2-9-4")}
      </g>
    ))}
  </g>
);
const pine = (x: number, y: number, h: number, c: string) => (
  <g transform={at(x, y, h / 60)}>
    {p(
      c,
      "M0-60L-6-42 -2-45 -11-27 -6-30 -15-13 -9-16 -19-2 -3-7 -2 0H2L3-7 19-2 9-16 14-13 6-31 11-27 2-45 6-42Z",
    )}
  </g>
);
const rake = (
  c: string,
  x: number,
  y: number,
  n: number,
  len: number,
  step = 3,
) =>
  times(n, (i) =>
    p(
      c,
      "M" +
        (x + i * step) +
        " " +
        y +
        "l" +
        len * 0.62 +
        " -" +
        len +
        " -" +
        (len * 0.62 - 1.1) +
        " " +
        len +
        "Z",
    ),
  );
const bough = (
  x: number,
  y: number,
  z: number,
  ang: number,
  light: string,
  shade: string,
) => (
  <g transform={at(x, y, z, ang)}>
    {cut(shade, "M0 0Q-6-35 1-79", 2)}
    {times(5, (i) => (
      <g transform={at(-2, -7 - 12 * i, 1 - i * 0.095)}>
        {p(light, "M0 0Q-24-4-24-22Q-10-22 0 0")}
        {p(shade, "M0 0Q5-19 24-23Q24-7 0 0")}
        {p(ink, "M-2-2L-20-18 -9-10ZM2-3L19-18 10-9Z")}
      </g>
    ))}
    {p(light, "M0-66Q-6-74 2-89Q9-76 0-66")}
  </g>
);
function Market() {
  const house = (x: number, y: number, w: number, c: string, r: string) => (
    <g
      transform={
        at(x, y, w / 44) + " scale(1 " + (124 - y) / ((103 * w) / 44) + ")"
      }
    >
      {p(r, "M-4 18L22-4 48 18H42V25H2V18ZM8 7V-5H13V9Z")}
      {p(c, "M0 18H44V103H0ZM3 18L22 3 41 18Z")}
      {p(
        ink,
        "M29 18H44V103H34L33 48 30 53 32 22 4 21 0 18ZM15 15L22 8 29 15Z",
      )}
      {times(3, (j) => (
        <g transform={at(0, 24 + j * 20)}>
          {times(2, (i) => (
            <g transform={at(5 + 14 * i, 0)}>
              {p(dark, "M0 13V4Q3-4 7 4V13Z")}
              {p(sun, "M1 5H3V12H1Z")}
              {cut(ink, "M-1 14H9", 1.6)}
            </g>
          ))}
          {cut(ink, "M0 17H33")}
        </g>
      ))}
      {rake(dark, 34, 63, 3, 8)}
    </g>
  );
  return (
    <>
      {circle(128, 61, 47, sun)}
      {flock(192, 28, 0.85, pale)}
      {p(
        mint,
        "M42 78L82 74 98 76H115L74 77ZM142 49L191 46 217 47 180 48 169 50ZM247 64L294 61 311 63Z",
      )}
      {p(
        dark,
        "M21 114L53 97 66 102 102 80 134 91 180 60 220 77 246 63 320 95 333 124 188 155Z",
      )}
      {house(55, 70, 40, coral, ink)}
      {house(87, 38, 42, pale, scarlet)}
      {house(123, 61, 47, amber, ink)}
      <g transform={at(219, 16)}>
        {p(ink, "M0 93V36L8 23 13-9 18 23 27 36V96Z")}
        {p(mint, "M2 94V37H21V92ZM6 33L11 20 13 2 14 21 18 33Z")}
        {p(amber, "M2 45H22V48H2Z")}
        {circle(12, 57, 8, ink)}
        {circle(12, 57, 6, pale)}
        {cut(ink, "M12 52V57L16 58", 1.5)}
        {p(ink, "M5 75V69Q9 62 11 69V75ZM13 75V69Q17 62 19 69V75Z")}
      </g>
      {house(245, 39, 52, sky, ink)}
      {house(284, 71, 39, amber, warm)}
      {p(
        ink,
        "M25 117L68 122 85 114 215 120 278 106 329 119 298 141 217 157 178 180 96 153 49 141Z",
      )}
      {bough(75, 153, 0.91, -36, mint, leaf)}
      {bough(277, 148, 0.82, 47, leaf, mint)}
      {p(dark, "M84 110H271V148L179 174 83 146Z")}
      {p(ink, "M90 110H264V138H89ZM86 139H270V147L177 172 86 150Z")}
      {p(amber, "M92 103H97V143H92ZM251 103H256V143H251ZM83 135H269V144H83Z")}
      {p(warm, "M83 140H269V144H83ZM105 146L244 146 178 165Z")}
      {rake(ink, 116, 153, 27, 6, 4)}
      {times(8, (i) => (
        <g transform={at(107 + i * 19, 134)}>
          {circle(0, -6, 8, [warm, sun, mint][i % 3] ?? pale)}
          {circle(6, -11, 7, [amber, coral, leaf][i % 3] ?? pale)}
          {circle(8, -4, 6, [scarlet, amber, mint][i % 3] ?? pale)}
          {p(dark, "M5-15Q0-17-1-21L6-19 14-22 12-17Z")}
        </g>
      ))}
      {times(9, (i) => (
        <g transform={at(76 + i * 22, 87)}>
          {p(i % 2 ? pale : scarlet, "M0 10H22V18C20 30 3 30 0 18Z")}
          {p(i % 2 ? white : warm, "M0 12L" + (18 - i * 4) + "-20h18L22 12Z")}
          {p(i % 2 ? amber : scarlet, "M0 11H22V14H0Z")}
        </g>
      ))}
      {p(ink, "M90 69L175 39 261 69Z")}
      {p(coral, "M94 67L175 43V67Z")}
      {p(warm, "M175 43L256 67H175Z")}
      {p(pale, "M139 63L175 50 211 63 175 55Z")}
    </>
  );
}
function Strength() {
  return (
    <>
      {circle(205, 75, 57, sun)}
      {p(dark, "M10 123 69 87 96 100 186 38 223 61 245 49 355 126Z")}
      {p(mint, "M40 116 187 38 220 61 186 49 159 75 157 64Z")}
      {p(ink, "M12 130 144 112 330 135 212 155 101 150Z")}
      {p(mint, "M52 149 166 141 307 149 183 159Z")}
      {flock(75, 48, 0.7)}
      <g transform="translate(180 100) rotate(-11)">
        {p(pale, "M-147 -6H147V6H-147Z")}
        {p(ink, "M-147 2H147V8H-147Z")}
        {[-1, 1].map((s) => (
          <g key={s} transform={"scale(" + s + " 1)"}>
            {p(warm, "M64 -43 81 -46 95 -34V34L81 46 64 43 56 25V-25Z")}
            {p(amber, "M64 -43 81 -46 95 -34 79 -32 56 -25Z")}
            {p(ink, "M81 -46 99 -29V29L81 46 68 27V-27Z")}
            {p(scarlet, "M96 -36 109 -38 120 -26V26L109 38 96 36 86 22V-22Z")}
            {p(amber, "M96 -36 109 -38 120 -26 100 -26 86 -22Z")}
            {p(ink, "M109 -38 125 -23V23L109 38 98 20V-20Z")}
            {p(pale, "M112 -5 144 -6 148 0 145 6 112 5Z")}
            {cut(mint, "M17 -4H38M9 -1H33", 1)}
          </g>
        ))}
      </g>
    </>
  );
}
function Run() {
  return (
    <>
      {circle(233, 69, 61, sun)}
      {p(
        pale,
        "M67 80L122 76 177 77 161 79ZM197 44L253 41 289 43ZM282 60L323 58 343 60Z",
      )}
      {flock(84, 47, 0.75)}
      {p(
        "#0D394B",
        "M12 121L63 96 73 99 125 64 182 95 242 67 264 83 298 75 351 127 313 145 225 153 98 143Z",
      )}
      {p(
        sky,
        "M36 112L125 64 160 87 127 76 115 88 120 78 84 98 90 91ZM206 89L242 67 264 83 298 75 324 99 292 84 280 91 281 85 260 92 243 76Z",
      )}
      {p(
        ink,
        "M17 131L92 110 114 118 186 105 219 119 300 93 349 129 286 135 142 149Z",
      )}
      {times(13, (i) =>
        pine(
          34 + i * 23,
          128 - (i % 3) * 2,
          i > 10 ? 35 + (i % 3) * 11 : 18 + (i % 4) * 7,
          ink,
        ),
      )}
      {p(
        mint,
        "M16 149L145 123 203 124 332 123 232 141 184 148 274 146 224 155 139 161 70 159 143 144Z",
      )}
      {p(
        "#078789",
        "M26 144L112 133 82 141ZM155 141L280 126 322 126 229 139 189 138 242 133ZM85 164L141 161 176 165Z",
      )}
      {p(ink, "M110 174L147 169 243 166 291 164 195 175Z")}
      {rake(sky, 67, 117, 16, 9, 3)}
      {/* Дальня нога та рука */}
      {p(ink, "M159 86L172 102 149 127 143 130 107 119 86 115 90 103 139 108Z")}
      {p(warm, "M149 110L142 126 99 115 102 107 106 110 130 108 141 111Z")}
      {p(coral, "M101 107L140 108 147 104 138 114 123 111 112 112Z")}
      {p(pale, "M101 107L103 116 96 116 91 106Z")}
      {p(amber, "M93 104L98 115 88 119 77 134 70 135 74 119 83 101Z")}
      {p(ink, "M83 100L70 135H66L68 123 77 99Z")}
      {p(
        ink,
        "M207 53L234 72 252 52 251 49 258 41 265 42 263 52 255 57 243 80 233 86 208 74Z",
      )}
      {p(warm, "M225 60L234 70 250 53 257 53 239 78 232 79 219 72Z")}
      {p(coral, "M233 69L250 50 253 46 258 43 264 45 260 49 255 51 240 70Z")}
      {/* Ближня нога */}
      {p(
        ink,
        "M140 80L157 86 192 84 221 92 229 100 220 121 196 157 198 163 214 170 211 173 178 172 180 159 190 142 194 123 207 108 181 112 146 101Z",
      )}
      {p(
        warm,
        "M199 97L219 95 226 101 210 124 194 155 183 155 192 134 195 121 210 106 202 107Z",
      )}
      {p(
        coral,
        "M197 95L218 92 225 99 209 105 206 100 196 100ZM199 118L218 106 210 115 194 142 190 143 194 126Z",
      )}
      {p(pale, "M187 147L199 150 194 161 182 159Z")}
      {p(amber, "M181 156L194 158 202 165 214 168 213 172H178Z")}
      {p(ink, "M177 170H213L215 174H176ZM186 161L199 166H191Z")}
      {p("#0B4145", "M151 84L178 74 203 92 192 113 177 108 171 117 143 107Z")}
      {p(
        mint,
        "M147 84L165 91 148 106 169 98 146 111 139 107ZM190 91L200 93 193 111Z",
      )}
      {rake(mint, 161, 107, 6, 10)}
      {/* Голова, козирок, футболка */}
      {p(
        warm,
        "M201 48L210 34 209 22 225 15 235 24 234 33 238 39 234 40 230 48 220 46 214 56Z",
      )}
      {p(coral, "M216 32L231 25 233 34 237 39 232 40 229 45 223 40 216 38Z")}
      {p(
        ink,
        "M208 38L203 24 214 12 230 13 235 26 222 27 222 34 217 31 213 35 217 39 212 39ZM224 40L232 41 231 49 222 48 217 40ZM224 30L236 28 234 34 228 35Z",
      )}
      {p(amber, "M201 27Q198 11 220 9Q230 9 235 20L247 21 238 25Z")}
      {p(white, "M203 19L212 11 226 11 216 14Z")}
      {p(
        scarlet,
        "M148 81L161 69 172 51 195 40 206 40 220 51 225 64 205 74 192 91 173 91Z",
      )}
      {p(warm, "M149 80L188 46 203 40 216 51 210 64 174 79 182 87Z")}
      {p(
        amber,
        "M166 65L176 49 199 39 208 41 200 46 185 48ZM188 83L211 69 199 84 188 90 176 88Z",
      )}
      {p(white, "M160 72L172 60 177 67 171 65ZM203 58L216 52 222 56 215 55Z")}
      {p(
        warm,
        "M190 47L172 47 145 56 139 61 130 86 123 92 115 91 117 82 123 80 133 53 140 47 173 38 196 38Z",
      )}
      {p(
        pale,
        "M137 49L169 38 186 37 174 42 141 52 129 71ZM118 82L122 82 119 88Z",
      )}
      {p(scarlet, "M168 36Q200 30 199 48L187 55 169 54Z")}
      {p(amber, "M167 36L187 34 197 39 172 42 168 53Z")}
      {cut(
        white,
        "M115 61L94 63M124 67L82 71M101 97L52 103M105 100L76 105",
        1.5,
      )}
    </>
  );
}
function Food() {
  const tomato = (x: number, y: number, r: number) => (
    <g transform={at(x, y, r / 20, x)}>
      {circle(0, 0, 21, scarlet)}
      {circle(-1, -1, 19, coral)}
      {circle(-1, -1, 15, scarlet)}
      {times(4, (i) => (
        <g transform={"rotate(" + 90 * i + ")"}>
          {p(warm, "M-7-11Q0-17 7-11L0-4Z")}
          {cut(sun, "M-4-11L-3-9M0-13V-10M4-11L3-9", 1.7)}
        </g>
      ))}
      {p(pale, "M0-13L3-3 14-2 3 2 0 13 -2 1 -12 0 -2-2Z")}
    </g>
  );
  const cuke = (x: number, y: number) => (
    <g transform={at(x, y, 1, x)}>
      {circle(0, 0, 18, dark)}
      {circle(-1, -1, 15, "#B6DB62")}
      {circle(-2, -2, 11, pale)}
      {times(6, (i) => (
        <g transform={"rotate(" + i * 60 + ")"}>
          {p(leaf, "M-1-5Q-2-12 0-11Q4-9-1-5")}
        </g>
      ))}
    </g>
  );
  return (
    <>
      {circle(196, 80, 73, "#31532C")}
      {bough(112, 143, 1.26, -53, "#C9EA69", leaf)}
      {bough(125, 148, 0.75, -81, mint, dark)}
      {bough(281, 134, 0.78, 45, leaf, mint)}
      {p(dark, "M29 143L136 127 257 141 330 151 210 169 67 158Z")}
      {rake(ink, 62, 154, 45, 8, 4)}
      {p(
        ink,
        "M68 80L294 78Q280 146 217 157L214 170Q175 182 137 170L135 157Q80 139 68 80Z",
      )}
      {p(pale, "M69 84H292Q282 143 200 160L139 158Q81 144 69 84Z")}
      {p(leaf, "M69 84L205 97Q200 148 144 158Q81 144 69 84Z")}
      {p(dark, "M72 95L275 97 239 115Q134 151 72 95Z")}
      {p(mint, "M142 161Q177 168 212 161L211 168Q176 176 143 168Z")}
      <ellipse cx="181" cy="81" rx="114" ry="40" fill={white} />
      <ellipse cx="181" cy="82" rx="109" ry="35" fill={ink} />
      {bough(116, 75, 0.62, -21, leaf, mint)}
      {bough(208, 86, 0.78, 28, "#A8CE51", leaf)}
      {bough(149, 88, 0.78, 11, "#AEDA4D", leaf)}
      {p(amber, "M117 81Q151 35 193 65L240 90 218 112 163 115Z")}
      {times(77, (i) => (
        <g
          transform={at(
            179 + 43 * Math.sin(i * 7.12) * Math.sqrt(i / 77),
            87 + 24 * Math.cos(i * 7.12) * Math.sqrt(i / 77),
            1,
            i * 39,
          )}
        >
          <ellipse
            rx="4.5"
            ry="2"
            fill={[white, pale, "#E88631"][i % 3] ?? pale}
          />
        </g>
      ))}
      {cuke(225, 64)}
      {cuke(242, 74)}
      {cuke(260, 83)}
      {tomato(110, 73, 21)}
      {tomato(136, 63, 18)}
      {tomato(136, 92, 21)}
      {p("#8AB94C", "M184 109Q209 66 240 86L256 104Q231 116 184 115Z")}
      {p("#DBE67A", "M190 112Q215 72 240 87L250 103 233 108Q232 91 210 113Z")}
      {cut("#5D9533", "M200 110Q222 78 239 96M213 109Q229 92 235 103", 1.8)}
      <g transform={at(181, 61, 1, -24)}>
        <ellipse rx="29" ry="22" fill={white} />
        <ellipse cx="8" cy="2" rx="15" ry="14" fill={warm} />
        {circle(9, 0, 13, amber)}
        {p(sun, "M0-8L8-11 13-7 6-7 0 0Z")}
      </g>
      {cut(
        ink,
        "M165 89l-4-2M166 99l-2-4M182 92l1 4M178 102l-3 1M153 68l-2-3",
        1.8,
      )}
      {p(white, "M67 82C81 126 272 130 295 82Q278 119 181 121Q78 120 67 82Z")}
      {cut(ink, "M88 128Q173 171 268 127", 1.7)}
      {times(13, (i) => (
        <g
          transform={at(
            106 + i * 12,
            132 + 14 * Math.sin((Math.PI * i) / 12),
            1,
            (6 - i) * -2,
          )}
        >
          {p(ink, "M-6 0L0-4 6 0V2L0-1 -6 2Z")}
        </g>
      ))}
      {p(amber, "M210 73L325 17 328 23 210 75ZM217 84L340 42 342 48 217 86Z")}
      {p(ink, "M211 75L328 23 328 25ZM217 86L342 48 340 50Z")}
      {p(sun, "M209 73L325 17 326 19ZM217 84L340 42 341 44Z")}
      {tomato(275, 146, 16)}
      {bough(271, 142, 0.46, 63, "#A9D956", leaf)}
    </>
  );
}
function Vista({
  kind,
  season,
  grain,
}: {
  kind: Kind;
  season: string;
  grain: string;
}) {
  const last = kind === "final",
    winter = season === "winter",
    summer = season === "summer",
    autumn = season === "autumn";
  const light = winter
    ? "#CAEFF3"
    : autumn
      ? "#FFB07C"
      : summer
        ? "#D3E779"
        : "#FFD4C8";
  const water = winter ? sky : autumn ? coral : summer ? mint : "#98DFCD";
  const mountain = last ? "#275966" : "#521F35";
  const shadow = last ? "#132E3D" : "#391F2F";
  const sx = last ? 213 : 178;
  const moon = last ? light : sun;
  return (
    <>
      {circle(sx, last ? 68 : 55, 38, moon)}
      {last &&
        times(31, (i) =>
          circle(
            55 + ((i * 49) % 260),
            8 + ((i * 151) % 47),
            i % 5 ? 0.7 : 1.25,
            pale,
          ),
        )}
      {p(
        last ? sky : pale,
        "M48 69L95 66 137 69 94 68 95 70ZM191 44L245 41 278 43 219 46ZM251 61L298 59 327 62Z",
      )}
      {flock(79, 37, 0.8, white)}
      {p(
        mountain,
        "M10 107L61 69 93 80 121 62 139 74 180 46 233 81 281 63 347 104 300 145 174 174 66 141Z",
      )}
      {p(
        light,
        "M29 94L61 69 92 80 61 75 56 85 51 81ZM81 105L180 46 249 95 187 61 196 73 178 65 151 85 163 68ZM261 76L281 63 307 78 285 72 288 83 276 71Z",
      )}
      {p(last ? sky : coral, "M46 125L180 75 270 114 180 90 82 137Z")}
      {p(grain, "M61 124L180 75 167 94 86 134Z")}
      {p(
        shadow,
        "M18 117L93 101 125 115 173 102 204 116 272 89 339 121 260 147 180 179 74 144Z",
      )}
      {p(water, "M96 120H265L198 132 256 141 177 176 114 151 172 139Z")}
      {p(
        moon,
        "M170 121L221 123 185 126 203 130 166 133 211 137 178 141 225 146 171 157 191 146 157 141 184 136 151 133 183 129 146 127Z",
      )}
      {p(
        mountain,
        "M73 125L171 135 113 146 183 154 171 174 57 133ZM218 151L257 135 218 132 308 113 283 134Z",
      )}
      {times(9, (i) =>
        pine(
          31 + i * 12,
          127 - (i % 3) * 2,
          72 - i * 7 + ((i * 13) % 20),
          shadow,
        ),
      )}
      {times(9, (i) =>
        pine(318 - i * 11, 127 - (i % 3), 62 - i * 6 + (i % 4) * 8, shadow),
      )}
      {last && (
        <g>
          {p(ink, "M138 139H173L165 145H147Z")}
          {cut(ink, "M157 113V140", 1.5)}
          {p(amber, "M156 110V137H139ZM159 119L168 137H159Z")}
        </g>
      )}
      {!last && (
        <>
          {bough(85, 149, 1.19, -25, light, autumn ? warm : leaf)}
          {bough(105, 159, 0.94, 6, winter ? white : coral, plum)}
          {bough(266, 155, 0.92, 36, light, plum)}
          <g transform="translate(241 27) rotate(9)">
            {circle(0, 0, 10, light)}
            {cut(shadow, "M0 14V134", 3)}
            {times(7, (i) => (
              <g transform={at(0, 29 + i * 15, 0.52 + i * 0.095)}>
                {p(
                  i % 2 ? light : amber,
                  winter
                    ? "M0 0L-42 20 -37 9 0-7Z"
                    : autumn
                      ? "M0 0Q-2 26-34 27Q-28 4 0 0Z"
                      : "M1 0Q-29-3-36-22Q-10-22 1 0Z",
                )}
                {p(
                  i % 2 ? warm : coral,
                  winter
                    ? "M0 0L42 20 37 9 0-7Z"
                    : autumn
                      ? "M0 0Q2 26 34 27Q28 4 0 0Z"
                      : "M-1 0Q29-3 36-22Q10-22-1 0Z",
                )}
              </g>
            ))}
          </g>
        </>
      )}
      {last && bough(306, 135, 0.59, 43, sky, mountain)}
    </>
  );
}
export function StoryPrint({ kind, season = "neutral" }: Props) {
  const id = "grain" + useId().replace(/[^a-zA-Z0-9]/g, "");
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="100%"
      height="100%"
      viewBox="0 0 360 188"
      preserveAspectRatio="xMidYMid meet"
      focusable="false"
      aria-hidden="true"
      style={{ display: "block" }}
    >
      <defs>
        <pattern
          id={id}
          width="4"
          height="8"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(33)"
        >
          <path fill={ink} d="M0 0H1.5V8H0Z" />
        </pattern>
      </defs>
      {kind === "strength" ? (
        <Strength />
      ) : kind === "finyk" ? (
        <Market />
      ) : kind === "fizruk" ? (
        <Run />
      ) : kind === "nutrition" ? (
        <Food />
      ) : (
        <Vista kind={kind} season={season} grain={"url(#" + id + ")"} />
      )}
    </svg>
  );
}
