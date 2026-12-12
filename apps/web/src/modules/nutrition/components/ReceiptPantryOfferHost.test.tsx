// @vitest-environment jsdom
/**
 * `ReceiptPantryOfferHost`: пропозиція «додати в комору» лише коли Їжа
 * увімкнена, у чеку є їстівне і чек ще не застосовано.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render } from "@testing-library/react";

const h = vi.hoisted(() => ({
  info: vi.fn(),
  active: ["nutrition", "finyk"] as string[],
  applied: false,
}));

vi.mock("@shared/hooks/useToast", () => ({
  useToast: () => ({ info: h.info }),
}));
vi.mock("@shared/lib/modules/moduleFacts", () => ({
  readActiveModules: () => h.active,
}));
vi.mock("../lib/receiptPantry", async (orig) => ({
  ...(await orig<typeof import("../lib/receiptPantry")>()),
  isReceiptPantryApplied: () => h.applied,
}));

import { emitHubBus, __resetHubBusForTests } from "@shared/lib/modules/hubBus";
import ReceiptPantryOfferHost from "./ReceiptPantryOfferHost";

const receipt = {
  id: 3,
  store: "АТБ",
  purchasedAt: "2026-12-03T10:00:00Z",
  items: [{ id: 1, name: "Хліб", qty: 1, priceKopiykas: 3000 }],
};

beforeEach(() => {
  h.info.mockClear();
  h.active = ["nutrition", "finyk"];
  h.applied = false;
  render(<ReceiptPantryOfferHost />);
});
afterEach(() => __resetHubBusForTests());

const emit = () => act(() => emitHubBus("receiptPantryOffer", { receipt }));

describe("ReceiptPantryOfferHost", () => {
  it("пропонує однією дією з можливістю закрити", () => {
    emit();
    expect(h.info).toHaveBeenCalledTimes(1);
    const action = h.info.mock.calls[0]?.[2] as {
      label: string;
      dismissLabel: string;
    };
    expect(action.label).toBe("Додати");
    expect(action.dismissLabel).toBe("Не зараз");
  });

  it("не пропонує, коли Їжа вимкнена", () => {
    h.active = ["finyk"];
    emit();
    expect(h.info).not.toHaveBeenCalled();
  });

  it("не пропонує вдруге для застосованого чека", () => {
    h.applied = true;
    emit();
    expect(h.info).not.toHaveBeenCalled();
  });
});
