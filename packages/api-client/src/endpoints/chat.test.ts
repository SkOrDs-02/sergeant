// @vitest-environment jsdom
//
// Unit coverage for the `chat` endpoint module: `send()` (JSON round-trip
// over `POST /api/chat`) and `stream()` (raw `Response` pass-through for
// SSE, via `HttpClient.raw`). Both accept an AbortSignal for HubChat's
// cancel button.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatRequestSchema } from "@sergeant/shared";
import { createHttpClient } from "../httpClient";
import { firstCall } from "../__test-utils/firstCall";
import { ApiError, isApiError } from "../ApiError";
import {
  CHAT_RESPONSE_TOO_LONG_TEXT,
  CHAT_STREAM_INTERRUPTED,
  ChatStreamError,
  consumeChatSynthesisSse,
  createChatEndpoints,
  parseChatStreamFrame,
} from "./chat";

describe("consumeChatSynthesisSse", () => {
  it("releases the stream without hiding a reply when transport cancellation rejects", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode('data: {"t":"Готово"}\n\ndata: [DONE]\n\n'),
        );
      },
      cancel: () => Promise.reject(new Error("Connection already closed")),
    });
    const onDelta = vi.fn();

    await consumeChatSynthesisSse(new Response(body), onDelta);

    expect(onDelta).toHaveBeenCalledExactlyOnceWith("Готово");
    expect(body.locked).toBe(false);
  });

  it("accepts a split UTF-8 character and cancels after the terminal marker", async () => {
    const encoder = new TextEncoder();
    const data = encoder.encode('data:{"t":"Їжа"}\r\n\r\n');
    const split = encoder.encode('data:{"t":"').length + 1;
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(data.slice(0, split));
        controller.enqueue(data.slice(split));
        controller.enqueue(
          encoder.encode('data: [DONE]\n\ndata: {"t":"зайве"}\n'),
        );
      },
      cancel,
    });
    const onDelta = vi.fn();

    await consumeChatSynthesisSse(new Response(body), onDelta);

    expect(onDelta.mock.calls).toEqual([["Їжа"]]);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(body.locked).toBe(false);
  });

  it("counts a terminated UTF-8 line in bytes even when it arrives in one chunk", async () => {
    const body = new Response(
      `data: {"t":"${"ї".repeat(4096)}"}\n\ndata: [DONE]\n\n`,
    );
    const onDelta = vi.fn();

    await expect(consumeChatSynthesisSse(body, onDelta)).rejects.toThrow(
      CHAT_RESPONSE_TOO_LONG_TEXT,
    );
    expect(onDelta).not.toHaveBeenCalled();
    expect(body.body?.locked).toBe(false);
  });

  it("accepts the total byte limit and rejects one byte over even with short lines", async () => {
    const terminal = "data: [DONE]\n";
    const padding = (bytes: number) => ":".padEnd(bytes - 1) + "\n";
    const response = (extra: number) =>
      new Response(
        padding(8192).repeat(31) +
          padding(8192 - terminal.length + extra) +
          terminal,
      );

    await expect(
      consumeChatSynthesisSse(response(0), vi.fn()),
    ).resolves.toBeUndefined();
    await expect(consumeChatSynthesisSse(response(1), vi.fn())).rejects.toThrow(
      CHAT_RESPONSE_TOO_LONG_TEXT,
    );
  });

  it("rejects a missing body and an unfinished event at EOF", async () => {
    const onDelta = vi.fn();
    const truncated = new Response('data: {"t":"цілий"}\n\ndata: {"t":"уривок');

    await expect(
      consumeChatSynthesisSse(new Response(null), onDelta),
    ).rejects.toThrow(CHAT_STREAM_INTERRUPTED);
    await expect(consumeChatSynthesisSse(truncated, onDelta)).rejects.toThrow(
      CHAT_STREAM_INTERRUPTED,
    );
    expect(onDelta.mock.calls).toEqual([["цілий"]]);
    expect(truncated.body?.locked).toBe(false);
  });

  it("skips unknown frames and preserves the server error code", async () => {
    const response = new Response(
      [
        ": heartbeat",
        "data: null",
        "data: not-json",
        'data: {"tool":"find_transaction"}',
        'data: {"t":""}',
        'data: {"t":"перший рядок"}',
        'data: {"err":"Помилка синтезу","code":"UNAVAILABLE"}',
      ].join("\n") + "\n",
    );
    const onDelta = vi.fn();

    await expect(
      consumeChatSynthesisSse(response, onDelta),
    ).rejects.toMatchObject({
      message: "Помилка синтезу",
      code: "UNAVAILABLE",
    });
    expect(onDelta.mock.calls).toEqual([["перший рядок"]]);
    expect(response.body?.locked).toBe(false);
  });
});

type FetchMock = ReturnType<typeof vi.fn>;

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
    ...init,
  });
}

let originalFetch: typeof fetch;
beforeEach(() => {
  originalFetch = globalThis.fetch;
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

const payload = {
  context: "workout-coach",
  messages: [{ role: "user" as const, content: "How's my week?" }],
};

describe("createChatEndpoints.send", () => {
  it("POSTs to /api/chat and returns the parsed response", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ text: "You did great!" }),
    ) as FetchMock;
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const http = createHttpClient({ baseUrl: "https://api.example.com" });
    const chat = createChatEndpoints(http);
    const res = await chat.send(payload);

    expect(res).toEqual({ text: "You did great!" });
    const [url, init] = firstCall(fetchMock);
    expect(String(url)).toBe("https://api.example.com/api/v1/chat");
    expect((init as RequestInit).method).toBe("POST");
    expect(JSON.parse(String((init as RequestInit).body))).toEqual(payload);
  });

  // Hard Rule #3 — контрактна трійка для `preset`: поле має долетіти до
  // сервера як є. Значення береться з `CHAT_PRESETS` (`@sergeant/shared`),
  // тим самим enum-ом валідує `ChatRequestSchema` на боці сервера.
  it("надсилає preset у тілі запиту", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ text: "ok" }),
    ) as FetchMock;
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const http = createHttpClient({ baseUrl: "https://api.example.com" });
    const chat = createChatEndpoints(http);
    await chat.send({ ...payload, preset: "profile_interview" });

    const [, init] = firstCall(fetchMock);
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({
      ...payload,
      preset: "profile_interview",
    });
  });

  it("passes through an AbortSignal", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ text: "ok" }),
    ) as FetchMock;
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const http = createHttpClient({ baseUrl: "https://api.example.com" });
    const chat = createChatEndpoints(http);
    const controller = new AbortController();
    await chat.send(payload, { signal: controller.signal });

    const [, init] = firstCall(fetchMock);
    expect((init as RequestInit).signal).toBe(controller.signal);
  });

  it("works with no opts supplied (default {} param)", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ text: "ok" }),
    ) as FetchMock;
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const http = createHttpClient({ baseUrl: "https://api.example.com" });
    const chat = createChatEndpoints(http);
    await expect(chat.send(payload)).resolves.toEqual({ text: "ok" });
  });

  it("surfaces a tool_calls response shape unmodified", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        tool_calls: [{ id: "call_1", name: "get_workouts" }],
      }),
    ) as FetchMock;
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const http = createHttpClient({ baseUrl: "https://api.example.com" });
    const chat = createChatEndpoints(http);
    const res = await chat.send(payload);
    expect(res.tool_calls).toEqual([{ id: "call_1", name: "get_workouts" }]);
  });
});

describe("createChatEndpoints.recognizeAttachments", () => {
  it.each([null, {}, { records: "unavailable" }])(
    "returns no usable attachments for %j",
    async (body) => {
      const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(body));
      const chat = createChatEndpoints(createHttpClient({ fetchImpl }));

      await expect(
        chat.recognizeAttachments({
          files: [{ mime_type: "image/png", data_base64: "AA==" }],
          today: "2026-12-26",
        }),
      ).resolves.toEqual({ records: [] });
    },
  );
});

describe("createChatEndpoints.stream", () => {
  it("POSTs to /api/chat via raw() and returns the Response untouched", async () => {
    const rawResponse = new Response("data: chunk\n\n", {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });
    const fetchMock = vi.fn(async () => rawResponse) as FetchMock;
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const http = createHttpClient({ baseUrl: "https://api.example.com" });
    const chat = createChatEndpoints(http);
    const res = await chat.stream(payload);

    expect(res).toBeInstanceOf(Response);
    expect(res.headers.get("content-type")).toBe("text/event-stream");
    const [url, init] = firstCall(fetchMock);
    expect(String(url)).toBe("https://api.example.com/api/v1/chat");
    expect((init as RequestInit).method).toBe("POST");
  });

  // Hard Rule #3 — контрактна трійка для `round_trip_ticket`: тур синтезу
  // несе квиток першого туру дослівно, разом із tool_results і
  // tool_calls_raw; лише така форма погашає квиток на сервері
  // (`aiQuota.ts::tryConsumeRoundTripTicket`, `chat.roundTripTicket.test.ts`).
  it("надсилає round_trip_ticket у тілі синтезу разом із tool_results", async () => {
    const fetchMock = vi.fn(
      async () => new Response("", { status: 200 }),
    ) as FetchMock;
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const http = createHttpClient({ baseUrl: "https://api.example.com" });
    const chat = createChatEndpoints(http);
    const body = {
      ...payload,
      tool_results: [{ tool_use_id: "tc1", content: "ok" }],
      tool_calls_raw: [{ type: "tool_use", id: "tc1", name: "x", input: {} }],
      round_trip_ticket: "4b0c5d2e-1f3a-4c6b-9d8e-7a6b5c4d3e2f",
      stream: true,
    };
    await chat.stream(body);

    const [, init] = firstCall(fetchMock);
    expect(JSON.parse(String((init as RequestInit).body))).toEqual(body);
  });

  // Hard Rule #3 — `second_tool_round` (С-2 (б), спека
  // `hubchat-second-tool-round.md`): тіло синтезу несе згоду клієнта на
  // другий раунд дослівно, і серверна схема (`ChatRequestSchema`) її приймає;
  // без поля сервер другого раунду не робить (`chat.secondRound.test.ts`).
  it("надсилає second_tool_round у тілі синтезу, і схема сервера його приймає", async () => {
    const fetchMock = vi.fn(
      async () => new Response("", { status: 200 }),
    ) as FetchMock;
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const http = createHttpClient({ baseUrl: "https://api.example.com" });
    const chat = createChatEndpoints(http);
    const body = {
      ...payload,
      tool_results: [{ tool_use_id: "tc1", content: "ok" }],
      tool_calls_raw: [{ type: "tool_use", id: "tc1", name: "x", input: {} }],
      second_tool_round: true,
      stream: true,
    };
    await chat.stream(body);

    const [, init] = firstCall(fetchMock);
    const sent = JSON.parse(String((init as RequestInit).body));
    expect(sent).toEqual(body);
    const parsed = ChatRequestSchema.parse(sent);
    expect(parsed.second_tool_round).toBe(true);
    expect(ChatRequestSchema.parse(payload).second_tool_round).toBeUndefined();
  });

  // Hard Rule #3 — `active_module`: модуль екрана для вибіркового реєстру
  // інструментів (`CHAT_TOOL_SCOPE=screen`). Клієнт шле його дослівно, схема
  // сервера приймає лише чотири модулі, а без поля (хаб, старий клієнт) запит
  // валідний як раніше.
  it("надсилає active_module дослівно; схема приймає лише модулі дашборда", async () => {
    const fetchMock = vi.fn(
      async () => new Response("", { status: 200 }),
    ) as FetchMock;
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const http = createHttpClient({ baseUrl: "https://api.example.com" });
    const chat = createChatEndpoints(http);
    const body = { ...payload, active_module: "fizruk" as const, stream: true };
    await chat.stream(body);

    const [, init] = firstCall(fetchMock);
    const sent = JSON.parse(String((init as RequestInit).body));
    expect(sent).toEqual(body);
    expect(ChatRequestSchema.parse(sent).active_module).toBe("fizruk");
    expect(ChatRequestSchema.parse(payload).active_module).toBeUndefined();
    expect(
      ChatRequestSchema.safeParse({ ...payload, active_module: "hub" }).success,
    ).toBe(false);
  });

  it("passes through an AbortSignal on stream()", async () => {
    const fetchMock = vi.fn(
      async () => new Response("", { status: 200 }),
    ) as FetchMock;
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const http = createHttpClient({ baseUrl: "https://api.example.com" });
    const chat = createChatEndpoints(http);
    const controller = new AbortController();
    await chat.stream(payload, { signal: controller.signal });

    const [, init] = firstCall(fetchMock);
    expect((init as RequestInit).signal).toBe(controller.signal);
  });
});

describe("parseChatStreamFrame (кадри SSE першого ходу, С-1 (а))", () => {
  it("розбирає чотири види кадрів", () => {
    expect(parseChatStreamFrame('{"t":"Привіт"}')).toEqual({ t: "Привіт" });
    expect(parseChatStreamFrame('{"tool":"find_transaction"}')).toEqual({
      tool: "find_transaction",
    });
    expect(
      parseChatStreamFrame(
        JSON.stringify({
          final: {
            text: null,
            tool_calls: [{ id: "t1", name: "find_transaction", input: {} }],
            tool_calls_raw: [],
            round_trip_ticket: "x",
          },
        }),
      ),
    ).toMatchObject({ final: { round_trip_ticket: "x" } });
    expect(
      parseChatStreamFrame('{"err":"Збій","code":"MAX_TOOL_ITERATIONS"}'),
    ).toEqual({ err: "Збій", code: "MAX_TOOL_ITERATIONS" });
  });

  it("кінець потоку, битий JSON і невідомий кадр дають null", () => {
    expect(parseChatStreamFrame("[DONE]")).toBeNull();
    expect(parseChatStreamFrame("{не json")).toBeNull();
    expect(parseChatStreamFrame('{"новий":"кадр"}')).toBeNull();
  });
});

describe("createChatEndpoints.firstTurn (стрім першого ходу, С-1 (а))", () => {
  it.each([null, [], "offline", { tool_calls: "not a list" }])(
    "повертає parse-помилку для невалідної успішної відповіді %j",
    async (body) => {
      const { chat } = setup(jsonResponse(body));
      await expect(chat.firstTurn(payload)).rejects.toMatchObject({
        kind: "parse",
        bodyText: JSON.stringify(body),
      });
    },
  );

  it.each(["", "null", '{"error":""}'])(
    "зберігає HTTP-статус, якщо проксі не повернув повідомлення %s",
    async (body) => {
      const { chat } = setup(new Response(body, { status: 503 }));
      await expect(chat.firstTurn(payload)).rejects.toMatchObject({
        kind: "http",
        status: 503,
        message: "HTTP 503",
      });
    },
  );

  const sse = (frames: unknown[], end = true): Response =>
    new Response(
      frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join("") +
        (end ? "data: [DONE]\n\n" : ""),
      { status: 200, headers: { "content-type": "text/event-stream" } },
    );
  const setup = (res: Response) => {
    const fetchMock = vi.fn(async () => res) as FetchMock;
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const chat = createChatEndpoints(
      createHttpClient({ baseUrl: "https://api.example.com" }),
    );
    return { chat, fetchMock };
  };

  it("просить stream: true, віддає кадри колбеками і повертає `final`", async () => {
    const final = {
      text: "Зараз знайду.",
      tool_calls: [{ id: "t1", name: "find_transaction", input: { q: "x" } }],
      tool_calls_raw: [],
      round_trip_ticket: "tk",
      memory_ids: [83, 52],
    };
    const { chat, fetchMock } = setup(
      sse([
        { t: "Зараз " },
        { t: "знайду." },
        { tool: "find_transaction" },
        { final },
      ]),
    );
    const onText = vi.fn();
    const onTool = vi.fn();
    const out = await chat.firstTurn(payload, { onText, onTool });

    expect(out).toEqual(final);
    expect(onText.mock.calls.map((c) => c[0])).toEqual(["Зараз ", "знайду."]);
    expect(onTool).toHaveBeenCalledWith("find_transaction");
    const [, init] = firstCall(fetchMock);
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({
      ...payload,
      stream: true,
    });
  });

  it("старий сервер відповідає JSON: той самий результат без колбеків", async () => {
    const { chat } = setup(jsonResponse({ text: "Привіт" }));
    const onText = vi.fn();
    await expect(chat.firstTurn(payload, { onText })).resolves.toEqual({
      text: "Привіт",
    });
    expect(onText).not.toHaveBeenCalled();
  });

  it("приймає коректний JSON без заголовка Content-Type", async () => {
    const { chat } = setup(
      new Response(new TextEncoder().encode('{"text":"Привіт"}')),
    );

    await expect(chat.firstTurn(payload)).resolves.toEqual({ text: "Привіт" });
  });

  it("розбирає SSE без пробілу після data: і збирає UTF-8 із кількох частин", async () => {
    const encoder = new TextEncoder();
    const first = encoder.encode('data: {"t":"Їжа"}\r\n\r\n');
    const split = encoder.encode('data: {"t":"').length + 1;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            ': keepalive\r\n\r\ndata: {"unexpected":true}\r\n\r\n',
          ),
        );
        controller.enqueue(first.slice(0, split));
        controller.enqueue(first.slice(split));
        controller.enqueue(
          encoder.encode('data:{"final":{"text":"Їжа"}}\r\n\r\n'),
        );
        controller.close();
      },
    });
    const { chat } = setup(
      new Response(body, {
        headers: { "content-type": "text/event-stream" },
      }),
    );
    const onText = vi.fn();
    await expect(chat.firstTurn(payload, { onText })).resolves.toEqual({
      text: "Їжа",
    });
    expect(onText.mock.calls).toEqual([["Їжа"]]);
  });

  it("JSON-помилка до потоку — ApiError http, як у send()", async () => {
    const { chat } = setup(
      jsonResponse({ error: "Ліміт", code: "AI_QUOTA" }, { status: 429 }),
    );
    const err = await chat.firstTurn(payload).catch((e: unknown) => e);
    expect(isApiError(err)).toBe(true);
    expect((err as ApiError).status).toBe(429);
    expect((err as ApiError).serverMessage).toBe("Ліміт");
  });

  it("кадр err після тексту — ChatStreamError з кодом", async () => {
    const { chat } = setup(
      sse([{ t: "Цього " }, { err: "Збій", code: "MAX_TOOL_ITERATIONS" }]),
    );
    const onText = vi.fn();
    const err = await chat.firstTurn(payload, { onText }).catch((e) => e);
    expect(err).toBeInstanceOf(ChatStreamError);
    expect((err as ChatStreamError).code).toBe("MAX_TOOL_ITERATIONS");
    expect(onText).toHaveBeenCalledWith("Цього ");
  });

  it("потік закрився без `final` — обрив", async () => {
    const { chat } = setup(sse([{ t: "Цього " }], false));
    await expect(chat.firstTurn(payload)).rejects.toThrow(
      CHAT_STREAM_INTERRUPTED,
    );
  });

  it("приймає потік рівно 1 МіБ і відхиляє потік на байт більший", async () => {
    const maxBytes = 1024 * 1024;
    const final = 'data: {"final":{"text":"ok"}}\n\n';
    const body = (bytes: number) =>
      new Response(":".padEnd(bytes - final.length - 2) + "\n\n" + final, {
        headers: { "content-type": "text/event-stream" },
      });

    const atLimit = setup(body(maxBytes));
    await expect(atLimit.chat.firstTurn(payload)).resolves.toEqual({
      text: "ok",
    });
    const overLimit = setup(body(maxBytes + 1));
    await expect(overLimit.chat.firstTurn(payload)).rejects.toThrow(
      CHAT_STREAM_INTERRUPTED,
    );
  });

  it.each([false, true])(
    "закриває потік після кадру з помилкою, навіть якщо cancel відхилено (%s)",
    async (cancelFails) => {
      const cancel = vi.fn(async () => {
        if (cancelFails) throw new Error("Connection already closed");
      });
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            new TextEncoder().encode('data: {"err":"Збій"}\n\n'),
          );
        },
        cancel,
      });
      const { chat } = setup(
        new Response(body, {
          headers: { "content-type": "text/event-stream" },
        }),
      );
      await expect(chat.firstTurn(payload)).rejects.toThrow("Збій");
      expect(cancel).toHaveBeenCalledTimes(1);
      expect(body.locked).toBe(false);
    },
  );

  it("визначає порожню відповідь SSE як обрив", async () => {
    const { chat } = setup(
      new Response(null, {
        headers: { "content-type": "text/event-stream" },
      }),
    );
    await expect(chat.firstTurn(payload)).rejects.toThrow(
      CHAT_STREAM_INTERRUPTED,
    );
  });

  it("повідомляє про невалідну JSON-відповідь до відкриття SSE", async () => {
    const { chat } = setup(
      new Response("{", {
        headers: { "content-type": "application/json" },
      }),
    );
    await expect(chat.firstTurn(payload)).rejects.toMatchObject({
      kind: "parse",
    });
  });
});
