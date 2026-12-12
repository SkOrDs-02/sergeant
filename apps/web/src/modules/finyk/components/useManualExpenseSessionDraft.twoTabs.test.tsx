/** @vitest-environment jsdom */
import { describe, it, expect, afterEach, beforeEach } from "vitest";
import { renderHook, cleanup } from "@testing-library/react";
import { setFormDraftUser } from "@shared/lib/storage/formDrafts";
import {
  safeReadStringLS,
  safeRemoveLS,
  safeWriteLS,
} from "@shared/lib/storage/storage";
import {
  MANUAL_EXPENSE_DRAFT_DEBOUNCE_MS,
  MANUAL_EXPENSE_DRAFT_KEY,
  clearManualExpenseSessionDraft,
  manualExpenseDraftContentKey,
  peekManualExpenseSessionDraft,
  useManualExpenseSessionDraft,
  type ManualExpenseSessionDraftInput,
} from "./useManualExpenseSessionDraft";
import {
  baselineAfterLockRestore,
  initNewEntry,
} from "./manualExpenseSheetHelpers";

beforeEach(() => {
  setFormDraftUser(null);
  clearManualExpenseSessionDraft();
});
afterEach(() => {
  cleanup();
  safeRemoveLS(MANUAL_EXPENSE_DRAFT_KEY);
});

const rawDraft = () => safeReadStringLS(MANUAL_EXPENSE_DRAFT_KEY);

function seed(amount: string, rev: string) {
  safeWriteLS(MANUAL_EXPENSE_DRAFT_KEY, {
    v: 1,
    owner: "anon",
    savedAt: Date.now(),
    rev,
    draft: {
      description: "Кава",
      amount,
      category: "food",
      date: "2026-03-05",
      dateIsToday: false,
      kind: "expense",
      account: null,
      tags: [],
    },
  });
}

type Props = { open: boolean; input: ManualExpenseSessionDraftInput };

/** Вкладка, що відкрилась і відновила чернетку зі сховища. */
function openTab() {
  const init = initNewEntry({
    initialCategory: null,
    initialDescription: null,
    initialAmount: null,
    initialDate: null,
    frequentCategories: [],
    customIds: new Set(),
    cashOnHandExists: false,
    defaultAccount: null,
  });
  const input: ManualExpenseSessionDraftInput = {
    description: init.values.description,
    amount: init.values.amount,
    category: init.values.category,
    date: init.values.date,
    kind: init.kind,
    account: init.account,
    draftTags: init.tags ?? [],
    pendingTag: "",
    knownTags: [],
    baseline: init.baseline,
  };
  const view = renderHook(
    (p: Props) => useManualExpenseSessionDraft(p.open, false, p.input),
    { initialProps: { open: true, input } as Props },
  );
  let current = input;
  return {
    input,
    markSaved: () => view.result.current.markSaved(),
    edit: (next: Partial<ManualExpenseSessionDraftInput>) => {
      current = { ...current, ...next };
      view.rerender({ open: true, input: current });
    },
    close: () => view.rerender({ open: false, input: current }),
  };
}

describe("чернетка ручної витрати: дві вкладки", () => {
  it("B, закрита без змін після збереження в A, не повертає збережену витрату", () => {
    seed("77", "rev-1");
    const a = openTab();
    const b = openTab();
    expect(a.input.amount).toBe("77");
    expect(b.input.amount).toBe("77");

    a.markSaved();
    a.close();
    expect(rawDraft()).toBeNull();

    b.close();
    expect(rawDraft()).toBeNull();
    expect(peekManualExpenseSessionDraft()).toBeNull();
  });

  it("відкладений запис B теж не воскрешає збережену витрату", async () => {
    seed("77", "rev-1");
    const a = openTab();
    openTab();
    a.markSaved();
    a.close();
    await new Promise((r) =>
      setTimeout(r, MANUAL_EXPENSE_DRAFT_DEBOUNCE_MS + 150),
    );
    expect(rawDraft()).toBeNull();
  });

  it("B не затирає новішу чернетку, яку записала A, якщо сама нічого не міняла", () => {
    seed("77", "rev-1");
    const a = openTab();
    const b = openTab();
    a.edit({ amount: "99" });
    a.close();
    expect(peekManualExpenseSessionDraft()?.amount).toBe("99");

    b.close();
    expect(peekManualExpenseSessionDraft()?.amount).toBe("99");
  });

  it("B, у якій людина змінила форму після відновлення, чернетку пише", () => {
    seed("77", "rev-1");
    const a = openTab();
    const b = openTab();
    a.markSaved();
    a.close();
    expect(rawDraft()).toBeNull();

    b.edit({ amount: "80" });
    b.close();
    expect(peekManualExpenseSessionDraft()?.amount).toBe("80");
  });

  it("звичайне закриття без іншої вкладки пише чернетку як раніше", () => {
    seed("77", "rev-1");
    const a = openTab();
    a.edit({ amount: "78" });
    a.close();
    expect(peekManualExpenseSessionDraft()?.amount).toBe("78");
  });

  describe("форма, відновлена з чернетки замку", () => {
    const lockValues = {
      description: "Кава",
      amount: "77",
      category: "food",
      date: "2026-03-05",
      kind: "expense" as const,
      account: null,
      tags: [] as string[],
    };

    /** Вкладка повернулась з замку: чернетку сесії не знято, форму заповнив замок. */
    function openLockTab(amount = lockValues.amount) {
      const init = initNewEntry({
        initialCategory: null,
        initialDescription: null,
        initialAmount: null,
        initialDate: null,
        frequentCategories: [],
        customIds: new Set(),
        cashOnHandExists: false,
        defaultAccount: null,
        lockDraftPending: true,
      });
      const input: ManualExpenseSessionDraftInput = {
        ...lockValues,
        amount,
        draftTags: lockValues.tags,
        pendingTag: "",
        knownTags: [],
        baseline: {
          ...init.baseline,
          ...(init.baseline.restoredRev === undefined
            ? {}
            : { restoredKey: manualExpenseDraftContentKey(lockValues) }),
        },
      };
      const view = renderHook(
        (p: Props) => useManualExpenseSessionDraft(p.open, false, p.input),
        { initialProps: { open: true, input } as Props },
      );
      return () => view.rerender({ open: false, input });
    }

    it("після збереження в іншій вкладці не воскрешає витрату ні за debounce, ні при закритті", async () => {
      seed("77", "rev-1");
      const closeB = openLockTab();
      // Інша вкладка зберегла витрату: чернетки сесії більше нема.
      clearManualExpenseSessionDraft();
      await new Promise((r) =>
        setTimeout(r, MANUAL_EXPENSE_DRAFT_DEBOUNCE_MS + 150),
      );
      expect(rawDraft()).toBeNull();
      closeB();
      expect(rawDraft()).toBeNull();
      expect(peekManualExpenseSessionDraft()).toBeNull();
    });

    /** Вкладка повернулась з замку ПІСЛЯ того, як сховище вже оновила інша. */
    function openLockTabRestored(
      sessionRev: string | null,
      amount = "77",
      sessionKey?: string | null,
    ) {
      const init = initNewEntry({
        initialCategory: null,
        initialDescription: null,
        initialAmount: null,
        initialDate: null,
        frequentCategories: [],
        customIds: new Set(),
        cashOnHandExists: false,
        defaultAccount: null,
        lockDraftPending: true,
      });
      const restored = { ...lockValues, amount, sessionRev, sessionKey };
      const input: ManualExpenseSessionDraftInput = {
        ...lockValues,
        amount,
        draftTags: lockValues.tags,
        pendingTag: "",
        knownTags: [],
        baseline: baselineAfterLockRestore(init.baseline, restored),
      };
      const view = renderHook(
        (p: Props) => useManualExpenseSessionDraft(p.open, false, p.input),
        { initialProps: { open: true, input } as Props },
      );
      return {
        close: () => view.rerender({ open: false, input }),
        getGuardRev: () => view.result.current.getGuardRev(),
      };
    }

    it("A зберегла (сховище null), потім B повертається з замку й скасовує: сховище лишається null", async () => {
      seed("77", "rev-1");
      const a = openTab();
      const b = openTab();
      // B відновила ту саму чернетку й пішла під замок; A зберегла витрату.
      expect(b.input.amount).toBe("77");
      a.markSaved();
      a.close();
      expect(rawDraft()).toBeNull();

      // B розблокувалась з чернетки замку, що несе ревізію сесійної чернетки.
      const tabB = openLockTabRestored(
        "rev-1",
        "77",
        manualExpenseDraftContentKey(lockValues),
      );
      await new Promise((r) =>
        setTimeout(r, MANUAL_EXPENSE_DRAFT_DEBOUNCE_MS + 150),
      );
      expect(rawDraft()).toBeNull();
      tabB.close();
      expect(rawDraft()).toBeNull();
      expect(peekManualExpenseSessionDraft()).toBeNull();
    });

    it("ввід A, що не встиг до debounce, після гонки з B не губиться: пишеться при закритті", async () => {
      // A записала 55 (rev-A1), потім ввела 57 без запису й пішла під замок.
      // B встигла відновити 55 і переписала ревізію (rev-B1).
      seed("55", "rev-B1");
      const sessionKey = manualExpenseDraftContentKey({
        ...lockValues,
        amount: "55",
      });
      const tabA = openLockTabRestored("rev-A1", "57", sessionKey);
      await new Promise((r) =>
        setTimeout(r, MANUAL_EXPENSE_DRAFT_DEBOUNCE_MS + 150),
      );
      expect(peekManualExpenseSessionDraft()?.amount).toBe("57");
      tabA.close();
      expect(peekManualExpenseSessionDraft()?.amount).toBe("57");
    });

    it("ввід A без sessionKey (старий запис) і чужа ревізія: лишається заблокованим", async () => {
      seed("55", "rev-B1");
      const tabA = openLockTabRestored("rev-A1", "57");
      await new Promise((r) =>
        setTimeout(r, MANUAL_EXPENSE_DRAFT_DEBOUNCE_MS + 150),
      );
      tabA.close();
      expect(peekManualExpenseSessionDraft()?.amount).toBe("55");
    });

    it("чернетка замку без сесійної ревізії (форма не писала), порожнє сховище: закриття зберігає форму", () => {
      const tab = openLockTabRestored(null);
      expect(tab.getGuardRev()).toBeNull();
      tab.close();
      expect(peekManualExpenseSessionDraft()?.amount).toBe("77");
    });

    it("старий запис замку без поля sessionRev не падає", () => {
      seed("77", "rev-1");
      openLockTab()();
      expect(peekManualExpenseSessionDraft()?.amount).toBe("77");
    });

    it("без втручання іншої вкладки закриття фіксує форму як раніше", () => {
      seed("77", "rev-1");
      openLockTab()();
      expect(peekManualExpenseSessionDraft()?.amount).toBe("77");
    });

    it("людина змінила форму після замку: чернетку пишемо навіть коли сховище очищене", () => {
      seed("77", "rev-1");
      const closeB = openLockTab("80");
      clearManualExpenseSessionDraft();
      closeB();
      expect(peekManualExpenseSessionDraft()?.amount).toBe("80");
    });
  });
});
