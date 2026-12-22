// @vitest-environment jsdom
/**
 * Секція «Відкладення» в аркуші операції (спека
 * `docs/work/specs/finyk-savings-assets.md`) і рядок «Відкладено» на Огляді.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import { AssetsMonthlySaved } from "../pages/AssetsMonthlySaved";
import { OverviewTextRows } from "../pages/overview/OverviewTextRows";
import { AssetLinkSection } from "./AssetLinkSection";

const debit = {
  id: "t1",
  amount: -500_000,
  description: "Inzhur",
  time: 1_772_700_000,
} as unknown as Transaction;

const assets = [
  { id: "fund", name: "Інжур", amount: 0, currency: "UAH", kind: "fund" },
  {
    id: "usd",
    name: "ОВДП $",
    amount: 0,
    currency: "USD",
    kind: "ovdp",
    fxRate: { uahPerUnit: 40, asOf: "2026-03-01" },
  },
];

describe("AssetLinkSection", () => {
  it("списання: «Це внесок у…» → актив → сума з операції → onLink", () => {
    const onLink = vi.fn();
    render(
      <AssetLinkSection
        transaction={debit}
        api={{ assets, current: undefined, onLink, onUnlink: vi.fn() }}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "Дохід з…" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Це внесок у…" }));
    fireEvent.click(screen.getByRole("button", { name: "Привʼязати" }));
    expect(onLink).toHaveBeenCalledWith(
      "fund",
      "contribution",
      500_000,
      undefined,
    );
  });

  it("доларовий актив: сума перерахована за курсом активу", () => {
    const onLink = vi.fn();
    render(
      <AssetLinkSection
        transaction={debit}
        api={{ assets, current: undefined, onLink, onUnlink: vi.fn() }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Це внесок у…" }));
    fireEvent.click(screen.getByText("ОВДП $ · USD"));
    fireEvent.click(screen.getByRole("button", { name: "Привʼязати" }));
    // 5 000 ₴ / 40 = 125 $
    expect(onLink).toHaveBeenCalledWith(
      "usd",
      "contribution",
      12_500,
      undefined,
    );
  });

  it("привʼязана операція показує актив і відвʼязується", () => {
    const onUnlink = vi.fn();
    render(
      <AssetLinkSection
        transaction={debit}
        api={{
          assets,
          current: { assetId: "fund", type: "contribution" },
          onLink: vi.fn(),
          onUnlink,
        }}
      />,
    );
    expect(screen.getByText("Внесок у «Інжур»")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Відвʼязати" }));
    expect(onUnlink).toHaveBeenCalled();
  });
});

describe("OverviewTextRows: «Відкладено»", () => {
  const base = {
    income: 10_000,
    showMonthForecast: false,
    projectedSpend: 0,
    hasExpensePlan: false,
    recurringOutThisMonth: 0,
    recurringInThisMonth: 0,
    unknownOutCount: 0,
    showBalance: true,
  };

  it("показує суму, коли за місяць щось відкладено", () => {
    render(<OverviewTextRows {...base} savedThisMonth={4_700} />);
    expect(screen.getByText(/Відкладено/)).toBeInTheDocument();
  });

  it("без відкладеного рядка немає", () => {
    render(<OverviewTextRows {...base} savedThisMonth={0} />);
    expect(screen.queryByText(/Відкладено/)).not.toBeInTheDocument();
  });
  it("називає внески у валюті без курсу, навіть коли сума нульова", () => {
    const { rerender } = render(
      <OverviewTextRows
        {...base}
        savedThisMonth={4_700}
        savedNoRateCount={1}
      />,
    );
    expect(
      screen.getByText("Ще 1 у валюті: без курсу, не входить у суму"),
    ).toBeInTheDocument();
    rerender(
      <OverviewTextRows {...base} savedThisMonth={0} savedNoRateCount={3} />,
    );
    expect(
      screen.getByText(
        "Відкладено. Ще 3 у валюті: без курсу, не входять у суму",
      ),
    ).toBeInTheDocument();
  });
});

describe("AssetsMonthlySaved: внески без курсу", () => {
  it("називає внесок у валюті без курсу і не рахує його", () => {
    vi.useFakeTimers({ now: new Date("2026-03-20T10:00:00Z") });
    render(
      <AssetsMonthlySaved
        manualAssets={[
          {
            id: "usd",
            name: "Долари",
            amount: 0,
            currency: "USD",
            fxRate: { uahPerUnit: 45, asOf: "2026-03-19" },
            events: [
              {
                id: "a",
                type: "contribution",
                date: "2026-03-10",
                amountMinor: 10_000,
                fxRate: { uahPerUnit: 41, asOf: "2026-03-10" },
              },
              {
                id: "b",
                type: "contribution",
                date: "2026-03-11",
                amountMinor: 10_000,
              },
            ],
          },
        ]}
        jars={[]}
        transactions={[]}
        showBalance
      />,
    );
    vi.useRealTimers();
    const card = screen.getByTestId("finyk-monthly-saved");
    expect(card).toHaveTextContent(
      "Ще 1 у валюті: без курсу, не входить у суму",
    );
    expect(card).toHaveTextContent("4 100");
    expect(card).not.toHaveTextContent("4 500");
  });
});
