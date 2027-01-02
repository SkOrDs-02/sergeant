/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render } from "@testing-library/react";
import { SwipeToAction } from "./SwipeToAction";

/**
 * Знаходить внутрішній контейнер із touch-хендлерами. Він — прямий
 * нащадок кореневого оверлея і містить children. Пошук по елементу з
 * inline-стилем `transform: translateX(...)` найменш крихкий.
 */
function getTouchTarget(container: HTMLElement): HTMLDivElement {
  const root = container.firstChild as HTMLElement;
  const candidates = Array.from(root.querySelectorAll<HTMLDivElement>("div"));
  const target = candidates.find((el) =>
    (el.getAttribute("style") || "").includes("translateX("),
  );
  if (!target) throw new Error("Не знайшов touch-контейнер SwipeToAction");
  return target;
}

function touches(x: number, y: number) {
  // React тягне Touch[] з e.touches; для jsdom достатньо масива, що індексується.
  return [{ clientX: x, clientY: y }] as unknown as TouchList;
}

describe("SwipeToAction — mobile gesture regressions", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("лишає браузеру вертикальну прокрутку і масштабування та не скасовує touchmove", () => {
    const action = vi.fn();
    const { container, rerender } = render(
      <SwipeToAction onSwipeLeft={action}>Рядок</SwipeToAction>,
    );
    const target = getTouchTarget(container);
    expect(target.style.touchAction).toBe("pan-y pinch-zoom");
    fireEvent.touchStart(target, { touches: touches(210, 40) });
    const move = new Event("touchmove", { bubbles: true, cancelable: true });
    Object.defineProperty(move, "touches", { value: touches(100, 40) });
    const prevent = vi.spyOn(move, "preventDefault");
    fireEvent(target, move);
    expect(prevent).not.toHaveBeenCalled();
    fireEvent.touchCancel(target);
    rerender(
      <SwipeToAction disabled onSwipeLeft={action}>
        Рядок
      </SwipeToAction>,
    );
    expect(getTouchTarget(container).style.touchAction).toBeFalsy();
  });
  it("лишає свайп без дубля кнопки поверх власної дії рядка", () => {
    const onSwipeLeft = vi.fn();
    const { container } = render(
      <SwipeToAction
        showDesktopActions={false}
        onSwipeLeft={onSwipeLeft}
        rightLabel="Скасувати"
      >
        <button type="button">Виконано</button>
      </SwipeToAction>,
    );
    expect(container.querySelectorAll("button")).toHaveLength(1);
    const target = getTouchTarget(container);
    fireEvent.touchStart(target, { touches: touches(200, 50) });
    fireEvent.touchMove(target, { touches: touches(100, 50) });
    fireEvent.touchEnd(target);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(onSwipeLeft).toHaveBeenCalledTimes(1);
  });
  it("горизонтальний свайп за threshold викликає onSwipeLeft рівно один раз", () => {
    const onSwipeLeft = vi.fn();
    const { container } = render(
      <SwipeToAction onSwipeLeft={onSwipeLeft}>
        <div>tx</div>
      </SwipeToAction>,
    );
    const target = getTouchTarget(container);

    fireEvent.touchStart(target, { touches: touches(200, 50) });
    fireEvent.touchMove(target, { touches: touches(100, 50) }); // dx = -100
    fireEvent.touchEnd(target);
    act(() => {
      vi.advanceTimersByTime(500); // commit timeout (200ms) + запас
    });

    expect(onSwipeLeft).toHaveBeenCalledTimes(1);
  });

  it("подвійний свайп у межах commit-таймаута не дублює дію", () => {
    const onSwipeLeft = vi.fn();
    const { container } = render(
      <SwipeToAction onSwipeLeft={onSwipeLeft}>
        <div>tx</div>
      </SwipeToAction>,
    );
    const target = getTouchTarget(container);

    // 1-й свайп
    fireEvent.touchStart(target, { touches: touches(200, 50) });
    fireEvent.touchMove(target, { touches: touches(100, 50) });
    fireEvent.touchEnd(target);

    // 2-й свайп ДО того як commit-таймаут добіг (200ms)
    fireEvent.touchStart(target, { touches: touches(200, 50) });
    fireEvent.touchMove(target, { touches: touches(100, 50) });
    fireEvent.touchEnd(target);

    act(() => {
      vi.advanceTimersByTime(1000);
    });

    expect(onSwipeLeft).toHaveBeenCalledTimes(1);
  });

  it("вертикальний рух (dy > dx) не триггерить swipe навіть якщо потім dx великий", () => {
    const onSwipeLeft = vi.fn();
    const onSwipeRight = vi.fn();
    const { container } = render(
      <SwipeToAction onSwipeLeft={onSwipeLeft} onSwipeRight={onSwipeRight}>
        <div>tx</div>
      </SwipeToAction>,
    );
    const target = getTouchTarget(container);

    fireEvent.touchStart(target, { touches: touches(100, 100) });
    // Перший значимий рух — явно вертикальний. isHorizontal = false на
    // весь drag, подальші горизонтальні рухи ігноруються.
    fireEvent.touchMove(target, { touches: touches(102, 150) });
    fireEvent.touchMove(target, { touches: touches(0, 150) }); // dx = -100
    fireEvent.touchEnd(target);
    act(() => {
      vi.advanceTimersByTime(500);
    });

    expect(onSwipeLeft).not.toHaveBeenCalled();
    expect(onSwipeRight).not.toHaveBeenCalled();
  });

  it("tap без переміщення (dx=dy<5) не тригерить свайп", () => {
    const onSwipeLeft = vi.fn();
    const { container } = render(
      <SwipeToAction onSwipeLeft={onSwipeLeft}>
        <div>tx</div>
      </SwipeToAction>,
    );
    const target = getTouchTarget(container);

    fireEvent.touchStart(target, { touches: touches(100, 100) });
    fireEvent.touchMove(target, { touches: touches(102, 101) }); // dx=2 dy=1
    fireEvent.touchEnd(target);
    act(() => {
      vi.advanceTimersByTime(500);
    });

    expect(onSwipeLeft).not.toHaveBeenCalled();
  });

  it("свайп НЕ за threshold повертає елемент у вихідне положення (offset=0)", () => {
    const onSwipeLeft = vi.fn();
    const { container } = render(
      <SwipeToAction onSwipeLeft={onSwipeLeft}>
        <div>tx</div>
      </SwipeToAction>,
    );
    const target = getTouchTarget(container);

    fireEvent.touchStart(target, { touches: touches(200, 50) });
    fireEvent.touchMove(target, { touches: touches(160, 50) }); // dx = -40, < 60
    fireEvent.touchEnd(target);
    act(() => {
      vi.advanceTimersByTime(500);
    });

    expect(onSwipeLeft).not.toHaveBeenCalled();
    // Офсет скидається — transform повертається до 0px
    expect(target.getAttribute("style") || "").toMatch(/translateX\(0px\)/);
  });

  it("disabled — touchStart ігнорується і action не тригериться", () => {
    const onSwipeLeft = vi.fn();
    const { container } = render(
      <SwipeToAction onSwipeLeft={onSwipeLeft} disabled>
        <div>tx</div>
      </SwipeToAction>,
    );
    const target = getTouchTarget(container);

    fireEvent.touchStart(target, { touches: touches(200, 50) });
    fireEvent.touchMove(target, { touches: touches(50, 50) });
    fireEvent.touchEnd(target);
    act(() => {
      vi.advanceTimersByTime(500);
    });

    expect(onSwipeLeft).not.toHaveBeenCalled();
  });

  it("multitouch (2 пальці) ігнорується: pinch-zoom не повинен тригерити свайп", () => {
    const onSwipeLeft = vi.fn();
    const { container } = render(
      <SwipeToAction onSwipeLeft={onSwipeLeft}>
        <div>tx</div>
      </SwipeToAction>,
    );
    const target = getTouchTarget(container);

    // touchstart з двома точками (pinch) — гаситься на старті.
    fireEvent.touchStart(target, {
      touches: [
        { clientX: 200, clientY: 50 },
        { clientX: 150, clientY: 60 },
      ] as unknown as TouchList,
    });
    fireEvent.touchMove(target, { touches: touches(50, 50) });
    fireEvent.touchEnd(target);
    act(() => {
      vi.advanceTimersByTime(500);
    });

    expect(onSwipeLeft).not.toHaveBeenCalled();
  });

  it("скидає активний drag, якщо під час руху зʼявляється другий дотик", () => {
    const onSwipeLeft = vi.fn();
    const { container } = render(
      <SwipeToAction onSwipeLeft={onSwipeLeft}>
        <div>tx</div>
      </SwipeToAction>,
    );
    const target = getTouchTarget(container);

    fireEvent.touchStart(target, { touches: touches(200, 50) });
    fireEvent.touchMove(target, { touches: touches(150, 50) });
    fireEvent.touchMove(target, {
      touches: [
        { clientX: 120, clientY: 50 },
        { clientX: 100, clientY: 60 },
      ] as unknown as TouchList,
    });
    fireEvent.touchEnd(target);
    act(() => {
      vi.advanceTimersByTime(500);
    });

    expect(onSwipeLeft).not.toHaveBeenCalled();
    expect(target.getAttribute("style") || "").toMatch(/translateX\(0px\)/);
  });

  it("touchCancel у середині drag повертає offset у 0 та не викликає action", () => {
    const onSwipeLeft = vi.fn();
    const { container } = render(
      <SwipeToAction onSwipeLeft={onSwipeLeft}>
        <div>tx</div>
      </SwipeToAction>,
    );
    const target = getTouchTarget(container);

    fireEvent.touchStart(target, { touches: touches(200, 50) });
    fireEvent.touchMove(target, { touches: touches(120, 50) }); // dx = -80
    fireEvent.touchCancel(target);
    act(() => {
      vi.advanceTimersByTime(500);
    });

    expect(onSwipeLeft).not.toHaveBeenCalled();
    expect(target.getAttribute("style") || "").toMatch(/translateX\(0px\)/);
  });

  it("swipe у напрямку без хендлера (onSwipeLeft відсутній) не фризить offset", () => {
    const onSwipeRight = vi.fn();
    const { container } = render(
      <SwipeToAction onSwipeRight={onSwipeRight}>
        <div>tx</div>
      </SwipeToAction>,
    );
    const target = getTouchTarget(container);

    fireEvent.touchStart(target, { touches: touches(200, 50) });
    fireEvent.touchMove(target, { touches: touches(100, 50) }); // вліво
    fireEvent.touchEnd(target);
    act(() => {
      vi.advanceTimersByTime(500);
    });

    expect(onSwipeRight).not.toHaveBeenCalled();
    expect(target.getAttribute("style") || "").toMatch(/translateX\(0px\)/);
  });

  it("правий свайп за threshold викликає onSwipeRight", () => {
    const onSwipeRight = vi.fn();
    const { container } = render(
      <SwipeToAction onSwipeRight={onSwipeRight}>
        <div>tx</div>
      </SwipeToAction>,
    );
    const target = getTouchTarget(container);

    fireEvent.touchStart(target, { touches: touches(100, 50) });
    fireEvent.touchMove(target, { touches: touches(190, 50) });
    fireEvent.touchEnd(target);
    act(() => {
      vi.advanceTimersByTime(500);
    });

    expect(onSwipeRight).toHaveBeenCalledTimes(1);
  });

  it("показує first-use hint із кастомним текстом і ховає його таймером", () => {
    const { queryByText } = render(
      <SwipeToAction onSwipeLeft={vi.fn()} showHint hintText="Потягни картку">
        <div>tx</div>
      </SwipeToAction>,
    );

    expect(queryByText("Потягни картку")).toBeNull();
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(queryByText("Потягни картку")).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(queryByText("Потягни картку")).toBeNull();
  });
});

describe("SwipeToAction — підказка і дії без свайпу", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("підказка стоїть окремим рядком під рядком, а не поверх нього", () => {
    vi.useFakeTimers();
    localStorage.clear();
    const { getByText, container } = render(
      <SwipeToAction onSwipeLeft={vi.fn()} showHint hintText="Потягни картку">
        <div>tx</div>
      </SwipeToAction>,
    );
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    const hint = getByText("Потягни картку").parentElement as HTMLElement;
    // Не в обрізаному `-top-8` і не `absolute bottom-0` поверх категорії й
    // суми: сусід рядка в потоці.
    expect(hint.className).not.toContain("-top-8");
    expect(hint.className).not.toContain("absolute");
    expect(container.firstChild).not.toContainElement(hint);
    expect(container.firstChild?.nextSibling).toBe(hint);
    // `Icon` на невідому назву мовчки повертає null: стрілка має бути в DOM.
    expect(hint.querySelector("svg")).not.toBeNull();
  });

  it("на fine pointer (desktop) підказка про свайп не показується", () => {
    vi.useFakeTimers();
    localStorage.clear();
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    const { queryByText } = render(
      <SwipeToAction onSwipeLeft={vi.fn()} showHint hintText="Потягни картку">
        <div>tx</div>
      </SwipeToAction>,
    );
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(queryByText("Потягни картку")).toBeNull();
  });

  it("кнопка дії з aria-label викликає onSwipeLeft", () => {
    const onSwipeLeft = vi.fn();
    const { getByRole } = render(
      <SwipeToAction onSwipeLeft={onSwipeLeft} rightLabel="Приховати">
        <div>tx</div>
      </SwipeToAction>,
    );
    fireEvent.click(getByRole("button", { name: "Приховати" }));
    expect(onSwipeLeft).toHaveBeenCalledTimes(1);
  });

  it("без рядкового підпису кнопки немає", () => {
    const { queryByRole } = render(
      <SwipeToAction onSwipeLeft={vi.fn()} rightLabel={<span>x</span>}>
        <div>tx</div>
      </SwipeToAction>,
    );
    expect(queryByRole("button")).toBeNull();
  });

  it("Delete на рядку виконує ліву дію; у полі вводу — ні", () => {
    const onSwipeLeft = vi.fn();
    const { getByText, container } = render(
      <SwipeToAction onSwipeLeft={onSwipeLeft}>
        <div>
          <button type="button">row</button>
          <input aria-label="поле" />
        </div>
      </SwipeToAction>,
    );
    fireEvent.keyDown(getByText("row"), { key: "Delete" });
    expect(onSwipeLeft).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(container.querySelector("input")!, { key: "Delete" });
    expect(onSwipeLeft).toHaveBeenCalledTimes(1);
  });
});
