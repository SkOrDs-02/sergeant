/**
 * Страховка-перезапит порожнього туру синтезу (`chatStreamEmptyRetry.ts`,
 * рішення власника 2026-11-19): стрім синтезу через шлюз закрився успішно без
 * жодного символу тексту → рівно один перезапит без міркувань у ту саму
 * SSE-відповідь. Мокається лише HTTP-межа (`lib/anthropic.js`).
 * Status: Active.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { Request, Response } from "express";
import type { Mock } from "vitest";

vi.mock("../../lib/anthropic.js", () => ({
  anthropicMessagesStream: vi.fn(),
  recordAnthropicUsage: vi.fn(),
}));
vi.mock("./numberVerify/shadow.js", () => ({ shadowVerifyNumbers: vi.fn() }));

import {
  anthropicMessagesStream as _anthropicMessagesStream,
  recordAnthropicUsage as _recordAnthropicUsage,
} from "../../lib/anthropic.js";
import { env } from "../../env.js";
import { register } from "../../obs/metrics.js";
import { streamAnthropicToSse } from "./chatStream.js";
import type { GivenSources } from "./numberVerify/givenCorpus.js";
import {
  synthesisToolChoiceFields,
  withoutReasoning,
} from "./chatStreamEmptyRetry.js";
import { shadowVerifyNumbers as _shadow } from "./numberVerify/shadow.js";

const {
  Response: NodeResponse,
  ReadableStream: NodeReadableStream,
  TextEncoder: NodeTextEncoder,
} = globalThis;
if (!NodeResponse || !NodeReadableStream || !NodeTextEncoder) {
  throw new Error("Node fetch-stack globals missing (need Node >= 18)");
}

const streamMock = _anthropicMessagesStream as unknown as Mock;
const usageMock = _recordAnthropicUsage as unknown as Mock;
const shadowMock = _shadow as unknown as Mock;

type Ev = Record<string, unknown>;

function upstream(events: Ev[]): globalThis.Response {
  const encoder = new NodeTextEncoder();
  const body = events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("");
  const stream = new NodeReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(body));
      controller.close();
    },
  });
  return new NodeResponse(stream, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

/** Модель «подумала» відповідь і закрила стрім без текстового блока. */
const THINKING_ONLY: Ev[] = [
  { type: "message_start", message: { usage: { input_tokens: 0 } } },
  {
    type: "content_block_delta",
    delta: { type: "thinking_delta", thinking: "Відповідь: 540 грн" },
  },
  {
    type: "message_delta",
    delta: { stop_reason: "end_turn" },
    usage: { input_tokens: 900, output_tokens: 120, cost: 0.0004 },
  },
];

const TEXT_ANSWER: Ev[] = [
  { type: "content_block_delta", delta: { type: "text_delta", text: "Ок" } },
  {
    type: "message_delta",
    delta: { stop_reason: "end_turn" },
    usage: { input_tokens: 900, output_tokens: 20, cost: 0.0002 },
  },
];

function stub(events: Ev[]) {
  return { response: upstream(events), recordStreamEnd: vi.fn() };
}

function makeRes(): Response & { writes: string[] } {
  const writes: string[] = [];
  let ended = false;
  return {
    writes,
    setHeader() {},
    write(s: string) {
      if (ended) return false;
      writes.push(s);
      return true;
    },
    end() {
      ended = true;
    },
    get writableEnded() {
      return ended;
    },
  } as unknown as Response & { writes: string[] };
}

function frames(writes: string[]): string[] {
  return writes
    .filter((w) => w.startsWith("data: "))
    .map((w) => w.slice("data: ".length).replace(/\n\n$/, ""));
}

const GENERIC_ERR = JSON.stringify({ err: "Сержант тимчасово недоступний" });

const PAYLOAD = {
  model: "deepseek/deepseek-v4-flash",
  max_tokens: 2500,
  output_config: { effort: "low" },
  messages: [{ role: "user", content: "скільки витратив?" }],
};

async function retryCount(outcome: string): Promise<number> {
  const metric = await register
    .getSingleMetric("chat_synthesis_empty_retry_total")
    ?.get();
  const row = metric?.values.find((v) => v.labels["outcome"] === outcome);
  return row?.value ?? 0;
}

async function run(
  opts: {
    signal?: AbortSignal;
    given?: () => GivenSources;
    fallback?: string;
  } = {},
) {
  const refund = vi.fn().mockResolvedValue(undefined);
  const req = { aiQuotaRefund: refund } as unknown as Request;
  const res = makeRes();
  await streamAnthropicToSse(
    req,
    res,
    "sk-test",
    PAYLOAD,
    "chat-tool-result",
    opts.signal,
    undefined,
    undefined,
    undefined,
    opts.given,
    opts.fallback,
  );
  return { refund, res };
}

beforeEach(() => {
  streamMock.mockReset();
  usageMock.mockReset();
  shadowMock.mockReset();
  vi.stubEnv("CHAT_VIA_OPENROUTER", "true");
  vi.stubEnv("OPENROUTER_API_KEY", "or-test");
  (env as { CHAT_SYNTHESIS_EMPTY_RETRY: string }).CHAT_SYNTHESIS_EMPTY_RETRY =
    "on";
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("withoutReasoning", () => {
  it("drops output_config and disables thinking, keeps the rest", () => {
    expect(withoutReasoning(PAYLOAD)).toEqual({
      model: PAYLOAD.model,
      max_tokens: 2500,
      messages: PAYLOAD.messages,
      thinking: { type: "disabled" },
    });
  });
});

describe("synthesisToolChoiceFields", () => {
  it("на шлюзі забороняє новий виклик інструмента, на прямому Anthropic порожньо", () => {
    vi.stubEnv("CHAT_VIA_OPENROUTER", "true");
    expect(synthesisToolChoiceFields()).toEqual({
      tool_choice: { type: "none" },
    });
    vi.stubEnv("CHAT_VIA_OPENROUTER", "false");
    expect(synthesisToolChoiceFields()).toEqual({});
  });
});

describe("streamAnthropicToSse — empty synthesis retry", () => {
  it("(а) thinking-only answer → one retry without reasoning, client gets text, no error, quota kept", async () => {
    const before = await retryCount("recovered");
    streamMock
      .mockResolvedValueOnce(stub(THINKING_ONLY))
      .mockResolvedValueOnce(stub(TEXT_ANSWER));

    const { refund, res } = await run({ given: () => ({}) as GivenSources });

    expect(streamMock).toHaveBeenCalledTimes(2);
    // Звірка чисел іде по фінальному тексту перезапиту.
    expect(shadowMock).toHaveBeenCalledTimes(1);
    expect(shadowMock.mock.calls[0]![0]).toMatchObject({
      turn: "synthesis",
      answer: "Ок",
    });
    const [, retryPayload, retryOpts] = streamMock.mock.calls[1]!;
    expect(retryPayload).toMatchObject({ thinking: { type: "disabled" } });
    expect(retryPayload).not.toHaveProperty("output_config");
    expect(retryPayload.messages).toEqual(PAYLOAD.messages);
    expect(retryOpts).toMatchObject({
      endpoint: "chat-tool-result-retry",
      allowOpenRouter: true,
    });
    expect(frames(res.writes)).toEqual([JSON.stringify({ t: "Ок" }), "[DONE]"]);
    expect(refund).not.toHaveBeenCalled();
    // Вартість обох викликів: порожня спроба теж оплачена.
    expect(usageMock).toHaveBeenCalledTimes(2);
    expect(usageMock.mock.calls.map((c) => c[1])).toEqual([
      "chat-tool-result",
      "chat-tool-result-retry",
    ]);
    expect(await retryCount("recovered")).toBe(before + 1);
  });

  it("(б) retry is empty too → existing branch: refund + generic err, exactly one retry", async () => {
    const before = await retryCount("still_empty");
    streamMock
      .mockResolvedValueOnce(stub(THINKING_ONLY))
      .mockResolvedValueOnce(stub(THINKING_ONLY))
      .mockResolvedValueOnce(stub(TEXT_ANSWER));

    const { refund, res } = await run();

    expect(streamMock).toHaveBeenCalledTimes(2);
    expect(frames(res.writes)).toEqual([GENERIC_ERR, "[DONE]"]);
    expect(refund).toHaveBeenCalledTimes(1);
    expect(await retryCount("still_empty")).toBe(before + 1);
  });

  it("(б2) empty after retry + fallback → deterministic text, quota kept, no err", async () => {
    streamMock
      .mockResolvedValueOnce(stub(THINKING_ONLY))
      .mockResolvedValueOnce(stub(THINKING_ONLY));

    const { refund, res } = await run({
      fallback: "Запамʼятав: Не їсть глютен",
    });

    expect(streamMock).toHaveBeenCalledTimes(2);
    expect(frames(res.writes)).toEqual([
      JSON.stringify({ t: "Запамʼятав: Не їсть глютен" }),
      "[DONE]",
    ]);
    expect(refund).not.toHaveBeenCalled();
  });

  it("retry call throws → refund + one generic err, counted as error", async () => {
    const before = await retryCount("error");
    streamMock
      .mockResolvedValueOnce(stub(THINKING_ONLY))
      .mockRejectedValueOnce(new Error("socket hang up"));

    const { refund, res } = await run();

    expect(streamMock).toHaveBeenCalledTimes(2);
    expect(frames(res.writes)).toEqual([GENERIC_ERR, "[DONE]"]);
    expect(refund).toHaveBeenCalledTimes(1);
    expect(await retryCount("error")).toBe(before + 1);
  });

  it.each([
    { fallback: undefined, expected: GENERIC_ERR, refunds: 1 },
    {
      fallback: "Зміни збережено.",
      expected: JSON.stringify({ t: "Зміни збережено." }),
      refunds: 0,
    },
  ])(
    "retry HTTP error closes the upstream body and ends SSE (refunds: $refunds)",
    async ({ fallback, expected, refunds }) => {
      const failed = {
        response: new NodeResponse("provider unavailable", { status: 503 }),
        recordStreamEnd: vi.fn(),
      };
      const before = await retryCount("error");
      streamMock
        .mockResolvedValueOnce(stub(THINKING_ONLY))
        .mockResolvedValueOnce(failed);

      const { refund, res } = await run(fallback ? { fallback } : {});

      expect(streamMock).toHaveBeenCalledTimes(2);
      expect(failed.recordStreamEnd).toHaveBeenCalledExactlyOnceWith("error");
      expect(failed.response.bodyUsed).toBe(true);
      expect(frames(res.writes)).toEqual([expected, "[DONE]"]);
      expect(refund).toHaveBeenCalledTimes(refunds);
      expect(await retryCount("error")).toBe(before + 1);
    },
  );

  it("закриває SSE, навіть якщо скасування тіла невдалого перезапиту кидає помилку", async () => {
    const cancel = vi
      .fn()
      .mockRejectedValue(new Error("upstream already closed"));
    const response = new NodeResponse(new NodeReadableStream({ cancel }), {
      status: 503,
    });
    streamMock
      .mockResolvedValueOnce(stub(THINKING_ONLY))
      .mockResolvedValueOnce({ response, recordStreamEnd: vi.fn() });

    const { refund, res } = await run();

    expect(cancel).toHaveBeenCalledTimes(1);
    expect(streamMock).toHaveBeenCalledTimes(2);
    expect(frames(res.writes)).toEqual([GENERIC_ERR, "[DONE]"]);
    expect(refund).toHaveBeenCalledTimes(1);
  });

  it("retry that fails before emitting text refunds once and emits a generic error", async () => {
    const failed = stub([
      {
        type: "error",
        error: { type: "overloaded_error", message: "upstream failure" },
      },
    ]);
    const before = await retryCount("error");
    streamMock
      .mockResolvedValueOnce(stub(THINKING_ONLY))
      .mockResolvedValueOnce(failed);

    const { refund, res } = await run();

    expect(streamMock).toHaveBeenCalledTimes(2);
    expect(failed.recordStreamEnd).toHaveBeenCalledExactlyOnceWith("error");
    expect(frames(res.writes)).toEqual([GENERIC_ERR, "[DONE]"]);
    expect(refund).toHaveBeenCalledTimes(1);
    expect(await retryCount("error")).toBe(before + 1);
  });

  it("(в) direct Anthropic (no gateway) → no retry", async () => {
    vi.stubEnv("CHAT_VIA_OPENROUTER", "false");
    streamMock
      .mockResolvedValueOnce(stub(THINKING_ONLY))
      .mockResolvedValueOnce(stub(TEXT_ANSWER));

    const { refund, res } = await run();

    expect(streamMock).toHaveBeenCalledTimes(1);
    expect(frames(res.writes)).toEqual([GENERIC_ERR, "[DONE]"]);
    expect(refund).toHaveBeenCalledTimes(1);
  });

  it("(г) kill switch off → no retry", async () => {
    (env as { CHAT_SYNTHESIS_EMPTY_RETRY: string }).CHAT_SYNTHESIS_EMPTY_RETRY =
      "off";
    streamMock
      .mockResolvedValueOnce(stub(THINKING_ONLY))
      .mockResolvedValueOnce(stub(TEXT_ANSWER));

    const { refund, res } = await run();

    expect(streamMock).toHaveBeenCalledTimes(1);
    expect(frames(res.writes)).toEqual([GENERIC_ERR, "[DONE]"]);
    expect(refund).toHaveBeenCalledTimes(1);
  });

  it("(д) aborted request → no retry", async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    streamMock
      .mockResolvedValueOnce(stub(THINKING_ONLY))
      .mockResolvedValueOnce(stub(TEXT_ANSWER));

    await run({ signal: ctrl.signal });

    expect(streamMock).toHaveBeenCalledTimes(1);
  });

  it("text on the first attempt → no retry", async () => {
    streamMock.mockResolvedValueOnce(stub(TEXT_ANSWER));

    const { res } = await run();

    expect(streamMock).toHaveBeenCalledTimes(1);
    expect(frames(res.writes)).toEqual([JSON.stringify({ t: "Ок" }), "[DONE]"]);
  });
});

describe("streamAnthropicToSse: виклик інструмента, написаний текстом", () => {
  // Форма glm-5.2 зі скріна власника 2026-12-30, розрізана на дельти.
  const LEAK: Ev[] = [
    " <tool",
    "_call>mark_injury<arg_key>site</arg_key>",
    "<arg_value>Коліно</arg_value></tool_",
    "call>",
  ].map((text) => ({
    type: "content_block_delta",
    delta: { type: "text_delta", text },
  }));

  it("клієнт не бачить розмітки, порожня відповідь іде в перезапит", async () => {
    streamMock
      .mockResolvedValueOnce(stub([...LEAK, ...TEXT_ANSWER.slice(1)]))
      .mockResolvedValueOnce(stub(TEXT_ANSWER));
    const { refund, res } = await run();
    expect(streamMock).toHaveBeenCalledTimes(2);
    expect(frames(res.writes)).toEqual([JSON.stringify({ t: "Ок" }), "[DONE]"]);
    expect(refund).not.toHaveBeenCalled();
  });

  it("розмітка і в перезапиті → детермінований текст із результату", async () => {
    streamMock
      .mockResolvedValueOnce(stub([...LEAK, ...TEXT_ANSWER.slice(1)]))
      .mockResolvedValueOnce(stub([...LEAK, ...TEXT_ANSWER.slice(1)]));
    const { res } = await run({ fallback: "Не впізнав зону" });
    expect(frames(res.writes)).toEqual([
      JSON.stringify({ t: "Не впізнав зону" }),
      "[DONE]",
    ]);
  });

  it("пробіл на початку відповіді не губиться", async () => {
    const deltas = ["\n", "Ок"].map((text) => ({
      type: "content_block_delta",
      delta: { type: "text_delta", text },
    }));
    streamMock.mockResolvedValueOnce(
      stub([...deltas, ...TEXT_ANSWER.slice(1)]),
    );
    const { res } = await run();
    expect(frames(res.writes)[0]).toBe(JSON.stringify({ t: "\nОк" }));
  });
});
