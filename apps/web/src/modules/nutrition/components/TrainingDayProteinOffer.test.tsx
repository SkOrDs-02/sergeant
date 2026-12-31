/** @vitest-environment jsdom */
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  patch: vi.fn(() => true),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("../lib/nutritionStorage", () => ({ patchNutritionPrefs: m.patch }));
vi.mock("@shared/hooks/useToast", () => ({ useToast: () => m.toast }));
import { TrainingDayProteinOffer } from "./TrainingDayProteinOffer";

const offer = () => screen.queryByTestId("training-day-protein-offer");

describe("TrainingDayProteinOffer", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    m.patch.mockReturnValue(true);
  });

  it("«Увімкнути» вмикає тумблер і більше не питає", () => {
    const view = render(<TrainingDayProteinOffer offerG={25} />);
    fireEvent.click(screen.getByRole("button", { name: "Увімкнути" }));
    expect(m.patch).toHaveBeenCalledWith({ trainingDayProteinEnabled: true });
    expect(m.toast.success).toHaveBeenCalled();
    view.unmount();
    render(<TrainingDayProteinOffer offerG={25} />);
    expect(offer()).toBeNull();
  });
  it("«Не треба» нічого не пише і більше не питає", () => {
    const view = render(<TrainingDayProteinOffer offerG={25} />);
    fireEvent.click(screen.getByRole("button", { name: "Не треба" }));
    expect(m.patch).not.toHaveBeenCalled();
    view.unmount();
    render(<TrainingDayProteinOffer offerG={25} />);
    expect(offer()).toBeNull();
  });
  it("запис не вдався: пропозиція лишається", () => {
    m.patch.mockReturnValue(false);
    render(<TrainingDayProteinOffer offerG={25} />);
    fireEvent.click(screen.getByRole("button", { name: "Увімкнути" }));
    expect(m.toast.error).toHaveBeenCalled();
    expect(offer()).toBeTruthy();
  });
  it("без надбавки мовчить", () => {
    render(<TrainingDayProteinOffer offerG={0} />);
    expect(offer()).toBeNull();
  });
});
