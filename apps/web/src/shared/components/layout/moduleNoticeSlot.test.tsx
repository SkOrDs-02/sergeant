// @vitest-environment jsdom
/**
 * Last validated: 2026-12-14
 * Status: Active
 */
import { render, screen } from "@testing-library/react";
import { createPortal } from "react-dom";
import { describe, expect, it } from "vitest";

import { ModuleHeader } from "./ModuleHeader";
import { useModuleNoticeSlot } from "./moduleNoticeSlot";

function Notice() {
  const slot = useModuleNoticeSlot();
  const node = <p data-testid="notice">Записи зараз не зберігаються</p>;
  return slot ? createPortal(node, slot) : node;
}

describe("moduleNoticeSlot", () => {
  it("банер оболонки стоїть під рядком шапки, а не над нею", () => {
    render(
      <>
        <Notice />
        <ModuleHeader title="Фінік" />
      </>,
    );
    const notice = screen.getByTestId("notice");
    expect(notice.closest("[data-module-notice-slot]")).toHaveClass(
      "max-h-[35dvh]",
      "overflow-y-auto",
    );
    const title = screen.getByTestId("module-header-title");
    expect(
      title.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("без шапки банер лишається на місці", () => {
    const { unmount } = render(<ModuleHeader title="Фінік" />);
    unmount();
    render(<Notice />);
    expect(
      screen.getByTestId("notice").closest("[data-module-notice-slot]"),
    ).toBeNull();
  });
});
