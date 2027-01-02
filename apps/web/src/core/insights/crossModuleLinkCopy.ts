/** Last validated: 2027-01-02. Status: Active. Підписи пари, спільні для картки, рядка й чернетки чату. */
import { pluralDays } from "@sergeant/shared";
import { messages } from "@shared/i18n/uk";
import type { CrossModuleLinkPole } from "./CrossModuleLinkCard";
import { WINDOW_DAYS } from "./crossModuleLinkTiers";

/** Назва пари метрик; без метрик (сторі, стара фікстура) стоять модулі. */
export function linkTitle(
  poleA: CrossModuleLinkPole,
  poleB: CrossModuleLinkPole,
): string {
  const copy = messages.crossModuleLink;
  const name = (p: CrossModuleLinkPole) =>
    p.metric ? copy.metricName[p.metric] : p.label;
  // «Сон і витрати», але «витрати й сон».
  const and = /[аеєиіїоуюя]$/.test(name(poleA)) ? "й" : "і";
  const title = copy.pairTitle
    .replace("{and}", and)
    .replace("{a}", name(poleA))
    .replace("{b}", name(poleB));
  return title.slice(0, 1).toUpperCase() + title.slice(1);
}

/** «10 днів із 60». */
export function daysOfWindow(observations: number): string {
  const n = Math.max(0, Math.round(observations));
  return messages.crossModuleLink.daysOfWindow
    .replace("{n}", String(n))
    .replace("{unit}", pluralDays(n))
    .replace("{window}", String(WINDOW_DAYS));
}
