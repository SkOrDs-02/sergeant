import type { ReactNode } from "react";
import { Icon } from "@shared/components/ui/Icon";
import {
  ModuleBottomNav,
  type ModuleBottomNavItem,
} from "@shared/components/ui/ModuleBottomNav";
import { messages } from "@shared/i18n/uk";
// `RoutineMainTab` живе у `../context/RoutineCalendarContext` (там решта
// routine view-state типів). Імпортуємо звідти, щоб не дублювати оголошення
// (aislop `ai-slop/duplicate-type-declaration`).
import type { RoutineMainTab } from "../context/RoutineCalendarContext";

interface RoutineNavItem extends ModuleBottomNavItem {
  id: RoutineMainTab;
  icon: ReactNode;
}

const NAV: readonly RoutineNavItem[] = [
  {
    id: "calendar",
    label: "Огляд",
    panelId: "routine-panel-calendar",
    icon: <Icon name="grid" size={22} strokeWidth={1.6} />,
  },
  {
    // Керування звичками переїхало сюди з Налаштувань 2026-08-03 —
    // див. `RoutineHabitsPanel.tsx`. Порядок у смузі навмисно
    // «Огляд → Звички → Статистика»: спершу що робити сьогодні, потім
    // із чого цей список складається, і аж тоді підсумки.
    id: "habits",
    label: messages.routine.habitsTab.label,
    panelId: "routine-panel-habits",
    icon: (
      <svg
        width="22"
        height="22"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
      >
        <path d="m3 7 2 2 3-3" />
        <path d="m3 15 2 2 3-3" />
        <line x1="12" y1="8" x2="21" y2="8" />
        <line x1="12" y1="16" x2="21" y2="16" />
      </svg>
    ),
  },
  {
    id: "stats",
    label: "Статистика",
    panelId: "routine-panel-stats",
    icon: (
      <svg
        width="22"
        height="22"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
      >
        <line x1="6" y1="20" x2="6" y2="12" />
        <line x1="12" y1="20" x2="12" y2="4" />
        <line x1="18" y1="20" x2="18" y2="9" />
      </svg>
    ),
  },
];

/**
 * Порядок вкладок для нижньої навігації та горизонтального свайпу
 * (`SwipePages`) — один список, щоб жест і смужка табів рухались в один бік.
 */
export const ROUTINE_TAB_IDS: readonly RoutineMainTab[] = NAV.map(
  (item) => item.id,
);

/** Назва вкладки для видимого h1 сторінки: та сама, що в нижній навігації. */
export function routineTabLabel(tab: RoutineMainTab): string {
  return NAV.find((item) => item.id === tab)?.label ?? "";
}

export interface RoutineBottomNavProps {
  mainTab: RoutineMainTab;
  onSelectTab: (tab: RoutineMainTab) => void;
}

export function RoutineBottomNav({
  mainTab,
  onSelectTab,
}: RoutineBottomNavProps) {
  return (
    <ModuleBottomNav
      items={NAV}
      activeId={mainTab}
      onChange={(id) => onSelectTab(id as RoutineMainTab)}
      module="routine"
      role="tablist"
      ariaLabel={messages.nav.routineSections}
    />
  );
}
