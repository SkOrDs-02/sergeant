// @vitest-environment jsdom
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReceiptBankMatch } from "@sergeant/api-client";
import { ApiError } from "@shared/api";
import { ReceiptBankMatchCard } from "./ReceiptBankMatchCard";
import { useReceiptBankMatches } from "./useReceiptBankMatches";

const api = vi.hoisted(() => ({
  getReceiptBankMatches: vi.fn(),
  decideReceiptBankMatch: vi.fn(),
  undoReceiptBankMatch: vi.fn(),
}));
const flush = vi.hoisted(() => vi.fn());

vi.mock("@shared/api", async (original) => ({
  ...(await original<object>()),
  apiClient: { finyk: api },
}));
vi.mock("../../../../core/auth/AuthContext", () => ({
  useAuthOptional: () => ({ user: { id: "u" } }),
}));
vi.mock("../../../../core/syncEngine/flushBeforeLogout", () => ({
  flushPendingSyncOpsBeforeLogout: flush,
}));
vi.mock("@shared/lib/modules/cloudPullRequest", () => ({
  requestCloudPull: () => Promise.resolve(),
}));

const match: ReceiptBankMatch = {
  receiptId: 7,
  store: "Зерно",
  totalKopiykas: 8_000,
  purchasedAt: "2027-01-08T10:00:00.000Z",
  timeKnown: true,
  expenseId: "expense",
  expenseUpdatedAt: "2027-01-08T10:00:01.000Z",
  candidates: [
    {
      monoTxId: "tx-1",
      time: "2027-01-08T10:01:00.000Z",
      description: "Zerno",
    },
  ],
};
const two: ReceiptBankMatch = {
  ...match,
  candidates: [
    ...match.candidates,
    {
      monoTxId: "tx-2",
      time: "2027-01-08T10:02:00.000Z",
      description: "Zerno",
    },
  ],
};

const toast = {
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  show: vi.fn(),
};
const onLinked = vi.fn();
let mono: Parameters<typeof useReceiptBankMatches>[2];

function Host({ showBalance = true }: { showBalance?: boolean }) {
  const bank = useReceiptBankMatches(
    toast as never,
    { recordReceiptLink: onLinked },
    mono,
  );
  const split = bank.splitFor("merged-tx");
  return (
    <>
      {bank.visible.map((m) => (
        <ReceiptBankMatchCard
          key={m.expenseId}
          match={m}
          api={bank}
          showBalance={showBalance}
        />
      ))}
      <p>{bank.maybeDoubled("manual_expense") ? "позначено" : "чисто"}</p>
      {split && <button onClick={split}>розділити</button>}
    </>
  );
}

function show(
  matches: ReceiptBankMatch[],
  merged: { receiptId: number; monoTxId: string }[] = [],
  showBalance = true,
) {
  api.getReceiptBankMatches.mockResolvedValue({ matches, merged });
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <Host showBalance={showBalance} />
    </QueryClientProvider>,
  );
}

async function press(name: string | RegExp) {
  const button = await screen.findByRole("button", { name });
  await act(async () => {
    fireEvent.click(button);
  });
}

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  mono = undefined;
  flush.mockResolvedValue({ pending: 0, unknown: false });
  api.decideReceiptBankMatch.mockResolvedValue({
    link: { txKind: "mono", txRef: "tx-1" },
  });
});

describe("«Схоже, це та сама покупка»", () => {
  it("«Та сама покупка» шле версію витрати, переносить чек і дає скасувати", async () => {
    show([match]);
    expect(await screen.findByText("Схоже, це та сама покупка")).toBeVisible();
    expect(screen.getByText(/зменшаться на 80 ₴/)).toBeVisible();
    expect(screen.getByText("позначено")).toBeVisible();
    await press("Та сама покупка");
    await waitFor(() =>
      expect(api.decideReceiptBankMatch).toHaveBeenCalledWith(7, {
        monoTxId: "tx-1",
        decision: "same",
        expenseId: "expense",
        expenseUpdatedAt: match.expenseUpdatedAt,
      }),
    );
    await waitFor(() => expect(onLinked).toHaveBeenCalledWith("tx-1", 7));
    expect(toast.show).toHaveBeenCalled();
    expect(api.getReceiptBankMatches).toHaveBeenCalledTimes(2);
  });

  it("кілька кандидатів: вибір у рядку, «Жодна» відповідає на всі", async () => {
    show([two]);
    expect(await screen.findByText("Яка операція з цього чека?")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Та сама покупка" }),
    ).toBeNull();
    await press(/Обрати: Zerno, .*12:02/);
    await waitFor(() =>
      expect(api.decideReceiptBankMatch.mock.calls[0]![1]).toMatchObject({
        monoTxId: "tx-2",
        decision: "same",
      }),
    );
    api.decideReceiptBankMatch.mockClear();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Жодна" })).toBeEnabled(),
    );
    await press("Жодна");
    await waitFor(() =>
      expect(
        api.decideReceiptBankMatch.mock.calls.map((c) => [
          c[1].monoTxId,
          c[1].decision,
        ]),
      ).toEqual([
        ["tx-1", "different"],
        ["tx-2", "different"],
      ]),
    );
  });

  describe("та сама назва й хвилина", () => {
    const twins: ReceiptBankMatch = {
      ...two,
      candidates: two.candidates.map((c) => ({
        ...c,
        time: match.purchasedAt,
      })),
    };
    const loaded = (accounts: object[]) =>
      ({
        realTx: [
          { id: "tx-1", accountId: "acc-9999" },
          { id: "tx-2", accountId: "acc-8888" },
        ],
        accounts,
      }) as never;
    const names = async () =>
      (await screen.findAllByRole("button", { name: /^Обрати: / })).map((b) =>
        b.getAttribute("aria-label")!.replaceAll("\u00a0", " "),
      );
    const black = (id: string, maskedPan?: string[]) => ({
      id,
      type: "black",
      maskedPan,
    });

    it("рядки розрізняє рахунок, зокрема з прихованими сумами", async () => {
      mono = loaded([
        black("acc-9999", ["5375****1234"]),
        { id: "acc-8888", type: "white" },
      ]);
      show([twins], [], false);
      expect(await names()).toEqual([
        expect.stringMatching(/12:00 · Чорна • 1234$/),
        expect.stringMatching(/12:00 · Біла$/),
      ]);
    });

    it("рахунок невідомий: хвіст внутрішнього id не показуємо", async () => {
      mono = loaded([]);
      show([twins]);
      for (const name of await names()) expect(name).toMatch(/12:00$/);
      expect(document.body.textContent).not.toMatch(/9999|8888/);
    });

    it("дві картки з однаковим підписом: підпису немає, «Пізніше» є", async () => {
      mono = loaded([black("acc-9999"), black("acc-8888")]);
      show([twins]);
      for (const name of await names()) expect(name).toMatch(/12:00$/);
      expect(screen.getByRole("button", { name: "Пізніше" })).toBeVisible();
    });

    it("хвилини різні: рахунку немає", async () => {
      mono = loaded([black("acc-9999", ["5375****1234"])]);
      show([two]);
      for (const name of await names()) expect(name).toMatch(/12:0[12]$/);
    });
  });

  it("час чека не прочитано: лише день; приховані суми не видно", async () => {
    show([{ ...match, timeKnown: false }], [], false);
    expect(await screen.findByText(/^Чек · /)).not.toHaveTextContent(":");
    expect(document.body.textContent).not.toContain("80");
  });

  it("«Пізніше» ховає картку, позначка лишається", async () => {
    const { unmount } = show([match]);
    await press("Пізніше");
    expect(screen.queryByText("Схоже, це та сама покупка")).toBeNull();
    expect(screen.getByText("позначено")).toBeVisible();
    unmount();
    show([match]);
    await screen.findByText("позначено");
    expect(screen.queryByText("Схоже, це та сама покупка")).toBeNull();
  });

  it("правки ще не поїхали: на сервер не йдемо, пропонуємо повторити", async () => {
    flush.mockResolvedValue({ pending: 1, unknown: false });
    show([match]);
    await press("Та сама покупка");
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining("Немає звʼязку"),
        undefined,
        expect.objectContaining({ label: "Повторити" }),
      ),
    );
    expect(api.decideReceiptBankMatch).not.toHaveBeenCalled();
  });

  it("запис змінився: пояснюємо й перечитуємо список", async () => {
    api.decideReceiptBankMatch.mockRejectedValue(
      new ApiError({
        kind: "http",
        message: "conflict",
        status: 409,
        body: { code: "RECEIPT_BANK_MATCH_STALE" },
        url: "/x",
      }),
    );
    show([match]);
    await press("Дві покупки");
    await waitFor(() =>
      expect(toast.info).toHaveBeenCalledWith(
        "Записи змінились. Перевір ще раз.",
      ),
    );
    expect(toast.error).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(api.getReceiptBankMatches).toHaveBeenCalledTimes(2),
    );
  });

  it("обʼєднану операцію можна розділити пізніше", async () => {
    api.undoReceiptBankMatch.mockResolvedValue({
      link: { txKind: "manual", txRef: "new" },
    });
    show([], [{ receiptId: 7, monoTxId: "merged-tx" }]);
    await press("розділити");
    await waitFor(() =>
      expect(api.undoReceiptBankMatch).toHaveBeenCalledWith(7, "merged-tx"),
    );
    await waitFor(() => expect(onLinked).toHaveBeenCalledWith("new", 7));
  });
});
