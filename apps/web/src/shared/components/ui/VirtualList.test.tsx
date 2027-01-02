// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

const { useVirtualizer } = vi.hoisted(() => ({
  useVirtualizer: vi.fn(),
}));

vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: (options: unknown) => useVirtualizer(options),
  measureElement: (el: HTMLElement) => Number(el.dataset["height"]),
}));

import { VirtualList } from "./VirtualList";

describe("VirtualList", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders virtual rows with internal scrolling and fixed height", () => {
    useVirtualizer.mockReturnValue({
      getVirtualItems: () => [
        { index: 0, key: "row-a", start: 0 },
        { index: 2, key: "row-c", start: 88 },
      ],
      getTotalSize: () => 132,
      measureElement: vi.fn(),
    });

    const { container } = render(
      <VirtualList
        items={["alpha", "bravo", "charlie"]}
        estimateSize={44}
        height={220}
        className="custom-list"
      >
        {(item, index) => (
          <span>
            {index}:{item}
          </span>
        )}
      </VirtualList>,
    );

    const scroller = container.firstElementChild as HTMLElement;
    expect(scroller.className).toContain("overflow-y-auto");
    expect(scroller.className).toContain("custom-list");
    expect(scroller.style.height).toBe("220px");
    expect(screen.getByText("0:alpha")).toBeInTheDocument();
    expect(screen.getByText("2:charlie")).toBeInTheDocument();
    expect(container.querySelector('[data-index="2"]')).toHaveStyle({
      transform: "translateY(88px)",
    });
  });

  it("passes optional virtualizer settings and uses an external scroll parent", () => {
    const externalScroller = document.createElement("div");
    const measureElement = vi.fn();
    useVirtualizer.mockReturnValue({
      getVirtualItems: () => [
        { index: 0, key: "custom-a", start: 0 },
        { index: 99, key: "missing", start: 50 },
      ],
      getTotalSize: () => 100,
      measureElement,
    });

    const getItemKey = vi.fn((_index: number, item: { id: string }) => item.id);
    const estimateSize = vi.fn((index: number) => 30 + index);
    const { container } = render(
      <VirtualList
        items={[{ id: "a", label: "Alpha" }]}
        estimateSize={estimateSize}
        scrollElement={externalScroller}
        overscan={3}
        getItemKey={getItemKey}
        style={{ paddingTop: 4 }}
      >
        {(item) => <span>{item.label}</span>}
      </VirtualList>,
    );

    const options = useVirtualizer.mock.calls[0]?.[0] as {
      count: number;
      getScrollElement: () => HTMLElement | null;
      estimateSize: (index: number) => number;
      overscan: number;
      getItemKey: (index: number) => string | number;
    };
    expect(options.count).toBe(1);
    expect(options.getScrollElement()).toBe(externalScroller);
    expect(options.estimateSize(2)).toBe(32);
    expect(options.overscan).toBe(3);
    expect(options.getItemKey(0)).toBe("a");
    expect(options.getItemKey(99)).toBe(99);

    const scroller = container.firstElementChild as HTMLElement;
    expect(scroller.style.height).toBe("");
    expect(scroller.style.paddingTop).toBe("4px");
    expect(screen.getByText("Alpha")).toBeInTheDocument();
    expect(container.querySelector('[data-index="99"]')).toBeNull();
  });

  it("із зовнішнім скролом враховує висоту контенту над списком (scrollMargin)", () => {
    // Фідбек 2026-11-30: під високим блоком карток рядки зверху екрана не
    // рендерились, бо віртуалізатор вважав, що список стоїть на scrollTop 0.
    const scroller = document.createElement("div");
    document.body.appendChild(scroller);
    vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue({
      top: 0,
    } as DOMRect);
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue({ top: 1200 } as DOMRect);
    useVirtualizer.mockReturnValue({
      getVirtualItems: () => [{ index: 0, key: "a", start: 1200 }],
      getTotalSize: () => 64,
      measureElement: vi.fn(),
    });

    const { container } = render(
      <VirtualList items={["alpha"]} estimateSize={64} scrollElement={scroller}>
        {(item) => <span>{item}</span>}
      </VirtualList>,
      { container: scroller.appendChild(document.createElement("div")) },
    );

    const last = useVirtualizer.mock.calls.at(-1)?.[0] as {
      scrollMargin: number;
    };
    expect(last.scrollMargin).toBe(1200);
    // `start` віртуалізатора включає scrollMargin; рядок стоїть у списку з 0.
    expect(container.querySelector('[data-index="0"]')).toHaveStyle({
      transform: "translateY(0px)",
    });
    rectSpy.mockRestore();
    scroller.remove();
  });

  it("maxHeight: висота за виміряним вмістом, а не за оцінкою", () => {
    useVirtualizer.mockReturnValue({
      getVirtualItems: () => [{ index: 0, key: "a", start: 0 }],
      getTotalSize: () => 132,
      measureElement: vi.fn(),
    });
    const { container, rerender } = render(
      <VirtualList items={["alpha"]} estimateSize={60} maxHeight={480}>
        {(item) => <span>{item}</span>}
      </VirtualList>,
    );
    const scroller = container.firstElementChild as HTMLElement;
    expect(scroller.style.height).toBe("132px");

    useVirtualizer.mockReturnValue({
      getVirtualItems: () => [{ index: 0, key: "a", start: 0 }],
      getTotalSize: () => 900,
      measureElement: vi.fn(),
    });
    rerender(
      <VirtualList items={["alpha"]} estimateSize={60} maxHeight={480}>
        {(item) => <span>{item}</span>}
      </VirtualList>,
    );
    expect(scroller.style.height).toBe("480px");
  });

  it("sizeKind: оцінка невиміряних рядків бере середню виміряну висоту виду", () => {
    // Різницю «виміряне мінус оцінка» iOS застосовує одним стрибком після
    // зупинки прокрутки (фідбек 2026-12-22: 58 проти 54 px давало -100 px).
    useVirtualizer.mockReturnValue({
      getVirtualItems: () => [],
      getTotalSize: () => 0,
      measureElement: vi.fn(),
    });
    render(
      <VirtualList
        items={["день", "операція", "день"]}
        estimateSize={58}
        sizeKind={(index) => (index === 1 ? "item" : "day")}
        height={200}
      >
        {(item) => <span>{item}</span>}
      </VirtualList>,
    );
    const options = useVirtualizer.mock.calls[0]?.[0] as {
      estimateSize: (index: number) => number;
      measureElement: (
        el: HTMLElement,
        entry: undefined,
        instance: { indexFromElement: () => number },
      ) => number;
    };
    expect(options.estimateSize(2)).toBe(58);
    const row = document.createElement("div");
    row.dataset["height"] = "54";
    options.measureElement(row, undefined, { indexFromElement: () => 0 });
    expect(options.estimateSize(2)).toBe(54);
    expect(options.estimateSize(1)).toBe(58);
  });

  it("із зовнішньою прокруткою не зрізає рамку фокуса власним overflow", () => {
    const { container } = render(
      <VirtualList
        items={["a"]}
        estimateSize={40}
        scrollElement={document.createElement("div")}
        className="custom-list"
      >
        {(item) => <span>{item}</span>}
      </VirtualList>,
    );
    expect(container.querySelector(".custom-list")?.className).not.toContain(
      "overflow",
    );
  });
});
