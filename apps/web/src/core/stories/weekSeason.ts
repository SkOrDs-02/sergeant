/** Статус — Active. Календар обкладинки тижневого звіту. */
export type Season = "winter" | "spring" | "summer" | "autumn";

export interface WeekSeason {
  season: Season;
  /** Де тиждень стоїть усередині сезону: 0 на початку, 1 наприкінці. */
  growth: number;
  /** Полуденна висота сонця: 0 на зимове сонцестояння, 1 на літнє. */
  sunHeight: number;
}

const DAY_MS = 86_400_000;
const SEASON_DAYS = 92;
const SEASONS: readonly Season[] = ["winter", "spring", "summer", "autumn"];

/**
 * Сезон обкладинки за першим днем звітного тижня. Рахується лише з ключа
 * тижня, тож архівний дайджест виглядає так само, коли б його не відкрили.
 * `null`, якщо ключ не є справжньою датою: обкладинка тоді нейтральна.
 */
export function getWeekSeason(weekKey: string | undefined): WeekSeason | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(weekKey ?? "");
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const start = Date.UTC(year, month, day);
  const parsed = new Date(start);
  if (parsed.getUTCMonth() !== month || parsed.getUTCDate() !== day) {
    return null;
  }

  // Грудень відкриває зиму, тому рахунок місяців зсунуто на один.
  const shifted = (month + 1) % 12;
  const season = SEASONS[Math.floor(shifted / 3)];
  if (!season) return null;

  const seasonStart = Date.UTC(year, month - (shifted % 3), 1);
  const growth = Math.min(1, (start - seasonStart) / DAY_MS / SEASON_DAYS);

  // 22 грудня сонце найнижче; косинус дає плавний хід на весь рік.
  const sinceSolstice = (start - Date.UTC(year - 1, 11, 22)) / DAY_MS;
  const sunHeight = (1 - Math.cos((2 * Math.PI * sinceSolstice) / 365.25)) / 2;

  return { season, growth, sunHeight };
}
