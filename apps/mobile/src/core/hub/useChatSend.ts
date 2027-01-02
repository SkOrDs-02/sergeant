/**
 * Mobile-side send pipeline для HubChat.
 *
 * Slim port `apps/web/src/core/hub/chat/useChatSend.ts`:
 *  - Викликає той самий `/api/chat` ендпоінт через `@sergeant/api-client`
 *    (`api.chat.send` + `api.chat.stream`) — контракт ідентичний web.
 *  - Online-статус приходить з NetInfo (web версія дивиться на
 *    `navigator.onLine`).
 *  - Hub-context (фінанси, тренування, звички, харчування) на mobile
 *    поки що порожній: web budgeт читає `window.localStorage`-блоби, які
 *    мобільна апка не дублює один-в-один. Сервер сам fall-back-нить на
 *    generic-instructions у такому разі. Повний context-builder —
 *    TODO(mobile-hub-context): 2027-03-31 — Phase 8 react-native-migration.md.
 *  - Tool-call executor на mobile не запускається (handler-и читають
 *    web-only localStorage shape-и). Натомість картки будуються через
 *    `buildActionCard` і вертаються до сервера як заглушка
 *    «not supported on mobile», щоб follow-up stream завершився.
 *  - TTS: web тримає `maybeSpeak` всередині хука і полить
 *    `window.speechSynthesis`. На mobile рушій озвучення (`expo-speech`)
 *    живе в окремому `useTextToSpeech`-хуку, що інстансується у
 *    `HubChat`. Тому замість прямого виклику `speak()` тут ми лишаємо
 *    `onSpeak` callback-опцію: коли `shouldSpeak` (fromVoice / попередній
 *    турн був голосовим / `VOICE_KEYWORDS` у тексті) — кличемо
 *    `onSpeak(assistantText)`, а HubChat вирішує, чи реально озвучувати
 *    (поважаючи MMKV-mute прапор TTS-хука).
 */

import { useCallback, useEffect, useRef, useState } from "react";
import NetInfo, { type NetInfoState } from "@react-native-community/netinfo";

import { ApiError, isApiError } from "@sergeant/api-client";
import { useApiClient } from "@sergeant/api-client/react";

import {
  consumeHubChatSse,
  friendlyApiError,
  friendlyChatError,
  isHelpCommand,
  makeAssistantMsg,
  makeUserMsg,
  newMsgId,
  VOICE_KEYWORDS,
  type ChatMessage,
} from "./hubChatUtils";
import { buildActionCard, type ChatActionCard } from "./hubChatActionCards";

const REQUEST_TIMEOUT_MS = 90_000;
const TOOL_UNAVAILABLE =
  "Дію не виконано. Вона недоступна в мобільному застосунку.";

function requestFailureMessage(error: unknown, timedOut: boolean): string {
  const aborted =
    (isApiError(error) && error.kind === "aborted") ||
    (error as { name?: string } | null)?.name === "AbortError";
  if (!aborted) return friendlyChatError(error);
  return timedOut
    ? "Час очікування вичерпано. Спробуй ще раз."
    : "Запит скасовано.";
}

export interface UseChatSendOptions {
  sessionId: string;
  messages: ChatMessage[];
  updateSessionMessages: (
    sessionId: string,
    update: React.SetStateAction<ChatMessage[]>,
  ) => void;
  initialMessage?: string;
  autoSendInitial?: boolean;
  onOpenCatalogue?: () => void;
  /**
   * Кличеться з фінальним текстом assistant-відповіді, коли турн має
   * бути озвучений (голосовий ввід, попередній голосовий турн, або
   * `VOICE_KEYWORDS` у запиті). HubChat прокидає сюди `speak` з
   * `useTextToSpeech`. Mute-логіка живе в TTS-хуку — `speak` сам
   * no-op-ить коли muted.
   */
  onSpeak?: (text: string) => void;
}

export interface UseChatSendResult {
  input: string;
  setInput: React.Dispatch<React.SetStateAction<string>>;
  loading: boolean;
  online: boolean;
  /** Надіслати `text` (або поточний `input`). `fromVoice` вмикає TTS-відповідь. */
  send: (text?: string, fromVoice?: boolean) => Promise<void>;
  cancelInFlight: () => void;
  sendRef: React.MutableRefObject<
    ((text?: string, fromVoice?: boolean) => Promise<void>) | null
  >;
}

function useOnlineStatus(): boolean {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const apply = (state: NetInfoState): void => {
      const reachable =
        state.isInternetReachable === null
          ? state.isConnected !== false
          : state.isInternetReachable !== false && state.isConnected !== false;
      setOnline(reachable);
    };
    const unsub = NetInfo.addEventListener(apply);
    NetInfo.fetch()
      .then(apply)
      .catch(() => {
        /* netinfo undefined in tests — keep optimistic */
      });
    return () => unsub();
  }, []);
  return online;
}

export function useChatSend({
  sessionId,
  messages,
  updateSessionMessages,
  initialMessage,
  autoSendInitial,
  onOpenCatalogue,
  onSpeak,
}: UseChatSendOptions): UseChatSendResult {
  const api = useApiClient();
  const online = useOnlineStatus();

  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  // Тримаємо `onSpeak` у ref, щоб `send` не залежав від його identity
  // і не перебудовувався на кожному рендері HubChat.
  const onSpeakRef = useRef(onSpeak);
  onSpeakRef.current = onSpeak;

  const sendRef = useRef<
    ((text?: string, fromVoice?: boolean) => Promise<void>) | null
  >(null);

  const send = useCallback(
    async (text?: string, fromVoice = false): Promise<void> => {
      const msg = (text ?? input).trim();
      if (!msg || loading || abortRef.current) return;

      const setMessages = (update: React.SetStateAction<ChatMessage[]>) =>
        updateSessionMessages(sessionId, update);

      if (isHelpCommand(msg)) {
        setInput("");
        if (onOpenCatalogue) onOpenCatalogue();
        return;
      }

      if (!online) {
        setMessages((m) => [
          ...m,
          makeUserMsg(msg),
          makeAssistantMsg(
            "⚠️ Немає підключення. Сержант працює лише онлайн, спробуй ще раз, коли зʼявиться інтернет.",
          ),
        ]);
        setInput("");
        return;
      }

      // Чи озвучувати відповідь: явний голосовий ввід або keyword-тригер
      // у тексті (web-паритет — `apps/web/.../useChatSend.ts`).
      const shouldSpeak = fromVoice || VOICE_KEYWORDS.test(msg);

      const maybeSpeak = (assistantText: string): void => {
        if (!shouldSpeak) return;
        const speakTarget = assistantText.trim();
        if (speakTarget) onSpeakRef.current?.(speakTarget);
      };

      const userMsg = makeUserMsg(msg);
      const nextMsgs = [...messages, userMsg];
      setMessages((previous) => [...previous, userMsg]);
      setInput("");
      setLoading(true);

      const history = nextMsgs
        .filter((m) => m.role === "user" || m.role === "assistant")
        .slice(-10)
        .map((m) => ({ role: m.role, content: m.text }));

      const ac = new AbortController();
      abortRef.current = ac;
      const signal = ac.signal;

      let timedOut = false;
      const timeoutId = setTimeout(() => {
        timedOut = true;
        ac.abort();
      }, REQUEST_TIMEOUT_MS);

      try {
        // Mobile hub-context — TODO(mobile-hub-context): 2027-03-31 (Phase 8). На сервері порожній рядок
        // обробляється як «без даних» — це не блокує assistant-турн.
        const context = "";

        let data;
        try {
          data = await api.chat.send(
            { context, messages: history },
            { signal },
          );
        } catch (err) {
          if (isApiError(err) && err.kind === "http") {
            throw new ApiError({
              kind: "http",
              message: friendlyApiError(err.status, err.serverMessage),
              status: err.status,
              body: err.body,
              bodyText: err.bodyText,
              url: err.url,
              cause: err,
            });
          }
          if (isApiError(err) && err.kind === "parse") {
            throw new ApiError({
              kind: "parse",
              message: "Некоректна відповідь сервера",
              body: err.body,
              bodyText: err.bodyText,
              url: err.url,
              cause: err,
            });
          }
          throw err;
        }

        if (data.tool_calls && data.tool_calls.length > 0) {
          interface ToolCall {
            id: string;
            name: string;
            input: Record<string, unknown>;
          }
          // The OpenAPI type for `tool_calls` widens entries beyond
          // what executors actually receive. Narrow defensively rather
          // than double-cast — server contract guarantees `id` + `name`.
          const toolCalls: ToolCall[] = data.tool_calls.flatMap((raw) => {
            const r = raw as Record<string, unknown>;
            const id = typeof r["id"] === "string" ? r["id"] : null;
            const name = typeof r["name"] === "string" ? r["name"] : null;
            if (!id || !name) return [];
            const rawInput = r["input"];
            const input: Record<string, unknown> =
              rawInput && typeof rawInput === "object"
                ? (rawInput as Record<string, unknown>)
                : {};
            return [{ id, name, input }];
          });

          const toolResults = toolCalls.map((tc) => ({
            tool_use_id: tc.id,
            content: TOOL_UNAVAILABLE,
          }));

          const cards: ChatActionCard[] = toolCalls
            .map((tc) =>
              buildActionCard({
                name: tc.name,
                input: tc.input,
                result: TOOL_UNAVAILABLE,
                failed: true,
              }),
            )
            .filter((c): c is ChatActionCard => c !== null);

          const assistantId = newMsgId();
          const notice =
            "Дії чату в цьому запиті не виконано. Спробуй у вебверсії.";
          setMessages((m) => [
            ...m,
            {
              id: assistantId,
              role: "assistant",
              text: notice,
              ...(cards.length > 0 ? { cards } : {}),
            },
          ]);

          let followUpText = "";
          let statusMessage = "";
          const updateReply = (suffix: string) => {
            const text = [notice, suffix].filter(Boolean).join("\n\n");
            setMessages((messages) =>
              messages.map((message) =>
                message.id === assistantId ? { ...message, text } : message,
              ),
            );
          };
          try {
            const res2 = await api.chat.stream(
              {
                context,
                messages: history,
                tool_results: toolResults,
                tool_calls_raw: data.tool_calls_raw,
                stream: true,
              },
              { signal },
            );
            const ct = res2.headers.get("content-type") || "";
            if (res2.ok && ct.includes("text/event-stream")) {
              await consumeHubChatSse(res2, (delta) => {
                followUpText += delta;
                updateReply(followUpText);
              });
            } else {
              const raw2 = await res2.text();
              let parsed: { error?: string; text?: string } = {};
              try {
                parsed = raw2 ? JSON.parse(raw2) : {};
              } catch {
                parsed = { error: raw2 };
              }
              if (!res2.ok) {
                throw new ApiError({
                  kind: "http",
                  message: friendlyApiError(res2.status, parsed.error),
                  status: res2.status,
                  body: parsed,
                  bodyText: raw2,
                  url: res2.url,
                });
              }
              followUpText = parsed.text ?? "";
              updateReply(followUpText);
            }
          } catch (e2) {
            statusMessage = requestFailureMessage(e2, timedOut);
            updateReply(
              [followUpText.trimEnd(), statusMessage]
                .filter(Boolean)
                .join("\n\n"),
            );
          }

          maybeSpeak(statusMessage || followUpText || notice);
        } else {
          const reply = data.text || "Немає відповіді.";
          setMessages((m) => [...m, makeAssistantMsg(reply)]);
          maybeSpeak(reply);
        }
      } catch (e) {
        setMessages((m) => [
          ...m,
          makeAssistantMsg(requestFailureMessage(e, timedOut)),
        ]);
      } finally {
        clearTimeout(timeoutId);
        if (abortRef.current === ac) abortRef.current = null;
        setLoading(false);
      }
    },
    [
      api,
      input,
      loading,
      messages,
      online,
      onOpenCatalogue,
      sessionId,
      updateSessionMessages,
    ],
  );

  sendRef.current = send;

  const cancelInFlight = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  // Cancel in-flight on unmount.
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  // Initial-message handling.
  useEffect(() => {
    if (!initialMessage) return;
    if (autoSendInitial) {
      sendRef.current?.(initialMessage);
    } else {
      setInput(initialMessage);
    }
  }, [initialMessage, autoSendInitial]);

  return {
    input,
    setInput,
    loading,
    online,
    send,
    cancelInFlight,
    sendRef,
  };
}
