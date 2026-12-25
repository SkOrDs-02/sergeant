// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { UseFormRegister, UseFormSetValue } from "react-hook-form";

vi.mock("@shared/components/ui/VoiceMicButton", () => ({
  VoiceMicButton: ({
    onResult,
  }: {
    onResult: (transcript: string) => void;
  }) => (
    <button type="button" onClick={() => onResult("кава 59,90 гривень")}>
      voice
    </button>
  ),
}));

import { ManualExpenseAmountSection } from "./ManualExpenseAmountSection";
import type { ExpenseFormValues } from "./manualExpenseForm";

afterEach(cleanup);

describe("ManualExpenseAmountSection: голос зберігає копійки (п.8)", () => {
  it("«59,90» не округлюється до 60", () => {
    const setValue = vi.fn();
    render(
      <ManualExpenseAmountSection
        amountId="a"
        amountSuggestions={[]}
        amountError={undefined}
        amountNumeric={0}
        currency="UAH"
        onCurrencyChange={vi.fn()}
        rateRow={null}
        isSubmitting={false}
        register={
          ((name: string) => ({
            name,
            onBlur: vi.fn(),
            onChange: vi.fn(),
            ref: vi.fn(),
          })) as unknown as UseFormRegister<ExpenseFormValues>
        }
        setValue={setValue as unknown as UseFormSetValue<ExpenseFormValues>}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "voice" }));
    const call = setValue.mock.calls.find((c) => c[0] === "amount");
    expect(call?.[1]).toBe("59.90");
  });
});
