// @vitest-environment jsdom
/** Status: Active */
import { act, render, screen, within } from "@testing-library/react";
import { lazy } from "react";
import { expect, it, vi } from "vitest";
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
