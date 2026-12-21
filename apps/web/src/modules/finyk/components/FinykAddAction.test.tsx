// @vitest-environment jsdom
/** @status Active */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
  FinykAddAction,
  FinykAddLayout,
  FinykAddSlot,
  FinykContentEnd,
} from "./FinykAddAction";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("переносить одну дію між шапкою і вільним кінцем списку без смуги над навігацією", () => {
  let intersect: (visible: boolean) => void;
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: IntersectionObserverCallback) {
        intersect = (isIntersecting) =>
          callback(
            [{ isIntersecting } as IntersectionObserverEntry],
            this as unknown as IntersectionObserver,
          );
      }
      observe() {}
      disconnect() {}
    },
  );
  const layout = (page: string) => (
    <FinykAddLayout page={page}>
      <header>
        <FinykAddSlot />
      </header>
      <FinykContentEnd />
      <FinykAddAction sources={[]} />
    </FinykAddLayout>
  );
  const { rerender, container } = render(layout("overview"));
  const header = screen.getByRole("banner");
  const add = () => screen.getByRole("button", { name: "Додати" });
  expect(header).toContainElement(add());
  expect(
    document.documentElement.style.getPropertyValue("--sgt-add-inset"),
  ).toBe("");
  Object.defineProperties(container, {
    clientHeight: { value: 800 },
    scrollHeight: { value: 3000 },
  });
  container.scrollTop = 150;
  fireEvent.scroll(container);
  expect(add()).toHaveClass("opacity-0", "pointer-events-none");
  container.scrollTop = 85;
  fireEvent.scroll(container);
  expect(add()).not.toHaveClass("opacity-0");
  act(() => intersect(true));
  expect(screen.getByTestId("corner-action")).toContainElement(add());
  expect(add()).toHaveTextContent("Додати");
  expect(header).not.toContainElement(add());
  act(() => intersect(false));
  container.scrollTop = 300;
  fireEvent.scroll(container);
  rerender(layout("transactions"));
  expect(header).toContainElement(add());
  expect(add()).not.toHaveClass("opacity-0");
});
