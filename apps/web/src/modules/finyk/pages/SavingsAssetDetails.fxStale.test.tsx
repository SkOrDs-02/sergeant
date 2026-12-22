// @vitest-environment jsdom
/**
 * Позначка «курс від <дата>» біля гривневої суми ручного валютного активу
 * (рішення власника 2026-12-16): курс старший за тиждень позначається, а
 * сума далі рахується за ним же.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

import type { ManualAsset } from "../hooks/useStorage";
import { ToastProvider } from "@shared/hooks/useToast";
import { ManualAssetRow } from "./ManualAssetRow";

const TODAY = "2026-04-11";

function renderUsd(asOf: string) {
  const asset = {
    id: "usd",
    name: "Долари",
    amount: 100,
    currency: "USD",
    fxRate: { uahPerUnit: 41.25, asOf },
  } as unknown as ManualAsset;
  render(
    <ToastProvider>
      <ManualAssetRow
        asset={asset}
        today={TODAY}
        showBalance
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onChange={vi.fn()}
      />
    </ToastProvider>,
  );
}

const text = () => (document.body.textContent ?? "").replace(/\s/g, " ");

describe("позначка застарілого курсу ручного активу", () => {
  it("курс старший за тиждень: позначка з датою, сума за тим самим курсом", () => {
    renderUsd("2026-04-03");
    expect(screen.getByText("курс від 03.04.2026")).toBeInTheDocument();
    // 100 $ × 41.25 = 4 125 ₴: розрахунок не змінюється
    expect(text()).toContain("≈ 4 125,00 ₴ за курсом 41,25");
  });

  it("курс у межах тижня: позначки немає, рядок як раніше", () => {
    renderUsd("2026-04-04");
    expect(screen.queryByText(/^курс від/)).not.toBeInTheDocument();
    expect(text()).toContain("≈ 4 125,00 ₴ за курсом 41,25 від 04.04.2026");
  });
});
