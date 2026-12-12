// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const markMock = vi.hoisted(() => vi.fn());
vi.mock("../../../shared/api", () => ({
  apiClient: { finyk: { markReceiptPantryApplied: markMock } },
}));

import {
  isReceiptPantryApplied,
  markReceiptPantryApplied,
} from "./receiptPantry";
import {
  isReceiptAppliedAnywhere,
  reportReceiptPantryApplied,
} from "./receiptPantryServerMark";

beforeEach(() => {
  localStorage.clear();
  markMock.mockReset();
});

describe("isReceiptAppliedAnywhere", () => {
  it("false без жодної позначки", () => {
    expect(isReceiptAppliedAnywhere({ id: 5 })).toBe(false);
    expect(isReceiptAppliedAnywhere({ id: 5, pantryAppliedAt: null })).toBe(
      false,
    );
  });

  it("true за локальною позначкою", () => {
    markReceiptPantryApplied(5);
    expect(isReceiptAppliedAnywhere({ id: 5 })).toBe(true);
  });

  it("серверна позначка з іншого пристрою переноситься в локальну", () => {
    expect(isReceiptPantryApplied(7)).toBe(false);
    expect(
      isReceiptAppliedAnywhere({
        id: 7,
        pantryAppliedAt: "2026-12-05T10:00:00.000Z",
      }),
    ).toBe(true);
    expect(isReceiptPantryApplied(7)).toBe(true);
  });
});

describe("reportReceiptPantryApplied", () => {
  it("шле позначку на сервер", () => {
    markMock.mockResolvedValue({
      pantryAppliedAt: "2026-12-05T10:00:00.000Z",
      alreadyApplied: false,
    });
    reportReceiptPantryApplied(9);
    expect(markMock).toHaveBeenCalledWith(9);
  });

  it("збій запиту не кидає назовні", async () => {
    markMock.mockRejectedValue(new Error("offline"));
    expect(() => reportReceiptPantryApplied(9)).not.toThrow();
    await Promise.resolve();
  });
});
