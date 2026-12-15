import { describe, expect, it } from "vitest";

import {
  PROVIDER_ERROR_TEXT_MAX_LENGTH,
  safeProviderErrorText,
} from "./providerErrorText.js";

describe("safeProviderErrorText", () => {
  it("маскує клас А в цитаті запиту", () => {
    expect(
      safeProviderErrorText(
        "invalid request: 'передзвони +380501112233, ivan@example.com'",
      ),
    ).toBe("invalid request: 'передзвони [phone], [email]'");
  });

  it("ріже до стелі після маски, а не до неї", () => {
    const text = `${"x".repeat(PROVIDER_ERROR_TEXT_MAX_LENGTH - 5)} ivan@example.com`;
    const safe = safeProviderErrorText(text);
    expect(safe).toHaveLength(PROVIDER_ERROR_TEXT_MAX_LENGTH);
    expect(safe).not.toContain("ivan");
  });

  it("приймає не-рядок", () => {
    expect(safeProviderErrorText(undefined)).toBe("");
    expect(safeProviderErrorText(null)).toBe("");
    expect(safeProviderErrorText(new Error("boom 0501112233"))).toBe(
      "Error: boom [phone]",
    );
  });
});
