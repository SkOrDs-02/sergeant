import { useCallback, useEffect, useRef, useState } from "react";
import { useToast } from "@shared/hooks/useToast";
import { showUndoToast } from "@shared/lib/ui/undoToast";
import { perfMark, perfEnd } from "@shared/lib/ui/perf";
import {
  createSession,
  deleteSession as deleteSessionFn,
  deriveSessionTitle,
  ensureActiveSession,
  isChatHistoryReady,
  loadActiveSessionId,
  loadSessions,
  mergeSessionsAfterHydration,
  saveActiveSessionId,
  saveSessions,
  subscribeChatHistoryChanges,
  upsertSession,
  whenChatHistoryReady,
  type HubChatSession,
} from "../hubChatSessions";
import {
  CHAT_HISTORY_WRITE_DEBOUNCE_MS,
  normalizeStoredMessages,
} from "../../lib/hubChatUtils";
import { stopReplySpeech } from "../../lib/hubChatCloudSpeech";

type ChatMessage = HubChatSession["messages"][number];

export interface UseChatSessionsResult {
  sessions: HubChatSession[];
  activeId: string;
  messages: ChatMessage[];
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  /**
   * Застосувати апдейт повідомлень до бесіди `sessionId`, а не до тієї, що
   * активна «зараз». Активна бесіда — звичайний `setMessages`; решта —
   * запис у `sessions` за id з негайною персистенцією. Хід `send()` бере id
   * бесіди на старті й пише відповідь лише через цю функцію, тож відповідь,
   * що стрімиться, лишається у своїй бесіді після «Нова» / вибору іншої
   * (data-44). Бесіду, видалену за цей час, апдейт мовчки пропускає.
   */
  updateSessionMessages: (
    sessionId: string,
    updater: React.SetStateAction<ChatMessage[]>,
    options?: { immediate: boolean },
  ) => void;
  historyOpen: boolean;
  setHistoryOpen: (open: boolean) => void;
  detailsOpen: boolean;
  setDetailsOpen: (open: boolean) => void;
  /** Persist the in-memory message list back to the active session synchronously. */
  persistCurrentMessages: () => void;
  /** Mint a fresh session and switch to it. */
  handleCreateSession: () => void;
  /** Switch to an existing session by id. */
  handleSelectSession: (id: string) => void;
  /** Delete a session and show an undo toast. */
  handleDeleteSession: (id: string) => void;
}

/**
 * Multi-session state for HubChat. Owns the sessions list, the active
 * id, the visible `messages` array, and the persistence pipeline
 * (debounced write on every message change + flush-on-unload). Also
 * exposes the controlled-popover flags for the header and history
 * drawer so the shell can collapse them on item click.
 *
 * On first render we run the legacy migration (`hub_chat_history` →
 * `hub_chat_sessions_v1`) inside `loadSessions` so existing users keep
 * their last 30 messages as session #1. The boot snapshot is computed
 * once via `useState` lazy init so all three state slices share the
 * same `ensureActiveSession` result — calling it twice would otherwise
 * mint two independent fresh sessions when storage is empty.
 */
export function useChatSessions(): UseChatSessionsResult {
  const toast = useToast();

  const [boot] = useState(() => {
    const storedActiveId = loadActiveSessionId();
    return {
      ...ensureActiveSession(loadSessions(), storedActiveId),
      storedActiveId,
    };
  });

  const [sessions, setSessions] = useState<HubChatSession[]>(
    () => boot.sessions,
  );
  const [activeId, setActiveId] = useState<string>(() => boot.activeId);
  const [historyOpen, setHistoryOpen] = useState(false);
  // Header "Деталі" popover — controlled so item actions (open
  // history drawer, minimize) can dismiss it after the click.
  const [detailsOpen, setDetailsOpen] = useState(false);

  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    const found = boot.sessions.find((s) => s.id === boot.activeId);
    return normalizeStoredMessages(found?.messages ?? null);
  });

  // Синхронне дзеркало `activeId`. Стан оновиться лише на наступному
  // рендері, а відповідь, що стрімиться, може прилетіти між кліком
  // «Нова» і цим рендером — з React-станом вона б потрапила в нову бесіду.
  // Тому кожне перемикання бесіди виставляє реф одразу (`switchActive`).
  const activeIdRef = useRef(boot.activeId);
  const switchActive = useCallback((id: string) => {
    activeIdRef.current = id;
    setActiveId(id);
  }, []);

  const lastMessagesRef = useRef(messages);
  useEffect(() => {
    lastMessagesRef.current = messages;
  }, [messages]);

  const sessionsRef = useRef(sessions);
  useEffect(() => {
    sessionsRef.current = sessions;
  }, [sessions]);

  // B24: історія шифрується, тож те, що в памʼяті хука, може не відображати
  // сховище: на холодному буті оверлей відкривається раніше, ніж
  // `hydrateAtRest` розшифрує історію; після входу розділ SQLite міняє її на
  // історію акаунта; інша вкладка кладе свою. Поки слот не розібрав новий
  // шифртекст, `saveSessions` відмовляє. Щойно розібрав (подія слота або
  // завершення `whenChatHistoryReady`), приймаємо сховище: зводимо його з
  // памʼяттю по бесідах (свіжіший `updatedAt` виграє, нові бесіди з
  // повідомленнями додаються) і зберігаємо разом. Замкнена історія (ключа
  // зараз немає) лишає чат лише в памʼяті до наступного розбору.
  useEffect(() => {
    let alive = true;
    const adopt = () => {
      if (!alive || !isChatHistoryReady()) return;
      const prev = sessionsRef.current;
      const active = prev.find((s) => s.id === activeIdRef.current);
      const latest = lastMessagesRef.current;
      const inMemory =
        active && active.messages !== latest
          ? upsertSession(prev, {
              ...active,
              messages: latest,
              updatedAt: Date.now(),
            })
          : prev;
      const merged = mergeSessionsAfterHydration(loadSessions(), inMemory);
      const keepActive = merged.some((s) => s.id === activeIdRef.current);
      const next = ensureActiveSession(
        merged,
        keepActive ? activeIdRef.current : boot.storedActiveId,
      );
      setSessions(next.sessions);
      sessionsRef.current = next.sessions;
      saveSessions(next.sessions);
      const target = next.sessions.find((s) => s.id === next.activeId);
      if (next.activeId !== activeIdRef.current) switchActive(next.activeId);
      if (target && target.messages !== latest) {
        setMessages(normalizeStoredMessages(target.messages));
      }
    };
    const offs = subscribeChatHistoryChanges(adopt);
    if (!isChatHistoryReady()) {
      void whenChatHistoryReady().then((ready) => {
        if (ready) adopt();
      });
    }
    return () => {
      alive = false;
      offs();
    };
  }, [boot.storedActiveId, switchActive]);

  // Відповідь на картку згоди має пережити закриття чату до таймера історії.
  const immediateSession = useRef<string | null>(null);
  // Debounced session write. Title is re-derived on every flush so a
  // freshly-typed first user message renames the session in the
  // drawer without a manual rename.
  useEffect(() => {
    const m = perfMark("hubchat:historyWrite(schedule)");
    const flush = () => {
      const mm = perfMark("hubchat:historyWrite");
      const current = lastMessagesRef.current;
      setSessions((prev) => {
        const target = prev.find((s) => s.id === activeId);
        if (!target) return prev;
        // Audit F14: auto-rewrite тільки якщо title ownership = auto.
        // Для сесій без `titleSource` (старі persisted записи) — fallback
        // на legacy prefix heuristic, щоб existing fallback-титули
        // апгрейдились після першого реального message.
        const isAutoTitle =
          target.titleSource === "auto" ||
          (target.titleSource === undefined &&
            (target.title.startsWith("Бесіда ") ||
              target.title === "Нова бесіда"));
        const next: HubChatSession = {
          ...target,
          title: isAutoTitle
            ? deriveSessionTitle(current, target.createdAt)
            : target.title,
          titleSource: isAutoTitle ? "auto" : target.titleSource,
          updatedAt: Date.now(),
          messages: current,
        };
        const updated = upsertSession(prev, next);
        saveSessions(updated);
        return updated;
      });
      perfEnd(mm);
    };
    const immediate = immediateSession.current === activeId;
    immediateSession.current = null;
    if (immediate) {
      flush();
      perfEnd(m);
      return;
    }
    const id = setTimeout(flush, CHAT_HISTORY_WRITE_DEBOUNCE_MS);
    perfEnd(m);
    return () => clearTimeout(id);
  }, [messages, activeId]);

  // Flush on unload (skip the debounce — the user is leaving).
  useEffect(() => {
    const flush = () => {
      setSessions((prev) => {
        const target = prev.find((s) => s.id === activeId);
        if (!target) return prev;
        const next: HubChatSession = {
          ...target,
          updatedAt: Date.now(),
          messages: lastMessagesRef.current,
        };
        const updated = upsertSession(prev, next);
        saveSessions(updated);
        return updated;
      });
    };
    // B24: запис тепер шифрується асинхронно (кілька мс), тож `beforeunload`
    // на закритті вкладки може не дочекатись його. Ховання сторінки
    // (`visibilitychange` → hidden, `pagehide`) приходить раніше або там,
    // де `beforeunload` немає зовсім (мобільний бекграунд, bfcache), і
    // сторінка після нього зазвичай ще живе досить, щоб запис доїхав.
    const onHidden = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("beforeunload", flush);
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      window.removeEventListener("beforeunload", flush);
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onHidden);
    };
  }, [activeId]);

  useEffect(() => {
    saveActiveSessionId(activeId);
  }, [activeId]);

  const updateSessionMessages = useCallback(
    (
      sessionId: string,
      updater: React.SetStateAction<ChatMessage[]>,
      options?: { immediate: boolean },
    ) => {
      if (activeIdRef.current === sessionId) {
        if (options?.immediate) immediateSession.current = sessionId;
        setMessages(updater);
        return;
      }
      setSessions((prev) => {
        const target = prev.find((s) => s.id === sessionId);
        if (!target) return prev;
        const nextMessages =
          typeof updater === "function" ? updater(target.messages) : updater;
        const updated = upsertSession(prev, {
          ...target,
          updatedAt: Date.now(),
          messages: nextMessages,
        });
        saveSessions(updated);
        return updated;
      });
    },
    [],
  );

  const persistCurrentMessages = useCallback(() => {
    setSessions((prev) => {
      const target = prev.find((s) => s.id === activeId);
      if (!target) return prev;
      const next: HubChatSession = {
        ...target,
        updatedAt: Date.now(),
        messages: lastMessagesRef.current,
      };
      const updated = upsertSession(prev, next);
      saveSessions(updated);
      return updated;
    });
  }, [activeId]);

  // "Нова бесіда" — flush the current one and switch to a fresh
  // session. It starts with ZERO messages: `normalizeStoredMessages` adds
  // no intro (PR-A7), the quick-action chips in the composer do that job.
  const handleCreateSession = useCallback(() => {
    stopReplySpeech();
    persistCurrentMessages();
    const fresh = createSession();
    fresh.title = "Нова бесіда";
    fresh.titleSource = "auto";
    setSessions((prev) => {
      const updated = upsertSession(prev, fresh);
      saveSessions(updated);
      return updated;
    });
    switchActive(fresh.id);
    setMessages(fresh.messages);
    setHistoryOpen(false);
  }, [persistCurrentMessages, switchActive]);

  const handleSelectSession = useCallback(
    (id: string) => {
      if (id === activeId) {
        setHistoryOpen(false);
        return;
      }
      stopReplySpeech();
      persistCurrentMessages();
      const target = sessions.find((s) => s.id === id);
      if (!target) return;
      switchActive(target.id);
      setMessages(target.messages);
      setHistoryOpen(false);
    },
    [activeId, sessions, persistCurrentMessages, switchActive],
  );

  const handleDeleteSession = useCallback(
    (id: string) => {
      const removed = sessions.find((s) => s.id === id);
      if (!removed) return;
      const remaining = deleteSessionFn(sessions, id);
      let nextActiveId = activeId;
      let nextMessages: ChatMessage[] | null = null;
      if (id === activeId) {
        const head = remaining[0];
        if (head) {
          nextActiveId = head.id;
          nextMessages = head.messages;
        } else {
          const fresh = createSession();
          remaining.unshift(fresh);
          nextActiveId = fresh.id;
          nextMessages = fresh.messages;
        }
      }
      setSessions(remaining);
      saveSessions(remaining);
      if (nextActiveId !== activeId) switchActive(nextActiveId);
      if (nextMessages) setMessages(nextMessages);
      showUndoToast(toast, {
        msg: `Видалено бесіду «${removed.title}»`,
        onUndo: () => {
          setSessions((prev) => {
            const updated = upsertSession(prev, removed);
            saveSessions(updated);
            return updated;
          });
        },
      });
    },
    [sessions, activeId, toast, switchActive],
  );

  return {
    sessions,
    activeId,
    messages,
    setMessages,
    updateSessionMessages,
    historyOpen,
    setHistoryOpen,
    detailsOpen,
    setDetailsOpen,
    persistCurrentMessages,
    handleCreateSession,
    handleSelectSession,
    handleDeleteSession,
  };
}
