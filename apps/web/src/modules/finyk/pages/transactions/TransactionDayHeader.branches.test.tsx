// @vitest-environment jsdom
/**
 * Branch coverage for TransactionDayHeader — collapse toggle, totals, colours.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { getKyivDayKey } from "@shared/lib/time/kyivTime";
import { TransactionDayHeader } from "./TransactionDayHeader";

const KYIV = new Date("2026-06-15T09:00:00Z");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(KYIV);
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe("TransactionDayHeader (branches)", () => {
  const todayKey = () => getKyivDayKey(KYIV);

  it("renders 'Сьогодні' for today's day key", () => {
    render(
      <TransactionDayHeader
        dayKey={todayKey()}
        collapsed={false}
        summary={{ total: -5000, count: 2, statCount: 2 }}
        showTotal
        onToggle={vi.fn()}
      />,
    );
    expect(screen.getByText(/Сьогодні/)).toBeInTheDocument();
  });

  it("calls onToggle with dayKey when header is clicked", () => {
    const onToggle = vi.fn();
    const key = todayKey();
    render(
      <TransactionDayHeader
        dayKey={key}
        collapsed={false}
        summary={{ total: 0, count: 0, statCount: 0 }}
        showTotal={false}
        onToggle={onToggle}
      />,
    );
    fireEvent.click(screen.getByRole("button"));
    expect(onToggle).toHaveBeenCalledWith(key);
  });

  it("sets aria-expanded=false when collapsed", () => {
    render(
      <TransactionDayHeader
        dayKey={todayKey()}
        collapsed
        summary={{ total: 10000, count: 1, statCount: 1 }}
        showTotal
        onToggle={vi.fn()}
      />,
    );
    expect(screen.getByRole("button")).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("sets aria-expanded=true when expanded", () => {
    render(
      <TransactionDayHeader
        dayKey={todayKey()}
        collapsed={false}
        summary={{ total: 10000, count: 1, statCount: 1 }}
        showTotal
        onToggle={vi.fn()}
      />,
    );
    expect(screen.getByRole("button")).toHaveAttribute("aria-expanded", "true");
  });

  it("hides day total when showTotal is false", () => {
    render(
      <TransactionDayHeader
        dayKey={todayKey()}
        collapsed={false}
        summary={{ total: 50000, count: 3, statCount: 3 }}
        showTotal={false}
        onToggle={vi.fn()}
      />,
    );
    expect(screen.queryByText(/\+/)).toBeNull();
    expect(screen.getByText(/· 3/)).toBeInTheDocument();
  });

  it("keeps signed positive totals in ink on today's tint", () => {
    const { container } = render(
      <TransactionDayHeader
        dayKey={todayKey()}
        collapsed={false}
        summary={{ total: 25000, count: 1, statCount: 1 }}
        showTotal
        onToggle={vi.fn()}
      />,
    );
    const total = container.querySelector(
      "span.shrink-0.tabular-nums.text-text",
    );
    expect(total).toHaveTextContent("+250,00");
    expect(container.querySelector(".text-success-strong")).toBeNull();
  });

  it("uses neutral text colour for non-positive totals", () => {
    const { container } = render(
      <TransactionDayHeader
        dayKey={todayKey()}
        collapsed={false}
        summary={{ total: -12000, count: 2, statCount: 2 }}
        showTotal
        onToggle={vi.fn()}
      />,
    );
    expect(container.querySelector(".text-text")).not.toBeNull();
    expect(container.querySelector(".text-success-strong")).toBeNull();
  });

  // WCAG 2.5.3 (axe label-content-name-mismatch): доступна назва починається
  // з видимого тексту; стан несе лише aria-expanded, без прихованого тексту.
  it("accessible name equals the visible text, state lives in aria-expanded", () => {
    render(
      <TransactionDayHeader
        dayKey={todayKey()}
        collapsed
        summary={{ total: -99050, count: 2, statCount: 2 }}
        showTotal
        onToggle={vi.fn()}
      />,
    );
    const button = screen.getByRole("button");
    expect(button).not.toHaveAttribute("aria-label");
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(button.textContent ?? "").toMatch(/^Сьогодні/);
    expect(button).toHaveAccessibleName(/^Сьогодні.*2.*990,50.*₴$/i);
    expect(button.textContent ?? "").not.toMatch(/розгорнути|згорнути/i);
  });
});
