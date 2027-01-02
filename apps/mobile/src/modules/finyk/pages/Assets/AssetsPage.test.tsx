/**
 * Jest render + behaviour tests for `AssetsPage` (Phase 4 / Assets).
 *
 * Covers:
 *  - Empty state renders per section.
 *  - Seeded 2 accounts + 1 manual asset + 1 debt + 1 receivable
 *    produces the expected networth headline.
 *  - "+ Add" buttons open the correct sheet (asset / debt / receivable).
 *  - Tapping an existing row opens the sheet pre-populated for edit.
 */

import { AccessibilityInfo } from "react-native";
import { act, fireEvent, render, screen } from "@testing-library/react-native";

import { _getMMKVInstance, safeWriteLS } from "@/lib/storage";
import { FINYK_BACKUP_STORAGE_KEYS } from "@sergeant/finyk-domain";
import type { ManualAsset } from "@sergeant/finyk-domain/domain";

import { AssetsPage } from "./AssetsPage";
import type { FinykAssetsSeed } from "@/modules/finyk/lib/assetsStore";
import * as sqliteReader from "@/modules/finyk/lib/sqliteReader";
import * as sqliteWriter from "@/modules/finyk/lib/sqliteWriter";
import {
  __resetFinykSqliteReadGateForTests,
  notifyFinykSqliteCacheRefresh,
} from "@/modules/finyk/lib/sqliteReadGate";

beforeEach(() => {
  _getMMKVInstance().clearAll();
  __resetFinykSqliteReadGateForTests();
  jest
    .spyOn(AccessibilityInfo, "isReduceMotionEnabled")
    .mockResolvedValue(false);
  jest
    .spyOn(AccessibilityInfo, "addEventListener")
    .mockImplementation(() => ({ remove: () => {} }) as never);
});

afterEach(() => {
  jest.restoreAllMocks();
});

const SEED: FinykAssetsSeed = {
  accounts: [
    { id: "acc-1", balance: 500_00, currencyCode: 980, type: "white" },
    {
      id: "acc-2",
      balance: 300_00,
      creditLimit: 1000_00,
      currencyCode: 980,
      type: "black",
    },
  ],
  manualAssets: [
    { id: "ma-1", name: "Готівка", emoji: "💵", amount: 200, currency: "UAH" },
  ],
  manualDebts: [
    {
      id: "d-1",
      name: "Батя",
      emoji: "👨",
      amount: 100,
      totalAmount: 100,
      linkedTxIds: [],
    },
  ],
  receivables: [
    { id: "r-1", name: "Оля", emoji: "👧", amount: 50, linkedTxIds: [] },
  ],
  transactions: [],
};

describe("AssetsPage", () => {
  it("keeps the lifecycle and accounting data when renaming a closed deposit", () => {
    const asset: ManualAsset = {
      id: "closed-deposit",
      name: "Депозит",
      emoji: "💰",
      amount: 1500,
      currency: "USD",
      kind: "deposit",
      status: "closed",
      closedAt: "2026-06-01",
      fxRate: { uahPerUnit: 42, asOf: "2026-05-31" },
      deposit: {
        ratePct: 5,
        startDate: "2026-01-01",
        endDate: "2026-06-01",
        capitalization: "end",
        taxPct: 23,
      },
      events: [
        {
          id: "first",
          type: "contribution",
          date: "2026-01-01",
          amountMinor: 150_000,
        },
      ],
    };
    const write = jest.spyOn(sqliteWriter, "triggerFinykDualWrite");
    render(<AssetsPage testID="assets" seed={{ manualAssets: [asset] }} />);
    fireEvent.press(screen.getByTestId("assets-asset-closed-deposit"));
    fireEvent.changeText(
      screen.getByTestId("assets-asset-sheet-name"),
      "Депозит за 2026",
    );
    fireEvent.press(screen.getByTestId("assets-asset-sheet-submit"));

    const saved = write.mock.lastCall?.[1].assets[0]?.dataJson;
    expect(JSON.parse(saved ?? "null")).toEqual({
      ...asset,
      name: "Депозит за 2026",
    });
    expect(screen.getByText("Депозит за 2026")).toBeTruthy();
    expect(screen.getByTestId("assets-networth-value")).toHaveTextContent(
      "0 ₴",
    );
  });

  it("updates a simple asset's amount and currency without carrying over the old exchange rate", () => {
    const asset: ManualAsset = {
      id: "foreign-cash",
      name: "Готівка",
      emoji: "💵",
      amount: 10,
      currency: "USD",
      fxRate: { uahPerUnit: 42, asOf: "2026-05-31" },
    };
    const write = jest.spyOn(sqliteWriter, "triggerFinykDualWrite");
    render(<AssetsPage testID="assets" seed={{ manualAssets: [asset] }} />);
    fireEvent.press(screen.getByTestId("assets-asset-foreign-cash"));
    fireEvent.changeText(screen.getByTestId("assets-asset-sheet-amount"), "20");
    fireEvent.press(screen.getByTestId("assets-asset-sheet-currency-EUR"));
    fireEvent.press(screen.getByTestId("assets-asset-sheet-submit"));

    const saved = write.mock.lastCall?.[1].assets[0]?.dataJson;
    const { fxRate, ...rest } = JSON.parse(
      saved ?? "{}",
    ) as Partial<ManualAsset>;
    expect(fxRate ?? null).toBeNull();
    expect(rest).toEqual({
      id: asset.id,
      name: asset.name,
      emoji: asset.emoji,
      amount: 20,
      currency: "EUR",
    });
  });

  it("opens with persisted assets, debts and receivables when SQLite finished before navigation", () => {
    jest.spyOn(sqliteReader, "getCachedFinykSqliteState").mockReturnValue({
      ...sqliteReader.getCachedFinykSqliteState(),
      refreshedAt: "2026-12-27T08:00:00.000Z",
      manualAssets: SEED.manualAssets!,
      manualDebts: SEED.manualDebts!,
      receivables: SEED.receivables!,
    });
    notifyFinykSqliteCacheRefresh();

    render(<AssetsPage testID="assets" />);

    expect(screen.getByTestId("assets-asset-ma-1")).toBeTruthy();
    expect(screen.getByTestId("assets-debt-d-1")).toBeTruthy();
    expect(screen.getByTestId("assets-receivable-r-1")).toBeTruthy();
    expect(screen.getByTestId("assets-networth-value")).toHaveTextContent(
      "150 ₴",
    );
  });

  it("replaces the cold fallback with the authoritative SQLite state after refresh", () => {
    const cold = sqliteReader.getCachedFinykSqliteState();
    const readCache = jest.spyOn(sqliteReader, "getCachedFinykSqliteState");
    readCache.mockReturnValue({ ...cold, refreshedAt: null });
    safeWriteLS(FINYK_BACKUP_STORAGE_KEYS.manualAssets, SEED.manualAssets);
    render(<AssetsPage testID="assets" />);
    expect(screen.getByTestId("assets-asset-ma-1")).toBeTruthy();

    // A warm but empty cache is authoritative, including after an asset was deleted.
    readCache.mockReturnValue({
      ...cold,
      refreshedAt: "2026-12-27T08:00:00.000Z",
      manualAssets: [],
    });
    act(() => notifyFinykSqliteCacheRefresh());
    expect(screen.queryByTestId("assets-asset-ma-1")).toBeNull();
    expect(screen.getByTestId("assets-accounts-empty")).toBeTruthy();
    expect(screen.getByTestId("assets-networth-value")).toHaveTextContent(
      "0 ₴",
    );
  });

  it("omits a hidden account from the list and the networth total", () => {
    render(
      <AssetsPage
        testID="assets"
        seed={{ ...SEED, hiddenAccounts: ["acc-1"] }}
      />,
    );
    expect(screen.queryByTestId("assets-account-acc-1")).toBeNull();
    expect(screen.getByTestId("assets-account-acc-2")).toBeTruthy();
    expect(screen.getByTestId("assets-networth-value")).toHaveTextContent(
      "-550 ₴",
    );
  });

  it("renders empty states for every section when no data is seeded", () => {
    render(<AssetsPage testID="assets" />);

    expect(screen.getByText("Активи")).toBeTruthy();
    expect(screen.getByTestId("assets-accounts-empty")).toBeTruthy();
    expect(screen.getByTestId("assets-debts-empty")).toBeTruthy();
    expect(screen.getByTestId("assets-receivables-empty")).toBeTruthy();
  });

  it("renders seeded rows + computes networth from the summary", () => {
    render(<AssetsPage testID="assets" seed={SEED} />);

    // Rows render with their labels.
    expect(screen.getByText("Біла картка")).toBeTruthy();
    expect(screen.getByText("Кредитна картка")).toBeTruthy();
    expect(screen.getByText("Готівка")).toBeTruthy();
    expect(screen.getByText("Батя")).toBeTruthy();
    expect(screen.getByText("Оля")).toBeTruthy();

    // networth = (500 + 200 + 50) − (700 + 100) = 750 − 800 = −50
    expect(
      screen.getByTestId("assets-networth-value").props.children.join(""),
    ).toContain("-50");
  });

  it.each([
    { kind: "asset", add: "accounts", initial: -20, updated: -10 },
    { kind: "debt", add: "debts", initial: -80, updated: -90 },
    { kind: "receivable", add: "receivables", initial: -20, updated: -10 },
  ])(
    "adds, edits, and deletes a $kind with the corresponding networth changes",
    ({ kind, add, initial, updated }) => {
      render(<AssetsPage testID="assets" seed={SEED} />);
      const field = (name: string) =>
        screen.getByTestId(`assets-${kind}-sheet-${name}`);
      const networth = () => screen.getByTestId("assets-networth-value");

      fireEvent.press(screen.getByTestId(`assets-${add}-add`));
      fireEvent.changeText(field("name"), "Запис 30");
      fireEvent.changeText(field("amount"), "30");
      fireEvent.press(field("submit"));
      expect(networth()).toHaveTextContent(`${initial} ₴`);

      fireEvent.press(screen.getByText("Запис 30"));
      expect(field("name")).toHaveDisplayValue("Запис 30");
      fireEvent.changeText(field("name"), "Запис 40");
      fireEvent.changeText(field("amount"), "40");
      fireEvent.press(field("submit"));
      expect(screen.queryByText("Запис 30")).toBeNull();
      expect(networth()).toHaveTextContent(`${updated} ₴`);

      fireEvent.press(screen.getByText("Запис 40"));
      fireEvent.press(field("delete"));
      expect(screen.queryByText("Запис 40")).toBeNull();
      expect(networth()).toHaveTextContent("-50 ₴");
      expect(screen.getByText("Готівка")).toBeTruthy();
      expect(screen.getByText("Батя")).toBeTruthy();
      expect(screen.getByText("Оля")).toBeTruthy();
    },
  );

  it("keeps networth when collapsing sections and when cancelling an edit", () => {
    render(<AssetsPage testID="assets" seed={SEED} />);

    for (const [section, row] of [
      ["accounts", "asset-ma-1"],
      ["debts", "debt-d-1"],
      ["receivables", "receivable-r-1"],
    ]) {
      const toggle = screen.getByTestId(`assets-${section}-toggle`);
      fireEvent.press(toggle);
      expect(screen.queryByTestId(`assets-${row}`)).toBeNull();
      expect(screen.getByTestId("assets-networth-value")).toHaveTextContent(
        "-50 ₴",
      );
      fireEvent.press(toggle);
      expect(screen.getByTestId(`assets-${row}`)).toBeTruthy();
    }

    fireEvent.press(screen.getByTestId("assets-asset-ma-1"));
    fireEvent.changeText(
      screen.getByTestId("assets-asset-sheet-amount"),
      "900",
    );
    fireEvent.press(screen.getByTestId("assets-asset-sheet-cancel"));
    expect(screen.getByTestId("assets-networth-value")).toHaveTextContent(
      "-50 ₴",
    );
    fireEvent.press(screen.getByTestId("assets-asset-ma-1"));
    expect(screen.getByTestId("assets-asset-sheet-amount")).toHaveDisplayValue(
      "200",
    );
  });

  it("'+ Додати актив' opens the asset sheet in new-asset mode", () => {
    render(<AssetsPage testID="assets" />);

    expect(screen.queryByText("Новий актив")).toBeNull();

    act(() => {
      fireEvent.press(screen.getByTestId("assets-accounts-add"));
    });

    expect(screen.getByText("Новий актив")).toBeTruthy();
  });

  it("'+ Додати борг' opens the debt sheet in new-debt mode", () => {
    render(<AssetsPage testID="assets" />);

    act(() => {
      fireEvent.press(screen.getByTestId("assets-debts-add"));
    });

    expect(screen.getByText("Новий борг")).toBeTruthy();
  });

  it("'+ Додати дебіторку' opens the receivable sheet in new-receivable mode", () => {
    render(<AssetsPage testID="assets" />);

    act(() => {
      fireEvent.press(screen.getByTestId("assets-receivables-add"));
    });

    expect(screen.getByText("Нова дебіторка")).toBeTruthy();
  });

  it("tapping an existing manual asset row opens the sheet prefilled", () => {
    render(<AssetsPage testID="assets" seed={SEED} />);

    act(() => {
      fireEvent.press(screen.getByTestId("assets-asset-ma-1"));
    });

    expect(screen.getByText("Редагувати актив")).toBeTruthy();
    // Prefilled name input is visible.
    expect(screen.getByDisplayValue("Готівка")).toBeTruthy();
  });

  it("tapping an existing debt row opens the sheet prefilled", () => {
    render(<AssetsPage testID="assets" seed={SEED} />);

    act(() => {
      fireEvent.press(screen.getByTestId("assets-debt-d-1"));
    });

    expect(screen.getByText("Редагувати борг")).toBeTruthy();
    expect(screen.getByDisplayValue("Батя")).toBeTruthy();
  });

  // F-MULTICUR — non-UAH manual assets stay out of networth and must
  // surface a count banner so the exclusion isn't silent (mobile parity
  // with the web Overview banner).
  it("shows the non-UAH banner and excludes a USD manual asset from networth", () => {
    const seed: FinykAssetsSeed = {
      ...SEED,
      manualAssets: [
        ...(SEED.manualAssets ?? []),
        {
          id: "ma-2",
          name: "Ощадний",
          emoji: "💵",
          amount: 1000,
          currency: "USD",
        },
      ],
    };
    render(<AssetsPage testID="assets" seed={seed} />);

    expect(screen.getByTestId("assets-non-uah-banner")).toBeTruthy();
    expect(
      screen.getByText(/1 актив в іноземній валюті не враховую в нетворсі/),
    ).toBeTruthy();

    // networth unchanged by the USD asset — same math as the base seed:
    // (500 + 200 + 50) − (700 + 100) = −50.
    expect(
      screen.getByTestId("assets-networth-value").props.children.join(""),
    ).toContain("-50");
  });

  it("does not show the non-UAH banner when every manual asset is UAH", () => {
    render(<AssetsPage testID="assets" seed={SEED} />);

    expect(screen.queryByTestId("assets-non-uah-banner")).toBeNull();
  });
});
