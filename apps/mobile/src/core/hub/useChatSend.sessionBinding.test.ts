// Status: Active. Chat replies keep the session that started the request.
import { act, renderHook } from "@testing-library/react-native";
import { AppState } from "react-native";

import { safeRemoveLS, safeWriteLS } from "@/lib/storage";
import { useChatSend } from "./useChatSend";
import { useChatSessions } from "./useChatSessions";
import { makeUserMsg } from "./hubChatUtils";
import {
  ACTIVE_SESSION_KEY,
  createSession,
  loadSessions,
  saveSessions,
  SESSIONS_STORAGE_KEY,
} from "./hubChatSessions";

const mockApi = { chat: { send: jest.fn(), stream: jest.fn() } };
const mockNetInfoFetch = jest.fn();
jest.mock("@sergeant/api-client/react", () => ({
  useApiClient: () => mockApi,
}));
jest.mock("@/components/ui/Toast", () => ({
  useToast: () => ({ show: jest.fn() }),
}));
jest.mock("@react-native-community/netinfo", () => ({
  addEventListener: () => jest.fn(),
  fetch: () => mockNetInfoFetch(),
}));

function useChat(onOpenCatalogue?: () => void) {
  const sessions = useChatSessions();
  const sender = useChatSend({
    sessionId: sessions.activeId,
    messages: sessions.messages,
    updateSessionMessages: sessions.updateSessionMessages,
    ...(onOpenCatalogue ? { onOpenCatalogue } : {}),
  });
  return { ...sessions, ...sender };
}

function holdReply() {
  return hold<{ text: string }>(mockApi.chat.send);
}

function hold<T>(request: jest.Mock) {
  let release!: (data: T) => void;
  request.mockImplementationOnce(
    () =>
      new Promise<T>((resolve) => {
        release = resolve;
      }),
  );
  return (value: T) => release(value);
}

function waitForAbort(request = mockApi.chat.send) {
  request.mockImplementationOnce(
    (_body, { signal }: { signal: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      }),
  );
}

beforeEach(() => {
  jest.useFakeTimers();
  mockApi.chat.send.mockReset();
  mockApi.chat.stream.mockReset();
  mockNetInfoFetch.mockReset().mockResolvedValue({
    isConnected: true,
    isInternetReachable: true,
  });
  safeRemoveLS(SESSIONS_STORAGE_KEY);
  safeRemoveLS(ACTIVE_SESSION_KEY);
  safeRemoveLS("hub_chat_history");
});

afterEach(() => jest.useRealTimers());

it("stores a delayed reply in its original session after creating another one", async () => {
  const release = holdReply();
  const { result, unmount } = renderHook(useChat);
  const originalId = result.current.activeId;

  let request!: Promise<void>;
  act(() => {
    request = result.current.send("Питання тільки для першої бесіди");
    result.current.handleCreateSession();
  });
  const newId = result.current.activeId;
  expect(newId).not.toBe(originalId);
  expect(result.current.messages).toEqual([]);

  await act(async () => {
    release({ text: "Відповідь для першої бесіди" });
    await request;
  });

  expect(result.current.messages).toEqual([]);
  expect(result.current.loading).toBe(false);
  unmount();
  const history = loadSessions();
  expect(history.find(({ id }) => id === originalId)?.messages).toEqual([
    expect.objectContaining({
      role: "user",
      text: "Питання тільки для першої бесіди",
    }),
    expect.objectContaining({
      role: "assistant",
      text: "Відповідь для першої бесіди",
    }),
  ]);
  expect(history.find(({ id }) => id === newId)?.messages).toEqual([]);
});

it("does not recreate a deleted session or add its delayed reply to the replacement", async () => {
  const release = holdReply();
  const { result, unmount } = renderHook(useChat);
  const removedId = result.current.activeId;
  let request!: Promise<void>;
  act(() => {
    request = result.current.send("Питання з видаленої бесіди");
  });
  act(() => result.current.handleDeleteSession(removedId));

  await act(async () => {
    release({ text: "Запізніла відповідь" });
    await request;
  });

  const replacementId = result.current.activeId;
  expect(replacementId).not.toBe(removedId);
  expect(result.current.messages).toEqual([]);
  unmount();
  expect(loadSessions()).toEqual([
    expect.objectContaining({ messages: [], id: replacementId }),
  ]);
});

it.each(["json", "sse"] as const)(
  "keeps the %s follow-up after a tool call in its original session",
  async (format) => {
    const release = hold<Response>(mockApi.chat.stream);
    mockApi.chat.send.mockResolvedValueOnce({
      tool_calls: [{ id: "call-1", name: "get_time", input: {} }],
    });
    const { result } = renderHook(useChat);
    const olderId = result.current.activeId;
    act(() => result.current.handleCreateSession());
    const origin = result.current.activeId;
    let request!: Promise<void>;
    await act(async () => {
      request = result.current.send("Котра година?");
    });
    expect(mockApi.chat.stream).toHaveBeenCalledWith(
      expect.objectContaining({
        tool_results: [expect.objectContaining({ tool_use_id: "call-1" })],
      }),
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );

    act(() => result.current.handleSelectSession(olderId));
    await act(async () => {
      const text = "Відповідь після інструмента";
      const response =
        format === "sse"
          ? new Response(
              `data: ${JSON.stringify({ t: text })}\n\ndata: [DONE]\n\n`,
              {
                headers: { "content-type": "text/event-stream" },
              },
            )
          : new Response(JSON.stringify({ text }));
      release(response);
      await request;
    });
    expect(result.current.messages).toEqual([]);
    act(() => result.current.handleSelectSession(origin));
    expect(result.current.messages[1]?.text).toContain(
      "Відповідь після інструмента",
    );
  },
);

it("shows an unsupported mobile tool as unperformed even when synthesis succeeds", async () => {
  mockApi.chat.send.mockResolvedValueOnce({
    tool_calls: [
      {
        id: "call-1",
        name: "create_transaction",
        input: { type: "expense", amount: 49 },
      },
    ],
  });
  mockApi.chat.stream.mockResolvedValueOnce(
    new Response(JSON.stringify({ text: "Цю дію можна зробити у вебверсії." })),
  );
  const { result } = renderHook(useChat);
  await act(async () => result.current.send("Запиши витрату 49 грн"));

  const reply = result.current.messages[1];
  expect(reply?.text).not.toContain("✓");
  expect(reply?.cards).toEqual([
    expect.objectContaining({
      toolName: "create_transaction",
      status: "failed",
      title: "Дію не виконано",
    }),
  ]);
  const request = mockApi.chat.stream.mock.calls[0]?.[0];
  expect(request.tool_results).toEqual([
    expect.objectContaining({
      tool_use_id: "call-1",
      content: expect.stringContaining("не виконано"),
    }),
  ]);
});

it("keeps the partial text when synthesis sends an error frame", async () => {
  mockApi.chat.send.mockResolvedValueOnce({
    tool_calls: [{ id: "call-1", name: "get_time", input: {} }],
  });
  mockApi.chat.stream.mockResolvedValueOnce(
    new Response(
      'data: {"t":"Початок відповіді."}\n\ndata: {"err":"Потік перервався"}\n\n',
      { headers: { "content-type": "text/event-stream" } },
    ),
  );
  const { result } = renderHook(useChat);
  await act(async () => result.current.send("Котра година?"));

  const reply = result.current.messages[1]?.text;
  expect(reply).toContain("Початок відповіді.");
  expect(reply).toContain("Потік перервався");
  expect(result.current.loading).toBe(false);
});

it("marks a partial synthesis without the terminal frame as interrupted", async () => {
  mockApi.chat.send.mockResolvedValueOnce({
    tool_calls: [{ id: "call-1", name: "get_time", input: {} }],
  });
  mockApi.chat.stream.mockResolvedValueOnce(
    new Response('data: {"t":"Уже отриманий текст."}\n\n', {
      headers: { "content-type": "text/event-stream" },
    }),
  );
  const { result } = renderHook(useChat);
  await act(async () => result.current.send("Котра година?"));

  const reply = result.current.messages[1]?.text;
  expect(reply).toContain("Уже отриманий текст.");
  expect(reply).toContain("Відповідь обірвалась");
});

it("uses the timeout notice even if the turn reached synthesis", async () => {
  mockApi.chat.send.mockResolvedValueOnce({
    tool_calls: [{ id: "call-1", name: "get_time", input: {} }],
  });
  waitForAbort(mockApi.chat.stream);
  const { result } = renderHook(useChat);
  let request!: Promise<void>;
  await act(async () => {
    request = result.current.send("Що нового?");
  });
  expect(mockApi.chat.stream).toHaveBeenCalledTimes(1);
  await act(async () => {
    jest.advanceTimersByTime(90_000);
    await request;
  });

  expect(result.current.messages[1]?.text).toContain(
    "Час очікування вичерпано. Спробуй ще раз.",
  );
});

it("queues only one request per turn and saves cancellation in its origin", async () => {
  waitForAbort();
  const { result } = renderHook(useChat);
  const origin = result.current.activeId;
  let request!: Promise<void>;
  act(() => {
    request = result.current.send("Перший запит");
    void result.current.send("Другий запит");
  });
  expect(mockApi.chat.send).toHaveBeenCalledTimes(1);
  act(() => result.current.handleCreateSession());
  await act(async () => {
    result.current.cancelInFlight();
    await request;
  });
  expect(result.current.messages).toEqual([]);
  act(() => result.current.handleSelectSession(origin));
  expect(result.current.messages.map(({ text }) => text)).toEqual([
    "Перший запит",
    "Запит скасовано.",
  ]);
});

it("records a timeout notice only in the session that sent the request", async () => {
  waitForAbort();
  const { result } = renderHook(useChat);
  const origin = result.current.activeId;
  let request!: Promise<void>;
  act(() => {
    request = result.current.send("Довгий запит");
  });
  act(() => result.current.handleCreateSession());
  await act(async () => {
    jest.advanceTimersByTime(90_000);
    await request;
  });

  expect(result.current.messages).toEqual([]);
  act(() => result.current.handleSelectSession(origin));
  expect(result.current.messages[1]?.text).toBe(
    "Час очікування вичерпано. Спробуй ще раз.",
  );
});

it("opens the local command catalogue offline and keeps the failed turn in the selected session", async () => {
  mockNetInfoFetch.mockResolvedValue({
    isConnected: false,
    isInternetReachable: null,
  });
  const openCatalogue = jest.fn();
  const { result } = renderHook(() => useChat(openCatalogue));
  await act(async () => {});
  expect(result.current.online).toBe(false);
  const origin = result.current.activeId;
  await act(async () => result.current.send("/команди"));
  expect(openCatalogue).toHaveBeenCalledTimes(1);
  expect(result.current.messages).toEqual([]);

  await act(async () => result.current.send("Текст без мережі"));
  expect(mockApi.chat.send).not.toHaveBeenCalled();
  act(() => result.current.handleCreateSession());
  expect(result.current.messages).toEqual([]);
  act(() => result.current.handleSelectSession(origin));
  expect(result.current.messages.map(({ text }) => text)).toEqual([
    "Текст без мережі",
    expect.stringContaining("Немає підключення"),
  ]);
});

it("persists the latest session history when the app enters the background before the debounce", () => {
  const listen = jest.spyOn(AppState, "addEventListener").mockClear();
  try {
    const { result } = renderHook(useChatSessions);
    const origin = result.current.activeId;
    const message = makeUserMsg("Зберегти перед згортанням");
    act(() => {
      result.current.updateSessionMessages(origin, [message]);
    });
    expect(loadSessions()).toEqual([]);

    const listener = listen.mock.calls.find(
      ([event]) => event === "change",
    )?.[1];
    expect(listener).toBeDefined();
    act(() => listener?.("background"));
    expect(loadSessions()).toEqual([
      expect.objectContaining({ id: origin, messages: [message] }),
    ]);
  } finally {
    listen.mockRestore();
  }
});

it("reads both saved conversations even when the latest conversation has a populated legacy mirror", () => {
  const older = createSession([makeUserMsg("Стара бесіда")]);
  const newer = createSession([makeUserMsg("Нова бесіда з повідомленнями")]);
  saveSessions([older, newer]);

  expect(loadSessions()).toEqual([older, newer]);
  expect(loadSessions()).toEqual([older, newer]);
});

it("migrates a legacy-only transcript once and preserves the resulting session ID", () => {
  const message = makeUserMsg("Повідомлення зі старої версії");
  safeWriteLS("hub_chat_history", [message]);

  const migrated = loadSessions();
  expect(migrated).toEqual([expect.objectContaining({ messages: [message] })]);
  expect(loadSessions()).toEqual(migrated);
});
