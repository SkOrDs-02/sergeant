/**
 * Last validated: 2026-12-26
 * Status: Active
 *
 * «Записати» над полем чату: витрата, їжа, звичка. Кнопка вставляє початок
 * фрази в поле і ставить фокус, решту людина дописує сама. Питання про записи
 * живуть у порожній бесіді (`ChatStarters`), тут їх немає (рішення власника
 * 2026-12-26).
 */
import { useId, useState } from "react";
import { getQuickActionCapabilities } from "@sergeant/shared";
import { Button } from "@shared/components/ui/Button";
import { messages } from "@shared/i18n/uk";
import { readActiveModules } from "@shared/lib/modules/moduleFacts";

interface ChatQuickActionsProps {
  /** Чи в стрімі / завантаженні відповіді. */
  loading: boolean;
  online: boolean;
  /** Вставляє початок фрази в поле і фокусує його. */
  onPrefill: (prompt: string) => void;
}

const RECORD_ACTIONS = getQuickActionCapabilities();

export function ChatQuickActions({
  loading,
  online,
  onPrefill,
}: ChatQuickActionsProps) {
  const titleId = useId();
  const [active] = useState(readActiveModules);
  const actions = RECORD_ACTIONS.filter((a) => active.includes(a.module));
  if (actions.length === 0) return null;

  // Стеля висоти з власним скролом: при 200% кореневого тексту кнопки
  // переносяться, і композер виштовхував би шапку з «Закрити чат» за
  // верхній край (bv-chat-large-text).
  return (
    <div
      className="flex max-h-[30dvh] shrink-0 flex-wrap items-center gap-2 overflow-y-auto overscroll-contain px-4 pb-1 pt-2"
      role="group"
      aria-labelledby={titleId}
    >
      <span id={titleId} className="text-style-label text-muted">
        {messages.hub.chatQuickActions}
      </span>
      {actions.map((a) => (
        <Button
          key={a.id}
          variant="outline"
          className="px-3"
          data-testid={`chat-quick-action-${a.id}`}
          aria-label={a.label}
          disabled={loading || !online}
          onClick={() => onPrefill(a.prompt)}
        >
          {a.shortLabel}
        </Button>
      ))}
    </div>
  );
}
