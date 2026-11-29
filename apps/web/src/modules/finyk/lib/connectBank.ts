/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * «Підключити Monobank» з порожніх станів (рішення власника 2026-11-29:
 * де текст каже «підключи Monobank», там є кнопка).
 *
 * AI-CONTEXT: оверлей входу відкриває `FinykApp` лише на PWA-дію
 * `connect_bank`, тож порожні стани не тримають власного стану, а шлють ту
 * саму подію хабу, що й чекліст («Перші кроки»): `hub:open-module` з дією.
 * `hash` — поточна сторінка Фініка, щоб підключення не викидало людину на
 * Огляд. Якщо `FinykApp` одного дня отримає проп `onConnectBank`, цей
 * хелпер можна замінити ним і прибрати диспатч.
 */
import {
  HUB_OPEN_MODULE_EVENT,
  type HubOpenModuleDetail,
} from "@shared/lib/modules/hubNav";

function currentFinykPage(): string {
  if (typeof window === "undefined") return "";
  const m = /^\/finyk\/([^/?#]+)/.exec(window.location.pathname);
  return m?.[1] ?? "";
}

export function requestConnectBank(): void {
  try {
    window.dispatchEvent(
      new CustomEvent<HubOpenModuleDetail>(HUB_OPEN_MODULE_EVENT, {
        detail: {
          module: "finyk",
          hash: currentFinykPage(),
          action: "connect_bank",
          source: "other",
        },
      }),
    );
  } catch {
    /* noop — SSR / disabled CustomEvent */
  }
}
