/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// ─── Collaborator mocks ───────────────────────────────────────────────────────
// useChatSend orchestrates the send pipeline: chat API → tool-call firewall →
// executeActions → SSE follow-up. We mock the network + the executor so the
// test exercises the hook's own branching (plain reply vs validated tool call
// vs rejected tool call) without a real server or LocalStorage mutation.

const { sendMock, streamMock, executeActionsMock, consumeSseMock } = vi.hoisted(
  () => ({
    sendMock: vi.fn(),
    streamMock: vi.fn(),
    executeActionsMock: vi.fn(),
    consumeSseMock: vi.fn(),
  }),
);

vi.mock("../../lib/hubChatUtils", async () => {
  const actual = await vi.importActual<typeof import("../../lib/hubChatUtils")>(
    "../../lib/hubChatUtils",
  );
  return {
    ...actual,
    // Default to the real consumer; individual tests override per-case.
    consumeHubChatSse: consumeSseMock,
  };
});

vi.mock("@shared/api", async () => {
  const actual =
    await vi.importActual<typeof import("@shared/api")>("@shared/api");
  return {
    ...actual,
    chatApi: { send: sendMock, firstTurn: sendMock, stream: streamMock },
  };
});

vi.mock("../useFinykHubPreview", () => ({
  useFinykHubPreview: () => ({
    data: { hasMonoData: false },
    dataUpdatedAt: 0,
  }),
}));

vi.mock("../../billing/usePlan", () => ({
  usePlan: () => ({ isPro: true, plan: "pro", isLoading: false }),
}));

vi.mock("../../lib/hubChatContext", () => ({
  buildContextMeasured: () => "ctx",
}));

vi.mock("../../lib/hubChatActions", () => ({
  executeActions: executeActionsMock,
}));

vi.mock("../../lib/hubChatSpeech", () => ({
  VOICE_KEYWORDS: /голосом|вголос|скажи|озвуч|прочитай/i,
  speak: vi.fn(),
  stopSpeaking: vi.fn(),
}));

vi.mock("@shared/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => true,
}));

vi.mock("@shared/hooks/useToast", () => ({
  useToast: () => ({
    show: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    dismiss: vi.fn(),
  }),
}));

import { useChatSend } from "./useChatSend";
import { chatKeys } from "@shared/lib/api/queryKeys";
import type { ChatMessage } from "../../lib/hubChatUtils";

function makeWrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  };
}

function renderSend(messages: ChatMessage[] = []) {
  return renderHook(() => useChatSend({ messages, setMessages: vi.fn() }), {
    wrapper: makeWrapper(),
  });
}

beforeEach(() => {
  sendMock.mockReset();
  streamMock.mockReset();
  executeActionsMock.mockReset();
  consumeSseMock.mockReset();
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useChatSend (audit 03 F22 — SSE + tool-calls)", () => {
  it("renders a plain assistant reply when the server returns no tool_calls", async () => {
    const captured: ChatMessage[][] = [];
    const setMessages = vi.fn((updater: unknown) => {
      if (typeof updater === "function") {
        const prev = captured.at(-1) ?? [];
        captured.push((updater as (m: ChatMessage[]) => ChatMessage[])(prev));
      }
    });
    sendMock.mockResolvedValue({ text: "Твій баланс — 1000 грн." });

    const { result } = renderHook(
      () => useChatSend({ messages: [], setMessages }),
      { wrapper: makeWrapper() },
    );

    await act(async () => {
      await result.current.send("який мій баланс");
    });

    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(executeActionsMock).not.toHaveBeenCalled();
    const flat = captured.flat();
    expect(flat.some((m) => m.text === "Твій баланс — 1000 грн.")).toBe(true);
  });

  it("drops empty assistant replies from history so the server does not 400 the whole thread", async () => {
    sendMock.mockResolvedValue({ text: "Ок." });
    const { result } = renderSend([
      { id: "u1", role: "user", text: "як мої звички" },
      { id: "a1", role: "assistant", text: "" },
    ]);

    await act(async () => {
      await result.current.send("а за місяць?");
    });

    const payload = sendMock.mock.calls[0]![0] as {
      messages: Array<{ role: string; content: string }>;
    };
    expect(payload.messages).toEqual([
      { role: "user", content: "як мої звички" },
      { role: "user", content: "а за місяць?" },
    ]);
  });

  it("runs a validated tool call through executeActions then streams the follow-up", async () => {
    const setMessages = vi.fn();
    sendMock.mockResolvedValue({
      tool_calls: [{ id: "tc1", name: "log_water", input: { amount_ml: 250 } }],
      tool_calls_raw: [{ id: "tc1" }],
    });
    executeActionsMock.mockResolvedValue([
      { name: "log_water", result: "Записав 250 мл води" },
    ]);
    // Follow-up stream — non-SSE JSON branch keeps the test transport-free.
    streamMock.mockResolvedValue(
      new Response(JSON.stringify({ text: "Готово!" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const { result } = renderHook(
      () => useChatSend({ messages: [], setMessages }),
      { wrapper: makeWrapper() },
    );

    await act(async () => {
      await result.current.send("випив 250 мл води");
    });

    await waitFor(() => expect(executeActionsMock).toHaveBeenCalledTimes(1));
    const dispatched = executeActionsMock.mock.calls[0]![0] as Array<{
      name: string;
    }>;
    expect(dispatched[0]!.name).toBe("log_water");
    expect(streamMock).toHaveBeenCalledTimes(1);
  });

  it("retains streamed text and reports interruption when synthesis closes early", async () => {
    const { consumeHubChatSse } = await vi.importActual<
      typeof import("../../lib/hubChatUtils")
    >("../../lib/hubChatUtils");
    consumeSseMock.mockImplementationOnce(consumeHubChatSse);
    sendMock.mockResolvedValue({
      tool_calls: [{ id: "tc1", name: "log_water", input: { amount_ml: 250 } }],
      tool_calls_raw: [{ id: "tc1" }],
    });
    executeActionsMock.mockResolvedValue([
      { name: "log_water", result: "Записав 250 мл води" },
    ]);
    streamMock.mockResolvedValue(
      new Response('data: {"t":"Вже отриманий текст."}\n\n', {
        headers: { "content-type": "text/event-stream" },
      }),
    );

    let messages: ChatMessage[] = [];
    const setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>> = (
      update,
    ) => {
      messages = typeof update === "function" ? update(messages) : update;
    };
    const { result } = renderHook(
      () => useChatSend({ messages, setMessages }),
      {
        wrapper: makeWrapper(),
      },
    );
    await act(async () => {
      await result.current.send("випив 250 мл води");
    });

    const reply = messages.at(-1);
    expect(reply?.text).toContain("Вже отриманий текст.");
    expect(reply?.text).toContain("Відповідь обірвалась");
    expect(reply?.error).toBe(true);
  });

  it.each([
    { mode: "done", notice: null },
    { mode: "network error", notice: "Немає зʼєднання з мережею" },
    { mode: "user abort", notice: "Запит скасовано." },
  ])("keeps visible synthesis text after $mode", async ({ mode, notice }) => {
    const { consumeHubChatSse } = await vi.importActual<
      typeof import("../../lib/hubChatUtils")
    >("../../lib/hubChatUtils");
    consumeSseMock.mockImplementationOnce(consumeHubChatSse);
    sendMock.mockResolvedValue({
      tool_calls: [{ id: "tc1", name: "log_water", input: { amount_ml: 250 } }],
      tool_calls_raw: [{ id: "tc1" }],
    });
    executeActionsMock.mockResolvedValue([
      { name: "log_water", result: "Записав 250 мл води" },
    ]);
    const partial = "Вже отриманий текст.";
    const encoder = new TextEncoder();
    let failRead: () => void = () => {
      throw new Error("The synthesis stream has not started");
    };
    streamMock.mockImplementation(
      (_: unknown, { signal }: { signal: AbortSignal }) =>
        Promise.resolve(
          new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(
                  encoder.encode(`data: ${JSON.stringify({ t: partial })}\n\n`),
                );
                if (mode === "done") {
                  for (const piece of ["data: [DO", "NE]", "\n\n"]) {
                    controller.enqueue(encoder.encode(piece));
                  }
                  controller.close();
                  return;
                }
                failRead = () =>
                  controller.error(new TypeError("network connection lost"));
                signal.addEventListener(
                  "abort",
                  () => controller.error(signal.reason),
                  { once: true },
                );
              },
            }),
            { headers: { "content-type": "text/event-stream" } },
          ),
        ),
    );

    let messages: ChatMessage[] = [];
    const setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>> = (
      update,
    ) => {
      messages = typeof update === "function" ? update(messages) : update;
    };
    const { result } = renderHook(
      () => useChatSend({ messages, setMessages }),
      { wrapper: makeWrapper() },
    );
    let sending: Promise<void> | undefined;
    act(() => {
      sending = result.current.send("випив 250 мл води");
    });
    await waitFor(() => expect(messages.at(-1)?.text).toContain(partial));
    await act(async () => {
      if (mode === "network error") failRead();
      if (mode === "user abort") result.current.cancelInFlight();
      await sending;
    });

    const reply = messages.at(-1);
    if (notice === null) {
      expect(reply?.text).toBe(partial);
      expect(reply?.error).not.toBe(true);
    } else {
      expect(reply?.text).toContain(`${partial}\n\n${notice}`);
      expect(reply?.error).toBe(true);
    }
  });

  // AI-5 рішення 1: хід з інструментом коштує ОДНУ одиницю квоти лише тоді,
  // коли тур синтезу повертає квиток першого туру. Без нього сервер списує
  // другу одиницю (`aiQuota.ts::tryConsumeRoundTripTicket`), а трейс ходу в
  // PostHog розпадається на два (`chat.ts`, `toolTraceId`).
  it("повертає round_trip_ticket першого туру в запиті синтезу", async () => {
    sendMock.mockResolvedValue({
      tool_calls: [{ id: "tc1", name: "log_water", input: { amount_ml: 250 } }],
      tool_calls_raw: [{ type: "tool_use", id: "tc1" }],
      round_trip_ticket: "4b0c5d2e-1f3a-4c6b-9d8e-7a6b5c4d3e2f",
    });
    executeActionsMock.mockResolvedValue([
      { name: "log_water", result: "Записав 250 мл води" },
    ]);
    streamMock.mockResolvedValue(
      new Response(JSON.stringify({ text: "Готово!" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const { result } = renderSend();
    await act(async () => {
      await result.current.send("випив 250 мл води");
    });

    await waitFor(() => expect(streamMock).toHaveBeenCalledTimes(1));
    const payload = streamMock.mock.calls[0]![0] as {
      round_trip_ticket?: string;
    };
    expect(payload.round_trip_ticket).toBe(
      "4b0c5d2e-1f3a-4c6b-9d8e-7a6b5c4d3e2f",
    );
  });

  // С-2 (а): «знайди, потім зміни ту» наступним повідомленням.
  it("запамʼятовує id знайденої операції на репліці асистента", async () => {
    const captured: ChatMessage[][] = [];
    const setMessages = vi.fn((updater: unknown) => {
      if (typeof updater === "function") {
        const prev = captured.at(-1) ?? [];
        captured.push((updater as (m: ChatMessage[]) => ChatMessage[])(prev));
      }
    });
    sendMock.mockResolvedValue({
      tool_calls: [
        { id: "tc1", name: "find_transaction", input: { query: "Сільпо" } },
      ],
      tool_calls_raw: [{ type: "tool_use", id: "tc1" }],
    });
    const found =
      "Знайдено 1 операц.: m_7c40: 2026-11-17 · 412 грн · Сільпо · Продукти";
    executeActionsMock.mockResolvedValue([
      { name: "find_transaction", result: found, ok: true },
    ]);
    streamMock.mockResolvedValue(
      new Response(JSON.stringify({ text: "Знайшов покупку в Сільпо." }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const { result } = renderHook(
      () => useChatSend({ messages: [], setMessages }),
      { wrapper: makeWrapper() },
    );
    await act(async () => {
      await result.current.send("знайди Сільпо");
    });

    const reply = captured
      .flat()
      .find((m) => m.role === "assistant" && m.toolRefs);
    expect(reply?.toolRefs).toBe(`- find_transaction: ${found}`);
  });

  it("наступне повідомлення несе id з останньої відповіді в блоці ДАНІ", async () => {
    sendMock.mockResolvedValue({ text: "Ок." });
    const { result } = renderSend([
      { id: "u1", role: "user", text: "знайди Сільпо" },
      {
        id: "a1",
        role: "assistant",
        text: "Знайшов покупку в Сільпо.",
        toolRefs: "- find_transaction: Знайдено 1 операц.: m_7c40: 2026-11-17",
      },
    ]);
    await act(async () => {
      await result.current.send("перенеси її в Кафе");
    });

    const payload = sendMock.mock.calls[0]![0] as { context: string };
    expect(payload.context).toBe(
      "ctx\n\n[Записи з попередньої відповіді]\n- find_transaction: Знайдено 1 операц.: m_7c40: 2026-11-17",
    );
  });

  it("без tool-ходу перед повідомленням контекст без блоку записів", async () => {
    sendMock.mockResolvedValue({ text: "Ок." });
    const { result } = renderSend([
      { id: "u1", role: "user", text: "привіт" },
      { id: "a1", role: "assistant", text: "Привіт!" },
    ]);
    await act(async () => {
      await result.current.send("як справи");
    });
    const payload = sendMock.mock.calls[0]![0] as { context: string };
    expect(payload.context).toBe("ctx");
  });

  it("без квитка в першому турі поле в синтезі відсутнє, а не порожнє", async () => {
    sendMock.mockResolvedValue({
      tool_calls: [{ id: "tc1", name: "log_water", input: { amount_ml: 250 } }],
      tool_calls_raw: [{ type: "tool_use", id: "tc1" }],
    });
    executeActionsMock.mockResolvedValue([
      { name: "log_water", result: "Записав 250 мл води" },
    ]);
    streamMock.mockResolvedValue(
      new Response(JSON.stringify({ text: "Готово!" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const { result } = renderSend();
    await act(async () => {
      await result.current.send("випив 250 мл води");
    });

    await waitFor(() => expect(streamMock).toHaveBeenCalledTimes(1));
    const payload = streamMock.mock.calls[0]![0] as Record<string, unknown>;
    expect("round_trip_ticket" in payload).toBe(false);
  });

  it("rejects a malformed tool call (unknown name) and never mutates", async () => {
    const setMessages = vi.fn();
    sendMock.mockResolvedValue({
      text: "fallback text",
      tool_calls: [
        { id: "tc1", name: "definitely_not_a_real_tool", input: {} },
      ],
    });

    const { result } = renderHook(
      () => useChatSend({ messages: [], setMessages }),
      { wrapper: makeWrapper() },
    );

    await act(async () => {
      await result.current.send("зроби щось небезпечне");
    });

    // Firewall (toolCallSchema.parseToolCalls) rejects the unknown name —
    // executeActions must NOT run, the turn falls back to plain text.
    expect(executeActionsMock).not.toHaveBeenCalled();
    expect(streamMock).not.toHaveBeenCalled();
  });

  it("rejects a tool call with a structurally-broken envelope (missing id)", async () => {
    const setMessages = vi.fn();
    sendMock.mockResolvedValue({
      text: "fallback",
      // Missing `id` → envelope firewall fails before the name allow-list.
      tool_calls: [{ name: "log_water", input: { amount_ml: 100 } }],
    });

    const { result } = renderHook(
      () => useChatSend({ messages: [], setMessages }),
      { wrapper: makeWrapper() },
    );

    await act(async () => {
      await result.current.send("випив воду");
    });

    expect(executeActionsMock).not.toHaveBeenCalled();
  });

  it("ignores a send while a previous one is still loading", async () => {
    const setMessages = vi.fn();
    // First send never resolves → loading stays true.
    sendMock.mockReturnValueOnce(new Promise(() => {}));

    const { result } = renderHook(
      () => useChatSend({ messages: [], setMessages }),
      { wrapper: makeWrapper() },
    );

    await act(async () => {
      void result.current.send("перший");
    });
    await act(async () => {
      await result.current.send("другий");
    });

    // The guard on `loading` means the second send is dropped — send fired once.
    expect(sendMock).toHaveBeenCalledTimes(1);
  });

  it("does not call the API for an empty message", async () => {
    const { result } = renderSend();
    await act(async () => {
      await result.current.send("   ");
    });
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("caps the accumulated SSE stream (F15) and surfaces the friendly tail", async () => {
    const captured: ChatMessage[][] = [];
    const setMessages = vi.fn((updater: unknown) => {
      if (typeof updater === "function") {
        const prev = captured.at(-1) ?? [];
        captured.push((updater as (m: ChatMessage[]) => ChatMessage[])(prev));
      }
    });
    sendMock.mockResolvedValue({
      tool_calls: [{ id: "tc1", name: "log_water", input: { amount_ml: 250 } }],
      tool_calls_raw: [{ id: "tc1" }],
    });
    executeActionsMock.mockResolvedValue([
      { name: "log_water", result: "Записав 250 мл" },
    ]);
    streamMock.mockResolvedValue(
      new Response("stream", {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      }),
    );
    // Emit a single oversized delta — the in-loop cap must abort and throw.
    consumeSseMock.mockImplementation(
      async (_res: Response, onDelta: (d: string) => void) => {
        onDelta("x".repeat(256 * 1024 + 1));
      },
    );

    const { result } = renderHook(
      () => useChatSend({ messages: [], setMessages }),
      { wrapper: makeWrapper() },
    );

    await act(async () => {
      await result.current.send("випив воду");
    });

    // The catch-around-the-stream renders the friendly "занадто довга" tail
    // on the assistant turn rather than dumping the multi-MB body.
    const flat = captured.flat();
    expect(flat.some((m) => m.text.includes("Відповідь занадто довга"))).toBe(
      true,
    );
  });
});

// AI-6 (`docs/work/specs/audits/2026-09-01-product-audit/findings.md`) — коли
// синтез (другий тур) падає, картка інструмента вже побудована з результату
// ВИКОНАННЯ на клієнті. Клас інструмента (`getToolOutcomeClass`) вирішує,
// як картка про це каже.
describe("useChatSend — AI-6 картки на провалі синтезу", () => {
  it("state-mutating (log_water): дія лишається «Виконано», лише дописується примітка", async () => {
    const captured: ChatMessage[][] = [];
    const setMessages = vi.fn((updater: unknown) => {
      if (typeof updater === "function") {
        const prev = captured.at(-1) ?? [];
        captured.push((updater as (m: ChatMessage[]) => ChatMessage[])(prev));
      }
    });
    sendMock.mockResolvedValue({
      tool_calls: [{ id: "tc1", name: "log_water", input: { amount_ml: 250 } }],
      tool_calls_raw: [{ id: "tc1" }],
    });
    executeActionsMock.mockResolvedValue([
      { name: "log_water", result: "Записав 250 мл води" },
    ]);
    streamMock.mockRejectedValue(new Error("Денний ліміт AI вичерпано"));

    const { result } = renderHook(
      () => useChatSend({ messages: [], setMessages }),
      { wrapper: makeWrapper() },
    );

    await act(async () => {
      await result.current.send("випив 250 мл води");
    });

    const finalMessages = captured.at(-1) ?? [];
    const assistantMsg = finalMessages.find(
      (m) => m.role === "assistant" && m.cards && m.cards.length > 0,
    );
    expect(assistantMsg).toBeDefined();
    const card = assistantMsg!.cards!.find((c) => c.toolName === "log_water");
    expect(card?.status).toBe("completed");
    expect(card?.summary).toContain("Пояснення не дійшло");
  });

  it("advice (suggest_meal): картка переходить у failed замість «завершеної» поради", async () => {
    const captured: ChatMessage[][] = [];
    const setMessages = vi.fn((updater: unknown) => {
      if (typeof updater === "function") {
        const prev = captured.at(-1) ?? [];
        captured.push((updater as (m: ChatMessage[]) => ChatMessage[])(prev));
      }
    });
    sendMock.mockResolvedValue({
      tool_calls: [
        { id: "tc1", name: "suggest_meal", input: { meal_type: "dinner" } },
      ],
      tool_calls_raw: [{ id: "tc1" }],
    });
    executeActionsMock.mockResolvedValue([
      {
        name: "suggest_meal",
        result: "Зʼїдено сьогодні: 1200 ккал. Залишилось: 800 ккал.",
      },
    ]);
    streamMock.mockRejectedValue(new Error("Денний ліміт AI вичерпано"));

    const { result } = renderHook(
      () => useChatSend({ messages: [], setMessages }),
      { wrapper: makeWrapper() },
    );

    await act(async () => {
      await result.current.send("порадь вечерю");
    });

    const finalMessages = captured.at(-1) ?? [];
    const assistantMsg = finalMessages.find(
      (m) => m.role === "assistant" && m.cards && m.cards.length > 0,
    );
    expect(assistantMsg).toBeDefined();
    const card = assistantMsg!.cards!.find(
      (c) => c.toolName === "suggest_meal",
    );
    expect(card?.status).toBe("failed");
    expect(card?.summary).toBe(
      "Не вдалося отримати відповідь. Спробуй ще раз.",
    );
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Гейт підтвердження незворотних дій (канон hub-coach §8).
//
// AI-CONTEXT: юніт-тести самого `useDestructiveConfirm` доводять, що діалог
// працює. Вони НЕ доводять, що він УВІМКНЕНИЙ у конвеєр — а це і є та
// помилка, через яку контракт §8 роками існував лише на папері: класифікація
// `RISKY_TOOLS` була, вона фарбувала картку, і всі вважали, що гейт є.
// Тести нижче бʼють у сам `send()` і перевіряють `executeActions` —
// єдиний спостережний доказ того, що дані не змінились.
// ─────────────────────────────────────────────────────────────────────────────

describe("useChatSend — підтвердження незворотних дій (канон §8)", () => {
  function destructiveResponse() {
    sendMock.mockResolvedValue({
      tool_calls: [
        { id: "tc1", name: "delete_transaction", input: { tx_id: "m_42" } },
      ],
      tool_calls_raw: [{ id: "tc1" }],
    });
  }

  it("НЕ виконує деструктивний інструмент, доки згоди немає", async () => {
    // Робить неможливим повернення до старої моделі «виконали, а потім
    // показали червону картку». Якщо гейт приберуть із `send()`,
    // `executeActions` викличеться одразу і тест впаде.
    destructiveResponse();
    const { result } = renderSend();

    let sending!: Promise<void>;
    await act(async () => {
      sending = result.current.send("видали операцію m_42");
      await Promise.resolve();
    });

    await waitFor(() =>
      expect(
        result.current.confirmDestructive.pending?.items.map((i) => i.name),
      ).toEqual(["delete_transaction"]),
    );
    expect(executeActionsMock).not.toHaveBeenCalled();

    await act(async () => {
      result.current.confirmDestructive.reject();
      await sending;
    });
  });

  it("несе короткий підсумок аргументів (B39) — не лише голу назву", async () => {
    // До фіксу B39 діалог показував тільки назву інструмента; людина
    // погоджувалась на «delete_transaction» не бачачи, яку саме
    // транзакцію він видалить.
    destructiveResponse();
    const { result } = renderSend();

    let sending!: Promise<void>;
    await act(async () => {
      sending = result.current.send("видали операцію m_42");
      await Promise.resolve();
    });

    await waitFor(() =>
      expect(result.current.confirmDestructive.pending?.items).toEqual([
        // Підпис операції покриває destructiveConfirmSummary.test: тут сховище
        // порожнє, тож рядка-підсумку немає.
        { name: "delete_transaction" },
      ]),
    );

    await act(async () => {
      result.current.confirmDestructive.reject();
      await sending;
    });
  });

  it("відмова → нічого не виконано і другого запиту до моделі немає", async () => {
    // Другий асерт не менш важливий за перший: `tool_calls_raw` їде саме в
    // follow-up запиті, тож зайвий виклик і токени спалив би, і надіслав
    // моделі tool_use без результату.
    destructiveResponse();
    const { result } = renderSend();

    let sending!: Promise<void>;
    await act(async () => {
      sending = result.current.send("видали операцію m_42");
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(result.current.confirmDestructive.pending).not.toBeNull(),
    );

    await act(async () => {
      result.current.confirmDestructive.reject();
      await sending;
    });

    expect(executeActionsMock).not.toHaveBeenCalled();
    expect(streamMock).not.toHaveBeenCalled();
  });

  it("згода → інструмент виконується", async () => {
    destructiveResponse();
    executeActionsMock.mockResolvedValue([
      { name: "delete_transaction", result: "Операцію m_42 видалено" },
    ]);
    streamMock.mockResolvedValue(
      new Response(JSON.stringify({ text: "Готово!" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    const { result } = renderSend();

    let sending!: Promise<void>;
    await act(async () => {
      sending = result.current.send("видали операцію m_42");
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(result.current.confirmDestructive.pending).not.toBeNull(),
    );

    await act(async () => {
      result.current.confirmDestructive.accept();
      await sending;
    });

    await waitFor(() => expect(executeActionsMock).toHaveBeenCalledTimes(1));
  });

  // B21/B22 (рішення власника 2026-09-29): канали ін'єкції з чужого тексту.
  describe.each([
    {
      name: "remember",
      input: { fact: "алергія на горіхи", category: "allergy" },
      summary: "«алергія на горіхи»",
    },
    {
      name: "create_transaction",
      input: { type: "expense", amount: 200, category: "food" },
      summary: "витрата 200 грн, продукти",
    },
    {
      name: "export_module_data",
      input: { module: "finyk", format: "json" },
      summary: "модуль finyk, формат json",
    },
  ])("$name", ({ name, input, summary }) => {
    function response() {
      sendMock.mockResolvedValue({
        tool_calls: [{ id: "tc1", name, input }],
        tool_calls_raw: [{ id: "tc1" }],
      });
    }

    it("не виконується без згоди («Ні» → нічого не виконано)", async () => {
      response();
      const { result } = renderSend();

      let sending!: Promise<void>;
      await act(async () => {
        sending = result.current.send("тест");
        await Promise.resolve();
      });
      await waitFor(() =>
        expect(result.current.confirmDestructive.pending?.items).toEqual([
          { name, summary },
        ]),
      );
      expect(executeActionsMock).not.toHaveBeenCalled();

      await act(async () => {
        result.current.confirmDestructive.reject();
        await sending;
      });
      expect(executeActionsMock).not.toHaveBeenCalled();
      expect(streamMock).not.toHaveBeenCalled();
    });

    it("після «Так» виконується", async () => {
      response();
      executeActionsMock.mockResolvedValue([{ name, result: "ok", ok: true }]);
      streamMock.mockResolvedValue(
        new Response(JSON.stringify({ text: "Готово!" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
      const { result } = renderSend();

      let sending!: Promise<void>;
      await act(async () => {
        sending = result.current.send("тест");
        await Promise.resolve();
      });
      await waitFor(() =>
        expect(result.current.confirmDestructive.pending).not.toBeNull(),
      );
      await act(async () => {
        result.current.confirmDestructive.accept();
        await sending;
      });
      await waitFor(() => expect(executeActionsMock).toHaveBeenCalledTimes(1));
    });
  });

  it("бюджетний тул з undo (B39) виконується БЕЗ діалогу", async () => {
    sendMock.mockResolvedValue({
      tool_calls: [
        {
          id: "tc1",
          name: "set_budget_limit",
          input: { category_id: "food", limit: 5000 },
        },
      ],
      tool_calls_raw: [{ id: "tc1" }],
    });
    executeActionsMock.mockResolvedValue([
      { name: "set_budget_limit", result: "ok", ok: true },
    ]);
    streamMock.mockResolvedValue(
      new Response(JSON.stringify({ text: "Готово!" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    const { result } = renderSend();
    await act(async () => {
      await result.current.send("постав ліміт");
    });
    expect(result.current.confirmDestructive.pending).toBeNull();
    await waitFor(() => expect(executeActionsMock).toHaveBeenCalledTimes(1));
  });

  it("оборотний інструмент виконується БЕЗ діалогу", async () => {
    // Друга половина рішення founder-а #8. Без цього асерта найпростіший
    // спосіб «полагодити» падіння — гейтити все підряд, і діалог почав би
    // вискакувати на кожну дію, знецінюючи себе.
    sendMock.mockResolvedValue({
      tool_calls: [
        { id: "tc1", name: "hide_transaction", input: { tx_id: "m_7" } },
      ],
      tool_calls_raw: [{ id: "tc1" }],
    });
    executeActionsMock.mockResolvedValue([
      { name: "hide_transaction", result: "Приховано" },
    ]);
    streamMock.mockResolvedValue(
      new Response(JSON.stringify({ text: "Готово!" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    const { result } = renderSend();

    await act(async () => {
      await result.current.send("сховай операцію m_7");
    });

    expect(result.current.confirmDestructive.pending).toBeNull();
    await waitFor(() => expect(executeActionsMock).toHaveBeenCalledTimes(1));
  });

  it("змішаний батч: відмова скасовує ВЕСЬ батч, не лише деструктивну частину", async () => {
    // Часткове виконання лишило б стан, якого користувач не обмірковував:
    // він відмовився від «видали і запиши», а отримав би половину.
    sendMock.mockResolvedValue({
      tool_calls: [
        { id: "tc1", name: "log_water", input: { amount_ml: 250 } },
        { id: "tc2", name: "delete_transaction", input: { tx_id: "m_42" } },
      ],
      tool_calls_raw: [{ id: "tc1" }, { id: "tc2" }],
    });
    const { result } = renderSend();

    let sending!: Promise<void>;
    await act(async () => {
      sending = result.current.send("запиши воду і видали m_42");
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(
        result.current.confirmDestructive.pending?.items.map((i) => i.name),
      ).toEqual(["delete_transaction"]),
    );

    await act(async () => {
      result.current.confirmDestructive.reject();
      await sending;
    });

    expect(executeActionsMock).not.toHaveBeenCalled();
  });
  // Regression (browser QA 2026-08-23): пігулка «0/5» жила лише на монтуванні
  // `ChatUsageCounter`, тож лічильник не рухався всю сесію — навіть поруч із
  // 429 про вичерпаний ліміт. Правда зʼявлялась лише після перезавантаження.
  it("refetches the AI-usage counter after every turn, успішного і збійного", async () => {
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    const invalidateSpy = vi.spyOn(client, "invalidateQueries");
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const invalidatedUsage = () =>
      invalidateSpy.mock.calls.some(
        ([arg]) =>
          JSON.stringify(
            (arg as { queryKey?: unknown } | undefined)?.queryKey,
          ) === JSON.stringify(chatKeys.usage),
      );

    sendMock.mockResolvedValue({ text: "ок" });
    const { result } = renderHook(
      () => useChatSend({ messages: [], setMessages: vi.fn() }),
      { wrapper },
    );

    await act(async () => {
      await result.current.send("привіт");
    });
    expect(invalidatedUsage()).toBe(true);

    invalidateSpy.mockClear();
    sendMock.mockRejectedValue(new Error("quota"));
    await act(async () => {
      await result.current.send("ще раз");
    });
    expect(invalidatedUsage()).toBe(true);
  });
});
