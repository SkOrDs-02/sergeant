/**
 * Mobile-side multi-session state for HubChat.
 *
 * Це slim port `apps/web/src/core/hub/chat/useChatSessions.ts` без
 * web-only залежностей: `useToast`/undo-toast інтегрується через
 * мобільний `@/components/ui/Toast`, persistence ходить через MMKV
 * adapter у `hubChatSessions.ts`, на unload реагуємо через
 * `AppState.change` замість `beforeunload`.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type SetStateAction,
} from "react";
import { AppState, type AppStateStatus } from "react-native";

import { useToast } from "@/components/ui/Toast";

import {
  CHAT_HISTORY_WRITE_DEBOUNCE_MS,
  type ChatMessage,
} from "./hubChatUtils";
import {
  createSession,
  deleteSession as deleteSessionFn,
  deriveSessionTitle,
  ensureActiveSession,
  findSession,
  loadActiveSessionId,
  loadSessions,
  saveActiveSessionId,
  saveSessions,
  upsertSession,
  type HubChatSession,
} from "./hubChatSessions";

export interface UseChatSessionsResult {
  sessions: HubChatSession[];
  activeId: string;
  messages: ChatMessage[];
  updateSessionMessages: (
    sessionId: string,
    update: SetStateAction<ChatMessage[]>,
  ) => void;
  historyOpen: boolean;
  setHistoryOpen: (open: boolean) => void;
  handleCreateSession: () => void;
  handleSelectSession: (id: string) => void;
  handleDeleteSession: (id: string) => void;
}

export function useChatSessions(): UseChatSessionsResult {
  const toast = useToast();

  const [state, setState] = useState(() =>
    ensureActiveSession(loadSessions(), loadActiveSessionId()),
  );
  const [historyOpen, setHistoryOpen] = useState(false);
  const { sessions, activeId } = state;
  const messages = findSession(sessions, activeId)?.messages ?? [];

  const latest = useRef(state);
  useLayoutEffect(() => {
    const previous = latest.current;
    latest.current = state;
    // Persist switches, creations and deletions before storing the new active
    // ID. Stream deltas and other text edits use the debounce below.
    if (
      previous.activeId !== state.activeId ||
      previous.sessions.length !== state.sessions.length
    ) {
      saveSessions(state.sessions);
    }
  }, [state]);

  useEffect(() => {
    const id = setTimeout(() => {
      saveSessions(latest.current.sessions);
    }, CHAT_HISTORY_WRITE_DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [sessions]);

  // Flush на app background / unmount — на mobile використовуємо
  // AppState замість window.beforeunload.
  useEffect(() => {
    const flush = () => {
      saveSessions(latest.current.sessions);
    };
    const sub = AppState.addEventListener("change", (state: AppStateStatus) => {
      if (state === "background" || state === "inactive") flush();
    });
    return () => {
      flush();
      sub.remove();
    };
  }, []);

  useEffect(() => {
    saveActiveSessionId(activeId);
  }, [activeId]);

  // Every update identifies its original conversation. A removed session
  // ignores late updates even if a new conversation is now active.
  const updateSessionMessages = useCallback(
    (sessionId: string, update: SetStateAction<ChatMessage[]>) => {
      setState((previous) => {
        const target = findSession(previous.sessions, sessionId);
        if (!target) return previous;
        const next =
          typeof update === "function" ? update(target.messages) : update;
        const title =
          target.title.startsWith("Бесіда ") || target.title === "Нова бесіда"
            ? deriveSessionTitle(next, target.createdAt)
            : target.title;
        return {
          ...previous,
          sessions: upsertSession(previous.sessions, {
            ...target,
            title,
            updatedAt: Date.now(),
            messages: next,
          }),
        };
      });
    },
    [],
  );

  const handleCreateSession = useCallback(() => {
    const fresh = createSession();
    fresh.title = "Нова бесіда";
    setState((previous) => ({
      sessions: upsertSession(previous.sessions, fresh),
      activeId: fresh.id,
    }));
    setHistoryOpen(false);
  }, []);

  const handleSelectSession = useCallback((id: string) => {
    if (!findSession(latest.current.sessions, id)) return;
    setState((previous) =>
      findSession(previous.sessions, id)
        ? { ...previous, activeId: id }
        : previous,
    );
    setHistoryOpen(false);
  }, []);

  const handleDeleteSession = useCallback(
    (id: string) => {
      const removed = findSession(latest.current.sessions, id);
      if (!removed) return;
      setState((previous) =>
        ensureActiveSession(
          deleteSessionFn(previous.sessions, id),
          previous.activeId,
        ),
      );
      toast.show(`Видалено бесіду «${removed.title}»`, "info");
    },
    [toast],
  );

  return {
    sessions,
    activeId,
    messages,
    updateSessionMessages,
    historyOpen,
    setHistoryOpen,
    handleCreateSession,
    handleSelectSession,
    handleDeleteSession,
  };
}
