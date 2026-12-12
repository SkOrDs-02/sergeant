// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ManualAsset } from "@sergeant/finyk-domain/domain/assets";
import { OvdpCountPrompt, parseOvdpSoldCount } from "./OvdpCountPrompt";

afterEach(cleanup);

const asset = {
  id: "a1",
  name: "ОВДП",
  kind: "ovdp",
  currency: "UAH",
  ovdp: {
    nominalMinor: 100_000,
    couponRatePct: 15,
    couponsPerYear: 2,
    taxPct: 0,
    maturityDate: "2030-01-01",
    firstCouponDate: "2026-01-01",
  },
  events: [
    {
      id: "b",
      type: "contribution",
      date: "2026-01-01",
      amountMinor: 1_000_000,
      count: 10,
    },
    { id: "w", type: "withdrawal", date: "2026-03-01", amountMinor: 460_000 },
  ],
} as unknown as ManualAsset;

describe("parseOvdpSoldCount", () => {
  it("ціле від 1 до max", () => {
    expect(parseOvdpSoldCount("4", 10)).toBe(4);
    expect(parseOvdpSoldCount("0", 10)).toBeNull();
    expect(parseOvdpSoldCount("11", 10)).toBeNull();
    expect(parseOvdpSoldCount("2.5", 10)).toBeNull();
    expect(parseOvdpSoldCount("", 10)).toBeNull();
  });
});

describe("OvdpCountPrompt", () => {
  it("просить кількість у нерозпізнаному поверненні й зберігає її", () => {
    const onSave = vi.fn();
    const ev = asset.events?.[1];
    if (!ev) throw new Error("fixture");
    render(<OvdpCountPrompt asset={asset} event={ev} onSave={onSave} />);
    expect(
      screen.getByText("Вкажи, скільки облігацій продано"),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Продано облігацій"), {
      target: { value: "11" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Зберегти кількість" }));
    expect(onSave).not.toHaveBeenCalled();
    expect(
      screen.getByText("Введи ціле число від 1 до 10."),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Продано облігацій"), {
      target: { value: "4" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Зберегти кількість" }));
    expect(onSave).toHaveBeenCalledWith(4);
  });

  it("нічого не показує для події з кількістю", () => {
    const ev = { ...(asset.events?.[1] as object), count: 4 } as never;
    const { container } = render(
      <OvdpCountPrompt asset={asset} event={ev} onSave={vi.fn()} />,
    );
    expect(container.firstChild).toBeNull();
  });
});
