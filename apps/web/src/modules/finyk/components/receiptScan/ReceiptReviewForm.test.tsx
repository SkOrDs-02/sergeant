// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { ReceiptDraft } from "@sergeant/api-client";
import { ReceiptReviewForm } from "./ReceiptReviewForm";

function baseDraft(): ReceiptDraft {
  return {
    source: "vision",
    fiscalNum: null,
    store: "Сільпо",
    storeTaxId: null,
    purchasedAt: "2026-08-17T10:00:00.000Z",
    totalKopiykas: 15075,
    items: [
      {
        position: 1,
        name: "Хліб",
        qty: 2,
        priceKopiykas: 3000,
        sumKopiykas: 6000,
      },
    ],
    confidence: 0.65,
    rawPayload: {},
  };
}

function Harness({
  initialDraft,
  onDraftChange,
}: {
  initialDraft: ReceiptDraft;
  onDraftChange?: (d: ReceiptDraft) => void;
}) {
  const [draft, setDraft] = useState(initialDraft);
  const [category, setCategory] = useState("other");
  return (
    <ReceiptReviewForm
      draft={draft}
      setDraft={(updater) => {
        setDraft((prev) => {
          const next = typeof updater === "function" ? updater(prev) : updater;
          onDraftChange?.(next);
          return next;
        });
      }}
      category={category}
      setCategory={setCategory}
    />
  );
}

function completeDraft(): ReceiptDraft {
  const draft = baseDraft();
  return {
    ...draft,
    itemsComplete: true,
    totalKnown: true,
    totalKopiykas: 6000,
    items: draft.items.map((item) => ({ ...item, sumKnown: true })),
  };
}

describe("звірка сум під позиціями", () => {
  it("не пропонує зберегти граничну підстановку за нерозпізнану суму", () => {
    render(
      <Harness
        initialDraft={{
          ...completeDraft(),
          totalKopiykas: 1_000_000_000,
          totalKnown: false,
        }}
      />,
    );
    const total = screen.getByLabelText("Сума чека");
    expect(total).toHaveValue("");
    expect(total).toHaveAttribute("aria-invalid", "true");
    fireEvent.change(total, { target: { value: "60" } });
    expect(total).not.toHaveAttribute("aria-invalid", "true");
  });

  it("показує суми по порядку, враховує знижку один раз і рахує до копійки", () => {
    const draft = completeDraft();
    draft.items.push({
      position: 2,
      name: "Знижка",
      qty: 1,
      priceKopiykas: -500,
      sumKopiykas: -500,
      sumKnown: true,
    });
    render(<Harness initialDraft={draft} />);
    const total = screen.getByLabelText("Сума чека");
    for (const label of ["К-сть", "Ціна", "Сума"]) {
      expect(
        screen.getByText(label).closest('[aria-hidden="true"]'),
      ).not.toBeNull();
    }
    expect(
      screen.getByLabelText("Сума позиції 2").compareDocumentPosition(total) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByText("За позиціями").parentElement).toHaveTextContent(
      /55(,00)?\s*₴/,
    );
    for (const [value, label] of [
      ["54,99", "Понад суму чека"],
      ["55,01", "До суми чека"],
    ] as const) {
      fireEvent.change(total, { target: { value } });
      expect(screen.getByText(label).parentElement).toHaveTextContent(
        /0,01\s*₴/,
      );
      expect(
        screen.queryByText("Перевір суми в позиціях."),
      ).not.toBeInTheDocument();
    }
    fireEvent.change(total, { target: { value: "55,02" } });
    expect(screen.getByText("Перевір суми в позиціях.")).toBeInTheDocument();
    fireEvent.change(total, { target: { value: "55" } });
    expect(
      screen.queryByText(/Понад суму чека|До суми чека|Перевір суми/),
    ).not.toBeInTheDocument();
  });

  it("не підставляє підсумок замість невідомого, перераховує після вводу й очищення", () => {
    render(
      <Harness
        initialDraft={{
          ...completeDraft(),
          totalKnown: false,
          totalKopiykas: 0,
        }}
      />,
    );
    const total = screen.getByLabelText("Сума чека");
    expect(total).toHaveValue("");
    expect(screen.queryByText("Понад суму чека")).not.toBeInTheDocument();
    fireEvent.change(total, { target: { value: "59" } });
    expect(screen.getByText("Понад суму чека")).toBeInTheDocument();
    fireEvent.change(total, { target: { value: "" } });
    expect(screen.queryByText("Понад суму чека")).not.toBeInTheDocument();
    fireEvent.change(total, { target: { value: "0" } });
    expect(total).toHaveValue("0");
    expect(total).toHaveAttribute("aria-invalid", "true");
    expect(screen.queryByText("Понад суму чека")).not.toBeInTheDocument();
  });

  it("не сприймає помилковий ввід як нуль або частку копійки", () => {
    render(<Harness initialDraft={completeDraft()} />);
    const row = screen.getByLabelText("Сума позиції 1");
    for (const value of ["1,2,3", ",", "60.999"]) {
      fireEvent.change(row, { target: { value } });
      expect(row).toHaveValue("60");
      expect(
        screen.queryByText(/До суми чека|Понад суму чека/),
      ).not.toBeInTheDocument();
    }
    fireEvent.change(row, { target: { value: "60," } });
    expect(row).toHaveValue("60,");
    fireEvent.change(row, { target: { value: "60,01" } });
    expect(screen.getByText("Понад суму чека").parentElement).toHaveTextContent(
      /0,01\s*₴/,
    );
  });

  it("відрізняє невідому суму рядка від нуля і враховує ручну правку", () => {
    const draft = completeDraft();
    draft.items = draft.items.map((i) => ({
      ...i,
      sumKnown: false,
      sumKopiykas: 0,
    }));
    render(<Harness initialDraft={draft} />);
    const row = screen.getByLabelText("Сума позиції 1");
    expect(row).toHaveValue("");
    expect(screen.queryByText("За позиціями")).not.toBeInTheDocument();
    fireEvent.change(row, { target: { value: "0" } });
    expect(row).toHaveValue("0");
    expect(screen.getByText("До суми чека")).toBeInTheDocument();
    fireEvent.change(row, { target: { value: "" } });
    expect(screen.queryByText("За позиціями")).not.toBeInTheDocument();
    fireEvent.change(row, { target: { value: "60" } });
    expect(screen.getByText("За позиціями")).toBeInTheDocument();
    expect(screen.queryByText("До суми чека")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Додати позицію" }));
    expect(screen.queryByText("За позиціями")).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Видалити позицію 2"));
    expect(screen.getByText("За позиціями")).toBeInTheDocument();
  });

  it.each<ReceiptDraft>([
    baseDraft(),
    { ...baseDraft(), source: "dps", fiscalNum: "1" },
    { ...completeDraft(), itemsComplete: false },
    { ...completeDraft(), items: [] },
    { ...completeDraft(), items: baseDraft().items },
  ])("не звіряє суми без повного переліку й даних позицій %#", (draft) => {
    render(<Harness initialDraft={draft} />);
    expect(
      screen.queryByText(/За позиціями|Понад суму чека|До суми чека/),
    ).not.toBeInTheDocument();
  });
});

describe("ReceiptReviewForm", () => {
  it("shows the vision confidence badge for a vision-sourced draft", () => {
    render(<Harness initialDraft={baseDraft()} />);
    expect(screen.getByText(/розпізнано з фото/)).toBeInTheDocument();
  });

  it("does not show the confidence badge for a dps-sourced draft", () => {
    render(
      <Harness
        initialDraft={{
          ...baseDraft(),
          source: "dps",
          fiscalNum: "1",
          confidence: null,
        }}
      />,
    );
    expect(screen.queryByText(/розпізнано з фото/)).not.toBeInTheDocument();
  });

  it("editing the store field updates the draft", () => {
    const onDraftChange = vi.fn();
    render(
      <Harness initialDraft={baseDraft()} onDraftChange={onDraftChange} />,
    );
    fireEvent.change(screen.getByLabelText("Магазин"), {
      target: { value: "АТБ" },
    });
    expect(onDraftChange).toHaveBeenCalledWith(
      expect.objectContaining({ store: "АТБ" }),
    );
  });

  // Пін на контракт ширини нативного контрола. Поле дати стояло тут у
  // grid-колонці з саморобними `appearance-none min-w-0` і налазило на
  // сусіднє «Сума» (бета-фідбек №2, 2026-08-18). `[min-inline-size:0]` дає
  // лише `DateField` — локальна копія контракту його не мала. Chromium цей
  // дефект не відтворює (заміряно 2026-09-15), тож юніт — єдиний гейт:
  // docs/start/instructions/fix-mobile-horizontal-overflow.md
  it("тримає поле дати в межах колонки — жодного intrinsic-розпирання", () => {
    render(<Harness initialDraft={baseDraft()} />);
    expect(screen.getByLabelText("Дата").className).toContain(
      "[min-inline-size:0]",
    );
  });

  it("renders every item with its name pre-filled", () => {
    render(<Harness initialDraft={baseDraft()} />);
    expect(screen.getByDisplayValue("Хліб")).toBeInTheDocument();
  });

  it("removing an item drops it from the draft", () => {
    const onDraftChange = vi.fn();
    render(
      <Harness initialDraft={baseDraft()} onDraftChange={onDraftChange} />,
    );
    fireEvent.click(screen.getByLabelText("Видалити позицію 1"));
    expect(onDraftChange).toHaveBeenCalledWith(
      expect.objectContaining({ items: [] }),
    );
  });

  it("«Додати позицію» appends a new blank item", () => {
    const onDraftChange = vi.fn();
    render(
      <Harness initialDraft={baseDraft()} onDraftChange={onDraftChange} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Додати позицію/ }));
    expect(onDraftChange).toHaveBeenCalledWith(
      expect.objectContaining({
        items: [
          expect.objectContaining({ name: "Хліб" }),
          expect.objectContaining({ name: "", position: 2 }),
        ],
      }),
    );
  });

  it("disables every field when disabled=true", () => {
    const [draft] = [baseDraft()];
    render(
      <ReceiptReviewForm
        draft={draft}
        setDraft={vi.fn()}
        category="other"
        setCategory={vi.fn()}
        disabled
      />,
    );
    expect(screen.getByLabelText("Магазин")).toBeDisabled();
    expect(screen.getByLabelText("Категорія")).toBeDisabled();
  });

  it("keeps income custom categories out of the receipt expense picker", () => {
    const draft = baseDraft();
    render(
      <ReceiptReviewForm
        draft={draft}
        setDraft={vi.fn()}
        category="other"
        setCategory={vi.fn()}
        customCategories={[
          { id: "custom-hobby", label: "Хобі" },
          { id: "custom-rent", label: "Оренда", kind: "income" },
        ]}
      />,
    );
    const labels = Array.from(
      screen.getByLabelText("Категорія").querySelectorAll("option"),
    ).map((option) => option.textContent);
    expect(labels).toContain("Хобі");
    expect(labels).not.toContain("Оренда");
  });

  describe("підсумку на фото не видно (рішення власника 2026-11-19)", () => {
    it("vision-чек із позиціями і сумою 0: попередження біля «Сума», поле підсвічене", () => {
      render(<Harness initialDraft={{ ...baseDraft(), totalKopiykas: 0 }} />);
      const total = screen.getByLabelText("Сума чека");
      expect(total).toHaveAttribute("aria-invalid", "true");
      expect(
        screen.getByText("Підсумку на фото не видно, введи суму."),
      ).toBeInTheDocument();
    });

    it("введена сума прибирає попередження", () => {
      render(<Harness initialDraft={{ ...baseDraft(), totalKopiykas: 0 }} />);
      fireEvent.change(screen.getByLabelText("Сума чека"), {
        target: { value: "42,50" },
      });
      expect(
        screen.queryByText("Підсумку на фото не видно, введи суму."),
      ).not.toBeInTheDocument();
      expect(screen.getByLabelText("Сума чека")).not.toHaveAttribute(
        "aria-invalid",
      );
    });

    it("порожня чернетка («не чек») не дублює попередження біля суми", () => {
      render(
        <Harness
          initialDraft={{
            ...baseDraft(),
            store: "",
            items: [],
            totalKopiykas: 0,
          }}
        />,
      );
      expect(
        screen.queryByText("Підсумку на фото не видно, введи суму."),
      ).not.toBeInTheDocument();
    });
  });
});
