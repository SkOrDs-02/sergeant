/** @status Active */
import { createContext, useContext, useRef, type ReactNode } from "react";
import { useVisualKeyboardInset } from "@sergeant/shared";
import {
  useBottomInsetVar,
  BOTTOM_NAV_INSET_VAR,
  QUICK_ACTIONS_INSET_VAR,
  WORKOUT_BANNER_INSET_VAR,
} from "@shared/hooks/useBottomInsetVar";
import { Button } from "@shared/components/ui/Button";
import { Icon } from "@shared/components/ui/Icon";
import { messages } from "@shared/i18n/uk";

interface Actions {
  onRecord: () => void;
  onReceipt: () => void;
  onImport: () => void;
}
const EntryContext = createContext<Actions | null>(null);

// Діалоги живуть у модулі, а видимість кнопок залежить від сторінки
// (наприклад, від вибору кількох операцій).
export function FinykActionsProvider({
  value,
  children,
}: {
  value: Actions | null;
  children: ReactNode;
}) {
  return (
    <EntryContext.Provider value={value}>{children}</EntryContext.Provider>
  );
}

export function FinykQuickActions() {
  const actions = useContext(EntryContext);
  const keyboard = useVisualKeyboardInset(true) > 0;
  const row = useRef<HTMLDivElement>(null);
  useBottomInsetVar(row, QUICK_ACTIONS_INSET_VAR, !!actions && !keyboard);
  if (!actions) return null;
  const labels = messages.finyk.quickActions;
  return (
    // Поки клавіатура закривається, діалог уже повертає фокус на кнопку.
    // hidden заблокував би focus() навіть на змонтованій кнопці.
    <div
      ref={row}
      aria-hidden={keyboard || undefined}
      className={
        keyboard
          ? "h-0 shrink-0 overflow-hidden pointer-events-none"
          : "shrink-0 bg-bg"
      }
    >
      {/* Коли внизу йде тренування, резервуємо тільки простір над меню.
          Відступ у дочірньому блоці змінює висоту row і піднімає тост. */}
      <div
        className="mx-auto grid max-w-lg grid-cols-2 gap-2 px-4 pt-1"
        style={{
          paddingBottom: `calc(0.5rem + max(0px, var(${WORKOUT_BANNER_INSET_VAR}, 0px) - var(${BOTTOM_NAV_INSET_VAR}, 0px)))`,
        }}
      >
        <Button
          tabIndex={keyboard ? -1 : undefined}
          className="min-h-11 min-w-0 px-2"
          variant="outline"
          onClick={actions.onRecord}
        >
          <Icon name="plus" size={18} aria-hidden />
          {labels.record}
        </Button>
        <Button
          tabIndex={keyboard ? -1 : undefined}
          className="min-h-11 min-w-0 px-2"
          variant="outline"
          data-finyk-receipt=""
          onClick={actions.onReceipt}
        >
          <Icon name="file-text" size={18} aria-hidden />
          {labels.receipt}
        </Button>
      </div>
    </div>
  );
}

export function FinykDocuments() {
  const actions = useContext(EntryContext);
  if (!actions) return null;
  return (
    <Button
      variant="outline"
      size="sm"
      data-finyk-import=""
      onClick={actions.onImport}
    >
      <Icon name="upload" size="md" aria-hidden />
      {messages.finyk.quickActions.documents}
    </Button>
  );
}
