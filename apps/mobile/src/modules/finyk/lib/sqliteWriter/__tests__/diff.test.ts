// Status: Active.
import {
  diffFinykDualWriteOps,
  EMPTY_FINYK_STATE,
  type FinykBlobTable,
  type FinykDualWriteState,
  type FinykPrefsSnapshot,
} from "../diff";

const blank = EMPTY_FINYK_STATE;

describe("мобільний Фінік: дельти локального стану", () => {
  it("повертає порожню дельту для незмінного стану", () => {
    expect(diffFinykDualWriteOps(blank, { ...blank })).toEqual([]);
  });

  it.each([
    { key: "hiddenAccounts", table: "finyk_hidden_accounts" },
    { key: "hiddenTransactions", table: "finyk_hidden_transactions" },
  ] as const)(
    "приховує й відновлює обʼєкти $table незалежно від порядку",
    ({ key, table }) => {
      const before = { ...blank, [key]: [{ id: "keep" }, { id: "restore" }] };
      const after = {
        ...blank,
        [key]: [{ id: "z" }, { id: "keep" }, { id: "a" }],
      };
      expect(diffFinykDualWriteOps(before, after)).toEqual([
        { kind: "id-upsert", table, entry: { id: "a" } },
        { kind: "id-upsert", table, entry: { id: "z" } },
        { kind: "id-delete", table, id: "restore" },
      ]);
    },
  );

  const blobs = [
    ["budgets", "finyk_budgets"],
    ["subscriptions", "finyk_subscriptions"],
    ["assets", "finyk_assets"],
    ["debts", "finyk_debts"],
    ["receivables", "finyk_receivables"],
    ["customCategories", "finyk_custom_categories"],
    ["manualExpenses", "finyk_manual_expenses"],
  ] as const satisfies readonly (readonly [
    keyof FinykDualWriteState,
    FinykBlobTable,
  ])[];

  it.each(blobs)(
    "дзеркалить створення, правку й видалення %s",
    (key, table) => {
      const updated = { id: "update", dataJson: '{"amount":200}' };
      const created = { id: "create", dataJson: '{"amount":100}' };
      const unchanged = { id: "keep", dataJson: '{"amount":50}' };
      const before = {
        ...blank,
        [key]: [
          { id: "delete", dataJson: "{}" },
          { id: "update", dataJson: "{}" },
          unchanged,
        ],
      };
      const after = { ...blank, [key]: [updated, created, { ...unchanged }] };
      expect(diffFinykDualWriteOps(before, after)).toEqual([
        { kind: "blob-upsert", table, entry: created },
        { kind: "blob-upsert", table, entry: updated },
        { kind: "blob-delete", table, id: "delete" },
      ]);
    },
  );

  it("замінює змінені категорії, спліти й привʼязки боргів і видаляє зняті", () => {
    const shared = { transactionId: "updated" };
    const old = { transactionId: "removed" };
    const nextCategory = { ...shared, categoryId: "food" };
    const nextSplit = {
      ...shared,
      splitsJson: '[{"amount":12,"categoryId":"food"}]',
    };
    const nextDebt = { ...shared, debtIdsJson: '["debt-1"]' };
    const before = {
      ...blank,
      txCategories: [
        { ...shared, categoryId: "other" },
        { ...old, categoryId: "food" },
      ],
      txSplits: [
        { ...shared, splitsJson: "[]" },
        { ...old, splitsJson: "[]" },
      ],
      monoDebtLinks: [
        { ...shared, debtIdsJson: "[]" },
        { ...old, debtIdsJson: '["debt-2"]' },
      ],
    };
    const after = {
      ...blank,
      txCategories: [nextCategory],
      txSplits: [nextSplit],
      monoDebtLinks: [nextDebt],
    };
    expect(diffFinykDualWriteOps(before, after)).toEqual([
      { kind: "tx-category-upsert", entry: nextCategory },
      { kind: "tx-category-delete", transactionId: "removed" },
      { kind: "tx-splits-upsert", entry: nextSplit },
      { kind: "tx-splits-delete", transactionId: "removed" },
      { kind: "mono-debt-link-upsert", entry: nextDebt },
      { kind: "mono-debt-link-delete", transactionId: "removed" },
    ]);
    expect(
      diffFinykDualWriteOps(after, {
        ...after,
        txCategories: [{ ...nextCategory }],
        txSplits: [{ ...nextSplit }],
        monoDebtLinks: [{ ...nextDebt }],
      }),
    ).toEqual([]);
  });

  it("оновлює місячний знімок капіталу без видалення минулих місяців", () => {
    const past = { month: "2026-09", networth: 2_000 };
    const october = { month: "2026-10", networth: 2_500 };
    const november = { month: "2026-11", networth: 3_000 };
    const before = {
      ...blank,
      networthHistory: [past, { ...october, networth: 2_200 }],
    };
    const after = { ...blank, networthHistory: [november, october] };
    expect(diffFinykDualWriteOps(before, after)).toEqual([
      { kind: "networth-upsert", entry: october },
      { kind: "networth-upsert", entry: november },
    ]);
    expect(
      diffFinykDualWriteOps(after, {
        ...after,
        networthHistory: [{ ...october }, { ...november }],
      }),
    ).toEqual([]);
  });

  const prefs: FinykPrefsSnapshot = {
    monthlyPlanJson: '{"expense":2500}',
    showBalance: true,
    excludedStatTxIdsJson: "[]",
    dismissedRecurringJson: "[]",
  };

  it.each<Partial<FinykPrefsSnapshot>>([
    { monthlyPlanJson: '{"expense":3000}' },
    { showBalance: false },
    { excludedStatTxIdsJson: '["excluded"]' },
    { dismissedRecurringJson: '["subscription"]' },
  ])("зберігає зміну одного поля налаштувань (%#)", (delta) => {
    const next = { ...prefs, ...delta };
    expect(
      diffFinykDualWriteOps({ ...blank, prefs }, { ...blank, prefs: next }),
    ).toEqual([{ kind: "prefs-upsert", prefs: next }]);
  });

  it("створює налаштування один раз і не генерує видалення без нового запису", () => {
    const state = { ...blank, prefs };
    expect(diffFinykDualWriteOps(blank, state)).toEqual([
      { kind: "prefs-upsert", prefs },
    ]);
    expect(
      diffFinykDualWriteOps(state, { ...blank, prefs: { ...prefs } }),
    ).toEqual([]);
    expect(diffFinykDualWriteOps(state, blank)).toEqual([]);
  });
});
