import { useCallback, useEffect, useMemo, useRef } from "react";
import { ANALYTICS_EVENTS, type ChatPreset } from "@sergeant/shared";
import { trackEvent } from "../observability/analytics";
import { HubChatHistoryDrawer } from "./HubChatHistoryDrawer";
import { useChatSessions } from "./chat/useChatSessions";
import { useChatSend } from "./chat/useChatSend";
import { useHubChatStorageBoot } from "./chat/useHubChatStorageBoot";
import { HubChatHeader } from "./chat/HubChatHeader";
import { HubChatBody } from "./chat/HubChatBody";
import { HubChatComposer } from "./chat/HubChatComposer";
import { ChatAuthGate } from "./chat/ChatAuthGate";
import { useAuthOptional } from "../auth/AuthContext";
import { messages as catalog } from "@shared/i18n/uk";
import { PaywallModal } from "../billing/PaywallModal";
import { DestructiveConfirmModal } from "./chat/DestructiveConfirmModal";
import { usePendingActions } from "./chat/usePendingActions";
import { useChatAttachments } from "./chat/attachments/useChatAttachments";
import {
  patchAttachmentCard,
  type AttachmentCardChangeHandler,
} from "./chat/attachments/MessageAttachments";

const PAYWALL_COPY = catalog.paywallModal;

interface HubChatProps {
  onClose: () => void;
  initialMessage?: string;
  autoSendInitial?: boolean;
  /**
   * Сценарний режим розмови (`CHAT_PRESETS`). Прокидується в
   * `useChatSend`, який чіпляє його до перших N відправок — див.
   * `PRESET_TURNS`.
   */
  preset?: ChatPreset | undefined;
  onOpenCatalogue?: () => void;
  /**
   * Поверхня, з якої відкрито чат — їде в `hubchat_opened`. Проп, а не
   * висновок з `location.pathname`: оверлей можна відкрити і перебуваючи
   * на `/chat`, і тоді шлях збрехав би «route».
   */
  source?: "overlay" | "route";
}

/**
 * Hub chat shell. Composes:
 *  - `useChatSessions` — multi-session state, persistence, undo flow.
 *  - `useChatSend`     — input/loading/speaking, context cache, abort.
 *  - `HubChatHeader`   — popover-backed title row + new/close pills.
 *  - `HubChatBody`     — scrollable messages + inline cancel pill.
 *  - `HubChatComposer` — quick chips + offline banner + ChatInput.
 *  - `HubChatHistoryDrawer` — sessions sidebar (out-of-tree).
 *
 * Renders inline as a regular page child (host: `HubChatPage` at
 * `/chat`). The previous fullscreen-modal frame (`fixed inset-0`,
 * ``, `useDialogFocusTrap`, `useVisualKeyboardInset`,
 * minimize-FAB plumbing) was removed when the chat moved to its own
 * route — page semantics handle the focus order, browser
 * back/forward and the on-screen keyboard natively.
 */
function HubChat({
  onClose,
  initialMessage,
  autoSendInitial,
  preset,
  onOpenCatalogue,
  source = "overlay",
}: HubChatProps) {
  // Warm the SQLite read caches + register the finyk dual-write context
  // so the off-React chat-action executors read fresh data and persist
  // their writes (see `useHubChatStorageBoot`).
  useHubChatStorageBoot();

  // Знаменник воронки HubChat. Сидить саме тут, а не в двох host-ах
  // (`HubChatOverlay` + `HubChatPage`), бо цей компонент — єдина спільна
  // точка монтування обох поверхонь: один call-site замість двох, які
  // неминуче розійшлися б. Обидва host-и монтують `HubChat` лише коли
  // чат реально відкритий (оверлей — `if (!open) return null`, сторінка —
  // окремий роут), тож mount == відкриття.
  //
  // Ref-гард — той самий патерн, що в `PageviewTracker`: ref переживає
  // StrictMode-івський mount→unmount→mount, тож подія лишається однією на
  // реальне відкриття. Справжнє переоткриття створює новий інстанс (і новий
  // ref), тож воно рахується окремо — саме так і треба.
  const openedFiredRef = useRef(false);
  useEffect(() => {
    if (openedFiredRef.current) return;
    openedFiredRef.current = true;
    trackEvent(ANALYTICS_EVENTS.HUBCHAT_OPENED, { source });
  }, [source]);

  // Гейт входу. `useAuthOptional`, а не `useAuth`: чат монтується поза
  // `AuthProvider` у частині юніт-тестів, і там «контексту немає» означає
  // «не знаю» — тоді нічого не гейтимо й лишаємо composer, як було.
  // Гейт спрацьовує лише на РОЗВʼЯЗАНОМУ `unauthenticated`, тож на буті
  // (`loading`) поле вводу не блимає.
  const auth = useAuthOptional();
  const signedOut = auth?.status === "unauthenticated";

  const sessionsState = useChatSessions();
  const {
    sessions,
    activeId,
    messages,
    setMessages,
    updateSessionMessages,
    historyOpen,
    setHistoryOpen,
    detailsOpen,
    setDetailsOpen,
    handleCreateSession,
    handleSelectSession,
    handleDeleteSession,
  } = sessionsState;

  const attachments = useChatAttachments();
  const onAttachmentCardChange = useCallback<AttachmentCardChangeHandler>(
    (messageId, recordId, patch) =>
      setMessages((m) => patchAttachmentCard(m, messageId, recordId, patch)),
    [setMessages],
  );

  const onPendingActionsAnswer = usePendingActions({
    messages,
    setMessages,
    activeId,
    updateSessionMessages,
  });

  const sendState = useChatSend({
    messages,
    setMessages,
    activeId,
    updateSessionMessages,
    initialMessage,
    autoSendInitial,
    preset,
    onOpenCatalogue,
    attachments,
  });
  const {
    input,
    setInput,
    loading,
    step,
    speaking,
    setSpeaking,
    online,
    contextState,
    send,
    cancelInFlight,
    paywallOpen,
    usageLimit,
    closePaywall,
    confirmDestructive,
    sendRef,
    focusInputRef,
  } = sendState;

  const sessionInfo = useMemo(() => {
    const uiMsgs = Array.isArray(messages) ? messages : [];
    const history = uiMsgs
      .filter((x) => x?.role === "user" || x?.role === "assistant")
      .slice(-10);
    const chars = history.reduce(
      (acc, x) => acc + String(x?.text || "").length,
      0,
    );
    return { historyCount: history.length, chars };
  }, [messages]);

  return (
    <div
      role="region"
      aria-labelledby="hub-chat-title"
      aria-describedby="hub-chat-privacy"
      className="relative flex flex-col flex-1 min-h-0 bg-bg outline-none"
    >
      <HubChatHeader
        detailsOpen={detailsOpen}
        onDetailsOpenChange={setDetailsOpen}
        contextState={contextState}
        sessionInfo={sessionInfo}
        sessionsCount={sessions.length}
        onOpenHistory={() => setHistoryOpen(true)}
        onClearChat={signedOut ? undefined : handleCreateSession}
        onClose={onClose}
      />

      {(!signedOut || messages.length > 0) && (
        <HubChatBody
          memoryOwner={auth?.user?.id}
          prepareQuestion={!loading && !input.trim() ? setInput : undefined}
          messages={messages}
          loading={loading}
          step={step}
          onSpeak={() => setSpeaking(true)}
          onCancel={cancelInFlight}
          onRetry={(text) => {
            void send(text);
          }}
          online={online}
          onAsk={(question) => {
            void send(question);
          }}
          onAttachmentCardChange={onAttachmentCardChange}
          onPendingActionsAnswer={onPendingActionsAnswer}
        />
      )}

      {signedOut ? (
        <ChatAuthGate />
      ) : (
        <HubChatComposer
          loading={loading}
          online={online}
          speaking={speaking}
          setSpeaking={setSpeaking}
          input={input}
          setInput={setInput}
          onSend={() => {
            void send();
          }}
          onHelp={() => {
            void send("/help");
          }}
          sendRef={sendRef}
          focusInputRef={focusInputRef}
          attachments={attachments}
        />
      )}

      <HubChatHistoryDrawer
        open={historyOpen}
        sessions={sessions}
        activeId={activeId}
        onClose={() => setHistoryOpen(false)}
        onSelect={handleSelectSession}
        onCreate={handleCreateSession}
        onDelete={handleDeleteSession}
      />

      <DestructiveConfirmModal
        items={confirmDestructive.pending?.items ?? null}
        onConfirm={confirmDestructive.accept}
        onCancel={confirmDestructive.reject}
      />

      <PaywallModal
        open={paywallOpen}
        onClose={closePaywall}
        surface="ai_chat_limit"
        title={PAYWALL_COPY.aiChatTitle}
        description={
          usageLimit != null
            ? PAYWALL_COPY.aiChatDescription.replace(
                "{limit}",
                String(usageLimit),
              )
            : PAYWALL_COPY.aiChatDescriptionUnknownLimit
        }
      />
    </div>
  );
}

export default HubChat;
