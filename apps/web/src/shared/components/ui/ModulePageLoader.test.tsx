/** @vitest-environment jsdom */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { ModulePageLoader } from "./ModulePageLoader";

afterEach(cleanup);

function navTabs(container: HTMLElement): number {
  const grid = container.querySelector(".bottom-nav-shell > div");
  return grid ? grid.children.length : 0;
}

describe("ModulePageLoader", () => {
  it("renders an accessible busy status region", () => {
    render(<ModulePageLoader />);
    const status = screen.getByRole("status");
    expect(status.getAttribute("aria-busy")).toBe("true");
    expect(status.getAttribute("aria-label")).toBeTruthy();
  });

  it("без withChrome малює лише вміст, без шапки й навбару", () => {
    const { container } = render(<ModulePageLoader module="finyk" />);
    expect(container.querySelector(".bottom-nav-shell")).toBeNull();
    expect(container.querySelector(".bg-panel")).not.toBeNull();
  });

  // Кількість вкладок збігається з `ModuleBottomNav` модуля, тож навбар
  // скелета не стрибає, коли приходить справжній.
  it.each([
    ["finyk", 5],
    ["fizruk", 4],
    ["routine", 3],
    ["nutrition", 4],
  ] as const)("%s з withChrome: навбар на %i вкладок", (module, tabs) => {
    const { container } = render(
      <ModulePageLoader module={module} withChrome />,
    );
    expect(navTabs(container)).toBe(tabs);
  });

  it("картка огляду фарбується акцентом свого модуля", () => {
    const { container } = render(
      <ModulePageLoader module="routine" withChrome />,
    );
    expect(container.querySelector(".bg-routine\\/10")).not.toBeNull();
  });

  it("forwards className onto the outer wrapper", () => {
    render(<ModulePageLoader className="extra-class" />);
    expect(screen.getByRole("status").className).toContain("extra-class");
  });
});
