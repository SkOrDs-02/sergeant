import { describe, expect, it } from "vitest";
import { ASSISTANT_CAPABILITIES } from "@sergeant/shared";
import { isUndoRequest } from "./undoRequest";

describe("isUndoRequest", () => {
  it.each([
    "скасуй останнє",
    "Скасуй останню дію",
    "відміни це",
    "Відміни",
    "скасуй",
    "undo",
    "ой, не те, відміни",
    "Ой, не те",
    "відкоти назад",
    "скасуй це, будь ласка",
  ])("так: %s", (msg) => {
    expect(isUndoRequest(msg)).toBe(true);
  });

  it.each([
    "скасуй підписку Netflix",
    "скасуй цю підписку",
    "відміни тренування на п'ятницю",
    "скільки я витратив",
    "так",
    "",
    "скасуй останнє і заодно видали всі нотатки про лікаря та тренування",
  ])("ні: %s", (msg) => {
    expect(isUndoRequest(msg)).toBe(false);
  });

  it("порожнє й відсутнє повідомлення не є проханням", () => {
    expect(isUndoRequest(undefined)).toBe(false);
    expect(isUndoRequest(null)).toBe(false);
  });
});

describe("каталог Сержанта", () => {
  // `capabilityAsksConfirmation` не ставить бейдж підтвердження на відкат,
  // бо запуск із каталогу проходить цю перевірку і гейт знімається.
  it("промпт можливості «Скасувати останню дію» є проханням скасувати", () => {
    const undo = ASSISTANT_CAPABILITIES.find(
      (c) => c.id === "undo_last_action",
    );
    expect(undo?.prompt).toBeDefined();
    expect(isUndoRequest(undo?.prompt)).toBe(true);
  });
});
