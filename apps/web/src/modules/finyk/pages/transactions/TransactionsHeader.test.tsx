// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import {
  TransactionsHeader,
  TransactionsListActions,
} from "./TransactionsHeader";

afterEach(() => cleanup());

function renderHeader(
  overrides: Partial<Parameters<typeof TransactionsHeader>[0]> = {},
) {
  const goMonth = vi.fn();
  const exitSelectMode = vi.fn();
  const setSelectMode = vi.fn();
  const onToggleSearch = vi.fn();

  render(
    <TransactionsHeader
      monthLabel="червень 2026 р."
      isCurrentMonth={false}
      goMonth={goMonth}
      selectMode={false}
      exitSelectMode={exitSelectMode}
      setSelectMode={setSelectMode}
      searchOpen={false}
      onToggleSearch={onToggleSearch}
      {...overrides}
    />,
  );

  return { goMonth, exitSelectMode, setSelectMode, onToggleSearch };
}

function renderActions(
  overrides: Partial<Parameters<typeof TransactionsListActions>[0]> = {},
) {
  const setShowHidden = vi.fn();
  const onExportCsv = vi.fn();
  const view = (extra = {}) => (
    <TransactionsListActions
      showHidden={false}
      setShowHidden={setShowHidden}
      hiddenCount={0}
      onExportCsv={onExportCsv}
      exportCount={0}
      {...overrides}
      {...extra}
    />
  );
  const { rerender, container } = render(view());
  return {
    setShowHidden,
    onExportCsv,
    container,
    update: (extra: object) => rerender(view(extra)),
  };
}

describe("TransactionsHeader", () => {
  it("renders the month label between prev/next navigation buttons", () => {
    renderHeader({ monthLabel: "травень 2026 р." });
    expect(screen.getByText("травень 2026 р.")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Попередній місяць" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Наступний місяць" }),
    ).toBeInTheDocument();
  });

  it("calls goMonth(-1) / goMonth(1) when month navigation buttons are clicked", () => {
    const { goMonth } = renderHeader();
    fireEvent.click(screen.getByRole("button", { name: "Попередній місяць" }));
    fireEvent.click(screen.getByRole("button", { name: "Наступний місяць" }));
    expect(goMonth).toHaveBeenCalledWith(-1);
    expect(goMonth).toHaveBeenCalledWith(1);
  });

  it("тап по назві місяця відкриває вибір місяця (спільний PeriodNav)", () => {
    const { goMonth } = renderHeader({
      monthLabel: "Квітень 2026 р.",
      monthsBack: 2,
      recentMonths: ["Червень 2026 р.", "Травень 2026 р.", "Квітень 2026 р."],
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Обрати період: Квітень 2026 р." }),
    );
    fireEvent.click(screen.getByRole("radio", { name: "Червень 2026 р." }));
    expect(goMonth).toHaveBeenCalledWith(2);
  });

  it("disables the next-month button on the current month", () => {
    renderHeader({ isCurrentMonth: true });
    expect(
      screen.getByRole("button", { name: "Наступний місяць" }),
    ).toBeDisabled();
  });

  it("shows the hidden toggle when hiddenCount > 0", () => {
    renderActions({ hiddenCount: 3 });
    expect(screen.getByText("3 приховані")).toBeInTheDocument();
  });

  it("без прихованих і без операцій рядка дій немає", () => {
    const { container } = renderActions();
    expect(container).toBeEmptyDOMElement();
  });

  it("експорт вивантажує видимі операції", () => {
    const { onExportCsv } = renderActions({ exportCount: 4 });
    fireEvent.click(
      screen.getByRole("button", { name: "Експорт операцій у CSV: 4" }),
    );
    expect(onExportCsv).toHaveBeenCalledTimes(1);
  });

  it("toggles showHidden via setShowHidden when the hidden button is clicked", () => {
    const { setShowHidden } = renderActions({ hiddenCount: 2 });
    fireEvent.click(screen.getByText("2 приховані"));
    expect(setShowHidden).toHaveBeenCalledTimes(1);
    expect(typeof setShowHidden.mock.calls[0]?.[0]).toBe("function");
  });

  it("replaces the header with close, count and select-all while select mode is active", () => {
    const { exitSelectMode } = renderHeader({
      selectMode: true,
    });
    expect(
      screen.queryByRole("button", { name: "Попередній місяць" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Вибрати кілька" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Вийти з вибору" }));
    expect(exitSelectMode).toHaveBeenCalledTimes(1);
  });

  it("enters select mode via the «Вибрати кілька» icon", () => {
    const { setSelectMode } = renderHeader();
    fireEvent.click(screen.getByRole("button", { name: "Вибрати кілька" }));
    expect(setSelectMode).toHaveBeenCalledWith(true);
  });

  it("shows the inline hint while select mode is active and nothing is selected", () => {
    renderHeader({ selectMode: true, selectedCount: 0 });
    expect(screen.getByText("Обери операції")).toBeInTheDocument();
  });

  it("hides the inline hint once at least one row is selected", () => {
    renderHeader({ selectMode: true, selectedCount: 2 });
    expect(screen.queryByText("Обери операції")).not.toBeInTheDocument();
    expect(screen.getByText("Обрано 2")).toBeInTheDocument();
  });

  it("«Обрати всі» кличе колбек", () => {
    const onSelectAll = vi.fn();
    renderHeader({ selectMode: true, onSelectAll });
    fireEvent.click(screen.getByRole("button", { name: "Обрати всі" }));
    expect(onSelectAll).toHaveBeenCalledTimes(1);
  });

  it("значок лупи каже, чи відкрито рядок пошуку", () => {
    const { onToggleSearch } = renderHeader();
    const search = screen.getByRole("button", { name: "Пошук операцій" });
    expect(search).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(search);
    expect(onToggleSearch).toHaveBeenCalledTimes(1);
    cleanup();
    renderHeader({ searchOpen: true });
    expect(
      screen.getByRole("button", { name: "Закрити пошук" }),
    ).toHaveAttribute("aria-expanded", "true");
  });

  it("множина «прихованих» і повні слова в кнопці", () => {
    const { update } = renderActions({ hiddenCount: 1 });
    expect(screen.getByText("1 прихована")).toBeInTheDocument();
    update({ hiddenCount: 5 });
    expect(screen.getByText("5 прихованих")).toBeInTheDocument();
    update({ hiddenCount: 5, showHidden: true });
    expect(screen.getByText("Сховати приховані")).toBeInTheDocument();
  });
});
