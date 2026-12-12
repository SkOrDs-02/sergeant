// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";

const hidden = vi.hoisted(() => ({ value: true }));
vi.mock("../lib/balanceVisibility", async (orig) => ({
  ...((await orig()) as object),
  useBalanceHidden: () => hidden.value,
}));

import { TxRowSplitEditor } from "./TxRowSplitEditor";

function view() {
  const props = {
    totalAmt: 1000,
    draftSplits: [{ categoryId: "food", amount: 300 }],
    remaining: 700,
    splitCategoryOptions: [],
    existingSplitsCount: 0,
    splitCategoryPicker: null,
    setSplitCategoryPicker: vi.fn(),
    setDraftSplits: vi.fn(),
    onSave: vi.fn(),
    onDelete: vi.fn(),
    onClose: vi.fn(),
  };
  return render(
    <TxRowSplitEditor
      {...(props as unknown as Parameters<typeof TxRowSplitEditor>[0])}
    />,
  );
}

describe("TxRowSplitEditor: приховування сум", () => {
  it("маскує «Розподіл» і «Залишок»", () => {
    hidden.value = true;
    const { container } = view();
    const text = container.textContent ?? "";
    expect(text).toContain("Розподіл · •••• всього");
    expect(text).toContain("Залишок: ••••");
    expect(text).not.toMatch(/1\s?000|700/);
  });

  it("у відкритому режимі суми видно", () => {
    hidden.value = false;
    const { container } = view();
    expect(container.textContent).toMatch(/Залишок: .*700/);
  });
});
