import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

/**
 * Тести `buildRagContext()` — preemptive RAG-injection в `/api/chat`.
 *
 * Покриваємо matrix short-circuit-ів (всі без помилки клієнту):
 *   1. `AI_MEMORY_ENABLED=false` → no-op (повертає baseContext без recall).
 *   2. `AI_MEMORY_RAG_TOP_K=0` → no-op (A/B вимикач).
 *   3. `userId=null` (анонім) → no-op.
 *   4. порожній / занадто короткий query → no-op.
 *   5. happy-path: append RAG-блок до baseContext, форматує дату/source/content.
 *   6. timeout > RAG_TIMEOUT_MS → no-op + warn-лог (не падає).
 *   7. service.recall() кидає → no-op + warn-лог.
 *   8. порожній baseContext + happy memories → ragBlock без leading "\n".
 *   9. lastUserContent шукає ОСТАННЄ user-повідомлення (skip trailing assistant).
 */

const { recallMock, aiMemoryMock, envMock, loggerMock } = vi.hoisted(() => {
  const recallMock = vi.fn();
  const aiMemoryMock = {
    remember: vi.fn(),
    recall: recallMock,
    forgetUser: vi.fn(),
    forgetSource: vi.fn(),
    health: vi.fn(),
  };
  const envMock = {
    AI_MEMORY_ENABLED: true,
    AI_MEMORY_RAG_TOP_K: 4,
    AI_MEMORY_TOP_K: 8,
    // RAG_TIMEOUT_MS читається з env на module-load. Без значення
    // setTimeout(undefined,…) у Node.js кидає ERR_INVALID_ARG_TYPE
    // (`The "delay" argument must be of type number`), і всі тести
    // падають ще до happy-path-логіки. 1500мс — production default
    // з env.ts, тому беремо те ж саме.
    AI_MEMORY_RAG_TIMEOUT_MS: 1_500,
  };
  const loggerMock = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };
  return { recallMock, aiMemoryMock, envMock, loggerMock };
});

vi.mock("./bootstrap.js", () => ({
  getAiMemory: () => aiMemoryMock,
  __resetAiMemoryForTesting: vi.fn(),
}));

vi.mock("../../env.js", () => ({
  env: envMock,
}));

vi.mock("../../obs/logger.js", () => ({
  logger: loggerMock,
}));

import { buildRagContext } from "./ragContext.js";

beforeEach(() => {
  recallMock.mockReset();
  loggerMock.info.mockReset();
  loggerMock.warn.mockReset();
  envMock.AI_MEMORY_ENABLED = true;
  envMock.AI_MEMORY_RAG_TOP_K = 4;
});
afterEach(() => {
  vi.useRealTimers();
});

const SHORT_CONTEXT = "TIME-FIRST контекст";
const LONG_QUERY = "Що я їв на сніданок учора?";

function userMsg(content: string) {
  return { role: "user", content };
}

describe("buildRagContext — short-circuit (no recall)", () => {
  it("AI_MEMORY_ENABLED=false → повертає baseContext без recall", async () => {
    envMock.AI_MEMORY_ENABLED = false;
    const out = await buildRagContext({
      userId: "u1",
      baseContext: SHORT_CONTEXT,
      messages: [userMsg(LONG_QUERY)],
    });
    expect(out).toBe(SHORT_CONTEXT);
    expect(recallMock).not.toHaveBeenCalled();
  });

  it("AI_MEMORY_RAG_TOP_K=0 → no-op (A/B вимикач)", async () => {
    envMock.AI_MEMORY_RAG_TOP_K = 0;
    const out = await buildRagContext({
      userId: "u1",
      baseContext: SHORT_CONTEXT,
      messages: [userMsg(LONG_QUERY)],
    });
    expect(out).toBe(SHORT_CONTEXT);
    expect(recallMock).not.toHaveBeenCalled();
  });

  it("userId=null (анонім) → no-op", async () => {
    const out = await buildRagContext({
      userId: null,
      baseContext: SHORT_CONTEXT,
      messages: [userMsg(LONG_QUERY)],
    });
    expect(out).toBe(SHORT_CONTEXT);
    expect(recallMock).not.toHaveBeenCalled();
  });

  it("userId=undefined → no-op", async () => {
    const out = await buildRagContext({
      userId: undefined,
      baseContext: SHORT_CONTEXT,
      messages: [userMsg(LONG_QUERY)],
    });
    expect(out).toBe(SHORT_CONTEXT);
    expect(recallMock).not.toHaveBeenCalled();
  });

  it("query <6 символів → no-op", async () => {
    const out = await buildRagContext({
      userId: "u1",
      baseContext: SHORT_CONTEXT,
      messages: [userMsg("hi")],
    });
    expect(out).toBe(SHORT_CONTEXT);
    expect(recallMock).not.toHaveBeenCalled();
  });

  it("messages=[] (немає user повідомлень) → no-op", async () => {
    const out = await buildRagContext({
      userId: "u1",
      baseContext: SHORT_CONTEXT,
      messages: [],
    });
    expect(out).toBe(SHORT_CONTEXT);
    expect(recallMock).not.toHaveBeenCalled();
  });

  it("trailing assistant-message → no-op (не плутати з user)", async () => {
    const out = await buildRagContext({
      userId: "u1",
      baseContext: SHORT_CONTEXT,
      messages: [
        { role: "assistant", content: "Привіт!" },
        { role: "assistant", content: "Чим я можу допомогти?" },
      ],
    });
    expect(out).toBe(SHORT_CONTEXT);
    expect(recallMock).not.toHaveBeenCalled();
  });
});

describe("buildRagContext — happy path", () => {
  it("→ суфіксує RAG-блок до baseContext", async () => {
    recallMock.mockResolvedValue([
      {
        id: 1,
        source: "nutrition",
        sourceRef: "meal-1",
        content: "Сніданок: omelette + кава",
        score: 0.92,
        createdAt: new Date("2026-04-30T08:30:00Z"),
        embeddingMeta: {
          provider: "voyage",
          model: "voyage-3.5-lite",
          version: "1",
          dim: 1024,
        },
        metadata: {},
      },
      {
        id: 2,
        source: "fizruk",
        sourceRef: null,
        content: "Тренування: присідання 5×5",
        score: 0.81,
        createdAt: new Date("2026-04-29T10:00:00Z"),
        embeddingMeta: {
          provider: "voyage",
          model: "voyage-3.5-lite",
          version: "1",
          dim: 1024,
        },
        metadata: {},
      },
    ]);
    const onIncluded = vi.fn();
    const out = await buildRagContext({
      onIncluded,
      userId: "u1",
      baseContext: SHORT_CONTEXT,
      messages: [userMsg(LONG_QUERY)],
    });
    expect(onIncluded).toHaveBeenCalledWith([1, 2]);
    expect(recallMock).toHaveBeenCalledTimes(1);
    expect(recallMock).toHaveBeenCalledWith({
      userId: "u1",
      query: LONG_QUERY,
      topK: 4,
      caller: "chat-rag",
    });
    expect(out.startsWith(SHORT_CONTEXT)).toBe(true);
    expect(out).toContain("СХОЖІ ЗАПИСИ З ПАМʼЯТІ КОРИСТУВАЧА");
    expect(out).toContain("Харчування");
    expect(out).toContain("Фізрук");
    expect(out).toContain("2026-04-30");
    expect(out).toContain("Сніданок: omelette + кава");
    expect(loggerMock.info).toHaveBeenCalledWith(
      expect.objectContaining({ msg: "ai_memory_rag_injected", count: 2 }),
    );
  });

  it("→ підписує запис КИЇВСЬКОЮ добою, не UTC-нарізкою", async () => {
    // Запис зроблено о 00:30 за Києвом (21:30Z попереднього дня влітку,
    // EEST = UTC+3). `toISOString().slice(0,10)` підписав би його
    // вчорашньою датою, і модель переказала б людині «вчора» про те, що
    // сталось сьогодні. Той самий заборонений патерн — `kyivClock.ts`.
    recallMock.mockResolvedValue([
      {
        id: 1,
        source: "nutrition",
        sourceRef: "meal-night",
        content: "Пізня вечеря",
        score: 0.9,
        createdAt: new Date("2026-07-15T21:30:00Z"),
        embeddingMeta: {
          provider: "voyage",
          model: "voyage-3.5-lite",
          version: "1",
          dim: 1024,
        },
        metadata: {},
      },
    ]);
    const out = await buildRagContext({
      userId: "u1",
      baseContext: SHORT_CONTEXT,
      messages: [userMsg(LONG_QUERY)],
    });
    expect(out).toContain("2026-07-16");
    expect(out).not.toContain("2026-07-15");
  });

  it("→ зимовий зсув (EET, UTC+2) враховано так само", async () => {
    recallMock.mockResolvedValue([
      {
        id: 1,
        source: "finyk",
        sourceRef: "tx-night",
        content: "Нічна покупка",
        score: 0.9,
        createdAt: new Date("2026-01-09T22:30:00Z"),
        embeddingMeta: {
          provider: "voyage",
          model: "voyage-3.5-lite",
          version: "1",
          dim: 1024,
        },
        metadata: {},
      },
    ]);
    const out = await buildRagContext({
      userId: "u1",
      baseContext: SHORT_CONTEXT,
      messages: [userMsg(LONG_QUERY)],
    });
    expect(out).toContain("2026-01-10");
    expect(out).not.toContain("2026-01-09");
  });

  it("→ truncate-ить content > 200 символів", async () => {
    const longContent = "x".repeat(300);
    recallMock.mockResolvedValue([
      {
        id: 1,
        source: "chat",
        sourceRef: null,
        content: longContent,
        score: 0.5,
        createdAt: new Date("2026-04-30T00:00:00Z"),
        embeddingMeta: {
          provider: "voyage",
          model: "voyage-3.5-lite",
          version: "1",
          dim: 1024,
        },
        metadata: {},
      },
    ]);
    const out = await buildRagContext({
      userId: "u1",
      baseContext: "",
      messages: [userMsg(LONG_QUERY)],
    });
    expect(out).toContain("\u2026");
    expect(out).toContain("x".repeat(200));
    expect(out).not.toContain("x".repeat(201));
  });

  it("→ baseContext порожній + happy memories → ragBlock без leading \\n", async () => {
    recallMock.mockResolvedValue([
      {
        id: 1,
        source: "chat",
        sourceRef: null,
        content: "memo",
        score: 0.5,
        createdAt: new Date("2026-04-30T00:00:00Z"),
        embeddingMeta: {
          provider: "voyage",
          model: "voyage-3.5-lite",
          version: "1",
          dim: 1024,
        },
        metadata: {},
      },
    ]);
    const out = await buildRagContext({
      userId: "u1",
      baseContext: "",
      messages: [userMsg(LONG_QUERY)],
    });
    expect(out.startsWith("\n")).toBe(false);
    expect(out.startsWith("СХОЖІ ЗАПИСИ")).toBe(true);
  });

  it("→ memories=[] → повертає baseContext без блоку", async () => {
    recallMock.mockResolvedValue([]);
    const out = await buildRagContext({
      userId: "u1",
      baseContext: SHORT_CONTEXT,
      messages: [userMsg(LONG_QUERY)],
    });
    expect(out).toBe(SHORT_CONTEXT);
    expect(loggerMock.info).not.toHaveBeenCalled();
  });

  it("→ бере найновіший user-message з історії", async () => {
    recallMock.mockResolvedValue([]);
    await buildRagContext({
      userId: "u1",
      baseContext: SHORT_CONTEXT,
      messages: [
        userMsg("старий запит про їжу"),
        { role: "assistant", content: "Гаразд." },
        userMsg("новий запит про спорт"),
      ],
    });
    expect(recallMock).toHaveBeenCalledWith({
      userId: "u1",
      query: "новий запит про спорт",
      topK: 4,
      caller: "chat-rag",
    });
  });
});

describe("buildRagContext — failure (graceful no-op)", () => {
  it("→ recall кидає → повертає baseContext + warn-лог", async () => {
    recallMock.mockRejectedValue(new Error("Voyage 5xx"));
    const out = await buildRagContext({
      userId: "u1",
      baseContext: SHORT_CONTEXT,
      messages: [userMsg(LONG_QUERY)],
    });
    expect(out).toBe(SHORT_CONTEXT);
    expect(loggerMock.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        msg: "ai_memory_rag_error",
        userId: "u1",
        err: "Voyage 5xx",
      }),
    );
  });

  it("→ recall зависає > RAG_TIMEOUT_MS → повертає baseContext + timeout-warn", async () => {
    // recall ніколи не resolve-иться
    let pendingResolve: () => void = () => {};
    recallMock.mockImplementation(
      () =>
        new Promise<unknown[]>((resolve) => {
          pendingResolve = () => resolve([]);
        }),
    );
    vi.useFakeTimers();
    const promise = buildRagContext({
      userId: "u1",
      baseContext: SHORT_CONTEXT,
      messages: [userMsg(LONG_QUERY)],
    });
    // штовхаємо час > 1500мс → timeout-гілка переможе race-у
    await vi.advanceTimersByTimeAsync(1600);
    const out = await promise;
    expect(out).toBe(SHORT_CONTEXT);
    expect(loggerMock.warn).toHaveBeenCalledWith(
      expect.objectContaining({ msg: "ai_memory_rag_timeout" }),
    );
    pendingResolve(); // cleanup
  });
});

describe("buildRagContext — стеля плану (sec-32)", () => {
  it("Free: стеля 3 урізає top-K з 4 до 3", async () => {
    recallMock.mockResolvedValue([]);
    const resolveMaxItems = vi.fn().mockResolvedValue(3);
    await buildRagContext({
      userId: "u1",
      baseContext: SHORT_CONTEXT,
      messages: [userMsg(LONG_QUERY)],
      resolveMaxItems,
    });
    expect(resolveMaxItems).toHaveBeenCalledWith("u1");
    expect(recallMock).toHaveBeenCalledWith(
      expect.objectContaining({ topK: 3, caller: "chat-rag" }),
    );
  });

  it("Premium: стеля null лишає повний top-K з env", async () => {
    recallMock.mockResolvedValue([]);
    await buildRagContext({
      userId: "u1",
      baseContext: SHORT_CONTEXT,
      messages: [userMsg(LONG_QUERY)],
      resolveMaxItems: async () => null,
    });
    expect(recallMock).toHaveBeenCalledWith(
      expect.objectContaining({ topK: 4 }),
    );
  });

  it("стеля більша за env не розширює top-K", async () => {
    recallMock.mockResolvedValue([]);
    await buildRagContext({
      userId: "u1",
      baseContext: SHORT_CONTEXT,
      messages: [userMsg(LONG_QUERY)],
      resolveMaxItems: async () => 10,
    });
    expect(recallMock).toHaveBeenCalledWith(
      expect.objectContaining({ topK: 4 }),
    );
  });

  it("стеля 0 → no-op без recall", async () => {
    const out = await buildRagContext({
      userId: "u1",
      baseContext: SHORT_CONTEXT,
      messages: [userMsg(LONG_QUERY)],
      resolveMaxItems: async () => 0,
    });
    expect(out).toBe(SHORT_CONTEXT);
    expect(recallMock).not.toHaveBeenCalled();
  });

  it("памʼять вимкнена → план не запитується", async () => {
    envMock.AI_MEMORY_ENABLED = false;
    const resolveMaxItems = vi.fn();
    await buildRagContext({
      userId: "u1",
      baseContext: SHORT_CONTEXT,
      messages: [userMsg(LONG_QUERY)],
      resolveMaxItems,
    });
    expect(resolveMaxItems).not.toHaveBeenCalled();
  });

  it("помилка запиту плану → no-op без recall", async () => {
    const out = await buildRagContext({
      userId: "u1",
      baseContext: SHORT_CONTEXT,
      messages: [userMsg(LONG_QUERY)],
      resolveMaxItems: async () => {
        throw new Error("db down");
      },
    });
    expect(out).toBe(SHORT_CONTEXT);
    expect(recallMock).not.toHaveBeenCalled();
    expect(loggerMock.warn).toHaveBeenCalledWith(
      expect.objectContaining({ msg: "ai_memory_rag_error" }),
    );
  });
});
