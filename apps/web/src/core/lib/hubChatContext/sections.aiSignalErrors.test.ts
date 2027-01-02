// @vitest-environment jsdom
/**
 * W8 P2 fix: `appendAiSignalLines` had three independent empty `catch {}`
 * blocks (recommendations / insights / profile) — each broken source
 * silently vanished from the chat prompt with no marker and no
 * diagnostics. See `sections.ts` docblock for the model-facing
 * consequence.
 *
 * Split out from a combined error-test file to stay under the repo's
 * `vi.mock` cap (5 per file, `scripts/ci/check-vi-mock-cap.mjs`).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  loggerErrorMock,
  generateRecommendationsMock,
  generateInsightsMock,
  isMemoryBankReadyMock,
  readMemoryEntriesMock,
} = vi.hoisted(() => ({
  loggerErrorMock: vi.fn(),
  generateRecommendationsMock: vi.fn(() => [] as unknown[]),
  generateInsightsMock: vi.fn(() => [] as unknown[]),
  isMemoryBankReadyMock: vi.fn(() => true),
  readMemoryEntriesMock: vi.fn(() => [] as unknown[]),
}));

vi.mock("@shared/lib", () => ({
  logger: {
    error: loggerErrorMock,
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  },
}));

vi.mock("../recommendationEngine", () => ({
  generateRecommendations: () => generateRecommendationsMock(),
}));

vi.mock("../insightsEngine", () => ({
  generateInsights: () => generateInsightsMock(),
}));

vi.mock("../../profile/memoryBank", () => ({
  CATEGORY_META: {},
  isMemoryBankReady: () => isMemoryBankReadyMock(),
  readMemoryEntries: () => readMemoryEntriesMock(),
}));

import { appendAiSignalLines } from "./sections";

beforeEach(() => {
  vi.clearAllMocks();
  generateRecommendationsMock.mockReturnValue([]);
  generateInsightsMock.mockReturnValue([]);
  isMemoryBankReadyMock.mockReturnValue(true);
  readMemoryEntriesMock.mockReturnValue([]);
});

describe("appendAiSignalLines — три незалежні секції гаснуть без сліду", () => {
  it("рекомендації: маркер + лог при винятку", () => {
    generateRecommendationsMock.mockImplementation(() => {
      throw new Error("recs boom");
    });
    const lines: string[] = [];
    appendAiSignalLines(lines);
    expect(lines).toContain("[Активні рекомендації] дані тимчасово недоступні");
    expect(loggerErrorMock).toHaveBeenCalled();
  });

  it("інсайти: маркер + лог при винятку", () => {
    generateInsightsMock.mockImplementation(() => {
      throw new Error("insights boom");
    });
    const lines: string[] = [];
    appendAiSignalLines(lines);
    expect(lines).toContain("[Аналітичні інсайти] дані тимчасово недоступні");
    expect(loggerErrorMock).toHaveBeenCalled();
  });

  it("профіль користувача: маркер + лог при винятку", () => {
    readMemoryEntriesMock.mockImplementation(() => {
      throw new Error("profile boom");
    });
    const lines: string[] = [];
    appendAiSignalLines(lines);
    expect(lines).toContain("[Профіль користувача] дані тимчасово недоступні");
    expect(loggerErrorMock).toHaveBeenCalled();
  });

  it("обмежує рекомендації п’ятьма й форматує інсайти зі статистикою та без неї", () => {
    generateRecommendationsMock.mockReturnValue(
      Array.from({ length: 6 }, (_, i) => ({
        icon: "•",
        title: `Порада ${i + 1}`,
        body: "Опис",
        module: "routine",
      })),
    );
    generateInsightsMock.mockReturnValue([
      { title: "Ритм", stat: "3 дні", detail: "Поточна серія" },
      { title: "Розклад", detail: "Заплановано на завтра" },
    ]);

    const lines: string[] = [];
    appendAiSignalLines(lines);

    expect(lines).toEqual([
      "[Активні рекомендації]",
      ...Array.from(
        { length: 5 },
        (_, i) => `  • Порада ${i + 1}: Опис (модуль: routine)`,
      ),
      "[Аналітичні інсайти]",
      "  Ритм (3 дні): Поточна серія",
      "  Розклад: Заплановано на завтра",
    ]);
  });

  it("зберігає інсайти та групує профіль, коли джерело рекомендацій недоступне", () => {
    generateRecommendationsMock.mockImplementation(() => {
      throw new Error("unavailable recommendations");
    });
    generateInsightsMock.mockReturnValue([
      { title: "Ритм", detail: "Серія триває" },
    ]);
    readMemoryEntriesMock.mockReturnValue([
      { fact: "Біг уранці" },
      { category: "other", fact: "Готує вдома" },
    ]);

    const lines: string[] = [];
    appendAiSignalLines(lines);

    expect(lines).toEqual([
      "[Активні рекомендації] дані тимчасово недоступні",
      "[Аналітичні інсайти]",
      "  Ритм: Серія триває",
      "[Профіль користувача]",
      "  other: Біг уранці; Готує вдома",
    ]);
    expect(loggerErrorMock).toHaveBeenCalledTimes(1);
  });

  it("позначає профіль недоступним і пропускає читання до готовності банку", () => {
    isMemoryBankReadyMock.mockReturnValue(false);
    readMemoryEntriesMock.mockReturnValue([{ fact: "Застарілий факт" }]);

    const lines: string[] = [];
    appendAiSignalLines(lines);

    expect(lines).toEqual(["[Профіль користувача] дані тимчасово недоступні"]);
    expect(readMemoryEntriesMock).not.toHaveBeenCalled();
    expect(loggerErrorMock).not.toHaveBeenCalled();
  });
});
