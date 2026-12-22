// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { DebtCard } from "./DebtCard";

const base = { name: "Позика", emoji: "" };

describe("DebtCard: IW3", () => {
  it("переплата показується явно", () => {
    render(<DebtCard {...base} remaining={0} paid={10100} total={10000} />);
    expect(screen.getByText(/Сплачено/).textContent).toMatch(
      /10\s100.*з.*10\s000.*переплата.*100/,
    );
  });

  it("дебіторка: «Отримано», а не «Сплачено»", () => {
    render(
      <DebtCard {...base} isReceivable remaining={50} paid={50} total={100} />,
    );
    expect(screen.getByText(/Отримано/)).toBeInTheDocument();
    expect(screen.queryByText(/Сплачено/)).toBeNull();
  });

  it("погашений: статус, архів і повернення", () => {
    const onArchive = vi.fn();
    const { rerender } = render(
      <DebtCard
        {...base}
        remaining={0}
        paid={100}
        total={100}
        onArchive={onArchive}
        onAddPayment={vi.fn()}
      />,
    );
    expect(screen.getByText("Погашено")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { expanded: false }));
    expect(screen.queryByText("Внести платіж")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /в архів/ }));
    expect(onArchive).toHaveBeenCalled();
    const onRestore = vi.fn();
    rerender(
      <DebtCard
        {...base}
        remaining={0}
        paid={100}
        total={100}
        archived
        onRestore={onRestore}
        onArchive={onArchive}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Повернути/ }));
    expect(onRestore).toHaveBeenCalled();
  });

  it("кнопки платежу для боргу й дебіторки", () => {
    const { rerender } = render(
      <DebtCard
        {...base}
        remaining={5}
        paid={0}
        total={5}
        onAddPayment={vi.fn()}
      />,
    );
    expect(screen.getByText("Внести платіж")).toBeInTheDocument();
    rerender(
      <DebtCard
        {...base}
        isReceivable
        remaining={5}
        paid={0}
        total={5}
        onAddPayment={vi.fn()}
      />,
    );
    expect(screen.getByText("Отримав платіж")).toBeInTheDocument();
  });

  it("термін: сьогодні / прострочено, погашеному нагадування не потрібне", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-10T12:00:00+03:00"));
    const { rerender } = render(
      <DebtCard
        {...base}
        remaining={5}
        paid={0}
        total={5}
        dueDate="2026-06-10"
      />,
    );
    expect(screen.getByText(/Термін сьогодні/)).toBeInTheDocument();
    rerender(
      <DebtCard
        {...base}
        remaining={5}
        paid={0}
        total={5}
        dueDate="2026-06-05"
      />,
    );
    expect(screen.getByText(/Прострочено на 5 дн/)).toBeInTheDocument();
    rerender(
      <DebtCard
        {...base}
        remaining={0}
        paid={5}
        total={5}
        dueDate="2026-06-05"
      />,
    );
    expect(screen.queryByText(/Прострочено/)).toBeNull();
    vi.useRealTimers();
  });

  it("у прихованому режимі переплата замаскована", () => {
    render(
      <DebtCard
        {...base}
        remaining={0}
        paid={110}
        total={100}
        showBalance={false}
      />,
    );
    expect(document.body.textContent).not.toMatch(/переплата/);
    expect(document.body.textContent).toContain("••••");
  });
});
