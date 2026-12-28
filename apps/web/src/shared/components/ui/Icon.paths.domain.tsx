/**
 * Domain icon paths (finance, fitness, nutrition, calendar, charts).
 * Виокремлено з Icon.tsx (initiative 0001 Phase 2 — module decomposition).
 */

import type { ReactNode } from "react";

export const DOMAIN_PATHS: Record<string, ReactNode> = {
  // Finance
  "credit-card": (
    <>
      <rect x="2" y="5" width="20" height="14" rx="2" />
      <line x1="2" y1="10" x2="22" y2="10" />
    </>
  ),
  "piggy-bank": (
    <>
      <path d="M19 5c-1.5 0-2.8 1.4-3 2-3.5-1.5-7.5-.5-10.5 1.5C4 10 3 12 3 13.5c0 1.5 1 3 2 4 .5.5 1 1 1 1.5v1h3v-1.5c1 .5 2 .5 3 .5s2 0 3-.5v1.5h3v-1c0-.5.5-1 1-1.5s1-1.5 1-3c0-2-1.5-4-3-5-.5-1-.5-2 0-2.5l-1-1.5z" />
    </>
  ),
  "hand-coins": (
    <>
      <circle cx="8" cy="7" r="4" />
      <path d="M3 21v-1a5 5 0 0 1 10 0v1" />
      <circle cx="17" cy="9" r="3" />
      <circle cx="17" cy="15" r="3" />
    </>
  ),
  wallet: (
    <>
      <path d="M20 12V8H6a2 2 0 0 1-2-2c0-1.1.9-2 2-2h12v4" />
      <path d="M4 6v12a2 2 0 0 0 2 2h14v-4" />
      <path d="M18 12a2 2 0 0 0-2 2c0 1.1.9 2 2 2h4v-4z" />
    </>
  ),
  calculator: (
    <>
      <rect x="4" y="2" width="16" height="20" rx="2" />
      <line x1="8" y1="6" x2="16" y2="6" />
      <line x1="16" y1="14" x2="16" y2="18" />
      <line x1="8" y1="14" x2="8.01" y2="14" />
      <line x1="12" y1="14" x2="12.01" y2="14" />
      <line x1="8" y1="18" x2="8.01" y2="18" />
      <line x1="12" y1="18" x2="12.01" y2="18" />
    </>
  ),
  // Fitness
  dumbbell: (
    <>
      <rect x="4" y="8" width="4" height="8" rx="1" />
      <rect x="16" y="8" width="4" height="8" rx="1" />
      <path d="M2 12h2M20 12h2M8 12h8" />
    </>
  ),
  // Фігура людини: вхід в атлас мʼязів.
  body: (
    <>
      <circle cx="12" cy="4" r="2" />
      <path d="M5.5 13.5 8 8.5h8l2.5 5" />
      <path d="M9 8.5v13M15 8.5v13M9 15h6" />
    </>
  ),
  activity: <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />,
  scale: (
    <>
      <path d="M16 16l3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1z" />
      <path d="M2 16l3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1z" />
      <path d="M7 21h10" />
      <path d="M12 3v18" />
      <path d="M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2" />
    </>
  ),
  ruler: (
    <>
      <path d="M21.3 8.7l-9.6 9.6c-.4.4-1 .4-1.4 0L4.7 13c-.4-.4-.4-1 0-1.4l9.6-9.6c.4-.4 1-.4 1.4 0l5.6 5.6c.4.4.4 1 0 1.4z" />
      <path d="M7.5 10.5l2 2" />
      <path d="M10.5 7.5l2 2" />
      <path d="M13.5 4.5l2 2" />
      <path d="M4.5 13.5l2 2" />
    </>
  ),
  target: (
    <>
      <circle cx="12" cy="12" r="10" />
      <circle cx="12" cy="12" r="6" />
      <circle cx="12" cy="12" r="2" />
    </>
  ),
  // Nutrition
  utensils: (
    <>
      <path d="M3 2v7c0 1.1.9 2 2 2h2v11M7 2v13M17 2v20M21 15V2a4 4 0 0 0-4 4v7c0 1.1.9 2 2 2z" />
    </>
  ),
  droplet: <path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z" />,
  "shopping-cart": (
    <>
      <circle cx="9" cy="21" r="1" />
      <circle cx="20" cy="21" r="1" />
      <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6" />
    </>
  ),
  package: (
    <>
      <line x1="16.5" y1="9.4" x2="7.5" y2="4.21" />
      <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
      <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
      <line x1="12" y1="22.08" x2="12" y2="12" />
    </>
  ),
  // Calendar / time
  bell: (
    <>
      <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
    </>
  ),
  calendar: (
    <>
      <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
      <line x1="16" y1="2" x2="16" y2="6" />
      <line x1="8" y1="2" x2="8" y2="6" />
      <line x1="3" y1="10" x2="21" y2="10" />
    </>
  ),
  "calendar-check": (
    <>
      <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
      <line x1="16" y1="2" x2="16" y2="6" />
      <line x1="8" y1="2" x2="8" y2="6" />
      <line x1="3" y1="10" x2="21" y2="10" />
      <polyline points="9 16 11 18 15 14" />
    </>
  ),
  "calendar-plus": (
    <>
      <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
      <line x1="16" y1="2" x2="16" y2="6" />
      <line x1="8" y1="2" x2="8" y2="6" />
      <line x1="3" y1="10" x2="21" y2="10" />
      <line x1="12" y1="14" x2="12" y2="18" />
      <line x1="10" y1="16" x2="14" y2="16" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="10" />
      <polyline points="12 6 12 12 16 14" />
    </>
  ),
  // Charts / trends
  "trending-up": (
    <>
      <polyline points="3 17 9 11 13 15 21 7" />
      <polyline points="14 7 21 7 21 14" />
    </>
  ),
  "trending-down": (
    <>
      <polyline points="3 7 9 13 13 9 21 17" />
      <polyline points="14 17 21 17 21 10" />
    </>
  ),

  // ═══════════════════════════════════════════════════════════════════════
  // SERGEANT v2 REDESIGN ICONS (2026-05, PR-3).
  // Domain glyphs for transaction categories (briefcase/truck/coffee),
  // fitness actions (run, play/pause), nutrition (egg), tools (pen, scanner).
  // ═══════════════════════════════════════════════════════════════════════

  // `briefcase` — work / business transaction category.
  briefcase: (
    <>
      <rect x="2" y="7" width="20" height="14" rx="2" ry="2" />
      <path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16" />
    </>
  ),
  // `truck` — delivery / shipping category.
  truck: (
    <>
      <path d="M8 6v6M15 6v6M2 12h19.6M18 18h3s.5-1.7.8-2.8.2-.8.2-1.2-.1-.8-.2-1.2l-1.4-5C20.1 6.8 19.1 6 18 6H4a2 2 0 0 0-2 2v10h3" />
      <circle cx="7" cy="18" r="2" />
      <path d="M9 18h5" />
      <circle cx="16" cy="18" r="2" />
    </>
  ),
  // `coffee` — coffee/cafe transaction category. Insights flag heavy
  // coffee spend with this glyph.
  coffee: (
    <>
      <path d="M17 8h1a4 4 0 0 1 0 8h-1M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4z" />
      <line x1="6" y1="1" x2="6" y2="4" />
      <line x1="10" y1="1" x2="10" y2="4" />
      <line x1="14" y1="1" x2="14" y2="4" />
    </>
  ),
  // `run` — fitness / running activity (Fizruk module).
  run: (
    <>
      <circle cx="14" cy="5" r="2" />
      <path d="M6 20l3-5 4 1 2-4 4 3M9 9l2-2 3 1 2 3" />
    </>
  ),
  // `pen` — edit / annotate (alternative to Lucide `edit-2`).
  pen: (
    <path d="M12 19l7-7 3 3-7 7-3-3zM18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z" />
  ),
  // `egg` — nutrition: dairy/protein category.
  egg: <path d="M12 3c-4 0-7 6-7 11a7 7 0 0 0 14 0c0-5-3-11-7-11z" />,
  // Гліф нижче додано 2026-08-29 разом із розширенням каталогу комори
  // (спека `pantry-generic-names.md`): соуси під `droplet` не відрізнялись
  // від бакалії. Парний йому `snowflake` знято 2026-09-01 разом із
  // категорією «Заморожене»: заморожене стало МІСЦЕМ, а не смаком
  // (спека `pantry-storage-places.md` §6), і категорії під нього немає.
  // `bottle` — nutrition: sauces category.
  bottle: (
    <>
      <path d="M10 2h4v3.5c0 .9.3 1.4.9 2.1l.7.9c.9 1 1.4 2.3 1.4 3.6V19a3 3 0 0 1-3 3h-4a3 3 0 0 1-3-3v-6.9c0-1.3.5-2.6 1.4-3.6l.7-.9c.6-.7.9-1.2.9-2.1V2z" />
      <path d="M7 13h10" />
    </>
  ),
  // `jar` — nutrition: spreads category (додано 2026-10-01, коли горіхові й
  // шоколадні пасти виїхали зі «Соусів та паст» у власну категорію; `bottle`
  // лишився соусам). Банка з кришкою й етикеткою.
  jar: (
    <>
      <rect x="6" y="3" width="12" height="3.5" rx="1" />
      <path d="M7 6.5V19a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2V6.5" />
      <path d="M7 11h10M7 16h10" />
    </>
  ),
  // Чотири гліфи нижче додано 2026-08-21 разом зі зняттям емодзі з
  // `@sergeant/nutrition-domain`: категорії комори й типи прийомів їжі
  // мали 🥕/🍎/🍗/🌾, і без цих іконок їх довелося б звести до
  // однакового generic-гліфа, тобто втратити розрізнення.
  // `apple` — nutrition: fruits & berries category, snack meal type.
  apple: (
    <>
      <path d="M12 8c-1.5-1.5-3-2-4.5-1.5C5.5 7.2 4 9.4 4 12.5 4 16.6 7 21 9.5 21c1 0 1.7-.5 2.5-.5s1.5.5 2.5.5c2.5 0 5.5-4.4 5.5-8.5 0-3.1-1.5-5.3-3.5-6-1.5-.5-3 0-4.5 1.5z" />
      <path d="M12 8V5a3 3 0 0 1 3-3" />
    </>
  ),
  // `carrot` — nutrition: vegetables category.
  carrot: (
    <>
      <path d="M3 21c4.5-.8 9-4 12-8L11 9C7 12 3.8 16.5 3 21z" />
      <path d="M15 13a4 4 0 0 0 5-5 4 4 0 0 0-5 5z" />
      <path d="M13 7a3 3 0 0 1 3-4" />
    </>
  ),
  // Три гліфи нижче додано 2026-08-31 разом із розширенням каталогу комори
  // з 13 до 17 категорій (спека `pantry-categorization.md`): риба виїхала
  // з мʼясної категорії й забрала з собою `fish`, а Бобові й Алкоголь
  // прийшли новими. `dumbbell` для Спортивного харчування вже був в
  // атласі, тож четвертого гліфа не знадобилось.
  // `drumstick` — nutrition: meat & poultry category.
  drumstick: (
    <>
      <circle cx="15.3" cy="8.7" r="5.4" />
      <path d="M11.5 12.5 8 16" />
      <circle cx="6.2" cy="16.6" r="1.9" />
      <circle cx="8.1" cy="18.5" r="1.9" />
    </>
  ),
  // `bean` — nutrition: legumes category.
  bean: (
    <>
      <path d="M18.5 5.5c2 2 2 5.6-.5 8.1-2.6 2.6-6.6 4.4-9.6 4.4a4.4 4.4 0 0 1-4.4-4.4c0-3 1.8-7 4.4-9.6 2.5-2.5 6.1-2.5 8.1-.5z" />
      <path d="M9 16c-1.5-1.5-1.5-4 0-6s4-3.5 5.5-3" />
    </>
  ),
  // `wine` — nutrition: alcohol category.
  wine: (
    <>
      <path d="M6 3h12l-.6 6a5.4 5.4 0 0 1-10.8 0z" />
      <path d="M6.3 8h11.4" />
      <path d="M12 14.4V21" />
      <path d="M8.5 21h7" />
    </>
  ),
  // `fish` — nutrition: fish & seafood category.
  fish: (
    <>
      <path d="M2 12c3-4 7-6 11-6s7 2 9 6c-2 4-5 6-9 6s-8-2-11-6z" />
      <path d="M18 12h.01" />
      <path d="M22 8l-4 4 4 4" />
    </>
  ),
  // `wheat` — nutrition: grains & bread category.
  wheat: (
    <>
      <path d="M12 22V9" />
      <path d="M12 9c0-2.5 1.5-4 3.5-4.5C15 7 13.8 8.6 12 9z" />
      <path d="M12 9c0-2.5-1.5-4-3.5-4.5C9 7 10.2 8.6 12 9z" />
      <path d="M12 15c0-2.5 1.5-4 3.5-4.5C15 13 13.8 14.6 12 15z" />
      <path d="M12 15c0-2.5-1.5-4-3.5-4.5C9 13 10.2 14.6 12 15z" />
    </>
  ),
  // `barcode` — product barcode scan action (Nutrition module).
  barcode: (
    <>
      <path d="M3 5v14M6 5v14M10 5v14M14 5v14M18 5v14M21 5v14" />
      <path d="M8 5v14M16 5v14" strokeWidth="1" />
    </>
  ),
  // `scanner` — barcode / photo scanner trigger (Nutrition module).
  scanner: (
    <>
      <rect x="2" y="6" width="20" height="14" rx="3" />
      <circle cx="12" cy="13" r="4" />
      <path d="M9 6V3h6v3" />
    </>
  ),
  // `play` — start workout / playback action (Fizruk module).
  play: <polygon points="5 3 19 12 5 21 5 3" />,
  // `pause` — pause workout / playback action (Fizruk module).
  pause: (
    <>
      <rect x="6" y="4" width="4" height="16" rx="1" />
      <rect x="14" y="4" width="4" height="16" rx="1" />
    </>
  ),
};
