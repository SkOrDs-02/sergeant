/** Last validated: 2027-01-02. Status: Active. Година доби числом у вигляд годинника. */
/** 21.5 → «21:30». */
export function formatClock(hours: number): string {
  const minutes = Math.round(hours * 60);
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
}
