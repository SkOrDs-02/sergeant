/**
 * Вибірковий реєстр першого ходу (`CHAT_TOOL_SCOPE=screen`): payload і хелпери.
 * Ескалація крізь handler - у `chat.toolScope.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { env } from "../../env.js";
import {
  containsMoreToolsCall,
  stripMoreToolsCalls,
  toolScopeScreen,
} from "./chatToolScope.js";
import { __resetToolsPayloadCache, buildToolsPayload } from "./promptCache.js";
import { MORE_TOOLS_NAME } from "./toolDefs/moreTools.js";
import { ALL_HUBCHAT_TOOL_NAMES } from "@sergeant/shared";
import { TOOLS, toolModuleOf } from "./tools.js";

const GATEWAY = "google/gemini-3.7-flash";
const CLAUDE = "claude-haiku-4-5-20251001";

const savedScope = env.CHAT_TOOL_SCOPE;
beforeEach(() => {
  env.CHAT_TOOL_SCOPE = "screen";
  __resetToolsPayloadCache();
});
afterEach(() => {
  env.CHAT_TOOL_SCOPE = savedScope;
  __resetToolsPayloadCache();
});

const names = (payload: ReadonlyArray<object>): string[] =>
  payload.map((t) => (t as { name: string }).name);

describe("toolScopeScreen", () => {
  it("прапорець off, немає екрана або tool search: повний реєстр", () => {
    env.CHAT_TOOL_SCOPE = "off";
    expect(toolScopeScreen(GATEWAY, "finyk")).toBeNull();
    env.CHAT_TOOL_SCOPE = "screen";
    expect(toolScopeScreen(GATEWAY, undefined)).toBeNull();
    expect(toolScopeScreen(GATEWAY, null)).toBeNull();
    expect(toolScopeScreen(CLAUDE, "finyk")).toBeNull();
    expect(toolScopeScreen(GATEWAY, "finyk")).toBe("finyk");
  });
});

describe("buildToolsPayload зі скоупом екрана", () => {
  it("вузький набір: модуль екрана + решта + more_tools, без чужих модулів", () => {
    const got = names(buildToolsPayload(GATEWAY, null, true, "finyk"));
    expect(got).toContain(MORE_TOOLS_NAME);
    expect(got).toContain("find_transaction");
    expect(got).toContain("remember");
    expect(got).not.toContain("log_meal");
    for (const n of got) {
      if (n === MORE_TOOLS_NAME) continue;
      const m = toolModuleOf(n);
      expect(m === null || m === "finyk").toBe(true);
    }
    expect(got.length).toBeLessThan(TOOLS.length);
  });

  it("more_tools не входить у реєстр клієнтських інструментів", () => {
    expect(TOOLS.map((t) => t.name)).not.toContain(MORE_TOOLS_NAME);
    expect(ALL_HUBCHAT_TOOL_NAMES as readonly string[]).not.toContain(
      MORE_TOOLS_NAME,
    );
  });

  it("без екрана або на claude-*: байт-у-байт повний реєстр, без more_tools", () => {
    const full = buildToolsPayload(GATEWAY, null, true);
    expect(names(full)).not.toContain(MORE_TOOLS_NAME);
    expect(names(full)).toHaveLength(TOOLS.length);
    expect(names(buildToolsPayload(CLAUDE, null, true, "finyk"))).toEqual(
      names(buildToolsPayload(CLAUDE, null, true)),
    );
  });

  it("ключ кешу несе екран: різні екрани не ділять запис, повторний виклик той самий", () => {
    const a = buildToolsPayload(GATEWAY, null, true, "finyk");
    const b = buildToolsPayload(GATEWAY, null, true, "fizruk");
    expect(a).not.toBe(b);
    expect(names(a)).not.toEqual(names(b));
    expect(buildToolsPayload(GATEWAY, null, true, "finyk")).toBe(a);
    expect(buildToolsPayload(GATEWAY, null, true)).not.toBe(a);
  });

  it("поважає згоду на дані про здоровʼя: без неї Фізрук навіть на його екрані вирізаний", () => {
    const got = names(buildToolsPayload(GATEWAY, null, false, "fizruk"));
    expect(got).toContain(MORE_TOOLS_NAME);
    expect(got.filter((n) => toolModuleOf(n) === "fizruk")).toEqual([]);
  });

  it("вузький payload помітно менший за повний", () => {
    const size = (p: ReadonlyArray<object>): number => JSON.stringify(p).length;
    expect(
      size(buildToolsPayload(GATEWAY, null, true, "routine")),
    ).toBeLessThan(size(buildToolsPayload(GATEWAY, null, true)) * 0.7);
  });
});

describe("виклик more_tools у відповіді", () => {
  const content = [
    { type: "text", text: "Зараз" },
    { type: "tool_use", id: "t1", name: MORE_TOOLS_NAME, input: {} },
    { type: "tool_use", id: "t2", name: "find_transaction", input: {} },
  ];
  it("розпізнається і прибирається, решта лишається", () => {
    expect(containsMoreToolsCall(content)).toBe(true);
    expect(stripMoreToolsCalls(content).map((b) => b.type)).toEqual([
      "text",
      "tool_use",
    ]);
    expect(containsMoreToolsCall(stripMoreToolsCalls(content))).toBe(false);
  });
});
