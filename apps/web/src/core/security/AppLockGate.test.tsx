/** @vitest-environment jsdom */
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { AppLockGate } from "./AppLockGate";

function renderGate(state: React.ComponentProps<typeof AppLockGate>["state"]) {
  const props = {
    state,
    onUnlock: vi.fn(async () => true),
    onSetupDone: vi.fn(),
    onSetupCancel: vi.fn(),
    onChangeCancel: vi.fn(),
    onSavePin: vi.fn(async () => {}),
    onVerifyCurrentPin: vi.fn(async () => true),
    onDisablePin: vi.fn(async () => true),
    onDisableCancel: vi.fn(),
    onSignOut: vi.fn(async () => true),
  };
  return render(<AppLockGate {...props} />);
}

describe("AppLockGate", () => {
  it("без PIN нічого не рендерить і не вантажить екран замка", () => {
    const { container } = renderGate("idle");
    expect(container.firstChild).toBeNull();
  });

  it("на холодному старті ставить непрозору завісу синхронно", () => {
    renderGate("checking");
    expect(screen.getByTestId("app-lock-checking")).toHaveClass("bg-bg");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Перевіряю блокування…",
    );
  });

  it("під замком тримає завісу, доки не приїде лінивий екран PIN", async () => {
    renderGate("locked");
    // До резолву лінивого чанка дані закриває та сама завіса.
    expect(screen.getByTestId("app-lock-checking")).toBeInTheDocument();
    expect(await screen.findByText("Введи PIN")).toBeInTheDocument();
    expect(screen.queryByTestId("app-lock-checking")).not.toBeInTheDocument();
  });
});
