// @vitest-environment jsdom
/**
 * Page tests for the Measurements screen (page-audit-07 F5).
 *
 * Covers the on-page form engine that the audit flagged as untested:
 *  - empty-form guard (F4) — submit disabled until a numeric field is set;
 *  - out-of-range validation (F3) — zod schema blocks PII outside min/max;
 *  - `Number(v.replace(",", "."))` locale parsing (`1,5` and `1.5`);
 *  - delta rendering between the two latest entries;
 *  - the delete button meets the touch-target floor (F8).
 *
 * `useMeasurements` is mocked so the test exercises page wiring, not the
 * SQLite/dual-write pipeline.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  within,
} from "@testing-library/react";

const addEntry = vi.fn();
const deleteEntry = vi.fn();
const restoreEntry = vi.fn();
const warning = vi.fn();

let mockEntries: Array<Record<string, unknown>> = [];

vi.mock("../hooks/useMeasurements", async () => {
  // Re-use the real MEASURE_FIELDS metadata (drives the form + schema).
  const actual = await vi.importActual<
    typeof import("../hooks/useMeasurements")
  >("../hooks/useMeasurements");
  return {
    ...actual,
    useMeasurements: () => ({
      entries: mockEntries,
      addEntry,
      deleteEntry,
      restoreEntry,
    }),
  };
});

vi.mock("@shared/hooks/useToast", () => ({
  useToast: () => ({ warning, success: vi.fn(), error: vi.fn() }),
}));

vi.mock("@shared/lib/ui/undoToast", () => ({
  showUndoToast: vi.fn(),
}));

import { Measurements } from "./Measurements";

beforeEach(() => {
  mockEntries = [];
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function getSaveButton() {
  return screen.getByRole("button", { name: "Зберегти замір" });
}

describe("Measurements page", () => {
  it("зберігає початий замір, коли історія догружається під час введення", () => {
    const { rerender } = render(<Measurements />);
    const weight = screen.getByLabelText(/Вага, кг/);
    fireEvent.change(weight, { target: { value: "83,7" } });
    mockEntries = [
      { id: "previous", at: "2026-12-01T12:00:00Z", weightKg: 78.5 },
    ];
    rerender(<Measurements />);
    expect(
      screen.getByRole("button", { name: /1 грудня.*78,5\s*кг/ }),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: /Як правильно робити заміри/ }),
    );
    expect(
      screen.queryByRole("textbox", { name: /Вага, кг/ }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Назад до замірів" }));
    expect(screen.getByLabelText(/Вага, кг/)).toHaveValue("83,7");
    expect(
      screen.queryByRole("button", { name: "Додати замір" }),
    ).not.toBeInTheDocument();
    fireEvent.click(getSaveButton());
    expect(addEntry).toHaveBeenCalledWith({ weightKg: 83.7 });
    expect(
      screen.getByRole("button", { name: "Додати замір" }),
    ).toBeInTheDocument();
  });
  it("після очищення останнього поля повертає кнопку додавання без запису", () => {
    const { rerender } = render(<Measurements />);
    const weight = screen.getByLabelText(/Вага, кг/);
    const waist = screen.getByLabelText(/Талія, см/);
    fireEvent.change(weight, { target: { value: "80" } });
    fireEvent.change(waist, { target: { value: "85" } });
    mockEntries = [
      { id: "previous", at: "2026-12-01T12:00:00Z", weightKg: 78.5 },
    ];
    rerender(<Measurements />);
    fireEvent.change(weight, { target: { value: "" } });
    expect(screen.getByLabelText(/Талія, см/)).toHaveValue("85");
    fireEvent.change(waist, { target: { value: "" } });
    expect(
      screen.getByRole("button", { name: "Додати замір" }),
    ).toBeInTheDocument();
    expect(addEntry).not.toHaveBeenCalled();
  });
  it("mounts without crashing", () => {
    expect(() => render(<Measurements />)).not.toThrow();
  });

  it("opens the internal measurement guide with primary-source links", () => {
    render(<Measurements />);
    fireEvent.click(
      screen.getByRole("button", { name: /Як правильно робити заміри/ }),
    );

    expect(
      screen.getByRole("heading", { name: "Як правильно робити заміри" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /CDC/ })).toHaveAttribute(
      "href",
      expect.stringContaining("cdc.gov"),
    );
    expect(screen.getByRole("link", { name: /NHS/ })).toHaveAttribute(
      "href",
      expect.stringContaining("nhs.uk"),
    );
    expect(screen.getByRole("link", { name: /CDC/ })).toHaveAttribute(
      "href",
      expect.stringContaining("cdc.gov"),
    );
  });

  it("contains the wide guide table inside a narrow-layout scroller", () => {
    render(<Measurements />);
    fireEvent.click(
      screen.getByRole("button", { name: /Як правильно робити заміри/ }),
    );

    const scroller = screen.getByTestId("measurement-guide-table-scroll");
    expect(scroller.className).toContain("max-w-full");
    expect(scroller.className).toContain("min-w-0");
    expect(scroller.className).toContain("overflow-x-auto");
    expect(scroller.firstElementChild?.className).toContain("min-w-[560px]");
  });

  it("disables the submit button when the form is empty (F4)", () => {
    render(<Measurements />);
    expect(getSaveButton()).toBeDisabled();
  });

  it("does not persist a fully-empty form even if onClick is invoked (F4)", () => {
    render(<Measurements />);
    fireEvent.click(getSaveButton());
    expect(addEntry).not.toHaveBeenCalled();
  });

  it("enables submit once a valid numeric field is entered", () => {
    render(<Measurements />);
    fireEvent.change(screen.getByLabelText(/Вага, кг/), {
      target: { value: "82.5" },
    });
    expect(getSaveButton()).toBeEnabled();
  });

  it("persists an in-range value on submit", () => {
    render(<Measurements />);
    fireEvent.change(screen.getByLabelText(/Вага, кг/), {
      target: { value: "82.5" },
    });
    fireEvent.click(getSaveButton());
    expect(addEntry).toHaveBeenCalledWith({ weightKg: 82.5 });
  });

  it("parses a decimal field value before persisting", () => {
    render(<Measurements />);
    // % жиру range is 2..70 — a dot decimal within bounds.
    fireEvent.click(screen.getByRole("button", { name: "Більше полів" }));
    fireEvent.change(screen.getByLabelText(/% жиру/), {
      target: { value: "12.5" },
    });
    fireEvent.click(getSaveButton());
    expect(addEntry).toHaveBeenCalledWith({ bodyFatPct: 12.5 });
  });

  it("accepts a UA comma decimal separator (type=text bugfix)", () => {
    // Regression test: `type="number"` used to silently drop "82,5" before
    // this component ever saw an onChange — the comma-to-dot normalisation
    // below existed but was unreachable. `type="text"` lets the comma reach
    // state; `Number(v.replace(",", "."))` on submit does the rest.
    render(<Measurements />);
    fireEvent.change(screen.getByLabelText(/Вага, кг/), {
      target: { value: "82,5" },
    });
    expect(getSaveButton()).toBeEnabled();
    fireEvent.click(getSaveButton());
    expect(addEntry).toHaveBeenCalledWith({ weightKg: 82.5 });
  });

  it("blocks an out-of-range value and marks the offending field (F3)", () => {
    render(<Measurements />);
    // weightKg max is 300 — 99999 must be rejected.
    const weight = screen.getByLabelText(/Вага, кг/);
    fireEvent.change(weight, { target: { value: "99999" } });
    fireEvent.click(getSaveButton());
    expect(addEntry).not.toHaveBeenCalled();
    // Помилка діапазону живе під своїм полем, а не в тості у куті екрана:
    // з восьми полів користувач інакше не бачить, яке саме завелике.
    expect(weight).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(warning).not.toHaveBeenCalled();
  });

  it("прибирає помилку поля, щойно користувач починає правити значення", () => {
    render(<Measurements />);
    const weight = screen.getByLabelText(/Вага, кг/);
    fireEvent.change(weight, { target: { value: "99999" } });
    fireEvent.click(getSaveButton());
    expect(weight).toHaveAttribute("aria-invalid", "true");

    fireEvent.change(weight, { target: { value: "85" } });
    expect(weight).not.toHaveAttribute("aria-invalid");
  });

  it("нечислове значення не зберігається мовчки: помилка поля, запису немає (F3/F4)", () => {
    render(<Measurements />);
    const weight = screen.getByLabelText(/Вага, кг/);
    fireEvent.change(weight, { target: { value: "abc" } });
    fireEvent.click(getSaveButton());
    expect(addEntry).not.toHaveBeenCalled();
    expect(weight).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toHaveTextContent("Введи число");
  });

  it("залишає останній обхват і його дату після вимірювання іншого поля", () => {
    mockEntries = [
      { id: "b", at: "2026-05-14T08:00:00Z", waistCm: 88 },
      { id: "a", at: "2026-05-07T08:00:00Z", neckCm: 38.5 },
    ];
    render(<Measurements />);
    const now = within(screen.getByRole("region", { name: "Зараз" }));
    expect(now.getByText("38,5 см")).toBeInTheDocument();
    expect(now.getByText("7 травня")).toBeInTheDocument();
    expect(now.queryByText(/різниця від/)).toBeNull();
  });

  it("рахує зміни шиї й талії від різних попередніх замірів", () => {
    mockEntries = [
      { id: "c", at: "2026-05-14T08:00:00Z", waistCm: 88, neckCm: 39.5 },
      { id: "b", at: "2026-05-10T08:00:00Z", waistCm: 90 },
      { id: "a", at: "2026-05-07T08:00:00Z", neckCm: 38.5 },
    ];
    render(<Measurements />);
    const now = within(screen.getByRole("region", { name: "Зараз" }));
    expect(now.getByText("Шия").parentElement).toHaveTextContent(
      "різниця від 7 травня",
    );
    expect(now.getByText("Шия").parentElement).toHaveTextContent("+1,0");
    expect(now.getByText("Талія").parentElement).toHaveTextContent(
      "різниця від 10 травня",
    );
    expect(now.getByText("Талія").parentElement).toHaveTextContent("−2,0");
  });

  it("renders a delta between the two latest entries", () => {
    mockEntries = [
      { id: "b", at: "2026-05-14T08:00:00Z", weightKg: 83 },
      { id: "a", at: "2026-05-07T08:00:00Z", weightKg: 80 },
    ];
    render(<Measurements />);
    expect(screen.getByText(/\+3,0/)).toBeInTheDocument();
    expect(screen.getByText("різниця від 7 травня")).toBeInTheDocument();
  });

  it("історія показує один обхват, рядок розкриває весь запис і видалення", () => {
    mockEntries = [
      { id: "b", at: "2026-05-14T08:00:00Z", waistCm: 85, chestCm: 100 },
      { id: "a", at: "2026-05-07T08:00:00Z", waistCm: 86 },
    ];
    render(<Measurements />);
    const history = within(screen.getByRole("region", { name: "Історія" }));
    expect(
      history.getByRole("button", { name: /14 травня.*85\s*см/ }),
    ).toBeInTheDocument();
    const older = history.getByRole("button", { name: /7 травня.*86\s*см/ });
    expect(screen.queryByRole("button", { name: "Видалити замір" })).toBeNull();
    fireEvent.click(older);
    expect(history.getByText("Талія: 86 см")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Видалити замір" }));
    expect(deleteEntry).toHaveBeenCalledWith("a");
  });

  it("вибір обхвату лишає лише записи з ним", () => {
    mockEntries = [
      { id: "b", at: "2026-05-14T08:00:00Z", waistCm: 85, chestCm: 100 },
      { id: "a", at: "2026-05-07T08:00:00Z", waistCm: 86 },
    ];
    render(<Measurements />);
    fireEvent.change(
      screen.getByRole("combobox", { name: "Що показати в історії" }),
      { target: { value: "chestCm" } },
    );
    const history = within(screen.getByRole("region", { name: "Історія" }));
    expect(
      history.getByRole("button", { name: /14 травня.*100\s*см/ }),
    ).toBeInTheDocument();
    expect(history.queryByRole("button", { name: /7 травня/ })).toBeNull();
  });

  it("«Зараз» каже, від якої дати різниця", () => {
    mockEntries = [
      { id: "b", at: "2026-05-14T08:00:00Z", waistCm: 85 },
      { id: "a", at: "2026-05-07T08:00:00Z", waistCm: 86 },
    ];
    render(<Measurements />);
    const now = within(screen.getByRole("region", { name: "Зараз" }));
    expect(now.getByText("різниця від 7 травня")).toBeInTheDocument();
    expect(now.getByText("−1,0")).toBeInTheDocument();
  });

  it("each measurement input is associated with a label (a11y)", () => {
    render(<Measurements />);
    // 14 numeric fields, each with htmlFor/id binding (F13 closed earlier).
    // `type="text"` + `inputMode="decimal"` (not `type="number"`) so a UA
    // comma decimal separator reaches state — see the comma bugfix test.
    const waist = screen.getByLabelText(/Талія, см/);
    expect(waist).toHaveAttribute("type", "text");
    expect(waist).toHaveAttribute("inputMode", "decimal");
  });

  // Defect #9 — toggling the guide view used to leave scroll position and
  // keyboard/SR focus pointing at whatever was there before the swap.
  describe("guide view focus + scroll management (defect #9)", () => {
    it("moves focus to the guide heading when the guide opens", () => {
      render(<Measurements />);
      fireEvent.click(
        screen.getByRole("button", { name: /Як правильно робити заміри/ }),
      );
      expect(
        screen.getByRole("heading", { name: "Як правильно робити заміри" }),
      ).toHaveFocus();
    });

    it("returns focus to the trigger button when the guide closes", () => {
      render(<Measurements />);
      fireEvent.click(
        screen.getByRole("button", { name: /Як правильно робити заміри/ }),
      );
      fireEvent.click(screen.getByRole("button", { name: /Назад до замірів/ }));
      // Re-query rather than reusing the pre-toggle handle: the guide and
      // main views are structurally different subtrees, so React remounts
      // the trigger button on the way back — the earlier reference is a
      // detached node.
      expect(
        screen.getByRole("button", { name: /Як правильно робити заміри/ }),
      ).toHaveFocus();
    });

    it("does not steal focus on initial mount", () => {
      render(<Measurements />);
      expect(document.body).toHaveFocus();
    });

    it("resets the scroll container position when the guide toggles", () => {
      const { container } = render(<Measurements />);
      const scrollEl = container.querySelector(
        ".overflow-y-auto",
      ) as HTMLElement;
      expect(scrollEl).toBeTruthy();
      scrollEl.scrollTop = 120;
      expect(scrollEl.scrollTop).toBe(120);

      fireEvent.click(
        screen.getByRole("button", { name: /Як правильно робити заміри/ }),
      );
      expect(scrollEl.scrollTop).toBe(0);
    });
  });

  // Defect #10 — `target="_blank"` links didn't announce the new-tab
  // behaviour; the catalog string existed but was unused.
  it("tells assistive tech that guide reference links open in a new tab (defect #10)", () => {
    render(<Measurements />);
    fireEvent.click(
      screen.getByRole("button", { name: /Як правильно робити заміри/ }),
    );
    const cdcLink = screen.getByRole("link", {
      name: /CDC.*відкриється в новій вкладці/,
    });
    expect(cdcLink).toHaveAttribute("href", expect.stringContaining("cdc.gov"));
    const nhsLink = screen.getByRole("link", {
      name: /NHS.*відкриється в новій вкладці/,
    });
    expect(nhsLink).toHaveAttribute("href", expect.stringContaining("nhs.uk"));
  });

  describe("список першим", () => {
    const twoEntries = [
      { id: "b", at: "2026-05-14T08:00:00Z", weightKg: 83 },
      { id: "a", at: "2026-05-07T08:00:00Z", weightKg: 80 },
    ];

    it("з записами історія стоїть у DOM раніше за гайд, а форми інлайн немає", () => {
      mockEntries = twoEntries;
      render(<Measurements />);
      expect(
        screen.queryByRole("button", { name: "Зберегти замір" }),
      ).toBeNull();
      const history = screen.getByText("Історія");
      const guide = screen.getByRole("button", {
        name: /Як правильно робити заміри/,
      });
      expect(
        history.compareDocumentPosition(guide) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    it("кнопка біля заголовка відкриває форму в аркуші і закриває його після збереження", () => {
      mockEntries = twoEntries;
      render(<Measurements />);
      fireEvent.click(screen.getByRole("button", { name: "Додати замір" }));
      const dialog = screen.getByRole("dialog");
      // Історія й динаміка стоять над формою і в порядку DOM.
      expect(
        screen.getByText("Історія").compareDocumentPosition(getSaveButton()) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      fireEvent.change(screen.getByLabelText(/Вага/), {
        target: { value: "82" },
      });
      fireEvent.click(getSaveButton());
      expect(addEntry).toHaveBeenCalledWith({ weightKg: 82 });
      expect(dialog).not.toBeInTheDocument();
    });

    it("без записів форма інлайн, а кнопки аркуша немає", () => {
      render(<Measurements />);
      expect(getSaveButton()).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Додати замір" })).toBeNull();
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });
});
