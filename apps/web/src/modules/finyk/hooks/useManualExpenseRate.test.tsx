// @vitest-environment jsdom
// Status: Active.
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toKyivISODate } from "@sergeant/shared";
import { shiftDayKey } from "@sergeant/finyk-domain/domain/weekSlices";
import { useManualExpenseRate } from "./useManualExpenseRate";

const { getNbuRates, auth } = vi.hoisted(() => ({
  getNbuRates: vi.fn(),
  auth: { isLoading: false, user: { id: "test-user" } },
}));
vi.mock("@shared/api", () => ({ apiClient: { finyk: { getNbuRates } } }));
vi.mock("../../../core/auth/AuthContext", () => ({
  useAuthOptional: () => auth,
}));

const date = "2026-10-01";
const nbuResponse = (uahPerUnit: number, day = date, currencyCode = 840) => ({
  rates: [{ date: day, sourceDate: day, uahPerUnit, currencyCode }],
});

function setup(initial = { currency: "USD", date, rate: "", rateOn: "" }) {
  const setValue = vi.fn();
  const hook = renderHook(
    (fields) => useManualExpenseRate({ ...fields, setValue }),
    {
      initialProps: initial,
    },
  );
  return { ...hook, setValue };
}

describe("useManualExpenseRate", () => {
  beforeEach(() => {
    auth.isLoading = false;
    getNbuRates.mockReset();
  });

  it("чекає завершення відновлення сесії перед запитом", async () => {
    auth.isLoading = true;
    getNbuRates.mockResolvedValue(nbuResponse(44));
    const initial = { currency: "USD", date, rate: "", rateOn: "" };
    const { rerender, setValue } = setup(initial);
    expect(getNbuRates).not.toHaveBeenCalled();
    expect(setValue).not.toHaveBeenCalled();
    auth.isLoading = false;
    rerender(initial);
    await waitFor(() =>
      expect(setValue).toHaveBeenCalledWith("rate", "44", {
        shouldValidate: true,
      }),
    );
    expect(getNbuRates).toHaveBeenCalledExactlyOnceWith({
      pairs: [{ currencyCode: 840, date }],
    });
  });

  it("підставляє вчорашній курс, коли сьогоднішнього ще немає", async () => {
    const today = toKyivISODate();
    const yesterday = shiftDayKey(today, -1);
    getNbuRates.mockResolvedValue(nbuResponse(43, yesterday));
    const { setValue } = setup({
      currency: "USD",
      date: "",
      rate: "",
      rateOn: "",
    });
    await waitFor(() =>
      expect(setValue).toHaveBeenCalledWith("rateOn", yesterday),
    );
    expect(setValue).toHaveBeenCalledWith("rate", "43", {
      shouldValidate: true,
    });
    expect(getNbuRates).toHaveBeenCalledExactlyOnceWith({
      pairs: [
        { currencyCode: 840, date: today },
        { currencyCode: 840, date: yesterday },
      ],
    });
  });

  it("після зміни дати не використовує попередній курс, якщо на нову дату курсу немає", async () => {
    const initial = { currency: "USD", date, rate: "42", rateOn: date };
    getNbuRates.mockResolvedValue({ rates: [] });
    const { rerender, setValue } = setup(initial);
    expect(getNbuRates).not.toHaveBeenCalled();
    rerender({ ...initial, date: "2026-10-02" });
    await waitFor(() => expect(setValue).toHaveBeenCalledWith("rateOn", "own"));
    expect(setValue).toHaveBeenCalledWith("rate", "", {
      shouldValidate: false,
    });
    expect(setValue).not.toHaveBeenCalledWith("rate", "42", expect.anything());
  });

  it("відкидає застарілу відповідь після повернення до тієї самої валюти", async () => {
    let resolveOld!: (response: ReturnType<typeof nbuResponse>) => void;
    const old = new Promise<ReturnType<typeof nbuResponse>>((resolve) => {
      resolveOld = resolve;
    });
    getNbuRates
      .mockReturnValueOnce(old)
      .mockResolvedValueOnce(nbuResponse(50, date, 978))
      .mockResolvedValueOnce(nbuResponse(45));
    const initial = { currency: "USD", date, rate: "", rateOn: "" };
    const { rerender, setValue } = setup(initial);
    await waitFor(() => expect(getNbuRates).toHaveBeenCalledTimes(1));
    rerender({ ...initial, currency: "EUR" });
    await waitFor(() => expect(getNbuRates).toHaveBeenCalledTimes(2));
    rerender(initial);
    await waitFor(() =>
      expect(setValue).toHaveBeenCalledWith("rate", "45", {
        shouldValidate: true,
      }),
    );
    expect(getNbuRates).toHaveBeenCalledTimes(3);
    setValue.mockClear();
    await act(async () => resolveOld(nbuResponse(41)));
    expect(setValue).not.toHaveBeenCalled();
  });
});
