/**
 * Last validated: 2026-06-15
 * Status: Active
 */
import { Icon } from "@shared/components/ui/Icon";
import { ModuleBottomNav } from "@shared/components/ui/ModuleBottomNav";
import { messages } from "@shared/i18n/uk";

const NAV = [
  {
    id: "start",
    label: "Огляд",
    icon: <Icon name="grid" size={22} strokeWidth={1.6} />,
  },
  {
    id: "pantry",
    label: "Комора",
    icon: <Icon name="jar" size={22} strokeWidth={1.6} />,
  },
  {
    id: "log",
    label: "Журнал",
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
      >
        <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
        <line x1="16" y1="2" x2="16" y2="6" />
        <line x1="8" y1="2" x2="8" y2="6" />
        <line x1="3" y1="10" x2="21" y2="10" />
        <line x1="8" y1="14" x2="10" y2="14" />
        <line x1="8" y1="18" x2="10" y2="18" />
        <line x1="13" y1="14" x2="16" y2="14" />
        <line x1="13" y1="18" x2="16" y2="18" />
      </svg>
    ),
  },
  {
    id: "menu",
    label: "Меню",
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
      >
        <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
        <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
        <line x1="9" y1="7" x2="15" y2="7" />
        <line x1="9" y1="11" x2="15" y2="11" />
      </svg>
    ),
  },
];

interface NutritionBottomNavProps {
  activePage: string;
  setActivePage: (id: string) => void;
}

export function NutritionBottomNav({
  activePage,
  setActivePage,
}: NutritionBottomNavProps) {
  return (
    <ModuleBottomNav
      items={NAV}
      activeId={activePage}
      onChange={setActivePage}
      module="nutrition"
      ariaLabel={messages.nav.nutritionSections}
    />
  );
}
