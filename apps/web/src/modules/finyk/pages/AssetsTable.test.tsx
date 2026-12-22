// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { AssetsNetworthCard } from "./AssetsNetworthCard";
import { AssetsTable } from "./AssetsTable";

vi.mock("./AssetsAssetsSection", () => ({
  AssetsAssetsSection: () => <div data-testid="assets-section">assets</div>,
}));
vi.mock("./AssetsLiabilitiesSection", () => ({
  AssetsLiabilitiesSection: () => (
    <div data-testid="liabilities-section">liabilities</div>
  ),
}));

vi.mock("./AssetsReceivables", () => ({
  AssetsReceivables: () => <div data-testid="receivables-section" />,
}));

/** Кут «Додати» → рядок аркуша джерел (redesign v3.2, позиції 02-03). */
function openAdd(row: RegExp) {
  act(() => {
    fireEvent.click(
      within(screen.getByTestId("corner-action")).getByRole("button", {
        name: "Додати",
      }),
    );
  });
  act(() => {
    fireEvent.click(
      within(screen.getByTestId("add-sources")).getByRole("button", {
        name: row,
      }),
    );
  });
}

describe("AssetsNetworthCard", () => {
  it("renders networth header when showBalance is true", () => {
    render(
      <AssetsNetworthCard
        networth={12345}
        totalAssets={15000}
        totalDebt={2655}
        showBalance={true}
      />,
    );
    expect(screen.getByText("Капітал")).toBeInTheDocument();
  });

  it("shows 'Суми приховано' when showBalance is false", () => {
    render(
      <AssetsNetworthCard
        networth={12345}
        totalAssets={15000}
        totalDebt={2655}
        showBalance={false}
      />,
    );
    expect(screen.getByText("Суми приховано")).toBeInTheDocument();
  });

  it("preserves the negative networth amount", () => {
    const { container } = render(
      <AssetsNetworthCard
        networth={-68499}
        totalAssets={12555}
        totalDebt={81054}
        showBalance={true}
      />,
    );
    const valueEl = container.querySelector(".text-style-display");
    expect(valueEl).not.toBeNull();
    // Сума тепер `Money`, тож розкладена на тири — матчер по `textContent`,
    // мінус U+2212, нерозривний у розрядах.
    expect(valueEl?.textContent).toMatch(/−68\u00a0499/);
  });

  it("preserves the positive networth amount", () => {
    const { container } = render(
      <AssetsNetworthCard
        networth={12345}
        totalAssets={15000}
        totalDebt={2655}
        showBalance={true}
      />,
    );
    expect(container.querySelector(".text-style-display")).not.toBeNull();
    expect(container.querySelector(".text-danger-strong")).toBeNull();
  });

  /**
   * Борг закрито 2026-08-06: hero мав ВЛАСНУ, саморобну обробку тирів —
   * одометр плюс окремий span із власним кеглем і кольором для ₴. Тобто
   * дубль `Money` на найпомітнішому числі застосунку. Тест перевіряв саме
   * той саморобний вузол; тепер перевіряє контракт `Money`.
   *
   * Роль `img` зникла разом з одометром і це не втрата: вона існувала
   * лише щоб ховати барабани, що крутяться, від скрінрідера. Каскад —
   * звичайний текст, і його читають як текст.
   */
  it("hero малює суму через Money — з тирами й вузьким нерозривним", () => {
    const { container } = render(
      <AssetsNetworthCard
        networth={-38839}
        totalAssets={3719}
        totalDebt={42558}
        showBalance={true}
      />,
    );

    const hero = container.querySelector(".text-style-display");
    expect(hero).not.toBeNull();
    // Знак, розряди й символ — рівно та розкладка, що в `Money`.
    expect(hero?.textContent).toMatch(/^−38\u00a0839\u202f₴$/);
    // Жодного саморобного вузла з власним кеглем символу.
    expect(hero?.querySelector(".leading-none")).toBeNull();
    expect(hero?.querySelector('[role="img"]')).toBeNull();
  });
});

type TableState = Parameters<typeof AssetsTable>[0]["state"];

function renderTable(
  overrides: Record<string, unknown> = {},
  onConnectBank?: () => void,
) {
  const state = {
    networth: 12345,
    totalAssets: 15000,
    totalDebt: 2655,
    showBalance: true,
    excludedAssets: [],
    accounts: [],
    openAssetForm: vi.fn(),
    openDebtForm: vi.fn(),
    ...overrides,
  } as unknown as TableState;
  render(<AssetsTable state={state} onConnectBank={onConnectBank} />);
  return state;
}

describe("AssetsTable", () => {
  it("«Що є» й «Борги» видно одразу, без розгортання", () => {
    renderTable();
    expect(screen.getByTestId("assets-section")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Борги" })).toBeInTheDocument();
    expect(screen.getByTestId("liabilities-section")).toBeInTheDocument();
    expect(screen.getByTestId("receivables-section")).toBeInTheDocument();
  });

  it("кут «Додати» пропонує актив і борг, «Мені винні» лишається типом у формі", () => {
    const state = renderTable();
    openAdd(/^Актив/);
    expect(state.openAssetForm).toHaveBeenCalledTimes(1);
    openAdd(/^Мій борг/);
    expect(state.openDebtForm).toHaveBeenCalledTimes(1);
    act(() => {
      fireEvent.click(
        within(screen.getByTestId("corner-action")).getByRole("button", {
          name: "Додати",
        }),
      );
    });
    expect(
      within(screen.getByTestId("add-sources")).queryByRole("button", {
        name: /Мені винні/,
      }),
    ).toBeNull();
  });

  it("без банку веде до підключення, з карткою рядка немає", () => {
    const onConnectBank = vi.fn();
    renderTable({}, onConnectBank);
    fireEvent.click(
      screen.getByRole("button", { name: "Підключити Monobank" }),
    );
    expect(onConnectBank).toHaveBeenCalledTimes(1);
    cleanup();
    renderTable({ accounts: [{ id: "a" }] }, onConnectBank);
    expect(
      screen.queryByRole("button", { name: "Підключити Monobank" }),
    ).toBeNull();
  });
});
