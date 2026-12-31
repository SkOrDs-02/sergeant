// Status: Active
import { useEffect, useRef } from "react";

const SHORTCUT_ACTIONS = new Set([
  "add_expense",
  "set_budget",
  "view_analytics",
  "connect_bank",
]);

export function useFinykShortcutAction(
  action: string | null | undefined,
  run: (action: string) => void,
): void {
  const previous = useRef<string | null | undefined>(null);

  useEffect(() => {
    if (!action || !SHORTCUT_ACTIONS.has(action)) {
      previous.current = action;
      return;
    }
    if (previous.current === action) return;
    previous.current = action;

    let pending = true;
    void Promise.resolve().then(() => {
      if (!pending) return;
      pending = false;
      run(action);
    });

    return () => {
      if (!pending) return;
      pending = false;
      // Дію ще не виконано, тож наступний ефект може прийняти її повторно.
      previous.current = null;
    };
  }, [action, run]);
}
