/**
 * Ескалація вибіркового реєстру через handler (`CHAT_TOOL_SCOPE=screen`,
 * `chatToolScope.ts`): вузький набір на першому ході, виклик `more_tools`
 * перехоплюється, хід один раз повторюється з повним реєстром, клієнт його не
 * бачить ні кадром, ні в `tool_calls`/`tool_calls_raw`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
import { env } from "../../env.js";
import handler from "./chat.js";
import { __resetChatResponseCache } from "./chatResponseCache.js";
import { chatToolScopeTotal } from "../../obs/metrics.js";
import { MORE_TOOLS_NAME } from "./toolDefs/moreTools.js";
import { __resetToolsPayloadCache } from "./promptCache.js";

const anthropicMessages = _anthropicMessages as unknown as Mock;
const anthropicMessagesStream = _anthropicMessagesStream as unknown as Mock;

type Ev = Record<string, unknown>;

function upstream(events: Ev[]): Ev {
  const encoder = new TextEncoder();
  const text = events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("");
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(encoder.encode(text));
      c.close();
    },
  });
  return {
    response: new globalThis.Response(body, { status: 200 }),
    recordStreamEnd: vi.fn(),
  };
}

const MORE_TOOLS_EVENTS: Ev[] = [
  { type: "message_start", message: { usage: { input_tokens: 10 } } },
  {
    type: "content_block_start",
    index: 0,
    content_block: {
      type: "tool_use",
      id: "m1",
      name: MORE_TOOLS_NAME,
      input: {},
    },
  },
  {
    type: "content_block_delta",
    index: 0,
    delta: { type: "input_json_delta", partial_json: '{"module":"finyk"}' },
  },
  { type: "content_block_stop", index: 0 },
  { type: "message_delta", delta: { stop_reason: "tool_use" } },
];

const FULL_TOOL_EVENTS: Ev[] = [
  { type: "message_start", message: { usage: { input_tokens: 10 } } },
  {
    type: "content_block_start",
    index: 0,
    content_block: {
      type: "tool_use",
      id: "t1",
      name: "find_transaction",
      input: {},
    },
  },
  {
    type: "content_block_delta",
    index: 0,
    delta: { type: "input_json_delta", partial_json: '{"query":"Сільпо"}' },
  },
  { type: "content_block_stop", index: 0 },
  { type: "message_delta", delta: { stop_reason: "tool_use" } },
];

const LATE_EVENTS: Ev[] = [
  { type: "message_start", message: { usage: { input_tokens: 10 } } },
  { type: "content_block_start", index: 0, content_block: { type: "text" } },
  {
    type: "content_block_delta",
    index: 0,
    delta: { type: "text_delta", text: "Зараз гляну." },
  },
  { type: "content_block_stop", index: 0 },
  {
    type: "content_block_start",
    index: 1,
    content_block: {
      type: "tool_use",
      id: "m2",
      name: MORE_TOOLS_NAME,
      input: {},
    },
  },
  { type: "content_block_stop", index: 1 },
  { type: "message_delta", delta: { stop_reason: "tool_use" } },
];

function makeRes(): Response & { writes: string[]; body: unknown } {
  const state = {
    writes: [] as string[],
    body: undefined as unknown,
    ended: false,
    status() {
      return state;
    },
    json(p: unknown) {
      state.body = p;
      return state;
    },
    setHeader() {},
    write(s: string) {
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
  return state as unknown as Response & { writes: string[]; body: unknown };
}

let q = 0;
function makeReq(extra: Record<string, unknown>): Request {
  q += 1;
  return {
    anthropicKey: "sk-test",
    aiQuotaRefund: vi.fn(async () => {}),
    body: { messages: [{ role: "user", content: `Питання ${q}` }], ...extra },
  } as unknown as Request;
}

const toolNames = (call: unknown): string[] =>
  ((call as { tools: Array<{ name: string }> }).tools ?? []).map((t) => t.name);

async function counter(outcome: string): Promise<number> {
  const snap = await chatToolScopeTotal.get();
  return snap.values
    .filter((v) => v.labels["outcome"] === outcome)
    .reduce((a, v) => a + v.value, 0);
}

const saved = {
  scope: env.CHAT_TOOL_SCOPE,
  model: env.CHAT_MODEL_FIRST_TURN,
};
beforeEach(() => {
  vi.clearAllMocks();
  anthropicMessagesStream.mockReset();
  anthropicMessages.mockReset();
  __resetChatResponseCache();
  __resetToolsPayloadCache();
  env.CHAT_TOOL_SCOPE = "screen";
  env.CHAT_MODEL_FIRST_TURN = "google/gemini-3.7-flash";
});
afterEach(() => {
  env.CHAT_TOOL_SCOPE = saved.scope;
  env.CHAT_MODEL_FIRST_TURN = saved.model;
  __resetToolsPayloadCache();
});

describe("стрім: ескалація більше tools", () => {
  it("more_tools до першого видимого кадру: повтор із повним реєстром, клієнт бачить лише справжній інструмент", async () => {
    anthropicMessagesStream
      .mockResolvedValueOnce(upstream(MORE_TOOLS_EVENTS))
      .mockResolvedValueOnce(upstream(FULL_TOOL_EVENTS));
    const before = await counter("escalated");
    const res = makeRes();
    await handler(makeReq({ stream: true, active_module: "routine" }), res);

    expect(anthropicMessagesStream).toHaveBeenCalledTimes(2);
    const first = toolNames(anthropicMessagesStream.mock.calls[0]![1]);
    const second = toolNames(anthropicMessagesStream.mock.calls[1]![1]);
    expect(first).toContain(MORE_TOOLS_NAME);
    expect(first).not.toContain("find_transaction");
    expect(second).toContain("find_transaction");
    expect(second).not.toContain(MORE_TOOLS_NAME);

    const wire = res.writes.join("");
    expect(wire).toContain('"tool":"find_transaction"');
    expect(wire).not.toContain(MORE_TOOLS_NAME);
    expect(wire).toContain("[DONE]");
    expect(await counter("escalated")).toBe(before + 1);
  });

  it("більше одного повтору немає: більше двох викликів моделі не буває", async () => {
    anthropicMessagesStream
      .mockResolvedValueOnce(upstream(MORE_TOOLS_EVENTS))
      .mockResolvedValueOnce(upstream(MORE_TOOLS_EVENTS));
    const res = makeRes();
    await handler(makeReq({ stream: true, active_module: "routine" }), res);
    expect(anthropicMessagesStream).toHaveBeenCalledTimes(2);
    expect(res.writes.join("")).not.toContain(MORE_TOOLS_NAME);
  });

  it("more_tools ПІСЛЯ видимого тексту: повтор неможливий, виклик відкинуто, лічильник escalation_late", async () => {
    anthropicMessagesStream.mockResolvedValueOnce(upstream(LATE_EVENTS));
    const before = await counter("escalation_late");
    const res = makeRes();
    await handler(makeReq({ stream: true, active_module: "routine" }), res);
    expect(anthropicMessagesStream).toHaveBeenCalledTimes(1);
    const wire = res.writes.join("");
    expect(wire).toContain("Зараз гляну.");
    expect(wire).not.toContain(MORE_TOOLS_NAME);
    expect(await counter("escalation_late")).toBe(before + 1);
  });

  it("вузький набір без ескалації: scoped", async () => {
    anthropicMessagesStream.mockResolvedValueOnce(upstream(FULL_TOOL_EVENTS));
    const before = await counter("scoped");
    await handler(
      makeReq({ stream: true, active_module: "routine" }),
      makeRes(),
    );
    expect(anthropicMessagesStream).toHaveBeenCalledTimes(1);
    expect(await counter("scoped")).toBe(before + 1);
  });
});

describe("JSON: ескалація і сумісність", () => {
  const ok = (content: unknown[]): Ev => ({
    response: { ok: true, status: 200 },
    data: { content, stop_reason: "tool_use" },
  });

  it("more_tools у JSON-відповіді: повтор із повним реєстром, у тілі лише справжній виклик", async () => {
    anthropicMessages
      .mockResolvedValueOnce(
        ok([{ type: "tool_use", id: "m1", name: MORE_TOOLS_NAME, input: {} }]),
      )
      .mockResolvedValueOnce(
        ok([
          {
            type: "tool_use",
            id: "t1",
            name: "find_transaction",
            input: { query: "Сільпо" },
          },
        ]),
      );
    const res = makeRes();
    await handler(makeReq({ active_module: "routine" }), res);
    expect(anthropicMessages).toHaveBeenCalledTimes(2);
    expect(toolNames(anthropicMessages.mock.calls[0]![1])).toContain(
      MORE_TOOLS_NAME,
    );
    expect(toolNames(anthropicMessages.mock.calls[1]![1])).not.toContain(
      MORE_TOOLS_NAME,
    );
    expect(JSON.stringify(res.body)).not.toContain(MORE_TOOLS_NAME);
    expect(
      (res.body as { tool_calls: Array<{ name: string }> }).tool_calls[0]!.name,
    ).toBe("find_transaction");
  });

  it("без active_module (хаб / старий клієнт): повний реєстр без more_tools, один виклик", async () => {
    anthropicMessages.mockResolvedValueOnce(
      ok([{ type: "text", text: "Привіт" }]),
    );
    const before = await counter("full");
    await handler(makeReq({}), makeRes());
    expect(anthropicMessages).toHaveBeenCalledTimes(1);
    const names = toolNames(anthropicMessages.mock.calls[0]![1]);
    expect(names).not.toContain(MORE_TOOLS_NAME);
    expect(names).toContain("find_transaction");
    expect(await counter("full")).toBe(before + 1);
  });

  it("прапорець off: active_module нічого не міняє", async () => {
    env.CHAT_TOOL_SCOPE = "off";
    anthropicMessages.mockResolvedValueOnce(
      ok([{ type: "text", text: "Привіт" }]),
    );
    await handler(makeReq({ active_module: "routine" }), makeRes());
    const names = toolNames(anthropicMessages.mock.calls[0]![1]);
    expect(names).not.toContain(MORE_TOOLS_NAME);
    expect(names).toContain("find_transaction");
  });
});
