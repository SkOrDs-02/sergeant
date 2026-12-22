// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";

const cand = (key: string, weak: boolean) => ({
  key,
  displayName: key,
  cadence: "monthly",
  confidence: "low",
  avgAmount: 100,
  currency: "UAH",
  occurrences: weak ? 2 : 3,
  billingDay: 5,
  ...(weak ? { weakEvidence: true } : {}),
});

vi.mock("@sergeant/finyk-domain/lib/recurringDetect", () => ({
  detectRecurring: () => [cand("Strong", false), cand("Weak", true)],
  detectRareRecurring: () => [],
}));

import type { ComponentProps } from "react";
import { RecurringSuggestions as RecurringSuggestionsView } from "./RecurringSuggestions";
import { useRecurringCandidates } from "../hooks/useRecurringCandidates";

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

afterEach(cleanup);

describe("RecurringSuggestions: слабкі кандидати", () => {
  it("кандидат із двох списань схований за «Ще N можливих»", () => {
    render(
      <RecurringSuggestions
        transactions={[{ id: "x" } as unknown as Transaction]}
        defaultOpen
      />,
    );
    expect(screen.getByText("Strong")).toBeInTheDocument();
    expect(screen.queryByText("Weak")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Ще 1 можливих" }));
    expect(screen.getByText("Weak")).toBeInTheDocument();
  });
});
