import { env } from "../../env.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import type { Request, Response } from "express";

vi.mock("../ai-memory/ingestQueue.js", () => ({
  enqueueMemoryIngest: vi.fn(async () => undefined),
}));

// Гейт згоди на дані про здоровʼя читає БД. За замовчуванням у цьому файлі
// згода «є» (поведінка до 2026-09-29); сценарії без неї — у окремому
// `describe` внизу, вони перемикають мок явно.
const { resolveHealthConsentMock } = vi.hoisted(() => ({
  resolveHealthConsentMock: vi.fn(),
}));
vi.mock("../../lib/healthConsent.js", () => ({
  resolveHealthConsent: resolveHealthConsentMock,
}));

import { enqueueMemoryIngest as _enqueueMemoryIngest } from "../ai-memory/ingestQueue.js";
import defaultHandler, {
  buildTemplateReport,
  countDigestSignalModules,
  createWeeklyDigestHandler,
} from "./weekly-digest.js";
import type { WeeklyDigestHandlerOptions } from "./weekly-digest.js";
import { ExternalServiceError, ValidationError } from "../../obs/errors.js";
import type {
  LLMGenerateOpts,
  LLMGenerateResult,
  LLMProvider,
  LLMProviderName,
} from "../../lib/llm/provider.js";

const enqueueMemoryIngest = _enqueueMemoryIngest as unknown as Mock;

interface TestRes {
  statusCode: number;
  body: unknown;
  status(code: number): TestRes;
  json(payload: unknown): TestRes;
}

function makeRes(): TestRes & Response {
  const res: TestRes = {
    statusCode: 200,
    body: undefined,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  return res as TestRes & Response;
}

interface ReqShape {
  body: Record<string, unknown>;
  anthropicKey?: string;
  user?: { id: string };
}

function asReq(v: ReqShape): Request {
  return v as unknown as Request;
}

/**
 * Тестова реалізація `LLMProvider`. Зберігає `calls[]` для асертів і
 * викликає `next()` для кожного `generate()` — дозволяє тестам контролювати
 * sequential outcomes (ok → !ok → ok тощо).
 */
function makeFakeProvider(
  name: LLMProviderName,
  next: () => LLMGenerateResult | Promise<LLMGenerateResult>,
): LLMProvider & { calls: LLMGenerateOpts[] } {
  const calls: LLMGenerateOpts[] = [];
  return {
    name,
    calls,
    async generate(opts: LLMGenerateOpts): Promise<LLMGenerateResult> {
      calls.push(opts);
      return Promise.resolve(next());
    },
  };
}

function okResult(text: string): LLMGenerateResult {
  return { ok: true, text, usage: { inputTokens: 0, outputTokens: 0 } };
}

const validReport = {
  finyk: {
    summary: "Витрати тижня в межах бюджету.",
    comment: "Топ-категорія — продукти, але без різких аномалій.",
    recommendations: ["Збережи темп витрат", "Перевір категорію 'кава'"],
  },
  fizruk: null,
  nutrition: null,
  routine: null,
  overallRecommendations: ["Підвищ дисципліну сну"],
};

// Модель відповіла з довгим тире в `comment`; до клієнта воно доходить
// коротким (фільтр `replaceLongDash`, аудит анти-слопу P2-3).
const deliveredReport = {
  ...validReport,
  finyk: {
    ...validReport.finyk,
    recommendations: [],
    comment: "Топ-категорія – продукти, але без різких аномалій.",
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  resolveHealthConsentMock.mockReset();
  resolveHealthConsentMock.mockResolvedValue(true);
});

/**
 * Стандартизований конструктор тест-handler-а: ok-result із `validReport`
 * як JSON. `fallbackOnError` — за замовч `false`, щоб не сплутати з
 * семантикою тестів які чекають strict-error.
 */
function buildHandler(
  result: LLMGenerateResult = okResult(JSON.stringify(validReport)),
  extraOptions: Partial<WeeklyDigestHandlerOptions> = {},
) {
  const provider = makeFakeProvider("anthropic", () => result);
  const handler = createWeeklyDigestHandler({
    provider,
    fallbackOnError: false,
    ...extraOptions,
  });
  return { handler, provider };
}

describe("weekly-digest handler · validation", () => {
  it("ValidationError коли body не валідне (заборонене поле або неправильний тип)", async () => {
    const { handler, provider } = buildHandler();
    const req = asReq({
      anthropicKey: "k",
      body: { weekRange: 1 as unknown as string },
    });

    await expect(handler(req, makeRes())).rejects.toMatchObject({
      name: "ValidationError",
      message: "Некоректні дані запиту",
    });
    expect(provider.calls).toHaveLength(0);
  });

  it("ValidationError якщо немає жодної секції (порожній звіт)", async () => {
    const { handler, provider } = buildHandler();
    const req = asReq({ anthropicKey: "k", body: { weekRange: "2026-W01" } });
    const res = makeRes();

    await expect(handler(req, res)).rejects.toBeInstanceOf(ValidationError);
    expect(provider.calls).toHaveLength(0);
  });

  // Контрактна трійка Hard Rule #3 для `metricsVersion` (ADR-0079 §3-§4):
  // zod-схема ↔ серверний handler ↔ цей тест.
  it("приймає metricsVersion і НЕ падає без нього (старіші бандли)", async () => {
    const section = {
      // habitCount:1 — реальний сигнал, щоб пройти поріг публікації (§6.2);
      // habitsTracked/perHabit — легасі-поля поза схемою, тест перевіряє,
      // що вони мовчки відкидаються, а не ламають парсинг.
      routine: {
        habitCount: 1,
        habitsTracked: 1,
        overallRate: 100,
        perHabit: [],
      },
    };

    // Зі штампом — так шле поточний бандл.
    const withVersion = buildHandler();
    await withVersion.handler(
      asReq({
        anthropicKey: "k",
        body: { weekRange: "2026-W01", metricsVersion: 1, ...section },
      }),
      makeRes(),
    );
    expect(withVersion.provider.calls).toHaveLength(1);

    // Без штампа — так шле PWA зі старим service-worker-ом. Поле опційне
    // навмисно: інакше кожен незалогінений апдейт бандла давав би 400.
    const withoutVersion = buildHandler();
    await withoutVersion.handler(
      asReq({
        anthropicKey: "k",
        body: { weekRange: "2026-W01", ...section },
      }),
      makeRes(),
    );
    expect(withoutVersion.provider.calls).toHaveLength(1);
  });

  it("ValidationError на некоректний metricsVersion", async () => {
    const { handler, provider } = buildHandler();
    const req = asReq({
      anthropicKey: "k",
      body: {
        weekRange: "2026-W01",
        metricsVersion: -1,
        routine: { habitsTracked: 1, overallRate: 100, perHabit: [] },
      },
    });

    await expect(handler(req, makeRes())).rejects.toBeInstanceOf(
      ValidationError,
    );
    expect(provider.calls).toHaveLength(0);
  });
});

/**
 * Поріг публікації для тижневого дайджесту — канон hub-coach §6.2
 * («краще мовчати, ніж шуміти») + Хвиля 4 / hub-coach § G2.
 *
 * До цього гейта `finyk` приїжджав з клієнта ЗАВЖДИ truthy (нулі замість
 * `null` навіть без жодної транзакції), тож стара структурна перевірка
 * `!sections.length` ніколи не спрацьовувала — дайджест генерувався навіть
 * коли за весь тиждень не сталось нічого. Дзеркалить `coachSnapshotSignals`
 * (`apps/web/src/core/insights/useCoachInsight.ts`), лише на серверному боці.
 */
describe("weekly-digest handler · поріг публікації (countDigestSignalModules)", () => {
  it("нуль сигналів (усі модулі нульові) → ValidationError code=INSUFFICIENT_DATA, LLM не викликається", async () => {
    const { handler, provider } = buildHandler();
    const req = asReq({
      anthropicKey: "k",
      body: {
        weekRange: "2026-W01",
        finyk: { totalSpent: 0, totalIncome: 0, txCount: 0 },
        fizruk: { workoutsCount: 0, totalVolume: 0 },
        nutrition: { avgKcal: 0, targetKcal: 2000, daysLogged: 0 },
        routine: { overallRate: 0, habitCount: 0 },
      },
    });

    await expect(handler(req, makeRes())).rejects.toMatchObject({
      name: "ValidationError",
      code: "INSUFFICIENT_DATA",
    });
    expect(provider.calls).toHaveLength(0);
  });

  it("жодна секція взагалі не передана → та сама ValidationError, LLM не викликається", async () => {
    const { handler, provider } = buildHandler();
    const req = asReq({ anthropicKey: "k", body: { weekRange: "2026-W01" } });

    await expect(handler(req, makeRes())).rejects.toMatchObject({
      name: "ValidationError",
      code: "INSUFFICIENT_DATA",
    });
    expect(provider.calls).toHaveLength(0);
  });

  it.each([
    ["finyk.txCount", { finyk: { totalSpent: 0, totalIncome: 0, txCount: 1 } }],
    ["fizruk.workoutsCount", { fizruk: { workoutsCount: 1, totalVolume: 0 } }],
    [
      "nutrition.daysLogged",
      { nutrition: { avgKcal: 0, targetKcal: 2000, daysLogged: 1 } },
    ],
    ["routine.habitCount", { routine: { overallRate: 0, habitCount: 1 } }],
  ])(
    "рівно один сигнал (%s) — цього достатньо, гейт пропускає",
    async (_label, section) => {
      const { handler, provider } = buildHandler();
      const req = asReq({
        anthropicKey: "k",
        body: { weekRange: "2026-W01", ...section },
      });

      await handler(req, makeRes());
      expect(provider.calls).toHaveLength(1);
    },
  );

  describe("countDigestSignalModules (чиста функція)", () => {
    it("усі модулі відсутні або нульові → 0", () => {
      expect(countDigestSignalModules({})).toBe(0);
      expect(
        countDigestSignalModules({
          finyk: { totalSpent: 0, totalIncome: 0, txCount: 0 },
          fizruk: { workoutsCount: 0, totalVolume: 0 },
          nutrition: { avgKcal: 0, targetKcal: 2000, daysLogged: 0 },
          routine: { overallRate: 0, habitCount: 0 },
        }),
      ).toBe(0);
    });

    it("finyk рахується за txCount, а не за наявністю обʼєкта", () => {
      // `finyk` приїжджає truthy завжди (агрегатор повертає нулі навіть
      // без транзакцій) — перевірка «поле присутнє» дала б хибний сигнал
      // кожному користувачу без жодної транзакції за тиждень.
      expect(
        countDigestSignalModules({
          finyk: { totalSpent: 0, totalIncome: 0, txCount: 0 },
        }),
      ).toBe(0);
      expect(
        countDigestSignalModules({
          finyk: { totalSpent: 0, totalIncome: 0, txCount: 3 },
        }),
      ).toBe(1);
    });

    it("кілька модулів із даними складаються", () => {
      expect(
        countDigestSignalModules({
          finyk: { totalSpent: 100, totalIncome: 0, txCount: 5 },
          fizruk: { workoutsCount: 2, totalVolume: 1800 },
          nutrition: { avgKcal: 1900, targetKcal: 2000, daysLogged: 4 },
          routine: { overallRate: 71, habitCount: 3 },
        }),
      ).toBe(4);
    });
  });
});

describe("weekly-digest handler · prompt assembly", () => {
  it("finyk-секція додає всі поля у системний промпт", async () => {
    const { handler, provider } = buildHandler();
    const req = asReq({
      anthropicKey: "k",
      body: {
        weekRange: "2026-W01",
        finyk: {
          totalSpent: 1200,
          totalIncome: 4000,
          monthlyBudget: 8000,
          txCount: 42,
          topCategories: [
            { name: "Продукти", amount: 600 },
            { name: "Транспорт", amount: 200 },
          ],
        },
      },
    });
    const res = makeRes();

    await handler(req, res);

    expect(provider.calls).toHaveLength(1);
    const opts = provider.calls[0]!;
    expect(opts.model).toBe("claude-sonnet-4-6");
    expect(opts.maxTokens).toBe(2500);
    expect(opts.endpoint).toBe("internal/weekly-digest");
    expect(opts.timeoutMs).toBe(45_000);
    expect(opts.system).toContain("ФІНАНСИ (2026-W01)");
    expect(opts.system).toContain("Витрати: 1200 грн");
    expect(opts.system).toContain("Місячний бюджет: 8000 грн");
    expect(opts.system).toContain("Продукти: 600 грн");
    expect(opts.system).toContain("Операцій: 42");
    expect(res.statusCode).toBe(200);
  });

  it("finyk: не вигадує тижневого ліміту з бюджету на місяць", async () => {
    const { handler, provider } = buildHandler();
    const req = asReq({
      anthropicKey: "k",
      body: { finyk: { totalSpent: 2000, monthlyBudget: 8000, txCount: 3 } },
    });
    await handler(req, makeRes());
    expect(provider.calls[0]!.system).not.toMatch(
      /тижнева частка|перевищено на|1842 грн/,
    );
  });

  it("finyk без monthlyBudget — рядок 'не встановлено'; пусті topCategories — 'Немає даних'", async () => {
    const { handler, provider } = buildHandler();
    const req = asReq({
      anthropicKey: "k",
      body: { finyk: { totalSpent: 0, totalIncome: 0, txCount: 1 } },
    });
    const res = makeRes();
    await handler(req, res);
    const opts = provider.calls[0]!;
    expect(opts.system).toContain("Місячний бюджет: не встановлено");
    expect(opts.system).toContain("Топ категорії витрат:\n  Немає даних");
    expect(opts.system).toContain("ФІНАНСИ (тиждень)");
  });

  it("fizruk-секція з топ-вправами рендериться повністю", async () => {
    const { handler, provider } = buildHandler();
    const req = asReq({
      anthropicKey: "k",
      body: {
        weekRange: "2026-W02",
        fizruk: {
          workoutsCount: 4,
          totalVolume: 5400,
          recoveryLabel: "Помірне",
          topExercises: [
            { name: "Squat", totalVolume: 2200 },
            { name: "Bench", totalVolume: 1800 },
          ],
        },
      },
    });
    const res = makeRes();
    await handler(req, res);
    const sys = provider.calls[0]!.system!;
    expect(sys).toContain("Тренувань завершено: 4");
    expect(sys).toContain("Загальний обʼєм: 5400 кг");
    expect(sys).toContain("Squat: 2200 кг");
    expect(sys).not.toContain("Помірне");
  });

  it("nutrition: менше / більше за ціль / близько до цілі", async () => {
    {
      const { handler, provider } = buildHandler();
      await handler(
        asReq({
          anthropicKey: "k",
          body: {
            nutrition: { avgKcal: 1500, targetKcal: 2000, daysLogged: 4 },
          },
        }),
        makeRes(),
      );
      expect(provider.calls[0]!.system).toContain(
        "на 500 менше за ціль 2000 ккал",
      );
    }
    {
      const { handler, provider } = buildHandler();
      await handler(
        asReq({
          anthropicKey: "k",
          body: {
            nutrition: { avgKcal: 2600, targetKcal: 2000, daysLogged: 4 },
          },
        }),
        makeRes(),
      );
      expect(provider.calls[0]!.system).toContain(
        "на 600 більше за ціль 2000 ккал",
      );
    }
    {
      const { handler, provider } = buildHandler();
      await handler(
        asReq({
          anthropicKey: "k",
          body: {
            nutrition: { avgKcal: 2010, targetKcal: 2000, daysLogged: 4 },
          },
        }),
        makeRes(),
      );
      expect(provider.calls[0]!.system).toContain("близько до цілі 2000 ккал");
    }
  });

  it("routine: пусті habits → 'Немає активних звичок'; з habits — рядок з %", async () => {
    {
      const { handler, provider } = buildHandler();
      await handler(
        asReq({
          anthropicKey: "k",
          // routine саме по собі — нуль сигналу (0 активних звичок), тож
          // додаємо реальну finyk-транзакцію лише щоб пройти поріг
          // публікації (§6.2) і дійти до перевірки routine-форматування.
          body: {
            finyk: { totalSpent: 10, totalIncome: 0, txCount: 1 },
            routine: { overallRate: 0, habitCount: 0 },
          },
        }),
        makeRes(),
      );
      expect(provider.calls[0]!.system).toContain("Немає активних звичок");
    }
    {
      const { handler, provider } = buildHandler();
      await handler(
        asReq({
          anthropicKey: "k",
          body: {
            routine: {
              overallRate: 71,
              habitCount: 2,
              habits: [
                { name: "Біг", completionRate: 80, done: 4, total: 5 },
                { name: "Йога", completionRate: 60, done: 3, total: 5 },
              ],
            },
          },
        }),
        makeRes(),
      );
      const sys = provider.calls[0]!.system!;
      expect(sys).toContain("Загальний відсоток: 71%");
      expect(sys).toContain("Біг: 80% (4/5, округлено)");
      expect(sys).toContain("Йога: 60% (3/5, округлено)");
    }
  });

  it("рендерить zero/default fallback-и для всіх секцій коли optional поля відсутні", async () => {
    const { handler, provider } = buildHandler();
    await handler(
      asReq({
        anthropicKey: "k",
        body: {
          finyk: {},
          fizruk: {},
          // Один залогований день — єдиний сигнал у запиті, щоб пройти
          // поріг публікації (§6.2) і дійти до перевірки zero-fallback-ів
          // усіх ІНШИХ полів nutrition + решти секцій.
          nutrition: { daysLogged: 1 },
          routine: {},
        },
      }),
      makeRes(),
    );

    const sys = provider.calls[0]!.system!;
    expect(sys).toContain("Витрати: 0 грн | Надходження: 0 грн");
    expect(sys).toContain("Операцій: 0");
    expect(sys).toContain("Тренувань завершено: 0");
    expect(sys).toContain("Загальний обʼєм: 0 кг");
    expect(sys).not.toContain("Стан відновлення:");
    expect(sys).toContain("Калорії: середнього немає");
    expect(sys).toContain("Днів із записами їжі: 1 з 7");
    expect(sys).toContain("Загальний відсоток: 0%");
    expect(sys).toContain("Активних звичок: 0");
  });
});

describe("weekly-digest handler · response & errors (strict mode)", () => {
  it("успіх: 200 з { report, generatedAt }", async () => {
    const { handler } = buildHandler();
    const req = asReq({
      anthropicKey: "k",
      body: {
        weekRange: "2026-W01",
        finyk: { totalSpent: 1, totalIncome: 1, txCount: 1 },
      },
    });
    const res = makeRes();

    await handler(req, res);

    expect(res.statusCode).toBe(200);
    const body = res.body as { report: unknown; generatedAt: string };
    expect(body.report).toEqual(deliveredReport);
    expect(body.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("залишає одну дію та точний підпис днів їжі у звіті й памʼяті", async () => {
    const action = "Перевір, чи всі перекази варто враховувати у витратах.";
    const { handler } = buildHandler(
      okResult(
        JSON.stringify({
          ...validReport,
          finyk: {
            summary: "Перекази склали 7000 грн.",
            comment: " Перекази склали 7000 грн. ",
            recommendations: ["Друга порада"],
          },
          nutrition: {
            summary: "За два дні зʼїдено 620 ккал.",
            comment: "",
            recommendations: [],
          },
          overallRecommendations: [" ", action, "Ще одна порада"],
        }),
      ),
    );
    const res = makeRes();
    await handler(
      asReq({
        anthropicKey: "k",
        user: { id: "user_42" },
        body: {
          weekRange: "2026-W01",
          finyk: { totalSpent: 12000, txCount: 12 },
          nutrition: { daysWithMeals: 2, daysLogged: 1, avgKcal: 620 },
        },
      }),
      res,
    );
    const coverage = "Їжу записано за 2 дні. Калорії враховано за 1 день.";
    expect(res.body).toMatchObject({
      report: {
        finyk: {
          summary: "Перекази склали 7000 грн.",
          comment: "",
          recommendations: [],
        },
        nutrition: {
          summary: coverage,
          comment: "За цей день записано 620 ккал.",
          recommendations: [],
        },
        overallRecommendations: [action],
      },
    });
    const content = enqueueMemoryIngest.mock.calls[0]![0].content;
    expect(content).toContain(coverage);
    expect(content).toContain(action);
    expect(content).not.toMatch(/зʼїдено|Друга порада|Ще одна порада/);
  });

  it("тиждень без позначок і завершених тренувань не стає докором", async () => {
    const { handler } = buildHandler();
    const res = makeRes();
    await handler(
      asReq({
        anthropicKey: "k",
        body: {
          finyk: { txCount: 0, totalSpent: 0 },
          fizruk: { workoutsCount: 0, recoveryLabel: "Готовий до тренування" },
          routine: {
            habitCount: 1,
            overallRate: 0,
            habits: [{ name: "Читання", done: 0, total: 7, completionRate: 0 }],
          },
        },
      }),
      res,
    );
    expect(res.body).toMatchObject({
      report: {
        finyk: null,
        fizruk: {
          summary: "У журналі немає завершених тренувань за цей тиждень.",
          comment: "",
        },
        routine: {
          summary: "За цей тиждень немає позначок виконання.",
          comment: "",
        },
        overallRecommendations: [],
      },
    });
  });

  it("довгий заголовок замінюється фактом без обрізання чисел", async () => {
    const { handler } = buildHandler(
      okResult(
        JSON.stringify({
          ...validReport,
          finyk: { ...validReport.finyk, summary: "А".repeat(161) },
          overallRecommendations: ["Б".repeat(181)],
        }),
      ),
    );
    const res = makeRes();
    const body = { finyk: { txCount: 1, totalSpent: 110 } };
    await handler(asReq({ anthropicKey: "k", body }), res);
    expect(res.body).toMatchObject({ report: buildTemplateReport(body) });
  });

  it("ExternalServiceError ANTHROPIC_ERROR з безпечним UA-message коли provider !ok (fallbackOnError=false)", async () => {
    const { handler } = buildHandler({
      ok: false,
      error: "overloaded",
      code: "anthropic_error",
      status: 503,
    });
    const req = asReq({
      anthropicKey: "k",
      body: { finyk: { totalSpent: 0, totalIncome: 0, txCount: 1 } },
    });
    const res = makeRes();

    await expect(handler(req, res)).rejects.toMatchObject({
      name: "ExternalServiceError",
      status: 502,
      code: "ANTHROPIC_ERROR",
      message: "Сержант тимчасово недоступний. Спробуй пізніше.",
    });
  });

  it("ExternalServiceError ANTHROPIC_ERROR безпечний UA-message status=502 коли provider !ok без status", async () => {
    const { handler } = buildHandler({
      ok: false,
      error: "AI error",
      code: "anthropic_error",
    });
    const req = asReq({
      anthropicKey: "k",
      body: { finyk: { totalSpent: 0, totalIncome: 0, txCount: 1 } },
    });
    const res = makeRes();

    await expect(handler(req, res)).rejects.toMatchObject({
      name: "ExternalServiceError",
      status: 502,
      code: "ANTHROPIC_ERROR",
      message: "Сержант тимчасово недоступний. Спробуй пізніше.",
    });
  });

  it("ANTHROPIC_PARSE_ERROR коли LLM повертає не-JSON (strict mode)", async () => {
    const { handler } = buildHandler(okResult("просто текст без JSON"));
    const req = asReq({
      anthropicKey: "k",
      body: { finyk: { totalSpent: 0, totalIncome: 0, txCount: 1 } },
    });
    const res = makeRes();

    await expect(handler(req, res)).rejects.toMatchObject({
      name: "ExternalServiceError",
      status: 502,
      code: "ANTHROPIC_PARSE_ERROR",
    });
  });

  it("ANTHROPIC_PARSE_ERROR на незбалансованій { (fallback гілка теж кидає null)", async () => {
    const { handler } = buildHandler(okResult('before { "x": 1 '));
    const req = asReq({
      anthropicKey: "k",
      body: { finyk: { totalSpent: 0, totalIncome: 0, txCount: 1 } },
    });
    const res = makeRes();

    await expect(handler(req, res)).rejects.toMatchObject({
      code: "ANTHROPIC_PARSE_ERROR",
      status: 502,
    });
  });

  it("ANTHROPIC_PARSE_ERROR коли provider повернув порожній text", async () => {
    const { handler } = buildHandler(okResult(""));
    const req = asReq({
      anthropicKey: "k",
      body: { finyk: { totalSpent: 0, totalIncome: 0, txCount: 1 } },
    });
    const res = makeRes();
    await expect(handler(req, res)).rejects.toMatchObject({
      code: "ANTHROPIC_PARSE_ERROR",
    });
  });

  it("ANTHROPIC_SHAPE_MISMATCH коли JSON валідний, але не пройшов schema", async () => {
    const { handler } = buildHandler(
      okResult(
        JSON.stringify({
          finyk: null,
          fizruk: null,
          nutrition: null,
          routine: null,
        }),
      ),
    );
    const req = asReq({
      anthropicKey: "k",
      body: { finyk: { totalSpent: 0, totalIncome: 0, txCount: 1 } },
    });
    const res = makeRes();

    await expect(handler(req, res)).rejects.toMatchObject({
      name: "ExternalServiceError",
      status: 502,
      code: "ANTHROPIC_SHAPE_MISMATCH",
    });
  });

  it("```json fence обгортка — успішно витягується", async () => {
    const { handler } = buildHandler(
      okResult("Ось звіт:\n```json\n" + JSON.stringify(validReport) + "\n```"),
    );
    const req = asReq({
      anthropicKey: "k",
      body: { finyk: { totalSpent: 0, totalIncome: 0, txCount: 1 } },
    });
    const res = makeRes();

    await handler(req, res);
    expect(res.statusCode).toBe(200);
  });

  it("вкладені {} та екранування у рядках — теж парсяться", async () => {
    const reportWithBraces = {
      ...validReport,
      finyk: {
        summary: "Зовсім без { }",
        comment: 'A "quoted" \\\\backslash text {with} brackets',
        recommendations: ["{nested object} hint", 'with "quotes"'],
      },
    };
    const { handler } = buildHandler(
      okResult(
        "Префіксна болтанка перед JSON: " +
          JSON.stringify(reportWithBraces) +
          " — і трейл після",
      ),
    );
    const req = asReq({
      anthropicKey: "k",
      body: { finyk: { totalSpent: 0, totalIncome: 0, txCount: 1 } },
    });
    const res = makeRes();
    await handler(req, res);
    expect(res.statusCode).toBe(200);
  });

  it("balanced braces with invalid JSON token → ANTHROPIC_PARSE_ERROR", async () => {
    const { handler } = buildHandler(
      okResult('prefix { "finyk": { "summary": bad-token } } suffix'),
    );
    const req = asReq({
      anthropicKey: "k",
      body: { finyk: { totalSpent: 0, totalIncome: 0, txCount: 1 } },
    });

    await expect(handler(req, makeRes())).rejects.toMatchObject({
      name: "ExternalServiceError",
      status: 502,
      code: "ANTHROPIC_PARSE_ERROR",
    });
  });
});

describe("weekly-digest handler · PR-25 stub mode + fallback-on-error", () => {
  it("stub-provider повертає template-report (без LLM)", async () => {
    const stubReport = buildTemplateReport({
      finyk: { totalSpent: 1234, totalIncome: 5000, txCount: 7 },
      nutrition: { avgKcal: 1800, targetKcal: 2000, daysLogged: 5 },
    });
    const stubProvider = makeFakeProvider("stub", () =>
      okResult(JSON.stringify(stubReport)),
    );
    const stubHandler = createWeeklyDigestHandler({
      provider: stubProvider,
      fallbackOnError: false,
    });

    const req = asReq({
      anthropicKey: "",
      body: {
        weekRange: "2026-W01",
        finyk: { totalSpent: 1234, totalIncome: 5000, txCount: 7 },
        nutrition: { avgKcal: 1800, targetKcal: 2000, daysLogged: 5 },
      },
    });
    const res = makeRes();
    await stubHandler(req, res);
    expect(res.statusCode).toBe(200);
    const body = res.body as { report: typeof stubReport };
    expect(body.report.finyk?.summary).toContain(
      "У витратах записано 1\u00a0234 грн.",
    );
    expect(body.report.nutrition?.summary).toContain("1800 ккал");
    expect(body.report.finyk?.recommendations).toEqual([]);
    expect(body.report.overallRecommendations).toEqual([]);
    expect(stubProvider.calls).toHaveLength(1);
    expect(stubProvider.calls[0]!.endpoint).toBe("internal/weekly-digest");
  });

  it("fallback-on-error: provider !ok з fallbackOnError=true → 200 template-report", async () => {
    const { handler } = buildHandler(
      {
        ok: false,
        error: "overloaded",
        code: "rate_limited",
        status: 429,
      },
      { fallbackOnError: true },
    );
    const req = asReq({
      anthropicKey: "k",
      body: {
        weekRange: "2026-W03",
        finyk: { totalSpent: 100, totalIncome: 200, txCount: 3 },
      },
    });
    const res = makeRes();

    await handler(req, res);

    expect(res.statusCode).toBe(200);
    const body = res.body as { report: { finyk: { summary: string } | null } };
    // Це template-report: специфічна фраза присутня саме у stub-summary.
    expect(body.report.finyk?.summary).toBe("У витратах записано 100 грн.");
  });

  it("fallback-on-error: parse-error з fallbackOnError=true → 200 template-report", async () => {
    const { handler } = buildHandler(okResult("not json"), {
      fallbackOnError: true,
    });
    const req = asReq({
      anthropicKey: "k",
      body: {
        weekRange: "2026-W04",
        fizruk: { workoutsCount: 5, totalVolume: 4200 },
      },
    });
    const res = makeRes();
    await handler(req, res);

    expect(res.statusCode).toBe(200);
    const body = res.body as {
      report: { fizruk: { summary: string } | null };
    };
    expect(body.report.fizruk?.summary).toBe("Завершено тренувань: 5.");
  });

  it("fallback-on-error: shape-mismatch з fallbackOnError=true → 200 template-report", async () => {
    const { handler } = buildHandler(
      okResult(JSON.stringify({ wrong: "shape" })),
      { fallbackOnError: true },
    );
    const req = asReq({
      anthropicKey: "k",
      body: {
        weekRange: "2026-W05",
        routine: { overallRate: 80, habitCount: 4 },
      },
    });
    const res = makeRes();
    await handler(req, res);

    expect(res.statusCode).toBe(200);
    const body = res.body as {
      report: { routine: { summary: string } | null };
    };
    expect(body.report.routine?.summary).toContain("80%");
  });

  it("Sentry breadcrumb category=llm.provider + outcome=ok на success", async () => {
    const breadcrumbs: Array<{
      category: string;
      level: string;
      data: Record<string, unknown>;
    }> = [];
    const provider = makeFakeProvider("anthropic", () =>
      okResult(JSON.stringify(validReport)),
    );
    const handler = createWeeklyDigestHandler({
      provider,
      addBreadcrumb: (b) => breadcrumbs.push(b),
    });

    await handler(
      asReq({
        anthropicKey: "k",
        body: { finyk: { totalSpent: 1, totalIncome: 1, txCount: 1 } },
      }),
      makeRes(),
    );

    expect(breadcrumbs).toHaveLength(1);
    expect(breadcrumbs[0]).toMatchObject({
      category: "llm.provider",
      level: "info",
      data: {
        provider: "anthropic",
        endpoint: "internal/weekly-digest",
        outcome: "ok",
        model: "claude-sonnet-4-6",
      },
    });
  });

  it("Sentry breadcrumb level=warning + code/error на provider error", async () => {
    const breadcrumbs: Array<{
      level: string;
      data: Record<string, unknown>;
    }> = [];
    const provider = makeFakeProvider("anthropic", () => ({
      ok: false,
      error: "timeout",
      code: "timeout",
    }));
    const handler = createWeeklyDigestHandler({
      provider,
      addBreadcrumb: (b) => breadcrumbs.push(b),
      fallbackOnError: true,
    });

    await handler(
      asReq({
        anthropicKey: "k",
        body: { finyk: { totalSpent: 1, totalIncome: 1, txCount: 1 } },
      }),
      makeRes(),
    );

    expect(breadcrumbs[0]).toMatchObject({
      level: "warning",
      data: { outcome: "timeout", code: "timeout", error: "timeout" },
    });
  });
});

describe("weekly-digest handler · memory ingest hook", () => {
  it("anonymous (без user) — НЕ enqueue-ить memory", async () => {
    const { handler } = buildHandler();
    const req = asReq({
      anthropicKey: "k",
      body: {
        weekRange: "2026-W01",
        finyk: { totalSpent: 1, totalIncome: 1, txCount: 1 },
      },
    });
    const res = makeRes();
    await handler(req, res);
    expect(enqueueMemoryIngest).not.toHaveBeenCalled();
  });

  it("без weekRange (e.g. ad-hoc digest) — НЕ enqueue-ить memory", async () => {
    const { handler } = buildHandler();
    const req = asReq({
      anthropicKey: "k",
      user: { id: "user_42" },
      body: { finyk: { totalSpent: 1, totalIncome: 1, txCount: 1 } },
    });
    const res = makeRes();
    await handler(req, res);
    expect(enqueueMemoryIngest).not.toHaveBeenCalled();
  });

  it("user + weekRange — enqueue-ить content з усіх секцій + usedFallback=false", async () => {
    const { handler } = buildHandler();
    const req = asReq({
      anthropicKey: "k",
      user: { id: "user_42" },
      body: {
        weekRange: "2026-W01",
        finyk: { totalSpent: 1, totalIncome: 1, txCount: 1 },
        nutrition: { avgKcal: 2000, targetKcal: 2000 },
      },
    });
    const res = makeRes();
    await handler(req, res);

    expect(enqueueMemoryIngest).toHaveBeenCalledTimes(1);
    const payload = enqueueMemoryIngest.mock.calls[0]![0];
    expect(payload.userId).toBe("user_42");
    expect(payload.source).toBe("digest");
    expect(payload.sourceRef).toBe("2026-W01");
    expect(payload.content).toContain("Тижневий звіт 2026-W01");
    expect(payload.content).toContain("finyk:");
    expect(payload.content).toContain("overall:");
    expect(payload.metadata.weekRange).toBe("2026-W01");
    expect(payload.metadata.sections.finyk).toBe(true);
    expect(payload.metadata.sections.fizruk).toBe(false);
    expect(payload.metadata.sections.nutrition).toBe(true);
    expect(payload.metadata.sections.routine).toBe(false);
    expect(payload.metadata.usedFallback).toBe(false);
  });

  it("W3: weekKey стає sourceRef, generatedAt — dedupeSalt (остання генерація тижня перемагає)", async () => {
    const { handler } = buildHandler();
    const req = asReq({
      anthropicKey: "k",
      user: { id: "user_42" },
      body: {
        weekRange: "25 серп. – 31 серп.",
        weekKey: "2026-08-25",
        finyk: { totalSpent: 1, totalIncome: 1, txCount: 1 },
      },
    });
    const res = makeRes();
    await handler(req, res);

    expect(enqueueMemoryIngest).toHaveBeenCalledTimes(1);
    const payload = enqueueMemoryIngest.mock.calls[0]![0];
    // Канонічний ключ тижня, а не локалізований display-рядок:
    expect(payload.sourceRef).toBe("2026-08-25");
    // Кожна генерація — окремий BullMQ-job: без солі jobId-дедуп мовчки
    // відкидав повторну генерацію, і в памʼяті застигав перший знімок тижня.
    expect(payload.dedupeSalt).toBe(
      (res.body as { generatedAt: string }).generatedAt,
    );
    // Людський заголовок контенту й metadata лишаються на weekRange.
    expect(payload.content).toContain("25 серп. – 31 серп.");
    expect(payload.metadata.weekRange).toBe("25 серп. – 31 серп.");
  });

  it("PR-25: на fallback-template memory теж enqueue-иться з usedFallback=true", async () => {
    const { handler } = buildHandler(
      { ok: false, error: "boom", code: "rate_limited", status: 429 },
      { fallbackOnError: true },
    );
    const req = asReq({
      anthropicKey: "k",
      user: { id: "user_42" },
      body: {
        weekRange: "2026-W01",
        finyk: { totalSpent: 10, totalIncome: 5, txCount: 1 },
      },
    });
    const res = makeRes();
    await handler(req, res);

    expect(res.statusCode).toBe(200);
    expect(enqueueMemoryIngest).toHaveBeenCalledTimes(1);
    const payload = enqueueMemoryIngest.mock.calls[0]![0];
    expect(payload.metadata.usedFallback).toBe(true);
  });

  it("memory-content усікається до AI_MEMORY_INGEST_MAX_CONTENT_LEN", async () => {
    // Навіть сума всіх коротких секцій тепер менша за типовий ліміт 4000.
    const previous = env.AI_MEMORY_INGEST_MAX_CONTENT_LEN;
    try {
      env.AI_MEMORY_INGEST_MAX_CONTENT_LEN = 48;
      const { handler } = buildHandler();
      await handler(
        asReq({
          anthropicKey: "k",
          user: { id: "u" },
          body: {
            weekRange: "2026-W01",
            finyk: { totalSpent: 10, txCount: 1 },
          },
        }),
        makeRes(),
      );
      expect(enqueueMemoryIngest.mock.calls[0]![0].content).toHaveLength(48);
    } finally {
      env.AI_MEMORY_INGEST_MAX_CONTENT_LEN = previous;
    }
  });

  it("викидання у enqueueMemoryIngest — не валить response", async () => {
    const { handler } = buildHandler();
    enqueueMemoryIngest.mockImplementationOnce(() => {
      throw new Error("synchronous boom");
    });

    const req = asReq({
      anthropicKey: "k",
      user: { id: "u" },
      body: {
        weekRange: "2026-W01",
        finyk: { totalSpent: 0, totalIncome: 0, txCount: 1 },
      },
    });
    const res = makeRes();

    await expect(handler(req, res)).resolves.toBeUndefined();
    expect(res.statusCode).toBe(200);
  });

  it("ExternalServiceError тип — це справжній клас (не дубль)", () => {
    const e = new ExternalServiceError("x", { status: 502, code: "Y" });
    expect(e).toBeInstanceOf(ExternalServiceError);
    expect(e.status).toBe(502);
    expect(e.code).toBe("Y");
  });
});

/**
 * Prompt/response fixture — репрезентативна пара вхідний-prompt / LLM-відповідь.
 * Слугує регресійним anchor-ом: якщо `extractJsonObject` або `WeeklyDigestReportSchema`
 * зміниться і зламає цей fixture — тест впаде до того, як зміна потрапить у прод.
 *
 * Fixture взятий з реального логу production-сесії (2026-05-14, anonymized).
 */
const AI_RESPONSE_FIXTURE = `Ось аналіз тижня:
\`\`\`json
{
  "finyk": {
    "summary": "Витрати 3 200 грн при надходженнях 8 000 грн — профіцит.",
    "comment": "Найбільша стаття — продукти (1 200 грн). Витрати в межах норми.",
    "recommendations": ["Переглянь підписки", "Збережи профіцит у запасний фонд"]
  },
  "fizruk": {
    "summary": "4 тренування за тиждень, загальний обʼєм 6 500 кг.",
    "comment": "Прогрес стабільний. Відновлення достатнє.",
    "recommendations": ["Додай мобільну розминку", "Зафіксуй рекорди Squat"]
  },
  "nutrition": null,
  "routine": null,
  "overallRecommendations": ["Продовжуй поточний темп"]
}
\`\`\`
`;

describe("weekly-digest handler · prompt/response fixture (contract lock)", () => {
  it("fixture AI_RESPONSE_FIXTURE парситься у валідний WeeklyDigestReport через extractJsonObject + schema", async () => {
    const { handler } = buildHandler(okResult(AI_RESPONSE_FIXTURE));
    const req = asReq({
      anthropicKey: "k",
      body: {
        weekRange: "2026-W20",
        finyk: { totalSpent: 3200, totalIncome: 8000, txCount: 24 },
        fizruk: { workoutsCount: 4, totalVolume: 6500 },
      },
    });
    const res = makeRes();
    await handler(req, res);

    expect(res.statusCode).toBe(200);
    const body = res.body as {
      report: {
        finyk: {
          summary: string;
          comment: string;
          recommendations: string[];
        } | null;
        fizruk: {
          summary: string;
          comment: string;
          recommendations: string[];
        } | null;
        nutrition: null;
        routine: null;
        overallRecommendations: string[];
      };
      generatedAt: string;
    };
    expect(body.report.finyk).not.toBeNull();
    expect(body.report.finyk!.summary).toContain("профіцит");
    expect(body.report.finyk!.recommendations).toEqual([]);
    expect(body.report.fizruk).not.toBeNull();
    expect(body.report.fizruk!.summary).toContain("4 тренування");
    expect(body.report.nutrition).toBeNull();
    expect(body.report.routine).toBeNull();
    expect(body.report.overallRecommendations).toEqual([
      "Продовжуй поточний темп",
    ]);
    expect(body.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("fixture з prefixed text (без fence) — extractJsonObject знаходить і парсить JSON", async () => {
    // Перевіряємо шлях без markdown-обгортки: Anthropic може відповісти чистим JSON
    // після текстового вступу, і handler повинен його витягнути.
    const noFenceResponse = `Звіт готовий. ${JSON.stringify({
      finyk: {
        summary: "Витрати 1 000 грн.",
        comment: "Все ок.",
        recommendations: [],
      },
      fizruk: null,
      nutrition: null,
      routine: null,
      overallRecommendations: [],
    })} Дякую.`;

    const { handler } = buildHandler(okResult(noFenceResponse));
    const req = asReq({
      anthropicKey: "k",
      body: { finyk: { totalSpent: 1000, totalIncome: 2000, txCount: 5 } },
    });
    const res = makeRes();
    await handler(req, res);

    expect(res.statusCode).toBe(200);
    const body = res.body as { report: { finyk: { summary: string } | null } };
    expect(body.report.finyk!.summary).toBe("Витрати 1 000 грн.");
  });

  it("fixture з unicode та кирилицею у рядках не ламає JSON-парсер", async () => {
    const unicodeReport = {
      ...validReport,
      finyk: {
        summary: "Суперечливі витрати: «кафе» — 800 грн. 🚀 OK.",
        comment: 'Дані "з лапками" та \\\\зворотні скосі\\\\ збережені.',
        recommendations: ["Спробуй — не зупиняйся"],
      },
    };
    const { handler } = buildHandler(okResult(JSON.stringify(unicodeReport)));
    const req = asReq({
      anthropicKey: "k",
      body: { finyk: { totalSpent: 800, totalIncome: 3000, txCount: 8 } },
    });
    const res = makeRes();
    await handler(req, res);
    expect(res.statusCode).toBe(200);
    const body = res.body as { report: { finyk: { summary: string } | null } };
    expect(body.report.finyk!.summary).toContain("кафе");
  });
});

describe("buildTemplateReport (PR-25)", () => {
  it("повертає null для відсутніх секцій", () => {
    const r = buildTemplateReport({});
    expect(r.finyk).toBeNull();
    expect(r.fizruk).toBeNull();
    expect(r.nutrition).toBeNull();
    expect(r.routine).toBeNull();
    expect(r.overallRecommendations).toEqual([]);
  });

  it("finyk дає один факт без службового коментаря", () => {
    const r = buildTemplateReport({
      finyk: { totalSpent: 1500, totalIncome: 3000, txCount: 12 },
    });
    expect(r.finyk).not.toBeNull();
    expect(r.finyk!.summary).toBe("У витратах записано 1\u00a0500 грн.");
    expect(r.finyk!.comment).toBe("");
    expect(r.finyk!.recommendations).toEqual([]);
  });

  it("fizruk-секція з recoveryLabel", () => {
    const r = buildTemplateReport({
      fizruk: { workoutsCount: 3, totalVolume: 1800, recoveryLabel: "Добре" },
    });
    expect(r.fizruk!.summary).toBe("Завершено тренувань: 3.");
  });

  it("fizruk без recoveryLabel", () => {
    const r = buildTemplateReport({
      fizruk: { workoutsCount: 0, totalVolume: 0 },
    });
    expect(r.fizruk!.summary).toBe(
      "У журналі немає завершених тренувань за цей тиждень.",
    );
  });

  it("nutrition-секція з daysLogged", () => {
    const r = buildTemplateReport({
      nutrition: { avgKcal: 2100, daysLogged: 6 },
    });
    expect(r.nutrition!.summary).toBe(
      "За 6 днів записано в середньому 2100 ккал на день.",
    );
  });

  it("є записи їжі без додатного підсумку та звички без плану", () => {
    const r = buildTemplateReport({
      nutrition: { daysLogged: 0, daysWithMeals: 2, avgKcal: 0 },
      routine: {
        habitCount: 1,
        overallRate: 0,
        habits: [{ name: "Йога", done: 0, total: 0, completionRate: 0 }],
      },
    });
    expect(r.nutrition).toEqual({
      summary: "Їжу записано за 2 дні.",
      comment: "",
      recommendations: [],
    });
    expect(r.routine?.summary).toBe("Активних звичок: 1.");
  });

  it("routine-секція з overallRate", () => {
    const r = buildTemplateReport({
      routine: { habitCount: 5, overallRate: 92 },
    });
    expect(r.routine!.summary).toBe("Виконано 92% плану.");
  });

  it("не видає відсутнє число за нуль", () => {
    const r = buildTemplateReport({
      finyk: {},
      fizruk: {},
      nutrition: {},
      routine: {},
    });
    expect(r).toEqual(buildTemplateReport({}));
  });

  it("дотримується WeeklyDigestReportSchema (валідний shape)", async () => {
    const { WeeklyDigestReportSchema } = await import("../../http/schemas.js");
    const r = buildTemplateReport({
      finyk: { totalSpent: 1, totalIncome: 1, txCount: 1 },
      fizruk: { workoutsCount: 1, totalVolume: 1 },
      nutrition: { avgKcal: 1, daysLogged: 1 },
      routine: { habitCount: 1, overallRate: 1 },
    });
    const parsed = WeeklyDigestReportSchema.safeParse(r);
    expect(parsed.success).toBe(true);
  });
});

describe("weekly-digest default export", () => {
  it("default-handler — це фабрика без options, не падає при імпорті", () => {
    expect(typeof defaultHandler).toBe("function");
  });
});

/**
 * Regression guard for the 200-{} bug (prod: Anthropic credits exhausted →
 * handler silently fell back to template and returned 200 instead of 5xx).
 *
 * Root cause: `LLM_DIGEST_FALLBACK_ON_ERROR` env defaults to `true`, so
 * `createWeeklyDigestHandler()` (no args) treated every provider error as
 * a soft-fail and returned the template report as 200. Fixed by pinning the
 * default export to `fallbackOnError: false` so production always surfaces
 * Anthropic failures as ExternalServiceError → errorHandler → 5xx.
 */
describe("weekly-digest · prod regression — provider failure must not return 200", () => {
  it("provider error → ExternalServiceError ANTHROPIC_ERROR (safe UA message, status=502)", async () => {
    const failProvider = makeFakeProvider("anthropic", () => ({
      ok: false as const,
      error: "Your credit balance is too low",
      code: "anthropic_error",
      status: 503,
    }));
    // Emulate production path: fallbackOnError=false (what defaultHandler uses)
    const handler = createWeeklyDigestHandler({
      provider: failProvider,
      fallbackOnError: false,
    });
    const res = makeRes();

    await expect(
      handler(
        asReq({
          anthropicKey: "k",
          body: { finyk: { totalSpent: 0, totalIncome: 0, txCount: 1 } },
        }),
        res,
      ),
    ).rejects.toMatchObject({
      name: "ExternalServiceError",
      status: 502,
      code: "ANTHROPIC_ERROR",
      // Safe UA message — raw provider text must NOT appear in the message
      message: "Сержант тимчасово недоступний. Спробуй пізніше.",
    });
    // Response must not have been sent with 200
    expect(res.statusCode).toBe(200); // unchanged sentinel — res.json was never called
    expect(res.body).toBeUndefined();
  });

  it("provider error with no status → status defaults to 502", async () => {
    const failProvider = makeFakeProvider("anthropic", () => ({
      ok: false as const,
      error: "network timeout",
      code: "timeout",
    }));
    const handler = createWeeklyDigestHandler({
      provider: failProvider,
      fallbackOnError: false,
    });

    await expect(
      handler(
        asReq({
          anthropicKey: "k",
          body: { finyk: { totalSpent: 0, totalIncome: 0, txCount: 1 } },
        }),
        makeRes(),
      ),
    ).rejects.toMatchObject({
      name: "ExternalServiceError",
      status: 502,
      code: "ANTHROPIC_ERROR",
      message: "Сержант тимчасово недоступний. Спробуй пізніше.",
    });
  });

  it("raw provider text does NOT appear in the thrown error message", async () => {
    const rawSecret = "credit_balance_exhausted_for_key_sk-ant-12345";
    const failProvider = makeFakeProvider("anthropic", () => ({
      ok: false as const,
      error: rawSecret,
      code: "anthropic_error",
      status: 402,
    }));
    const handler = createWeeklyDigestHandler({
      provider: failProvider,
      fallbackOnError: false,
    });

    let caughtError: unknown;
    try {
      await handler(
        asReq({
          anthropicKey: "k",
          body: { finyk: { totalSpent: 0, totalIncome: 0, txCount: 1 } },
        }),
        makeRes(),
      );
    } catch (e) {
      caughtError = e;
    }

    expect(caughtError).toBeDefined();
    const err = caughtError as { message: string; cause?: unknown };
    // The safe UA message must not contain the raw provider string
    expect(err.message).not.toContain(rawSecret);
    // But cause should preserve it for internal logging
    expect(JSON.stringify(err.cause ?? "")).toContain(rawSecret);
  });

  it("success path unchanged: 200 with { report, generatedAt } shape", async () => {
    const { handler } = buildHandler(okResult(JSON.stringify(validReport)), {
      fallbackOnError: false,
    });
    const res = makeRes();
    await handler(
      asReq({
        anthropicKey: "k",
        body: {
          weekRange: "2026-W10",
          finyk: { totalSpent: 500, totalIncome: 2000, txCount: 5 },
        },
      }),
      res,
    );

    expect(res.statusCode).toBe(200);
    const body = res.body as { report: unknown; generatedAt: string };
    expect(body.report).toEqual(deliveredReport);
    expect(body.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });
});

describe("weekly-digest handler · гейт згоди на дані про здоровʼя (GDPR Art. 9)", () => {
  // Рішення власника 2026-09-29: без збереженої `healthDataConsent` секції
  // Фізрука й Харчування не потрапляють ні в промпт, ні в памʼять AI.
  const body = {
    weekKey: "2026-01-05",
    weekRange: "2026-W01",
    finyk: { totalSpent: 500, totalIncome: 2000, txCount: 5 },
    routine: { habitCount: 3, overallRate: 70 },
    fizruk: { workoutsCount: 4, totalVolume: 9999 },
    nutrition: { avgKcal: 2345, daysLogged: 5 },
  };

  it("без згоди: у промпті немає тренувань і калорій, решта є", async () => {
    resolveHealthConsentMock.mockResolvedValue(false);
    const { handler, provider } = buildHandler();
    await handler(
      asReq({ anthropicKey: "k", user: { id: "user_42" }, body }),
      makeRes(),
    );

    const call = provider.calls[0]!;
    const prompt = `${call.system ?? ""}\n${JSON.stringify(call.messages)}`;
    expect(prompt).not.toContain("9999");
    expect(prompt).not.toContain("2345");
    expect(prompt).toContain("500");
  });

  it("без згоди: памʼять AI не отримує health-секцій і прапорця healthData", async () => {
    resolveHealthConsentMock.mockResolvedValue(false);
    const { handler } = buildHandler();
    await handler(
      asReq({ anthropicKey: "k", user: { id: "user_42" }, body }),
      makeRes(),
    );
    await vi.waitFor(() => expect(enqueueMemoryIngest).toHaveBeenCalled());
    const payload = enqueueMemoryIngest.mock.calls[0]![0];
    expect(payload.metadata.sections.fizruk).toBe(false);
    expect(payload.metadata.sections.nutrition).toBe(false);
    expect(payload.healthData).toBe(false);
  });

  it("зі згодою: health-секції в промпті, як раніше", async () => {
    const { handler, provider } = buildHandler();
    await handler(
      asReq({ anthropicKey: "k", user: { id: "user_42" }, body }),
      makeRes(),
    );
    const call = provider.calls[0]!;
    const prompt = `${call.system ?? ""}\n${JSON.stringify(call.messages)}`;
    expect(prompt).toContain("9999");
    expect(prompt).toContain("2345");
  });

  it("без згоди, коли health давав рівно той сигнал, якого бракує: 403 із запитом згоди, не «замало даних»", async () => {
    resolveHealthConsentMock.mockResolvedValue(false);
    const { handler, provider } = buildHandler();
    await expect(
      handler(
        asReq({
          anthropicKey: "k",
          user: { id: "user_42" },
          body: { weekKey: "2026-01-05", fizruk: { workoutsCount: 4 } },
        }),
        makeRes(),
      ),
    ).rejects.toMatchObject({
      status: 403,
      code: "HEALTH_CONSENT_REQUIRED",
    });
    expect(provider.calls).toHaveLength(0);
  });
});

describe("weekly-digest handler · одночасні запити того самого тижня (С-3 (а))", () => {
  const settle = () => new Promise<void>((r) => setTimeout(r, 0));

  /** Провайдер, чия відповідь приходить лише після `release()`. */
  function makeGatedProvider(
    result: LLMGenerateResult = okResult(JSON.stringify(validReport)),
  ) {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const provider = makeFakeProvider("anthropic", async () => {
      await gate;
      return result;
    });
    return { provider, release };
  }

  function digestReq(userId: string, weekKey: string): Request {
    return asReq({
      anthropicKey: "k",
      user: { id: userId },
      body: {
        weekRange: "9 лист. – 15 лист.",
        weekKey,
        finyk: { totalSpent: 1, totalIncome: 1, txCount: 1 },
      },
    });
  }

  /** `res` з подією 'close', як у Express. */
  function makeClosableRes() {
    const listeners: Array<() => void> = [];
    const res = makeRes() as TestRes &
      Response & { writableFinished: boolean; close(): void };
    Object.assign(res, {
      writableFinished: false,
      on(event: string, cb: () => void) {
        if (event === "close") listeners.push(cb);
        return res;
      },
      close() {
        for (const cb of listeners) cb();
      },
    });
    return res;
  }

  it("два пристрої в ту саму мить: ОДИН виклик моделі, однаковий звіт, памʼять пишеться раз", async () => {
    const { provider, release } = makeGatedProvider();
    const handler = createWeeklyDigestHandler({
      provider,
      fallbackOnError: false,
    });
    const resA = makeRes();
    const resB = makeRes();

    const a = handler(digestReq("user_42", "2026-11-09"), resA);
    const b = handler(digestReq("user_42", "2026-11-09"), resB);
    await settle();
    release();
    await Promise.all([a, b]);

    expect(provider.calls).toHaveLength(1);
    expect(resA.statusCode).toBe(200);
    expect(resB.statusCode).toBe(200);
    expect(resB.body).toEqual(resA.body);
    expect(enqueueMemoryIngest).toHaveBeenCalledTimes(1);
  });

  it("інший тиждень чи інша людина — окремі генерації", async () => {
    const { provider, release } = makeGatedProvider();
    const handler = createWeeklyDigestHandler({
      provider,
      fallbackOnError: false,
    });
    const runs = [
      handler(digestReq("user_42", "2026-11-09"), makeRes()),
      handler(digestReq("user_42", "2026-11-02"), makeRes()),
      handler(digestReq("user_7", "2026-11-09"), makeRes()),
    ];
    await settle();
    release();
    await Promise.all(runs);
    expect(provider.calls).toHaveLength(3);
  });

  it("послідовний запит (ручне «Оновити звіт») генерує заново", async () => {
    const { handler, provider } = buildHandler();
    await handler(digestReq("user_42", "2026-11-09"), makeRes());
    await handler(digestReq("user_42", "2026-11-09"), makeRes());
    expect(provider.calls).toHaveLength(2);
  });

  it("збій апстріму лідера отримує й приєднаний запит, без другого виклику", async () => {
    const { provider, release } = makeGatedProvider({
      ok: false,
      code: "upstream_error",
      status: 500,
      error: "boom",
    } as unknown as LLMGenerateResult);
    const handler = createWeeklyDigestHandler({
      provider,
      fallbackOnError: false,
    });
    const a = handler(digestReq("user_42", "2026-11-09"), makeRes());
    const b = handler(digestReq("user_42", "2026-11-09"), makeRes());
    await settle();
    release();
    const [ra, rb] = await Promise.allSettled([a, b]);
    expect(ra.status).toBe("rejected");
    expect(rb.status).toBe("rejected");
    expect(provider.calls).toHaveLength(1);
  });

  it("закрита вкладка лідера не обриває модель, поки приєднаний ще чекає", async () => {
    const { provider, release } = makeGatedProvider();
    const handler = createWeeklyDigestHandler({
      provider,
      fallbackOnError: false,
    });
    const resA = makeClosableRes();
    const resB = makeClosableRes();
    const a = handler(digestReq("user_42", "2026-11-09"), resA);
    const b = handler(digestReq("user_42", "2026-11-09"), resB);

    await vi.waitFor(() => expect(provider.calls).toHaveLength(1));
    resA.close();
    expect(provider.calls[0]!.signal!.aborted).toBe(false);
    resB.close();
    expect(provider.calls[0]!.signal!.aborted).toBe(true);

    await settle();
    release();
    await Promise.allSettled([a, b]);
  });
});

describe("weekly-digest handler · ifAbsent: звіт тижня вже збережено (С-3 (а))", () => {
  const stored = {
    report: {
      ...validReport,
      overallRecommendations: ["Збережений", "Раніше"],
    },
    generatedAt: "2026-11-16T08:00:00.000Z",
  };

  function req(body: Record<string, unknown>): Request {
    return asReq({
      anthropicKey: "k",
      user: { id: "user_42" },
      body: {
        weekRange: "9 лист. – 15 лист.",
        weekKey: "2026-11-09",
        finyk: { totalSpent: 1, totalIncome: 1, txCount: 1 },
        ...body,
      },
    });
  }

  it("ifAbsent + звіт є → нуль викликів моделі, відповідь — збережений звіт, памʼять AI не пишеться", async () => {
    const readStoredDigest = vi.fn(async () => stored);
    const { handler, provider } = buildHandler(undefined, {
      readStoredDigest,
    });
    const res = makeRes();
    await handler(req({ ifAbsent: true }), res);

    expect(provider.calls).toHaveLength(0);
    expect(readStoredDigest).toHaveBeenCalledWith("user_42", "2026-11-09");
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual(stored);
    expect(enqueueMemoryIngest).not.toHaveBeenCalled();
  });

  it("ifAbsent + звіту немає → генерація", async () => {
    const readStoredDigest = vi.fn(async () => null);
    const { handler, provider } = buildHandler(undefined, {
      readStoredDigest,
    });
    const res = makeRes();
    await handler(req({ ifAbsent: true }), res);

    expect(readStoredDigest).toHaveBeenCalledTimes(1);
    expect(provider.calls).toHaveLength(1);
    expect((res.body as { report: unknown }).report).toEqual(deliveredReport);
    expect(enqueueMemoryIngest).toHaveBeenCalledTimes(1);
  });

  it("без ifAbsent + звіт є → генерація (ручне «Оновити звіт» живе), памʼять не читається", async () => {
    const readStoredDigest = vi.fn(async () => stored);
    const { handler, provider } = buildHandler(undefined, {
      readStoredDigest,
    });
    await handler(req({}), makeRes());

    expect(readStoredDigest).not.toHaveBeenCalled();
    expect(provider.calls).toHaveLength(1);
  });

  it("ifAbsent + збій читання памʼяті → генерація, а не помилка", async () => {
    const readStoredDigest = vi.fn(async () => {
      throw new Error("db down");
    });
    const { handler, provider } = buildHandler(undefined, {
      readStoredDigest,
    });
    const res = makeRes();
    await handler(req({ ifAbsent: true }), res);

    expect(provider.calls).toHaveLength(1);
    expect(res.statusCode).toBe(200);
  });

  it("два ifAbsent-запити одночасно: одне читання, нуль викликів моделі, обидва отримують збережений", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const readStoredDigest = vi.fn(async () => {
      await gate;
      return stored;
    });
    const { handler, provider } = buildHandler(undefined, {
      readStoredDigest,
    });
    const resA = makeRes();
    const resB = makeRes();
    const a = handler(req({ ifAbsent: true }), resA);
    const b = handler(req({ ifAbsent: true }), resB);
    await vi.waitFor(() => expect(readStoredDigest).toHaveBeenCalledTimes(1));
    await new Promise<void>((r) => setTimeout(r, 0));
    release();
    await Promise.all([a, b]);

    expect(readStoredDigest).toHaveBeenCalledTimes(1);
    expect(provider.calls).toHaveLength(0);
    expect(resA.body).toEqual(stored);
    expect(resB.body).toEqual(stored);
  });

  it("ручний запит не приєднується до польоту ifAbsent (той міг віддати старий звіт)", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const readStoredDigest = vi.fn(async () => {
      await gate;
      return stored;
    });
    const { handler, provider } = buildHandler(undefined, {
      readStoredDigest,
    });
    const resAuto = makeRes();
    const resManual = makeRes();
    const a = handler(req({ ifAbsent: true }), resAuto);
    await vi.waitFor(() => expect(readStoredDigest).toHaveBeenCalledTimes(1));
    const m = handler(req({}), resManual);
    release();
    await Promise.all([a, m]);

    expect(resAuto.body).toEqual(stored);
    expect(provider.calls).toHaveLength(1);
    expect((resManual.body as { report: unknown }).report).toEqual(
      deliveredReport,
    );
  });
});
