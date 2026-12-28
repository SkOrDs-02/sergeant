// @vitest-environment jsdom
/** Status: Active. */
import { afterEach, expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BalanceReview } from "./BalanceReview";
const { transactions } = vi.hoisted(() => ({ transactions: vi.fn() }));
vi.mock("@shared/api", () => ({ monoWebhookApi: { transactions } }));
afterEach(() => transactions.mockReset());
const entry = {
  monoAccountId: "card",
  monoTxId: "tx",
  balance: 112050,
  description: "Магазин",
  time: "2026-12-20T15:52:00Z",
  currencyCode: 980,
  hold: false,
};
function mount(showBalance = true) {
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <BalanceReview
        accountId="card"
        balance={124050}
        symbol="₴"
        seen="2026-12-20T16:04:00Z"
        showBalance={showBalance}
      />
    </QueryClientProvider>,
  );
  return client;
}
it("звіряє фінальний залишок без фільтрів і прибирає попередження після оновлення", async () => {
  transactions
    .mockResolvedValueOnce({
      data: [
        { ...entry, balance: null },
        { ...entry, monoAccountId: "another" },
      ],
      nextCursor: "older",
    })
    .mockResolvedValueOnce({ data: [entry] })
    .mockResolvedValue({ data: [{ ...entry, balance: 124050 }] });
  mount();
  fireEvent.click(await screen.findByText(/Розібратися/));
  expect(transactions.mock.calls[1]?.[0]).toEqual({
    accountId: "card",
    limit: 20,
    cursor: "older",
  });
  expect(screen.getByText(/Різниця/)).toHaveTextContent(/120,00/);
  expect(screen.getByText("Магазин")).toBeInTheDocument();
  expect(screen.getByText(/Синхронізувати історію/)).toBeInTheDocument();
  fireEvent.click(screen.getByText("Оновити дані"));
  expect(await screen.findByText("Залишки збігаються")).toBeInTheDocument();
  expect(screen.queryByText(/Розібратися/)).toBeNull();
  expect(screen.queryByText(/Синхронізувати історію/)).toBeNull();
});
it.each([
  ["в обробці", { hold: true }],
  ["в іншій валюті", { currencyCode: 840 }],
])(
  "не попереджає, коли знімок пояснює найсвіжіша операція %s",
  async (_label, patch) => {
    transactions.mockResolvedValue({
      data: [
        {
          ...entry,
          ...patch,
          monoTxId: "newest",
          time: "2026-12-20T16:04:00Z",
          balance: 124050,
        },
        entry,
      ],
    });
    const client = mount();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(transactions).toHaveBeenCalled();
    expect(screen.queryByText(/Розібратися/)).toBeNull();
  },
);
it("приховує опис і суми у приватному режимі", async () => {
  transactions.mockResolvedValue({ data: [entry] });
  mount(false);
  fireEvent.click(await screen.findByText(/Розібратися/));
  expect(screen.getByText(/Різниця/)).toHaveTextContent("••••");
  expect(screen.queryByText("Магазин")).toBeNull();
});
it.each([false, true])(
  "не попереджає за відсутності опори або збігу у граничну секунду (%s)",
  async (tied) => {
    transactions
      .mockResolvedValueOnce({
        data: tied ? [entry] : [],
        nextCursor: tied ? "tie" : null,
      })
      .mockResolvedValue({
        data: [{ ...entry, monoTxId: "tie", balance: 124050 }],
      });
    const client = mount();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(transactions).toHaveBeenCalledTimes(tied ? 2 : 1);
    expect(screen.queryByText(/Розібратися/)).toBeNull();
  },
);
