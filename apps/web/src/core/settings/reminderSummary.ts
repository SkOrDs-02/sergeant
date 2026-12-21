/** Status: Active */
export function reminderSummary(enabled: boolean) {
  if (!enabled) return "Нагадування вимкнені";
  if (typeof Notification === "undefined") return "Сповіщення недоступні";
  if (Notification.permission === "denied") return "Браузер блокує сповіщення";
  return Notification.permission === "granted"
    ? "Нагадування дозволені"
    : "Потрібен дозвіл";
}
