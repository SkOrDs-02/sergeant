// @vitest-environment jsdom
/** Status: Active */
import { act, render, screen, within } from "@testing-library/react";
import { lazy } from "react";
import { expect, it, vi } from "vitest";
import type { AttachmentCheck } from "@sergeant/shared";
import type { AttachmentKindSpec } from "./attachmentKinds";
import { AttachmentReviewSheet } from "./AttachmentReviewSheet";
import type { AttachmentCardState } from "./attachmentTypes";

const card: AttachmentCardState = {
  state: "pending",
  reviewed: false,
  record: {
    id: "r1",
    kind: "receipt",
    sourceApp: null,
    files: [0],
    confidence: 0.9,
    status: "ok",
    checks: [],
    data: {
      source: "vision",
      fiscalNum: null,
      store: "Тестовий магазин",
      storeTaxId: null,
      purchasedAt: "2026-12-12T10:00:00+02:00",
      totalKopiykas: 1250,
      items: [],
      confidence: 0.9,
      rawPayload: {},
    },
  },
};

it("показує статус завантаження аркуша до появи редактора", async () => {
  const Editor = () => <button type="button">Змінити категорію</button>;
  let resolveEditor!: (module: { default: typeof Editor }) => void;
  const loadingEditor = new Promise<{ default: typeof Editor }>((resolve) => {
    resolveEditor = resolve;
  });
  const spec: AttachmentKindSpec = {
    title: "Чек",
    summary: () => "",
    review: () => [],
    ReviewEditor: lazy(() => loadingEditor),
  };

  render(
    <AttachmentReviewSheet
      open
      onClose={vi.fn()}
      card={card}
      spec={spec}
      onChange={vi.fn()}
    />,
  );
  const sheet = within(
    screen.getByRole("dialog", { name: "Перевір перед записом" }),
  );
  expect(sheet.getByRole("status")).toHaveTextContent("Завантаження…");
  expect(sheet.queryByRole("button", { name: "Змінити категорію" })).toBeNull();

  await act(async () => resolveEditor({ default: Editor }));

  expect(
    sheet.getByRole("button", { name: "Змінити категорію" }),
  ).toBeVisible();
  expect(sheet.queryByRole("status")).toBeNull();
});

it.each([
  [39050, 42000, "Сума чека 390,50 ₴, за позиціями 420 ₴"],
  [39000, 38998, "Сума чека 390 ₴, за позиціями 389,98 ₴"],
])("показує суми чека в гривнях: %i і %i копійок", (expected, actual, text) => {
  renderCheck({ code: "receipt_items_sum", expected, actual });
  expect(screen.getByText(text)).toBeVisible();
});

it.each([
  ["total_reps", "Усього повторів: на екрані 40, з даних 42"],
  ["total_tonnage", "Загальний тоннаж: на екрані 40, з даних 42"],
] as const)("лишає %s у власних одиницях", (code, text) => {
  renderCheck({ code, expected: 40, actual: 42 });
  expect(screen.getByText(text)).toBeVisible();
});

it("не повторює застаріле серверне порівняння над живою звіркою чека", () => {
  if (card.record.kind !== "receipt" || !card.record.data)
    throw Error("fixture");
  const Editor = () => <p>За позиціями</p>;
  render(
    <AttachmentReviewSheet
      open
      onClose={vi.fn()}
      card={{
        ...card,
        record: {
          ...card.record,
          data: { ...card.record.data, itemsComplete: true },
          checks: [
            {
              code: "receipt_items_sum",
              expected: 1250,
              actual: 1500,
              ok: false,
              exerciseIndex: null,
            },
          ],
        },
      }}
      spec={{
        title: "Чек",
        summary: () => "",
        review: () => [],
        ReviewEditor: Editor,
      }}
      onChange={vi.fn()}
    />,
  );
  expect(screen.getByText("За позиціями")).toBeVisible();
  expect(screen.queryByText(/Сума чека 12/)).toBeNull();
});

function renderCheck(
  check: Pick<AttachmentCheck, "code" | "expected" | "actual">,
) {
  render(
    <AttachmentReviewSheet
      open
      onClose={vi.fn()}
      card={{
        ...card,
        record: {
          ...card.record,
          checks: [{ ...check, ok: false, exerciseIndex: null }],
        },
      }}
      spec={{ title: "Чек", summary: () => "", review: () => [] }}
      onChange={vi.fn()}
    />,
  );
}
