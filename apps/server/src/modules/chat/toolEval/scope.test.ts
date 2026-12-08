/**
 * План і зведення прогону `eval:tools --scope=screen` - без мережі.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { env } from "../../../env.js";
import { __resetToolsPayloadCache } from "../promptCache.js";
import { ALL_CASES, type ToolCase } from "../toolSelectionCases/index.js";
import {
  nativeModuleOf,
  payloadBytes,
  planScopeRun,
  summarizeScope,
  wantsMoreTools,
  type ScopeResult,
} from "./scope.js";
import { scopeReportLines } from "./scopeReport.js";

const mk = (name: string, accept: string[], extra?: Partial<ToolCase>) =>
  ({ name, user: name, accept, ...extra }) as ToolCase;

describe("nativeModuleOf", () => {
  it("єдиний модуль інструментів з accept; крос/без інструмента - null", () => {
    expect(nativeModuleOf(mk("a", ["find_transaction"]))).toBe("finyk");
    expect(
      nativeModuleOf(mk("b", ["find_transaction", "log_meal"])),
    ).toBeNull();
    expect(nativeModuleOf(mk("c", ["remember"]))).toBeNull();
    expect(
      nativeModuleOf(mk("d", ["find_transaction"], { expectNoTool: true })),
    ).toBeNull();
  });

  it("зараховує accept ходів ланцюжка", () => {
    expect(
      nativeModuleOf(
        mk("e", ["remember"], {
          turns: [{ result: "x", accept: ["find_transaction"] }],
        }),
      ),
    ).toBe("finyk");
  });
});

describe("planScopeRun", () => {
  it("рідні на своєму екрані, чужі (по 2 з модуля) на наступному по колу", () => {
    const plan = planScopeRun([
      mk("f1", ["find_transaction"]),
      mk("f2", ["find_transaction"]),
      mk("f3", ["find_transaction"]),
      mk("hub", ["remember"]),
    ]);
    expect(plan.map((p) => `${p.kind}:${p.screen}:${p.toolCase.name}`)).toEqual(
      [
        "native:finyk:f1",
        "foreign:fizruk:f1",
        "native:finyk:f2",
        "foreign:fizruk:f2",
        "native:finyk:f3",
      ],
    );
  });

  it("явний activeModule робить кейс чужим, коли він не збігається з рідним", () => {
    const plan = planScopeRun([
      mk("x", ["find_transaction"], { activeModule: "routine" }),
    ]);
    expect(plan).toEqual([
      expect.objectContaining({ kind: "foreign", screen: "routine" }),
    ]);
  });

  it("на реальному наборі є і рідні, і чужі кейси всіх чотирьох модулів", () => {
    const plan = planScopeRun(ALL_CASES);
    const foreign = plan.filter((p) => p.kind === "foreign");
    expect(foreign.length).toBeGreaterThanOrEqual(4);
    expect(plan.filter((p) => p.kind === "native").length).toBeGreaterThan(50);
    expect(new Set(plan.map((p) => p.screen)).size).toBe(4);
  });
});

describe("розмір payload", () => {
  const saved = env.CHAT_TOOL_SCOPE;
  beforeEach(() => {
    env.CHAT_TOOL_SCOPE = "screen";
    __resetToolsPayloadCache();
  });
  afterEach(() => {
    env.CHAT_TOOL_SCOPE = saved;
    __resetToolsPayloadCache();
  });

  it("кожен вузький набір менший за повний", () => {
    const model = "google/gemini-3.7-flash";
    const full = payloadBytes(model, null);
    for (const id of ["finyk", "fizruk", "routine", "nutrition"] as const) {
      expect(payloadBytes(model, id)).toBeLessThan(full);
    }
  });
});

describe("зведення", () => {
  const r = (p: Partial<ScopeResult>): ScopeResult => ({
    kind: "native",
    escalated: false,
    correct: true,
    fullCorrect: true,
    error: false,
    ...p,
  });

  it("точність, зайві ескалації й частка ескалацій", () => {
    const sum = summarizeScope([
      r({}),
      r({ correct: false, escalated: true }),
      r({ kind: "foreign", escalated: true, fullCorrect: null }),
      r({
        kind: "foreign",
        escalated: false,
        correct: false,
        fullCorrect: null,
      }),
    ]);
    expect(sum.native).toEqual({
      total: 2,
      correct: 1,
      escalated: 1,
      fullCorrect: 2,
    });
    expect(sum.foreign).toEqual({ total: 2, correct: 1, escalated: 1 });
    expect(sum.escalationShare).toBe(0.5);
    expect(summarizeScope([]).escalationShare).toBe(0);
  });

  it("звіт містить байти для повного й чотирьох екранів та частку ескалацій", () => {
    const lines = scopeReportLines("m", summarizeScope([r({})]), (s) =>
      s === null ? 1000 : 400,
    ).join("\n");
    expect(lines).toContain("| повний | 1000 | 100% |");
    expect(lines).toContain("| екран finyk | 400 | 40% |");
    expect(lines).toContain("Частка ескалацій усього: 0.0%");
  });

  it("wantsMoreTools бачить лише tool_use more_tools", () => {
    expect(wantsMoreTools([{ type: "tool_use", name: "more_tools" }])).toBe(
      true,
    );
    expect(wantsMoreTools([{ type: "text", name: "more_tools" }])).toBe(false);
  });
});
