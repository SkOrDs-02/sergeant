import { useCallback, useState } from "react";
import {
  clearPendingPwaAction,
  readPendingPwaAction,
  rememberPwaAction,
} from "../app/pwaAction";

export type PwaAction =
  | "scan_receipt"
  | "scan_barcode"
  | "log_past_workout"
  | "add_expense"
  | "start_workout"
  | "add_meal"
  | "add_meal_photo"
  | "add_habit"
  | "set_budget"
  | "view_analytics"
  | "connect_bank";

// The last three are Фінік checklist steps. Without them here `useAppEffects`
// dropped the step's action and every step opened Огляд.
const VALID_ACTIONS = new Set<PwaAction>([
  "scan_receipt",
  "scan_barcode",
  "log_past_workout",
  "add_expense",
  "start_workout",
  "add_meal",
  "add_meal_photo",
  "add_habit",
  "set_budget",
  "view_analytics",
  "connect_bank",
]);

function isPwaAction(value: string | null): value is PwaAction {
  return value != null && (VALID_ACTIONS as Set<string>).has(value);
}

export interface PwaActions {
  pwaAction: PwaAction | null;
  setPwaAction: (value: PwaAction | null) => void;
  clearPwaAction: () => void;
  validActions: Set<PwaAction>;
}

export function usePwaActions(searchParams: URLSearchParams): PwaActions {
  const [pwaAction, setAction] = useState<PwaAction | null>(() => {
    const fromUrl = searchParams.get("action");
    if (isPwaAction(fromUrl)) {
      rememberPwaAction(fromUrl);
      return fromUrl;
    }
    const pending = readPendingPwaAction();
    return isPwaAction(pending) ? pending : null;
  });

  const setPwaAction = useCallback((value: PwaAction | null) => {
    if (value) rememberPwaAction(value);
    else clearPendingPwaAction();
    setAction(value);
  }, []);

  const clearPwaAction = useCallback(() => {
    setPwaAction(null);
    if (!pwaAction || typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (url.searchParams.get("action") !== pwaAction) return;
    url.searchParams.delete("action");
    try {
      window.history.replaceState(window.history.state, "", url);
    } catch {
      // Браузер може заблокувати зміну історії. Дію вже знято з черги.
    }
  }, [pwaAction, setPwaAction]);

  return {
    pwaAction,
    setPwaAction,
    clearPwaAction,
    validActions: VALID_ACTIONS,
  };
}
