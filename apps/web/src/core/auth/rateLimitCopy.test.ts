import { describe, expect, it } from "vitest";
import { messages } from "@shared/i18n/uk";
import { rateLimitCopy } from "./rateLimitCopy";

describe("rateLimitCopy", () => {
  it.each([
    "Забагато запитів. Спробуй через 15 хвилин.",
    "Забагато запитів. Спробуй через 45 секунд.",
    "Забагато запитів. Спробуй через 1 хвилину.",
    "Забагато запитів. Спробуй через 2 хвилини.",
  ])("показує час, який назвав сервер: %s", (serverText) => {
    expect(rateLimitCopy(serverText)).toBe(serverText);
  });

  it("відповідь без числа дає запасний клієнтський текст", () => {
    expect(rateLimitCopy("Забагато запитів.")).toBe(messages.auth.rateLimited);
  });

  it("чужий англійський текст дає запасний клієнтський текст", () => {
    expect(rateLimitCopy("Too many requests, retry in 890s")).toBe(
      messages.auth.rateLimited,
    );
  });
});
