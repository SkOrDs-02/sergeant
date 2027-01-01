/** Keep scheduled push and foreground timers on the same local calendar day. */
export function habitReminderPath(day: string, habitId?: string) {
  return (
    "/routine?routineDay=" +
    day +
    (habitId ? "&habit=" + encodeURIComponent(habitId) : "")
  );
}
/** A local group must never replace a mixed-module notification. */
export function habitGroupTag(day: string, time: string) {
  return "habits-" + day + "-" + time;
}
export function mealReminderPath(day: string) {
  return "/nutrition/log?date=" + day;
}
export function workoutReminderPath(day: string, templateId?: string | null) {
  return (
    "/fizruk?date=" +
    day +
    (templateId ? "&template=" + encodeURIComponent(templateId) : "")
  );
}
