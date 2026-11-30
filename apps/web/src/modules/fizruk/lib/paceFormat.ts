/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Темп у хв/км як «хв:с» (5:30), а не десятковим 5,5: людина мислить
 * хвилинами й секундами, а 5,5 читається як «5 хв 5 с».
 */
export function formatPaceMinKm(paceMinKm: number): string {
  if (!Number.isFinite(paceMinKm) || paceMinKm <= 0) return "—";
  let m = Math.floor(paceMinKm);
  let s = Math.round((paceMinKm - m) * 60);
  if (s >= 60) {
    m += 1;
    s = 0;
  }
  return `${m}:${String(s).padStart(2, "0")}`;
}
