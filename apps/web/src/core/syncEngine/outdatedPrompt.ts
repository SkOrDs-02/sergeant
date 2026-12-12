/**
 * Сервер відхилив `finyk_prefs` причиною `client_outdated` (рішення власника
 * 2026-11-29): запис прийшов повним рядком без `prefs_delta`, а на сервері вже
 * є злиті мітки, тобто цей клієнт старіший за бекенд. Просимо оновити
 * сторінку наявним промптом «Доступна нова версія» → «Оновити»
 * (`useSWUpdate` слухає `pwa-update-ready`), нового тексту не заводимо.
 *
 * Свіжа збірка шле дельту завжди, тож тут вона опиняється лише коли клієнт
 * відстав від сервера (після майбутнього підняття мінімуму). Старі вкладки
 * цього коду не мають і показати нічого не можуть: вони лише ставлять `rejected`.
 */
declare global {
  interface Window {
    __pwaUpdateReady?: boolean;
  }
}

export const CLIENT_OUTDATED_REASON = "client_outdated";

export function promptRefresh(
  reason: string,
  win: Window | undefined = typeof window === "undefined" ? undefined : window,
): boolean {
  if (reason !== CLIENT_OUTDATED_REASON || !win) return false;
  // Промпт уже піднято (SW або build-id hard-floor): другий раз не дублюємо.
  if (win.__pwaUpdateReady) return true;
  win.__pwaUpdateReady = true;
  try {
    win.dispatchEvent(new CustomEvent("pwa-update-ready"));
  } catch {
    /* промпт - підказка, а не шлях запису */
  }
  return true;
}
