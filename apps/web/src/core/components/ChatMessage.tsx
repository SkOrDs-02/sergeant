/**
 * Last validated: 2026-05-14
 * Status: Active
 */
import { memo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  navigateAfterDialogBack,
  takeDismissedEntryForNavigation,
} from "@shared/hooks/useHistoryDismiss";
import { cn } from "@shared/lib/ui/cn";
import { AssistantMessageBody } from "@shared/components/AssistantMessageBody";
import { speakReply, unlockCloudAudio } from "../lib/hubChatCloudSpeech";
import { stripAssistantIdLeaks } from "../lib/chatDisplayText";
import type { ChatMessage as ChatMessageData } from "../lib/hubChatUtils";
import type {
  ChatActionCard,
  ChatActionCardModule,
} from "../lib/hubChatActionCards";
import { DataResultCard } from "../hub/chat/components/DataResultCard";
import { hubChatStreamMessages as STREAM_COPY } from "@shared/i18n/uk.hubChatStream";
import {
  MessageAttachmentCards,
  MessageThumbs,
  type AttachmentCardChangeHandler,
} from "../hub/chat/attachments/MessageAttachments";

import { PendingActionsCard } from "../hub/chat/PendingActionsCard";
import type { PendingActionsAnswerHandler } from "../hub/chat/usePendingActions";

interface ChatMessageProps {
  message: ChatMessageData;
  onSpeak?: () => void;
  /**
   * «Ще раз» на відповіді, що обірвалась посеред стріму (С-1 (а)): шле те
   * саме питання. Без обробника (хід у польоті) кнопки немає.
   */
  onRetry?: (text: string) => void;
  /** Зміна стану картки вкладення (переглянуто, записано, відхилено). */
  onAttachmentCardChange?: AttachmentCardChangeHandler | undefined;
  /** Відповідь на картку дій, що чекають згоди. */
  onPendingActionsAnswer?: PendingActionsAnswerHandler | undefined;
}

/**
 * Куди веде картка + як підписано її модуль.
 *
 * WHY. До цього `card.module` на вебі не читав ніхто: картка була суто
 * інформаційною, і всі успішні виклики виглядали однаково — рамка кодує
 * статус (виконано / помилка / деструктивна дія), а не тему. Мобільний
 * клієнт із того самого поля вже будував deep link
 * (`hubChatActionCards.ts` → `deepLinkForCard`), тож асиметрія була
 * недоглядом, а не рішенням.
 *
 * `hub` тут навмисно відсутній: кросмодульні tool-и ведуть у хаб, а чат
 * уже в хабі — посилання «сюди ж» лише додає шуму.
 *
 * Посилання нейтральні: чат — поверхня H.1, модуль названо текстом.
 */
const MODULE_LINK: Partial<
  Record<ChatActionCardModule, { to: string; label: string; chip: string }>
> = {
  finyk: {
    to: "/finyk",
    label: "Фінік",
    chip: "bg-panel text-text",
  },
  fizruk: {
    to: "/fizruk",
    label: "Фізрук",
    chip: "bg-panel text-text",
  },
  routine: {
    to: "/routine",
    label: "Рутина",
    chip: "bg-panel text-text",
  },
  nutrition: {
    to: "/nutrition",
    label: "Їжа",
    chip: "bg-panel text-text",
  },
};

/**
 * Посилання «відкрити модуль» під карткою.
 *
 * Окремим елементом, а не кліком по всій картці: `ActionCard` уже містить
 * кнопку «Показати все», і вкладена інтерактивність зламала б і клавіатуру,
 * і скрін-рідер.
 */
function ModuleLink({ module }: { module: ChatActionCardModule }) {
  const navigate = useNavigate();
  const target = MODULE_LINK[module];
  if (!target) return null;
  return (
    <Link
      to={target.to}
      onClick={(event) => {
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey ||
          event.altKey
        )
          return;
        if (navigateAfterDialogBack(() => void navigate(target.to))) {
          event.preventDefault();
          return;
        }
        if (!takeDismissedEntryForNavigation()) return;
        event.preventDefault();
        void navigate(target.to, { replace: true });
      }}
      data-testid={`chat-card-link-${module}`}
      className={cn(
        "mt-1 inline-flex items-center gap-1 rounded-lg px-2 py-0.5",
        "text-style-caption font-medium transition-opacity hover:opacity-80",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/40",
        target.chip,
      )}
    >
      {target.label}
    </Link>
  );
}

/**
 * ActionCard — summarises a completed tool call.
 * Long summaries are clamped to 2 lines and expand on demand.
 *
 * AI-NOTE: гілки для `risky` тут немає навмисно. `ChatMessage` віддає
 * risky-картку у `ConfirmCard`, щойно статус `completed`, а risky+failed
 * потрапляє під failed-стиль — тобто «risky, але ще не виконано» станом
 * не існує. Попередня версія малювала для нього окремий бейдж і рамку
 * `warning/40`, які не могли відрендеритись жодного разу.
 */
function ActionCard({ card }: { card: ChatActionCard }) {
  const [expanded, setExpanded] = useState(false);
  const failed = card.status === "failed";

  return (
    <div
      data-testid={`chat-action-card-${card.toolName}`}
      role="status"
      aria-label={`${card.title}: ${card.summary}`}
      className={cn(
        "mt-2 flex items-start gap-2 rounded-panel border px-3 py-2",
        failed ? "bg-warning/10 border-warning/30" : "bg-panel border-line",
      )}
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 flex-wrap text-style-label font-semibold text-text">
          <span className="truncate">{card.title}</span>
        </div>

        {card.summary && (
          <>
            <div
              className={cn(
                "text-style-caption text-subtle mt-0.5 wrap-break-word",
                !expanded && "line-clamp-2",
              )}
            >
              {card.summary}
            </div>
            {card.summary.length > 120 && (
              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                aria-expanded={expanded}
                className="mt-0.5 inline-flex min-h-[44px] items-center rounded-lg text-style-caption text-text hover:underline transition-colors focus-ring"
              >
                {expanded ? "Показати менше" : "Показати все"}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/**
 * ConfirmCard — post-action confirmation for an action that needed the
 * user's confirmation. Full-width layout.
 *
 * AI-CONTEXT (рішення власника 2026-11-25, FULL-20261125-UX-1): `risky`
 * означає «потребувала підтвердження», а не «видалення». Danger-кольори й
 * кошик лише для `card.destructive` (видалення); створення/зміна після
 * підтвердження — нейтральна картка з галочкою.
 */
function ConfirmCard({ card }: { card: ChatActionCard }) {
  const destructive = card.destructive === true;
  return (
    <div
      data-testid={`chat-confirm-card-${card.toolName}`}
      data-destructive={destructive ? "true" : undefined}
      role="status"
      aria-label={`Виконано: ${card.title}`}
      className={cn(
        "mt-2 rounded-panel border overflow-hidden",
        destructive ? "border-danger/30 bg-danger/5" : "border-line bg-panel",
      )}
    >
      {/* Header row */}
      <div
        className={cn(
          "flex items-center gap-2 px-3 py-2 border-b",
          destructive ? "border-danger/20" : "border-line",
        )}
      >
        <span
          className={cn(
            "shrink-0",
            destructive ? "text-danger" : "text-subtle",
          )}
          aria-hidden
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            {destructive ? (
              <>
                <polyline points="3 6 5 6 21 6" />
                <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                <path d="M10 11v6M14 11v6" />
                <path d="M9 6V4h6v2" />
              </>
            ) : (
              <polyline points="20 6 9 17 4 12" />
            )}
          </svg>
        </span>
        <span
          className={cn(
            "text-style-label font-semibold flex-1 truncate",
            destructive ? "text-danger-strong dark:text-danger" : "text-text",
          )}
        >
          {card.title}
        </span>
        <span
          className={cn(
            "shrink-0 text-style-caption font-semibold rounded-lg px-1.5 py-0.5",
            destructive
              ? "text-danger-strong dark:text-danger bg-danger/10"
              : "text-subtle bg-panelHi",
          )}
        >
          Виконано
        </span>
      </div>
      {/* Summary */}
      {card.summary && (
        <p className="px-3 py-2 text-style-caption text-subtle leading-relaxed wrap-break-word">
          {card.summary}
        </p>
      )}
    </div>
  );
}

function ChatMessageImpl({
  message,
  onSpeak,
  onRetry,
  onAttachmentCardChange,
  onPendingActionsAnswer,
}: ChatMessageProps) {
  const { role, cards } = message;
  const text =
    role === "assistant" ? stripAssistantIdLeaks(message.text) : message.text;
  const interrupted = message.interrupted === true;
  const retryText =
    typeof message.retryText === "string" ? message.retryText : "";
  const isAssistant = role === "assistant";
  // Збій — не відповідь моделі. Своя заливка й `role="alert"`, щоб його не
  // читали як репліку асистента, і без TTS: озвучувати текст помилки нема сенсу.
  const isError = message.error === true;

  return (
    <div
      className={cn(
        "flex items-end gap-2",
        isAssistant ? "flex-row" : "flex-row-reverse",
      )}
    >
      <div
        {...(isError ? { role: "alert" as const } : {})}
        className={cn(
          "max-w-[82%] rounded-panel px-3.5 py-2.5 text-style-body leading-relaxed",
          isAssistant && isError
            ? "bg-danger/10 border border-danger/30 text-text rounded-bl-sm whitespace-normal"
            : isAssistant
              ? "bg-panel border border-line text-text rounded-bl-sm whitespace-normal"
              : "bg-panelHi text-text rounded-br-sm whitespace-pre-wrap",
        )}
      >
        {!isAssistant && <MessageThumbs value={message.attachmentThumbs} />}
        {isAssistant ? <AssistantMessageBody text={text} /> : text}
        {isAssistant && (
          <MessageAttachmentCards
            messageId={message.id}
            value={message.attachmentCards}
            onChange={onAttachmentCardChange}
          />
        )}
        {isAssistant &&
          cards &&
          cards.length > 0 &&
          cards.map((c) => (
            <div key={c.id}>
              {c.data ? (
                <DataResultCard
                  toolName={c.toolName}
                  result={c.summary}
                  failed={c.status === "failed"}
                  title={c.title}
                />
              ) : c.risky && c.status === "completed" ? (
                <ConfirmCard card={c} />
              ) : (
                <ActionCard card={c} />
              )}
              <ModuleLink module={c.module} />
            </div>
          ))}
        {isAssistant && (
          <PendingActionsCard
            value={message.pendingActions}
            onAnswer={(confirmed) =>
              onPendingActionsAnswer?.(message.id, confirmed)
            }
          />
        )}
        {isAssistant && interrupted && (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 text-style-caption text-muted">
            <span>{STREAM_COPY.interrupted}</span>
            {onRetry && retryText && (
              <button
                type="button"
                onClick={() => onRetry(retryText)}
                className="flex min-h-11 items-center font-medium text-text hover:underline focus-ring"
              >
                {STREAM_COPY.retry}
              </button>
            )}
          </div>
        )}
        {isAssistant && !isError && text && text.length > 3 && (
          <button
            type="button"
            onClick={() => {
              unlockCloudAudio();
              // Стан «говорю» вмикаємо, коли голос справді зазвучав:
              // природний голос спершу завантажується.
              speakReply(text, onSpeak ? { onStart: onSpeak } : {});
            }}
            className="mt-1.5 flex min-h-11 items-center text-style-label text-subtle hover:text-text transition-colors focus-ring"
            title="Озвучити"
            aria-label="Озвучити відповідь"
          >
            Озвучити
          </button>
        )}
      </div>
    </div>
  );
}

export const ChatMessage = memo(ChatMessageImpl);

export interface TypingIndicatorProps {
  /**
   * Що Сержант робить зараз (С-1 (б), рішення власника 2026-11-18): підпис
   * інструмента, поки клієнт його виконує. Без нього — нейтральне «Думаю…».
   */
  label?: string | null;
}

/**
 * Бульбашка очікування: крапки (лише без reduced-motion) і підпис кроку.
 *
 * AI-CONTEXT: ширина бульбашки стала (`flex-1` до `max-w-xs`), тож зміна
 * підпису не зсуває «Скасувати» поруч. Уміст `aria-hidden`, а назва статусу
 * стала: крок оголошує ОДНА чемна область у `HubChatBody`, інакше читалка
 * чула б його двічі.
 */
export function TypingIndicator({ label }: TypingIndicatorProps = {}) {
  return (
    <div
      className="flex min-w-0 max-w-xs flex-1 items-end"
      role="status"
      aria-label="Сержант набирає відповідь"
    >
      <div
        aria-hidden
        className="flex w-full min-w-0 items-center gap-3 bg-panel border border-line rounded-panel rounded-bl-sm px-4 py-3"
      >
        {/* Animated dots — hidden when prefers-reduced-motion is active. */}
        <span className="motion-safe:flex hidden shrink-0 gap-1.5 items-center">
          {[0, 0.15, 0.3].map((d, i) => (
            <span
              key={i}
              className="w-1.5 h-1.5 bg-subtle rounded-mark motion-safe:animate-bounce"
              style={{ animationDelay: `${d}s` }}
            />
          ))}
        </span>
        <span
          data-testid="typing-indicator-label"
          className="min-w-0 text-style-body text-muted text-pretty"
        >
          {label ?? "Думаю…"}
        </span>
      </div>
    </div>
  );
}
