// @vitest-environment jsdom
/** Status: Active */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { messages } from "@shared/i18n/uk";
import { FirstRecordRow } from "./FirstPurchaseRow";
import "./firstRecord";
import type { FirstPurchase } from "./firstRecord";

const { readState, write, hidden } = vi.hoisted(() => ({
  readState: vi.fn(),
  write: vi.fn(),
  hidden: vi.fn(),
}));

vi.mock("@finyk/lib/sqliteReader", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@finyk/lib/sqliteReader")>()),
  getCachedFinykSqliteState: readState,
}));
vi.mock("@finyk/lib/sqliteWriter/chatBridge", () => ({
  mirrorFinykChatDualWrite: write,
}));
vi.mock("@finyk/lib/balanceVisibility", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@finyk/lib/balanceVisibility")>()),
  useBalanceHidden: hidden,
}));

const purchase: FirstPurchase = {
  id: "mx-first",
  kind: "expense",
  description: "Кава",
  amount: 34.5,
  category: "other",
  date: "2026-12-31T07:00:00.000Z",
};

beforeEach(() => {
  vi.resetAllMocks();
  readState.mockReturnValue({ manualExpenses: [purchase] });
  write.mockResolvedValue(true);
  hidden.mockReturnValue(false);
});
afterEach(cleanup);

function requestUndo() {
  fireEvent.click(
    screen.getByRole("button", { name: messages.firstAction.undo }),
  );
}

describe("скасування першої покупки", () => {
  it.each([
    { category: "food" },
    { kind: "income" },
    { account: "cash" },
    { fx: { currency: "EUR", amount: 1, uahPerUnit: 34.5 } },
  ])("залишає змінену операцію в сховищі (%o)", async (change) => {
    readState.mockReturnValue({ manualExpenses: [{ ...purchase, ...change }] });
    const onClear = vi.fn();
    render(<FirstRecordRow record={purchase} onClear={onClear} />);

    requestUndo();

    const button = screen.getByRole<HTMLButtonElement>("button", {
      name: messages.firstAction.undo,
    });
    await waitFor(() => expect(button.disabled).toBe(false));
    expect(write).not.toHaveBeenCalled();
    expect(onClear).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe(
      messages.firstAction.undoError,
    );
  });

  it.each(["відмова", "помилка"])(
    "після збою (%s) дозволяє повторити скасування незміненої покупки",
    async (failure) => {
      if (failure === "відмова") write.mockResolvedValueOnce(false);
      else write.mockRejectedValueOnce(new Error("SQLite unavailable"));
      const onClear = vi.fn();
      render(<FirstRecordRow record={purchase} onClear={onClear} />);
      const button = screen.getByRole("button", {
        name: messages.firstAction.undo,
      });

      fireEvent.click(button);
      expect((button as HTMLButtonElement).disabled).toBe(true);
      expect((await screen.findByRole("alert")).textContent).toBe(
        messages.firstAction.undoError,
      );
      expect(onClear).not.toHaveBeenCalled();
      expect((button as HTMLButtonElement).disabled).toBe(false);

      fireEvent.click(button);
      await waitFor(() => expect(onClear).toHaveBeenCalledOnce());
      expect(write).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole("alert")).toBeNull();
    },
  );

  it("не показує суму покупки, якщо суми приховано", () => {
    hidden.mockReturnValue(true);
    render(<FirstRecordRow record={purchase} onClear={vi.fn()} />);

    expect(screen.getByText("Кава")).toBeTruthy();
    expect(screen.queryByText(/34[.,]50/)).toBeNull();
  });

  it("показує суму цілої покупки без копійок", () => {
    render(
      <FirstRecordRow record={{ ...purchase, amount: 34 }} onClear={vi.fn()} />,
    );

    expect(screen.getByText(/^34\s*₴$/)).toBeTruthy();
  });
});

describe("підтвердження першого запису", () => {
  it("показує нуль ккал для страви та лишає калорійність порожньою для звички", () => {
    const onClear = vi.fn();
    const { rerender } = render(
      <FirstRecordRow
        record={{
          kind: "nutrition",
          description: "Чай",
          date: purchase.date,
          kcal: 0,
        }}
        onClear={onClear}
      />,
    );
    expect(screen.getByRole("status").textContent).toContain(
      messages.firstAction.mealSaved,
    );
    expect(
      screen.getByText(
        messages.firstAction.savedCalories.replace("{kcal}", "0"),
      ),
    ).toBeTruthy();

    rerender(
      <FirstRecordRow
        record={{
          kind: "routine",
          description: "Читати",
          date: purchase.date,
          kcal: null,
        }}
        onClear={onClear}
      />,
    );
    expect(screen.getByRole("status").textContent).toContain(
      messages.firstAction.habitSaved,
    );
    expect(screen.queryByText(/ккал/)).toBeNull();
  });
});
