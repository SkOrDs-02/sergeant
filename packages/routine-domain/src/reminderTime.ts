/** Status: Active. Час нагадування в локальній добі. */
export function minutesOfDay(time: unknown): number | null {
  if (typeof time !== "string") return null;
  const parts = /^(\d{2}):(\d{2})$/.exec(time);
  if (!parts) return null;
  const hour = Number(parts[1]);
  const minute = Number(parts[2]);
  if (hour > 23 || minute > 59) return null;
  return hour * 60 + minute;
}

export function isReminderTime(time: unknown): time is string {
  return minutesOfDay(time) !== null;
}
