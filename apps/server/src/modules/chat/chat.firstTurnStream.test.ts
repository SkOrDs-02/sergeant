/**
 * Стрім ПЕРШОГО ходу чату (С-1 (а), спека
 * `docs/work/specs/hubchat-first-turn-stream.md`).
 *
 * Що стережемо:
 * - `stream: true` на першому ході дає SSE-кадри `{ t }` / `{ tool }` під час
 *   генерації і `{ final }` у формі JSON-відповіді; аргументи інструментів
 *   (`input_json_delta`) клієнту не течуть, а збираються у `final`;
 * - тиха повторна спроба, поки людина нічого не бачила (зависання, 5xx);
 * - обрив після видимого кадру — кадр `err`, без повтору й без повернення квоти;
 * - збій до відкриття потоку лишається JSON-помилкою (як без стріму);
 * - кеш відповіді віддається тими самими кадрами, ліміт M7 — кадром `err`.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import type { Request, Response } from "express";
import type { Mock } from "vitest";

vi.mock("../../lib/anthropic.js", () => ({
  anthropicMessages: vi.fn(),
  anthropicMessagesStream: vi.fn(),
  extractAnthropicText: vi.fn(),
  recordAnthropicUsage: vi.fn(),
}));

import {
  anthropicMessages as _anthropicMessages,
  anthropicMessagesStream as _anthropicMessagesStream,
} from "../../lib/anthropic.js";
import handler from "./chat.js";
import { FirstTurnSse, streamFirstTurnToSse } from "./chatFirstTurnStream.js";
import { __resetChatResponseCache } from "./chatResponseCache.js";
import { ChatStreamFrameSchema } from "@sergeant/shared";
import { ExternalServiceError } from "../../obs/errors.js";
import { chatFirstTurnFirstVisibleMs } from "../../obs/metrics.js";
import { env } from "../../env.js";

const anthropicMessages = _anthropicMessages as unknown as Mock;
const anthropicMessagesStream = _anthropicMessagesStream as unknown as Mock;

type Ev = Record<string, unknown>;

function sseBody(events: Ev[]): string {
  return events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("");
}

function upstream(events: Ev[] | string, status = 200, cancel?: () => void) {
  const data = new TextEncoder().encode(
    typeof events === "string" ? events : sseBody(events),
  );
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(data);
      if (!cancel) controller.close();
    },
    cancel() {
      cancel?.();
    },
  });
  return {
    response: new globalThis.Response(stream, {
      status,
      headers: { "content-type": "text/event-stream" },
    }),
    recordStreamEnd: vi.fn(),
  };
}

/** Перший шматок віддано, далі тіло обривається помилкою провайдера. */
function upstreamThenError(events: Ev[]): Ev {
  return upstream([
    ...events,
    { type: "error", error: { type: "overloaded_error", message: "boom" } },
  ]);
}

/** Тіло, яке мовчить, доки сигнал спроби не скасує його (зависання). */
function hangingUpstream(signal: AbortSignal): Ev {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      signal.addEventListener("abort", () =>
        controller.error(new DOMException("aborted", "AbortError")),
      );
    },
  });
  return {
    response: new globalThis.Response(body, { status: 200 }),
    recordStreamEnd: vi.fn(),
  };
}

const TEXT_EVENTS: Ev[] = [
  { type: "message_start", message: { usage: { input_tokens: 10 } } },
  { type: "content_block_start", index: 0, content_block: { type: "text" } },
  {
    type: "content_block_delta",
    index: 0,
    delta: { type: "text_delta", text: "Цього тижня — " },
  },
  {
    type: "content_block_delta",
    index: 0,
    delta: { type: "text_delta", text: "960 грн." },
  },
  { type: "content_block_stop", index: 0 },
  { type: "message_delta", delta: { stop_reason: "end_turn" } },
];

const TOOL_EVENTS: Ev[] = [
  { type: "message_start", message: { usage: { input_tokens: 10 } } },
  { type: "content_block_start", index: 0, content_block: { type: "text" } },
  {
    type: "content_block_delta",
    index: 0,
    delta: { type: "text_delta", text: "Зараз знайду." },
  },
  { type: "content_block_stop", index: 0 },
  {
    type: "content_block_start",
    index: 1,
    content_block: {
      type: "tool_use",
      id: "toolu_1",
      name: "find_transaction",
      input: {},
    },
  },
  {
    type: "content_block_delta",
    index: 1,
    delta: { type: "input_json_delta", partial_json: '{"query":' },
  },
  {
    type: "content_block_delta",
    index: 1,
    delta: { type: "input_json_delta", partial_json: '"Сільпо"}' },
  },
  { type: "content_block_stop", index: 1 },
  { type: "message_delta", delta: { stop_reason: "tool_use" } },
];

interface SseRes {
  statusCode: number;
  body: unknown;
  writes: string[];
  headers: Record<string, string>;
  ended: boolean;
}

function makeRes(): SseRes & Response {
  const state = {
    statusCode: 200,
    body: undefined as unknown,
    writes: [] as string[],
    headers: {} as Record<string, string>,
    ended: false,
    status(code: number) {
      state.statusCode = code;
      return state;
    },
    json(payload: unknown) {
      state.body = payload;
      return state;
    },
    setHeader(k: string, v: string) {
      state.headers[k] = v;
    },
    write(s: string) {
      if (state.ended) return false;
      state.writes.push(s);
      return true;
    },
    end() {
      state.ended = true;
    },
    on() {},
    get writableEnded() {
      return state.ended;
    },
  };
  return state as unknown as SseRes & Response;
}

function makeReq(
  body: unknown,
  refund = vi.fn(async () => {}),
): Request & { aiQuotaRefund: Mock } {
  return {
    anthropicKey: "sk-test",
    body,
    aiQuotaRefund: refund,
  } as unknown as Request & { aiQuotaRefund: Mock };
}

/** Кадри потоку; кожен, крім `[DONE]`, мусить пройти контракт (Hard Rule #3). */
function frames(writes: string[]): unknown[] {
  return writes
    .filter((w) => w.startsWith("data: "))
    .map((w) => w.slice(6).replace(/\n\n$/, ""))
    .map((raw) => {
      if (raw === "[DONE]") return raw;
      const frame: unknown = JSON.parse(raw);
      expect(ChatStreamFrameSchema.safeParse(frame).success).toBe(true);
      return frame;
    });
}

let question = 0;
/** Кожен тест — інше питання, щоб кеш відповіді не перетинався. */
function body(extra: Record<string, unknown> = {}): Record<string, unknown> {
  question += 1;
  return {
    stream: true,
    messages: [{ role: "user", content: `Питання ${question}` }],
    ...extra,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  anthropicMessagesStream.mockReset();
  __resetChatResponseCache();
});

describe("FirstTurnSse: життєвий цикл каналу", () => {
  it("відпускає heartbeat для ескалації та завершує новий канал лише раз", () => {
    vi.useFakeTimers();
    try {
      const res = makeRes();
      const scoped = new FirstTurnSse(res);
      scoped.open();
      scoped.open();
      vi.advanceTimersByTime(env.SSE_HEARTBEAT_MS);
      expect(res.writes).toEqual([": ping\n\n"]);

      scoped.release();
      vi.advanceTimersByTime(env.SSE_HEARTBEAT_MS);
      expect(res.writes).toHaveLength(1);
      expect(res.ended).toBe(false);

      const full = new FirstTurnSse(res);
      full.frame({ t: "Відповідь" });
      full.close();
      full.close();
      vi.advanceTimersByTime(env.SSE_HEARTBEAT_MS);
      expect(frames(res.writes)).toEqual([{ t: "Відповідь" }, "[DONE]"]);
      expect(res.writes).toHaveLength(3);
      expect(res.ended).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("закриває канал до заголовків і пропускає записи після закриття відповіді", () => {
    vi.useFakeTimers();
    try {
      const res = makeRes();
      const sse = new FirstTurnSse(res);
      sse.close();
      expect(res.headers).toEqual({});
      expect(res.ended).toBe(false);

      sse.open();
      res.ended = true;
      const write = vi.spyOn(res, "write");
      vi.advanceTimersByTime(env.SSE_HEARTBEAT_MS);
      sse.frame({ t: "Запізнілий кадр" });
      sse.close();
      expect(write).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("стрім першого ходу: кадри", () => {
  it("текстова відповідь: кадри `t`, потім `final` у формі JSON-відповіді", async () => {
    anthropicMessagesStream.mockResolvedValueOnce(upstream(TEXT_EVENTS));
    const res = makeRes();
    await handler(makeReq(body()), res);

    expect(anthropicMessages).not.toHaveBeenCalled();
    expect(res.headers["Content-Type"]).toBe(
      "text/event-stream; charset=utf-8",
    );
    expect(frames(res.writes)).toEqual([
      // Довге тире міняється на льоту, як і в турі синтезу.
      { t: "Цього тижня – " },
      { t: "960 грн." },
      { final: { text: "Цього тижня – 960 грн." } },
      "[DONE]",
    ]);
    expect(res.ended).toBe(true);
  });

  it("хід з інструментом: вступ і ранній підпис до `final`, аргументи лише у `final`", async () => {
    anthropicMessagesStream.mockResolvedValueOnce(upstream(TOOL_EVENTS));
    const res = makeRes();
    await handler(makeReq(body()), res);

    const out = frames(res.writes);
    expect(out.slice(0, 2)).toEqual([
      { t: "Зараз знайду." },
      { tool: "find_transaction" },
    ]);
    const final = (out[2] as { final: Record<string, unknown> }).final;
    expect(final["text"]).toBe("Зараз знайду.");
    expect(final["tool_calls"]).toEqual([
      { id: "toolu_1", name: "find_transaction", input: { query: "Сільпо" } },
    ]);
    expect(final["tool_calls_raw"]).toEqual([
      { type: "text", text: "Зараз знайду." },
      {
        type: "tool_use",
        id: "toolu_1",
        name: "find_transaction",
        input: { query: "Сільпо" },
      },
    ]);
    expect(out[3]).toBe("[DONE]");
    // Частковий JSON аргументів жодним кадром не вийшов.
    expect(res.writes.join("")).not.toContain("partial_json");
    expect(res.writes.join("")).not.toContain('{\\"query\\":');
  });

  it("читає CRLF і поле data без пробілу", async () => {
    const input = sseBody(TEXT_EVENTS)
      .replaceAll("data: ", "data:")
      .replaceAll("\n", "\r\n");
    const first = upstream(input);
    anthropicMessagesStream.mockResolvedValueOnce(first);
    const res = makeRes();
    await handler(makeReq(body()), res);

    expect(anthropicMessagesStream).toHaveBeenCalledTimes(1);
    expect(frames(res.writes).at(-2)).toEqual({
      final: { text: "Цього тижня – 960 грн." },
    });
    expect(first.response.body?.locked).toBe(false);
  });

  it("пропускає некоректні payload між справжніми подіями", async () => {
    anthropicMessagesStream.mockResolvedValueOnce(
      upstream(
        sseBody(TEXT_EVENTS.slice(0, 3)) +
          "data: broken\n\ndata: null\n\ndata: []\n\n" +
          sseBody(TEXT_EVENTS.slice(3)),
      ),
    );
    const res = makeRes();
    await handler(makeReq(body()), res);

    expect(frames(res.writes).at(-2)).toEqual({
      final: { text: "Цього тижня – 960 грн." },
    });
  });

  it("після max_tokens додає префікс у запит продовження і збирає одну відповідь", async () => {
    const first = upstream([
      ...TEXT_EVENTS.slice(0, 3),
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "max_tokens" } },
    ]);
    const continuation = upstream([
      TEXT_EVENTS[0]!,
      TEXT_EVENTS[1]!,
      TEXT_EVENTS[3]!,
      ...TEXT_EVENTS.slice(4),
    ]);
    anthropicMessagesStream
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(continuation);
    const res = makeRes();
    await handler(makeReq(body()), res);

    expect(anthropicMessagesStream).toHaveBeenCalledTimes(2);
    expect(anthropicMessagesStream).toHaveBeenNthCalledWith(
      2,
      expect.any(String),
      expect.objectContaining({
        messages: [
          expect.objectContaining({ role: "user" }),
          { role: "assistant", content: "Цього тижня – " },
        ],
      }),
      expect.objectContaining({ endpoint: "chat-cont" }),
    );
    expect(continuation.recordStreamEnd).toHaveBeenCalledWith("ok");
    expect(frames(res.writes)).toEqual([
      { t: "Цього тижня – " },
      { t: "960 грн." },
      { final: { text: "Цього тижня – 960 грн." } },
      "[DONE]",
    ]);
  });

  it("пише час до першого видимого знаку", async () => {
    anthropicMessagesStream.mockResolvedValueOnce(upstream(TOOL_EVENTS));
    const before = await chatFirstTurnFirstVisibleMs.get();
    const count = (snap: typeof before): number =>
      snap.values
        .filter(
          (v) =>
            v.metricName === "chat_first_turn_first_visible_ms_count" &&
            v.labels["source"] === "model",
        )
        .reduce((a, v) => a + v.value, 0);
    await handler(makeReq(body()), makeRes());
    expect(count(await chatFirstTurnFirstVisibleMs.get())).toBe(
      count(before) + 1,
    );
  });

  it("без `stream` перший хід лишається JSON (старі клієнти)", async () => {
    anthropicMessages.mockResolvedValueOnce({
      response: { ok: true, status: 200 },
      data: {
        content: [{ type: "text", text: "Привіт" }],
        stop_reason: "end_turn",
      },
    });
    const res = makeRes();
    const { stream: _omit, ...plain } = body();
    void _omit;
    await handler(makeReq(plain), res);
    expect(anthropicMessagesStream).not.toHaveBeenCalled();
    expect(res.body).toEqual({ text: "Привіт" });
    expect(res.writes).toEqual([]);
  });
});

describe("стрім першого ходу: збої", () => {
  it("дві відповіді без SSE-тіла: повертає квоту і закриває потік з err", async () => {
    const empty = () => ({
      response: new globalThis.Response(null, { status: 200 }),
      recordStreamEnd: vi.fn(),
    });
    const first = empty();
    const second = empty();
    anthropicMessagesStream
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second);
    const req = makeReq(body());
    const res = makeRes();
    await handler(req, res);

    expect(anthropicMessagesStream).toHaveBeenCalledTimes(2);
    expect(first.recordStreamEnd).toHaveBeenCalledWith("error");
    expect(second.recordStreamEnd).toHaveBeenCalledWith("error");
    expect(frames(res.writes)).toEqual([
      { err: "Сержант тимчасово недоступний" },
      "[DONE]",
    ]);
    expect(req.aiQuotaRefund).toHaveBeenCalledOnce();
    expect(res.ended).toBe(true);
  });

  it("обірваний JSON аргументів після видимого підпису інструмента завершує хід з err", async () => {
    const cancel = vi.fn();
    const first = upstream(
      // Провайдер закриває блок, не надіславши останній фрагмент аргументів.
      [...TOOL_EVENTS.slice(0, -3), ...TOOL_EVENTS.slice(-2)],
      200,
      cancel,
    );
    anthropicMessagesStream.mockResolvedValueOnce(first);
    const req = makeReq(body());
    const res = makeRes();
    await handler(req, res);

    expect(anthropicMessagesStream).toHaveBeenCalledTimes(1);
    expect(first.recordStreamEnd).toHaveBeenCalledWith("error");
    expect(cancel).toHaveBeenCalledOnce();
    expect(frames(res.writes)).toEqual([
      { t: "Зараз знайду." },
      { tool: "find_transaction" },
      { err: "Сержант тимчасово недоступний" },
      "[DONE]",
    ]);
    expect(req.aiQuotaRefund).not.toHaveBeenCalled();
  });

  it.each(["HTTP 502", "мережевий збій", "обрив SSE"] as const)(
    "збій продовження (%s): видимий текст лишається, кешу відповіді немає",
    async (failure) => {
      const first = upstream([
        ...TEXT_EVENTS.slice(0, 3),
        { type: "content_block_stop", index: 0 },
        { type: "message_delta", delta: { stop_reason: "max_tokens" } },
      ]);
      const continuation =
        failure === "HTTP 502"
          ? upstream([], 502)
          : upstream([TEXT_EVENTS[1]!, TEXT_EVENTS[3]!]);
      anthropicMessagesStream.mockResolvedValueOnce(first);
      if (failure === "мережевий збій") {
        anthropicMessagesStream.mockRejectedValueOnce(new Error("upstream"));
      } else {
        anthropicMessagesStream.mockResolvedValueOnce(continuation);
      }
      const question = body();
      const req = makeReq(question);
      const res = makeRes();
      await handler(req, res);

      expect(anthropicMessagesStream).toHaveBeenCalledTimes(2);
      expect(first.recordStreamEnd).toHaveBeenCalledWith("ok");
      if (failure !== "мережевий збій") {
        expect(continuation.recordStreamEnd).toHaveBeenCalledWith("error");
      }
      expect(frames(res.writes)).toEqual([
        { t: "Цього тижня – " },
        ...(failure === "обрив SSE" ? [{ t: "960 грн." }] : []),
        { err: "Сержант тимчасово недоступний" },
        "[DONE]",
      ]);
      expect(res.ended).toBe(true);
      expect(req.aiQuotaRefund).not.toHaveBeenCalled();

      anthropicMessagesStream.mockResolvedValueOnce(upstream(TEXT_EVENTS));
      const retry = makeRes();
      await handler(makeReq(question), retry);
      expect(anthropicMessagesStream).toHaveBeenCalledTimes(3);
      expect(frames(retry.writes).at(-2)).toEqual({
        final: { text: "Цього тижня – 960 грн." },
      });
    },
  );

  it.each([
    ["помилка провайдера", upstreamThenError],
    ["EOF без stop_reason", upstream],
  ] as const)(
    "%s після тексту: err, без повтору й повернення квоти",
    async (_, makeUpstream) => {
      const first = makeUpstream(TEXT_EVENTS.slice(0, 3));
      anthropicMessagesStream.mockResolvedValueOnce(first);
      const req = makeReq(body());
      const res = makeRes();
      await handler(req, res);

      expect(anthropicMessagesStream).toHaveBeenCalledTimes(1);
      expect(frames(res.writes)).toEqual([
        { t: "Цього тижня – " },
        { err: "Сержант тимчасово недоступний" },
        "[DONE]",
      ]);
      expect(req.aiQuotaRefund).not.toHaveBeenCalled();
    },
  );

  it("закриває reader, якщо після кадру помилки провайдер тримає потік відкритим", async () => {
    const cancel = vi.fn();
    const first = upstream(
      [
        ...TEXT_EVENTS.slice(0, 3),
        { type: "error", error: { type: "overloaded_error" } },
      ],
      200,
      cancel,
    );
    anthropicMessagesStream.mockResolvedValueOnce(first);
    await handler(makeReq(body()), makeRes());

    expect(cancel).toHaveBeenCalledOnce();
    expect(first.response.body?.locked).toBe(false);
  });

  it("тихо повторює спробу, якщо провайдер закрив потік після ping", async () => {
    const first = upstream([{ type: "ping" }]);
    anthropicMessagesStream
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(upstream(TEXT_EVENTS));
    const res = makeRes();
    await handler(makeReq(body()), res);

    expect(first.recordStreamEnd).toHaveBeenCalledWith("error");
    expect(anthropicMessagesStream).toHaveBeenCalledTimes(2);
    expect(frames(res.writes).at(-2)).toEqual({
      final: { text: "Цього тижня – 960 грн." },
    });
  });

  it("5xx до першого кадру: тиха повторна спроба", async () => {
    anthropicMessagesStream
      .mockResolvedValueOnce(upstream([], 503))
      .mockResolvedValueOnce(upstream(TEXT_EVENTS));
    const res = makeRes();
    await handler(makeReq(body()), res);
    expect(anthropicMessagesStream).toHaveBeenCalledTimes(2);
    expect(frames(res.writes).at(-2)).toEqual({
      final: { text: "Цього тижня – 960 грн." },
    });
  });

  it("обидві спроби 4xx/5xx до потоку: JSON-помилка і повернення квоти", async () => {
    anthropicMessagesStream
      .mockResolvedValueOnce(upstream([], 503))
      .mockResolvedValueOnce(upstream([], 503));
    const req = makeReq(body());
    const res = makeRes();
    await expect(handler(req, res)).rejects.toBeInstanceOf(
      ExternalServiceError,
    );
    expect(res.writes).toEqual([]);
    expect(req.aiQuotaRefund).toHaveBeenCalled();
  });

  it("ліміт M7 на зібраній відповіді: кадр `err` з кодом", async () => {
    const tools: Ev[] = [];
    for (let i = 0; i < 9; i++) {
      tools.push(
        {
          type: "content_block_start",
          index: i,
          content_block: {
            type: "tool_use",
            id: `toolu_${i}`,
            name: "find_transaction",
            input: {},
          },
        },
        { type: "content_block_stop", index: i },
      );
    }
    anthropicMessagesStream.mockResolvedValueOnce(
      upstream([
        ...tools,
        { type: "message_delta", delta: { stop_reason: "tool_use" } },
      ]),
    );
    const req = makeReq(body());
    const res = makeRes();
    await handler(req, res);
    const out = frames(res.writes);
    expect(out.at(-2)).toEqual({
      err: "Перевищено ліміт tool-ітерацій у запиті",
      code: "MAX_TOOL_ITERATIONS",
    });
    expect(out.some((f) => typeof f === "object" && "final" in f!)).toBe(false);
    expect(req.aiQuotaRefund).toHaveBeenCalled();
  });
});

describe("стрім першого ходу: кеш відповіді", () => {
  it("повторне питання віддається з кешу тими самими кадрами", async () => {
    anthropicMessagesStream.mockResolvedValueOnce(upstream(TOOL_EVENTS));
    const same = body();
    await handler(makeReq(same), makeRes());
    const res = makeRes();
    await handler(makeReq(same), res);

    expect(anthropicMessagesStream).toHaveBeenCalledTimes(1);
    const out = frames(res.writes);
    expect(out.slice(0, 2)).toEqual([
      { t: "Зараз знайду." },
      { tool: "find_transaction" },
    ]);
    expect(
      (out[2] as { final: { tool_calls: unknown[] } }).final.tool_calls,
    ).toHaveLength(1);
  });
});

describe("streamFirstTurnToSse: тихий повтор при зависанні", () => {
  it("спроба без жодного кадру за бюджет скасовується і повторюється", async () => {
    anthropicMessagesStream
      .mockImplementationOnce(
        async (_k: string, _p: unknown, opts: { signal: AbortSignal }) =>
          hangingUpstream(opts.signal),
      )
      .mockResolvedValueOnce(upstream(TEXT_EVENTS));
    const res = makeRes();
    const result = await streamFirstTurnToSse({
      req: makeReq({}),
      res,
      apiKey: "sk",
      payload: { model: "m", messages: [] },
      signal: new AbortController().signal,
      traceId: "t",
      userId: undefined,
      promptVersion: "v",
      attemptTimeoutMs: 30,
      totalTimeoutMs: 5_000,
      handlerStartedAt: Date.now(),
    });
    expect(anthropicMessagesStream).toHaveBeenCalledTimes(2);
    expect(result.outcome).toBe("ok");
    // Людина бачила лише кадри другої спроби.
    expect(frames(res.writes)).toEqual([
      { t: "Цього тижня – " },
      { t: "960 грн." },
    ]);
    if (result.outcome === "ok") result.sse.close();
  });
});
