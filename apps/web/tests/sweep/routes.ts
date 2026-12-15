// Status: Active. Маршрути браузерного аудиту.
import type { FtuxSeedMode } from "../utils/seedFTUX";
interface RouteCase {
  id: string;
  path: string;
  seed?: FtuxSeedMode;
}

export const ROUTES: readonly RouteCase[] = [
  // Hub shell
  { id: "HUB", path: "/" },
  { id: "HUB_REPORTS", path: "/?tab=reports" },
  { id: "HUB_SETTINGS_TAB", path: "/?tab=settings" },
  { id: "HUB_PRE_FTUX", path: "/", seed: "pre-ftux" },
  { id: "WELCOME", path: "/welcome", seed: "cold" },
  // Finyk — п'ять сторінок з finykRouter.ts
  { id: "FINYK_OVERVIEW", path: "/finyk" },
  { id: "FINYK_TRANSACTIONS", path: "/finyk/transactions" },
  { id: "FINYK_BUDGETS", path: "/finyk/budgets" },
  { id: "FINYK_ANALYTICS", path: "/finyk/analytics" },
  { id: "FINYK_ASSETS", path: "/finyk/assets" },
  // Fizruk — з fizrukRouter.ts
  { id: "FIZRUK_DASHBOARD", path: "/fizruk" },
  { id: "FIZRUK_ATLAS", path: "/fizruk/atlas" },
  { id: "FIZRUK_WORKOUTS", path: "/fizruk/workouts" },
  { id: "FIZRUK_PROGRESS", path: "/fizruk/progress" },
  { id: "FIZRUK_MEASUREMENTS", path: "/fizruk/measurements" },
  { id: "FIZRUK_PROGRAMS", path: "/fizruk/programs" },
  { id: "FIZRUK_BODY", path: "/fizruk/body" },
  { id: "FIZRUK_HISTORY", path: "/fizruk/history" },
  { id: "FIZRUK_CATALOG", path: "/fizruk/catalog" },
  { id: "FIZRUK_TEMPLATES", path: "/fizruk/templates" },
  // Nutrition — з nutritionRouter.ts
  { id: "NUTRITION_START", path: "/nutrition" },
  { id: "NUTRITION_PANTRY", path: "/nutrition/pantry" },
  { id: "NUTRITION_LOG", path: "/nutrition/log" },
  { id: "NUTRITION_MENU", path: "/nutrition/menu" },
  // Routine — з routineRouter.ts
  { id: "ROUTINE_CALENDAR", path: "/routine" },
  { id: "ROUTINE_HABITS", path: "/routine/habits" },
  { id: "ROUTINE_STATS", path: "/routine/stats" },
  // Core surfaces
  { id: "INSIGHTS", path: "/insights" },
  { id: "SETTINGS", path: "/settings" },
  { id: "ASSISTANT", path: "/assistant" },
  { id: "CHAT", path: "/chat" },
  { id: "PRICING", path: "/pricing" },
  { id: "SIGN_IN", path: "/sign-in" },
  { id: "STATUS", path: "/status" },
  { id: "NOT_FOUND", path: "/zzz-no-such-route" },
];
