// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerDirtyState } from "@shared/lib/ui/dirtyState";

const toast = vi.hoisted(() => ({ info: vi.fn(() => 7), dismiss: vi.fn() }));
vi.mock("@shared/hooks/useToast", () => ({ useToast: () => toast }));

import { useNotificationOpen } from "./useNotificationOpen";

const navigate = vi.fn();
const openModule = vi.fn();
const sw = new EventTarget();
let releaseDirty: (() => void) | undefined;

function click(data: unknown) {
  act(() => {
    sw.dispatchEvent(new MessageEvent("message", { data }));
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/finyk/transactions");
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: sw,
  });
  renderHook(() => useNotificationOpen(navigate, openModule));
});

afterEach(() => {
  releaseDirty?.();
  releaseDirty = undefined;
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "serviceWorker");
});

describe("useNotificationOpen", () => {
  it("goes to the address with its whole query, without asking", () => {
    click({ type: "OPEN_PATH", path: "/finyk/budgets?cat=food&x=1" });
    expect(navigate).toHaveBeenCalledExactlyOnceWith(
      "/finyk/budgets?cat=food&x=1",
    );
    expect(toast.info).not.toHaveBeenCalled();
  });

  it("opens a module from the /?module= form", () => {
    click({ type: "OPEN_PATH", path: "/?module=nutrition" });
    expect(openModule).toHaveBeenCalledExactlyOnceWith("nutrition", {
      source: "pwa_shortcut",
    });
    expect(navigate).not.toHaveBeenCalled();
  });

  it("stays and asks when something is unsaved, then loads the address on consent", () => {
    const assign = vi.fn();
    vi.stubGlobal("location", {
      origin: window.location.origin,
      pathname: "/finyk/transactions",
      search: "",
      hash: "",
      assign,
    });
    releaseDirty = registerDirtyState();
    click({ type: "OPEN_PATH", path: "/finyk/budgets" });
    expect(navigate).not.toHaveBeenCalled();
    const action = toast.info.mock.calls[0]!.at(2) as unknown as {
      onClick: () => void;
    };
    action.onClick();
    expect(assign).toHaveBeenCalledExactlyOnceWith("/finyk/budgets");
  });

  it("replaces the previous question with the latest notification", () => {
    releaseDirty = registerDirtyState();
    click({ type: "OPEN_PATH", path: "/finyk/budgets" });
    click({ type: "OPEN_PATH", path: "/routine" });
    expect(toast.dismiss).toHaveBeenCalledExactlyOnceWith(7);
    expect(toast.info).toHaveBeenCalledTimes(2);
  });

  it("drops the previous question when the latest notification is about this screen", () => {
    releaseDirty = registerDirtyState();
    click({ type: "OPEN_PATH", path: "/finyk/budgets" });
    click({ type: "OPEN_PATH", path: "/finyk/transactions" });
    expect(toast.dismiss).toHaveBeenCalledExactlyOnceWith(7);
    expect(toast.info).toHaveBeenCalledTimes(1);
  });

  it("does nothing for the current address, other messages and foreign origins", () => {
    releaseDirty = registerDirtyState();
    click({ type: "OPEN_PATH", path: "/finyk/transactions" });
    click({ type: "OPEN_PATH", path: "//evil.test/x" });
    click({ type: "SOMETHING" });
    click(null);
    expect(toast.info).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });
});
