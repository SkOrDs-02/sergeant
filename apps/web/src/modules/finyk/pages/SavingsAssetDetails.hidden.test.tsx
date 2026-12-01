// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { SavingsAssetDetails } from "./SavingsAssetDetails";
import { ToastProvider } from "@shared/hooks/useToast";
import type { ManualAsset } from "../hooks/useStorage";

const asset = {
  id: "a1",
  name: "Депозит",
  amount: 0,
  currency: "UAH",
  kind: "deposit",
  deposit: { ratePct: 10, endDate: "2099-01-01" },
  events: [
    {
      id: "e1",
      type: "contribution",
      date: "2026-11-01",
      amountMinor: 12345600,
    },
  ],
} as unknown as ManualAsset;

function open(showBalance: boolean) {
  render(
    <ToastProvider>
      <SavingsAssetDetails
        asset={asset}
        today="2026-11-29"
        showBalance={showBalance}
        onChange={() => {}}
      />
    </ToastProvider>,
  );
  fireEvent.click(screen.getByRole("button", { expanded: false }));
}

describe("SavingsAssetDetails: журнал подій і «Приховати суми»", () => {
  it("відкритий режим: сума події видна", () => {
    open(true);
    expect(document.body.textContent).toContain("123");
  });

  it("прихований режим: сума події замінена маскою", () => {
    open(false);
    expect(document.body.textContent).toContain("••••");
    expect(document.body.textContent).not.toContain("123");
  });
});
