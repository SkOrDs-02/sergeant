/**
 * Render coverage for the mobile HubChat shell.
 *
 * Scope мінімального acceptance:
 *  1. Empty-state — `ChatEmpty` показано на старті, без активних
 *     `messages` після seed-intro flush.
 *  2. Send pipeline — натиск на «Надіслати» з заповненим input-ом
 *     ходить через mocked `api.chat.send` і додає assistant-message
 *     до UI.
 *  3. Render AI response — текст з `data.text` рендериться як
 *     assistant-bubble (`text-fg`).
 *
 * Також перевіряємо, як запізнілі відповіді зберігаються після перемикання
 * або видалення бесіди, і як відновлюється остання відкрита бесіда.
 */
import {
  fireEvent,
  render,
  renderHook,
  waitFor,
  act,
} from "@testing-library/react-native";
import NetInfo, {
  type NetInfoState,
  type NetInfoStateType,
} from "@react-native-community/netinfo";
import { ApiClientProvider } from "@sergeant/api-client/react";
import { createApiClient } from "@sergeant/api-client";

import { HubChat } from "../HubChat";
import { ToastProvider } from "@/components/ui/Toast";
import {
  ACTIVE_SESSION_KEY,
  createSession,
  loadActiveSessionId,
  loadSessions,
  saveActiveSessionId,
  saveSessions,
  SESSIONS_STORAGE_KEY,
} from "../hubChatSessions";
import { lsRemove, lsWrite, makeUserMsg } from "../hubChatUtils";
import { useChatSessions } from "../useChatSessions";

function emitNetwork(isConnected: boolean, isInternetReachable: boolean) {
  const netInfo = NetInfo as typeof NetInfo & {
    __setState: (state: Partial<NetInfoState>) => void;
  };
  netInfo.__setState({ isConnected, isInternetReachable });
}

function makeFetchImpl(payload: { text?: string; tool_calls?: unknown[] }) {
  return jest.fn(
    async () =>
      ({
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "application/json" }),
        text: async () => JSON.stringify(payload),
      }) as Response,
  );
}

function renderHubChat(payload: { text?: string; tool_calls?: unknown[] }) {
  const fetchImpl = makeFetchImpl(payload);
  const apiClient = createApiClient({
    baseUrl: "http://127.0.0.1",
    fetchImpl: fetchImpl as unknown as typeof fetch,
  });
  const utils = render(
    <ApiClientProvider client={apiClient}>
      <ToastProvider>
        <HubChat />
      </ToastProvider>
    </ApiClientProvider>,
  );
  return { ...utils, fetchImpl };
}

describe("HubChat (mobile)", () => {
  beforeEach(() => {
    // Isolate persisted state between tests — the in-memory MMKV
    // shim from jest.setup.js keeps data across renders otherwise.
    lsRemove(SESSIONS_STORAGE_KEY);
    lsRemove(ACTIVE_SESSION_KEY);
    lsRemove("hub_chat_history");
    emitNetwork(true, true);
  });

  it("рендерить empty-state на свіжій сесії", () => {
    // Тест називався так і раніше, але перевіряв три сторонні testID
    // (header/input/send), а коментар усередині прямо ВИПРАВДОВУВАВ
    // відсутність порожнього стану: «intro-message теж вважаємо валідним
    // baseline-ом». Тобто він проходив однаково і тоді, коли `ChatEmpty`
    // рендерився, і тоді, коли `normalizeStoredMessages` робив його
    // недосяжним — а робив він це завжди. Тепер тест перевіряє те, що
    // обіцяє назвою.
    const { getByTestId } = renderHubChat({ text: "noop" });
    expect(getByTestId("hub-chat-header")).toBeTruthy();
    expect(getByTestId("hub-chat-input")).toBeTruthy();
    expect(getByTestId("hub-chat-send")).toBeTruthy();
    expect(getByTestId("chat-empty")).toBeTruthy();
    // Чіпи — те, заради чого порожній стан і існує: вони кажуть, ЩО САМЕ
    // можна спитати, тоді як привітальний абзац переказував це прозою.
    expect(getByTestId("chat-empty-suggestion-finyk")).toBeTruthy();
  });

  it("надсилає message через `api.chat.send` після тапу на send", async () => {
    const { getByTestId, fetchImpl } = renderHubChat({
      text: "Привіт, я допоможу!",
    });
    await act(async () => {
      fireEvent.changeText(
        getByTestId("hub-chat-input"),
        "Скільки я витратив?",
      );
    });
    await act(async () => {
      fireEvent.press(getByTestId("hub-chat-send"));
    });
    await waitFor(() => {
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });
    const callArgs = (fetchImpl.mock.calls[0] ?? []) as unknown as [
      string,
      RequestInit,
    ];
    const [url, init] = callArgs;
    // `createApiClient` rewrites `/api/chat` → `/api/v1/chat`
    // (per packages/api-client/src/httpClient.ts default prefix).
    expect(typeof url === "string" ? url : String(url)).toMatch(
      /\/api\/(?:v1\/)?chat$/,
    );
    const body = JSON.parse(init.body as string) as {
      messages: { role: string; content: string }[];
    };
    expect(body.messages.at(-1)).toEqual({
      role: "user",
      content: "Скільки я витратив?",
    });
  });

  it("рендерить AI-відповідь bubble-ом з повним текстом", async () => {
    const { getByTestId, findByText } = renderHubChat({
      text: "Ось твій звіт за тиждень.",
    });
    await act(async () => {
      fireEvent.changeText(getByTestId("hub-chat-input"), "Звіт за тиждень?");
    });
    await act(async () => {
      fireEvent.press(getByTestId("hub-chat-send"));
    });
    expect(await findByText("Ось твій звіт за тиждень.")).toBeTruthy();
  });

  it("повертає запізнілу відповідь до першої бесіди після створення нової", async () => {
    const { getByTestId, queryByText, fetchImpl, unmount } = renderHubChat({});
    const firstId = loadActiveSessionId();
    let finishReply!: (response: Response) => void;
    fetchImpl.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finishReply = resolve;
        }),
    );

    fireEvent.changeText(
      getByTestId("hub-chat-input"),
      "Питання першої бесіди",
    );
    await act(async () => fireEvent.press(getByTestId("hub-chat-send")));
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    fireEvent.press(getByTestId("hub-chat-new-session"));
    const secondId = loadActiveSessionId();
    await act(async () => {
      finishReply(
        new Response(JSON.stringify({ text: "Відповідь першої бесіди" }), {
          headers: { "content-type": "application/json" },
        }),
      );
    });

    expect(queryByText("Відповідь першої бесіди")).toBeNull();
    expect(firstId).toBeTruthy();
    expect(secondId).toBeTruthy();
    expect(secondId).not.toBe(firstId);
    unmount();
    const sessions = loadSessions();
    expect(sessions.find(({ id }) => id === firstId)?.messages).toEqual([
      expect.objectContaining({ role: "user", text: "Питання першої бесіди" }),
      expect.objectContaining({
        role: "assistant",
        text: "Відповідь першої бесіди",
      }),
    ]);
    expect(sessions.find(({ id }) => id === secondId)?.messages).toEqual([]);
  });

  it.each(["raw", "json"] as const)(
    "відновлює вибрану бесіду після повторного відкриття (%s)",
    (format) => {
      const selected = {
        ...createSession([makeUserMsg("Вибрана бесіда")]),
        updatedAt: 10,
      };
      const newer = {
        ...createSession([makeUserMsg("Новіша бесіда")]),
        updatedAt: 20,
      };
      saveSessions([selected, newer]);
      if (format === "raw") saveActiveSessionId(selected.id);
      else lsWrite(ACTIVE_SESSION_KEY, JSON.stringify(selected.id));

      const { getByText, queryByText } = renderHubChat({});
      expect(getByText("Вибрана бесіда")).toBeTruthy();
      expect(queryByText("Новіша бесіда")).toBeNull();
      expect(loadSessions().map(({ id }) => id)).toEqual([
        newer.id,
        selected.id,
      ]);
    },
  );

  it("не відновлює видалену бесіду після запізнілого оновлення", () => {
    const { result, unmount } = renderHook(useChatSessions, {
      wrapper: ToastProvider,
    });
    const removedId = result.current.activeId;
    const updateRemoved = result.current.setMessages;

    act(() => result.current.handleDeleteSession(removedId));
    act(() =>
      updateRemoved([
        { id: "late", role: "assistant", text: "Запізніла відповідь" },
      ]),
    );

    const replacementId = result.current.activeId;
    expect(replacementId).not.toBe(removedId);
    expect(result.current.messages).toEqual([]);
    unmount();
    expect(loadSessions()).toEqual([
      expect.objectContaining({ id: replacementId, messages: [] }),
    ]);
  });

  it("пізня початкова перевірка не скасовує втрату зв’язку", async () => {
    let finishInitialRead!: (state: NetInfoState) => void;
    const initialRead = new Promise<NetInfoState>((resolve) => {
      finishInitialRead = resolve;
    });
    jest.mocked(NetInfo.fetch).mockReturnValueOnce(initialRead);
    const { findByText, getByTestId, queryByText, fetchImpl } = renderHubChat({
      text: "Зв’язок відновлено",
    });

    act(() => emitNetwork(true, false));
    expect(queryByText(/Офлайн ·/)).toBeTruthy();
    await act(async () => {
      finishInitialRead({
        type: "unknown" as NetInfoStateType.unknown,
        details: null,
        isConnected: true,
        isInternetReachable: null,
      });
    });

    fireEvent.changeText(getByTestId("hub-chat-input"), "Запит без інтернету");
    await act(async () => fireEvent.press(getByTestId("hub-chat-send")));
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(queryByText(/Немає підключення/)).toBeTruthy();

    act(() => emitNetwork(true, true));
    fireEvent.changeText(
      getByTestId("hub-chat-input"),
      "Запит після відновлення",
    );
    await act(async () => fireEvent.press(getByTestId("hub-chat-send")));
    expect(await findByText("Зв’язок відновлено")).toBeTruthy();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("показує офлайн із початкового знімка, якщо подій ще не було", async () => {
    jest.mocked(NetInfo.fetch).mockResolvedValueOnce({
      type: "unknown" as NetInfoStateType.unknown,
      details: null,
      isConnected: false,
      isInternetReachable: null,
    });
    const { findByText } = renderHubChat({ text: "noop" });
    expect(await findByText(/Офлайн ·/)).toBeTruthy();
  });

  describe("дії, недоступні в мобільному HubChat", () => {
    async function requestTransaction() {
      const call = {
        id: "tool-1",
        name: "create_transaction",
        input: { type: "expense", amount: 120 },
      };
      const payload = {
        tool_calls: [call],
        tool_calls_raw: [{ ...call, type: "tool_use" }],
        round_trip_ticket: "ticket-fixture",
      };
      const ui = renderHubChat(payload);
      ui.fetchImpl.mockImplementationOnce(makeFetchImpl(payload));
      ui.fetchImpl.mockImplementationOnce(
        makeFetchImpl({ text: "Відкрий вебверсію." }),
      );
      fireEvent.changeText(
        ui.getByTestId("hub-chat-input"),
        "Запиши витрату 120 грн",
      );
      await act(async () => fireEvent.press(ui.getByTestId("hub-chat-send")));
      expect(ui.fetchImpl).toHaveBeenCalledTimes(2);
      return ui;
    }

    it("не підтверджує витрату, коли мобільний застосунок її не записав", async () => {
      const { getByText, queryByText } = await requestTransaction();
      expect(queryByText("Операцію записано")).toBeNull();
      expect(getByText("Дію не виконано")).toBeOnTheScreen();
      expect(
        getByText(/Дію не виконано в мобільному застосунку/),
      ).toBeOnTheScreen();
    });

    it("повертає квиток першого запиту під час продовження тієї самої відповіді", async () => {
      const { fetchImpl } = await requestTransaction();
      const [, init] = fetchImpl.mock.calls[1] as unknown as [
        string,
        RequestInit,
      ];
      expect(JSON.parse(init.body as string)).toMatchObject({
        round_trip_ticket: "ticket-fixture",
        tool_results: [
          {
            tool_use_id: "tool-1",
            content: expect.stringContaining("Дію не виконано"),
          },
        ],
        stream: true,
      });
    });
  });
});
