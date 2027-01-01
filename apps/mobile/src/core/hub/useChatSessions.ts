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
  type Dispatch,
  type SetStateAction,
} from "react";
import { AppState, type AppStateStatus } from "react-native";

import { useToast } from "@/components/ui/Toast";

import type { ChatMessage } from "./hubChatUtils";
import {
  createSession,
  deleteSession,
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

const HISTORY_WRITE_DEBOUNCE_MS = 600;

export interface UseChatSessionsResult {
  sessions: HubChatSession[];
  activeId: string;
  messages: ChatMessage[];
  setMessages: Dispatch<SetStateAction<ChatMessage[]>>;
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
    }, HISTORY_WRITE_DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [sessions]);

  useEffect(() => {
    const flush = () => saveSessions(latest.current.sessions);
    const sub = AppState.addEventListener(
      "change",
      (status: AppStateStatus) => {
        if (status === "background" || status === "inactive") flush();
      },
    );
    return () => {
      flush();
      sub.remove();
    };
  }, []);

  useEffect(() => {
    saveActiveSessionId(activeId);
  }, [activeId]);

  // Асинхронний запит зберігає setter тієї бесіди, з якої його надіслали.
  const setMessages = useCallback<Dispatch<SetStateAction<ChatMessage[]>>>(
    (update) => {
      setState((previous) => {
        const target = findSession(previous.sessions, activeId);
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
    [activeId],
  );

  const handleCreateSession = useCallback(() => {
    const fresh = { ...createSession(), title: "Нова бесіда" };
    setState((previous) => ({
      sessions: upsertSession(previous.sessions, fresh),
      activeId: fresh.id,
    }));
    setHistoryOpen(false);
  }, []);

  const handleSelectSession = useCallback((id: string) => {
    setState((previous) =>
      previous.activeId !== id && findSession(previous.sessions, id)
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
          deleteSession(previous.sessions, id),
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
    setMessages,
    historyOpen,
    setHistoryOpen,
    handleCreateSession,
    handleSelectSession,
    handleDeleteSession,
  };
}
