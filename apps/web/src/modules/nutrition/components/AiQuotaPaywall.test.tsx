// @vitest-environment jsdom
/**
 * Last validated: 2026-11-29
 * Status: Active
 */
import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../../core/billing", () => ({
  PaywallModal: ({ open, title }: { open: boolean; title: string }) =>
    open ? <div role="dialog">{title}</div> : null,
}));

import { messages } from "@shared/i18n/uk";
import { AiQuotaPaywall } from "./AiQuotaPaywall";
import { notifyAiQuotaExceeded } from "../lib/aiRequestControl";

describe("AiQuotaPaywall", () => {
  it("відкривається, коли хук запитів повідомляє про вичерпану квоту", () => {
    render(<AiQuotaPaywall />);
    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => notifyAiQuotaExceeded());
    // Заголовок про плани й рецепти, а не про чат.
    expect(screen.getByRole("dialog").textContent).toBe(
      messages.paywallModal.aiPlanTitle,
    );
  });
});
