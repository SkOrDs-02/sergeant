// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import type { ComponentProps } from "react";
import { RecurringSuggestions as RecurringSuggestionsView } from "./RecurringSuggestions";
import { useRecurringCandidates } from "../hooks/useRecurringCandidates";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";

/** Як на сторінці: кандидатів рахує хук, блок їх лише показує. */
function RecurringSuggestions({
  transactions,
  excludedTxIds,
  ...rest
}: Omit<ComponentProps<typeof RecurringSuggestionsView>, "candidates"> &
  Parameters<typeof useRecurringCandidates>[0]) {
  const candidates = useRecurringCandidates({ transactions, excludedTxIds });
  return <RecurringSuggestionsView candidates={candidates} {...rest} />;
}

const NOW = new Date(2026, 5, 20, 12, 0, 0); // 2026-06-20

function tx(id: string, daysAgo: number, amountKop: number): Transaction {
  const ms = NOW.getTime() - daysAgo * 24 * 60 * 60 * 1000;
  return {
    id,
    time: Math.floor(ms / 1000),
    date: new Date(ms).toISOString().slice(0, 10),
    amount: -Math.abs(amountKop),
    description: "Netflix",
    mcc: 4899,
  } as unknown as Transaction;
}

const recurringTxs = [
  tx("n1", 5, 39900),
  tx("n2", 35, 39900),
  tx("n3", 65, 39900),
];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("RecurringSuggestions", () => {
  it("renders nothing when there are no transactions", () => {
    const { container } = render(<RecurringSuggestions transactions={[]} />);
    expect(container.firstChild).toBeNull();
  });

  it("renders nothing when no recurring candidates are detected", () => {
    const { container } = render(
      <RecurringSuggestions transactions={[tx("single", 1, 39900)]} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("renders a collapsed header with the candidate count", () => {
    render(<RecurringSuggestions transactions={recurringTxs} />);
    expect(screen.getByText("Можливі підписки")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Можливі підписки/ }),
    ).toHaveAttribute("aria-expanded", "false");
  });

  it("expands the list and fires onAdd / onDismiss", () => {
    const onAdd = vi.fn();
    const onDismiss = vi.fn();
    render(
      <RecurringSuggestions
        transactions={recurringTxs}
        onAdd={onAdd}
        onDismiss={onDismiss}
      />,
    );
    // Expand.
    fireEvent.click(screen.getByText("Можливі підписки"));
    expect(
      screen.getByRole("button", { name: /Можливі підписки/ }),
    ).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(screen.getByText("+ Підписка"));
    expect(onAdd).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText("Приховати"));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("accepts excludedTxIds as a Set without throwing", () => {
    const { container } = render(
      <RecurringSuggestions
        transactions={recurringTxs}
        excludedTxIds={new Set(["n1", "n2", "n3"])}
      />,
    );
    // All charges excluded → no candidates → nothing rendered.
    expect(container.firstChild).toBeNull();
  });
});

describe("RecurringSuggestions: рідкі регулярні платежі", () => {
  function yearlyTx(id: string, daysAgo: number): Transaction {
    return { ...tx(id, daysAgo, 59900), description: "Domain Registrar" };
  }

  it("показує річного кандидата з періодом і датою наступного списання", () => {
    render(
      <RecurringSuggestions
        transactions={[yearlyTx("y1", 340), yearlyTx("y2", 340 + 365)]}
        defaultOpen
      />,
    );
    // Два списання: слабкий кандидат ховається за «Ще N можливих».
    expect(screen.queryByText("Щороку")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Ще 1 можливих" }));
    expect(screen.getByText("Щороку")).toBeInTheDocument();
    expect(
      screen.getByText(/наступне списання близько .* 2026/),
    ).toBeInTheDocument();
  });

  it("«+ Підписка» віддає кандидата з period і billingMonth", () => {
    const onAdd = vi.fn();
    render(
      <RecurringSuggestions
        transactions={[yearlyTx("y1", 340), yearlyTx("y2", 340 + 365)]}
        defaultOpen
        onAdd={onAdd}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Ще 1 можливих" }));
    fireEvent.click(screen.getByRole("button", { name: "+ Підписка" }));
    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        period: "yearly",
        billingMonth: expect.any(Number),
      }),
    );
  });
});
