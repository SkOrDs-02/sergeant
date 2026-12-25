// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import type { UseFormRegister, UseFormSetValue } from "react-hook-form";

vi.mock("@shared/components/ui/VoiceMicButton", () => ({
  VoiceMicButton: ({
    onResult,
    label,
  }: {
    onResult: (transcript: string) => void;
    label?: string;
  }) => (
    <div data-testid="voice-mic">
      <button
        type="button"
        aria-label={label}
        onClick={() => onResult("кава 60 гривень")}
      >
        voice-valid
      </button>
      <button type="button" onClick={() => onResult("   ")}>
        voice-empty
      </button>
    </div>
  ),
}));

import { ManualExpenseAmountSection } from "./ManualExpenseAmountSection";
import type { ExpenseFormValues } from "./manualExpenseForm";

const registerMock = vi.fn((name: keyof ExpenseFormValues) => ({
  name,
  onBlur: vi.fn(),
  onChange: vi.fn(),
  ref: vi.fn(),
}));

function renderSection(
  overrides: Partial<ComponentProps<typeof ManualExpenseAmountSection>> = {},
) {
  const setValue = vi.fn() as unknown as UseFormSetValue<ExpenseFormValues>;
  const props: ComponentProps<typeof ManualExpenseAmountSection> = {
    amountId: "manual-amount",
    amountSuggestions: [],
    amountError: undefined,
    amountNumeric: 0,
    currency: "UAH",
    onCurrencyChange: vi.fn(),
    rateRow: null,
    isSubmitting: false,
    register: registerMock as unknown as UseFormRegister<ExpenseFormValues>,
    setValue,
    ...overrides,
  };

  return {
    setValue,
    ...render(<ManualExpenseAmountSection {...props} />),
  };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("ManualExpenseAmountSection", () => {
  it("renders quick amount chips, hero preview, error helper, and disabled input", () => {
    const { setValue } = renderSection({
      amountSuggestions: [
        { value: 200, personal: true },
        { value: 50, personal: false },
      ],
      amountError: "Вкажи суму більше 0",
      amountNumeric: 200,
      isSubmitting: true,
    });

    const quickAmounts = screen.getByRole("radiogroup", {
      name: "Швидкі суми",
    });
    // Сума в полі збігається з плиткою: вона обрана, як будь-який вибір.
    expect(
      within(quickAmounts).getByRole("radio", { name: "200 ₴ · часта сума" }),
    ).toHaveAttribute("aria-checked", "true");
    fireEvent.click(within(quickAmounts).getByRole("radio", { name: "50 ₴" }));

    expect(setValue).toHaveBeenCalledWith("amount", "50", {
      shouldDirty: true,
      shouldValidate: true,
    });
    expect(screen.getByLabelText("Сума ₴")).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("Вкажи суму більше 0");
    expect(registerMock).toHaveBeenCalledWith("amount");
  });

  it("keeps optional rows absent when there are no suggestions or hero value", () => {
    renderSection();

    expect(
      screen.queryByRole("radiogroup", { name: "Швидкі суми" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("0 ₴")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Сума ₴")).not.toBeDisabled();
  });

  it("applies parsed voice amount and description but ignores empty transcripts", () => {
    const { setValue } = renderSection({
      amountError: undefined,
    });

    fireEvent.click(screen.getByRole("button", { name: "Сказати голосом" }));
    // Було «Кава гривень» — тест закріплював баг як очікуване. Одиниця
    // валюти лишалась в описі, бо зачистка стояла на `\b`, а в JS ця межа
    // визначена через ASCII-`\w` і поруч із кирилицею не спрацьовує ніколи
    // (розбір — `NOT_WORD_CHAR` у `packages/shared/src/utils/speechParsers.ts`).
    expect(setValue).toHaveBeenCalledWith("description", "Кава", {
      shouldDirty: true,
    });
    expect(setValue).toHaveBeenCalledWith("amount", "60", {
      shouldDirty: true,
      shouldValidate: false,
    });

    vi.mocked(setValue).mockClear();
    fireEvent.click(screen.getByRole("button", { name: "voice-empty" }));
    expect(setValue).not.toHaveBeenCalled();
  });
});
