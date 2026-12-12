import { describe, expect, it } from "vitest";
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
