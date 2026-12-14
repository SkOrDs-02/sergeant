/**
 * Last validated: 2026-08-25
 * Status: Active
 *
 * AI-CONTEXT: B39 fix — доводить, що модал згоди отримує ЩОСЬ конкретніше
 * за голу назву інструмента для кожного з чотирьох деструктивних
 * інструментів Фініка/Нутриції, і що невідомі/порожні аргументи не
 * ламають модал (`undefined`, а не throw).
 */
import { describe, expect, it, vi } from "vitest";

const labelMock = vi.hoisted(() => vi.fn<(id: string) => string>(() => ""));
vi.mock("../../lib/chatActions/finykActions/entityLookup", () => ({
  finykTransactionLabel: labelMock,
  normalizeFinykId: (raw: unknown) =>
    String(raw ?? "")
      .trim()
      .replace(/^id:\s*/i, "")
      .trim(),
}));

import { summarizeDestructiveToolInput } from "./destructiveConfirmSummary";

describe("summarizeDestructiveToolInput", () => {
  it("batch_categorize: показує патерн і стелю ліміту", () => {
    expect(
      summarizeDestructiveToolInput("batch_categorize", {
        pattern: "Сільпо",
        category_id: "food",
        limit: 15,
      }),
    ).toBe("патерн «Сільпо», до 15 операцій");
  });

  it("batch_categorize: без limit падає на дефолт 20", () => {
    expect(
      summarizeDestructiveToolInput("batch_categorize", {
        pattern: "АЗС",
      }),
    ).toBe("патерн «АЗС», до 20 операцій");
  });

  it("batch_categorize: limit понад стелю затискається до 50", () => {
    expect(
      summarizeDestructiveToolInput("batch_categorize", {
        pattern: "кафе",
        limit: 500,
      }),
    ).toBe("патерн «кафе», до 50 операцій");
  });

  it("batch_categorize: порожній pattern не ламає підсумок", () => {
    expect(
      summarizeDestructiveToolInput("batch_categorize", { limit: 5 }),
    ).toBe("до 5 операцій");
  });

  it("delete_transaction: показує підпис операції, а не id", () => {
    labelMock.mockReturnValueOnce("«Кава» на 150 грн");
    expect(
      summarizeDestructiveToolInput("delete_transaction", { tx_id: "id:m_42" }),
    ).toBe("операція «Кава» на 150 грн");
    expect(labelMock).toHaveBeenCalledWith("m_42");
  });

  it("delete_transaction: операції немає в кеші → без рядка, id не показуємо", () => {
    labelMock.mockReturnValueOnce("");
    expect(
      summarizeDestructiveToolInput("delete_transaction", { tx_id: "m_42" }),
    ).toBeUndefined();
  });

  it("forget: показує fact_id", () => {
    expect(summarizeDestructiveToolInput("forget", { fact_id: "f_7" })).toBe(
      "запис f_7",
    );
  });

  it("import_monobank_range: показує діапазон дат", () => {
    expect(
      summarizeDestructiveToolInput("import_monobank_range", {
        from: "2026-08-01",
        to: "2026-08-15",
      }),
    ).toBe("період 2026-08-01 – 2026-08-15");
  });

  it("import_monobank_range: часткові дати не показують нічого", () => {
    expect(
      summarizeDestructiveToolInput("import_monobank_range", {
        from: "2026-08-01",
      }),
    ).toBeUndefined();
  });

  it("clear_pantry: без аргументів показує статичний опис масштабу", () => {
    expect(summarizeDestructiveToolInput("clear_pantry", {})).toBe(
      "усі позиції комори, у всіх місцях",
    );
  });

  it("remember: показує факт, довгий обрізає", () => {
    expect(summarizeDestructiveToolInput("remember", { fact: " цукор " })).toBe(
      "«цукор»",
    );
    const long = summarizeDestructiveToolInput("remember", {
      fact: "а".repeat(200),
    });
    expect(long).toBe(`«${"а".repeat(79)}…»`);
    expect(summarizeDestructiveToolInput("remember", {})).toBeUndefined();
  });

  it("set_one_time_reminder: текст пушу і момент до згоди", () => {
    expect(
      summarizeDestructiveToolInput("set_one_time_reminder", {
        text: " Сплатити оренду ",
        due_at: "2026-12-11T18:00",
      }),
    ).toBe("«Сплатити оренду» на 2026-12-11 18:00");
    expect(
      summarizeDestructiveToolInput("set_one_time_reminder", { text: "Ліки" }),
    ).toBe("«Ліки»");
    expect(
      summarizeDestructiveToolInput("set_one_time_reminder", {}),
    ).toBeUndefined();
  });

  it("create_transaction: тип, сума, категорія", () => {
    expect(
      summarizeDestructiveToolInput("create_transaction", {
        type: "income",
        amount: 5000,
      }),
    ).toBe("дохід 5000 грн");
    expect(
      summarizeDestructiveToolInput("create_transaction", {
        amount: 200,
        category: "food",
      }),
    ).toBe("витрата 200 грн, продукти");
    // Модель шле id категорії — у діалозі людська назва, не `transport`.
    expect(
      summarizeDestructiveToolInput("create_transaction", {
        amount: 120,
        category: "transport",
      }),
    ).toBe("витрата 120 грн, транспорт");
    // Невідомий id (власна категорія) — як є.
    expect(
      summarizeDestructiveToolInput("create_transaction", {
        amount: 50,
        category: "Мій клуб",
      }),
    ).toBe("витрата 50 грн, Мій клуб");
    expect(
      summarizeDestructiveToolInput("create_transaction", {}),
    ).toBeUndefined();
  });

  it("export_module_data: модуль і формат (дефолт text)", () => {
    expect(
      summarizeDestructiveToolInput("export_module_data", { module: "fizruk" }),
    ).toBe("модуль fizruk, формат text");
    expect(
      summarizeDestructiveToolInput("export_module_data", {}),
    ).toBeUndefined();
  });

  it("невідомий інструмент або биті аргументи → undefined, без throw", () => {
    expect(summarizeDestructiveToolInput("невідомий", {})).toBeUndefined();
    expect(
      summarizeDestructiveToolInput("delete_transaction", { tx_id: 42 }),
    ).toBeUndefined();
  });
});
