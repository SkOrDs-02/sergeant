// @vitest-environment jsdom
/**
 * Tests for `Slider` — keyboard model, controlled/uncontrolled single +
 * range modes, pointer drag, and the disabled guard.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, fireEvent, screen } from "@testing-library/react";
import { Slider } from "./Slider";

function getThumbs(): HTMLElement[] {
  return screen.getAllByRole("slider");
}

describe("Slider (single mode)", () => {
  it("renders one thumb with correct ARIA bounds", () => {
    render(<Slider aria-label="Vol" min={0} max={100} defaultValue={40} />);
    const thumb = screen.getByRole("slider");
    expect(thumb).toHaveAttribute("aria-valuemin", "0");
    expect(thumb).toHaveAttribute("aria-valuemax", "100");
    expect(thumb).toHaveAttribute("aria-valuenow", "40");
  });

  it("increments by step on ArrowRight (uncontrolled)", () => {
    const onChange = vi.fn();
    render(
      <Slider
        aria-label="Vol"
        defaultValue={40}
        step={5}
        onChange={onChange}
      />,
    );
    fireEvent.keyDown(screen.getByRole("slider"), { key: "ArrowRight" });
    expect(onChange).toHaveBeenCalledWith(45);
    expect(screen.getByRole("slider")).toHaveAttribute("aria-valuenow", "45");
  });

  it("decrements on ArrowDown and multiplies step ×10 with Shift", () => {
    const onChange = vi.fn();
    render(
      <Slider
        aria-label="Vol"
        defaultValue={50}
        step={2}
        onChange={onChange}
      />,
    );
    const thumb = screen.getByRole("slider");
    fireEvent.keyDown(thumb, { key: "ArrowDown" });
    expect(onChange).toHaveBeenLastCalledWith(48);
    fireEvent.keyDown(thumb, { key: "ArrowUp", shiftKey: true });
    expect(onChange).toHaveBeenLastCalledWith(68); // 48 + 2*10
  });

  it("jumps to min/max on Home/End", () => {
    const onChange = vi.fn();
    render(
      <Slider
        aria-label="Vol"
        min={10}
        max={90}
        defaultValue={50}
        onChange={onChange}
      />,
    );
    const thumb = screen.getByRole("slider");
    fireEvent.keyDown(thumb, { key: "Home" });
    expect(onChange).toHaveBeenLastCalledWith(10);
    fireEvent.keyDown(thumb, { key: "End" });
    expect(onChange).toHaveBeenLastCalledWith(90);
  });

  it("pages by 10% of the range on PageUp/PageDown", () => {
    const onChange = vi.fn();
    render(
      <Slider
        aria-label="Vol"
        min={0}
        max={100}
        defaultValue={50}
        onChange={onChange}
      />,
    );
    const thumb = screen.getByRole("slider");
    fireEvent.keyDown(thumb, { key: "PageUp" });
    expect(onChange).toHaveBeenLastCalledWith(60);
    fireEvent.keyDown(thumb, { key: "PageDown" });
    expect(onChange).toHaveBeenLastCalledWith(50);
  });

  it("clamps at the max boundary", () => {
    const onChange = vi.fn();
    render(
      <Slider
        aria-label="Vol"
        max={100}
        defaultValue={100}
        onChange={onChange}
      />,
    );
    fireEvent.keyDown(screen.getByRole("slider"), { key: "ArrowRight" });
    expect(screen.getByRole("slider")).toHaveAttribute("aria-valuenow", "100");
  });

  it("ignores unrelated keys", () => {
    const onChange = vi.fn();
    render(<Slider aria-label="Vol" defaultValue={40} onChange={onChange} />);
    fireEvent.keyDown(screen.getByRole("slider"), { key: "a" });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("places the thumb at the end of a track whose range is below one", () => {
    render(<Slider aria-label="Level" min={0.05} max={0.95} step={0.1} />);
    const thumb = screen.getByRole("slider");
    fireEvent.keyDown(thumb, { key: "End" });
    expect(thumb).toHaveAttribute("aria-valuenow", "0.95");
    expect(thumb).toHaveStyle({ left: "calc(100% - 10px)" });
  });

  it("keeps a finite thumb position when both bounds are equal", () => {
    render(<Slider aria-label="Level" min={0.5} max={0.5} />);
    const thumb = screen.getByRole("slider");
    expect(thumb).toHaveAttribute("aria-valuenow", "0.5");
    expect(thumb).toHaveStyle({ left: "calc(0% - 10px)" });
  });

  it("respects controlled value (does not self-update)", () => {
    const onChange = vi.fn();
    render(<Slider aria-label="Vol" value={30} onChange={onChange} step={1} />);
    const thumb = screen.getByRole("slider");
    fireEvent.keyDown(thumb, { key: "ArrowRight" });
    expect(onChange).toHaveBeenCalledWith(31);
    // value stays 30 because the parent owns it
    expect(thumb).toHaveAttribute("aria-valuenow", "30");
  });

  it.each([
    { min: 0.05, max: 1, step: 0.1, expected: 0.15 },
    { min: 0, max: 0.001, step: 1e-7, expected: 1e-7 },
    { min: 0, max: 1e-99, step: 1e-101, expected: 1e-101 },
  ])("preserves the step grid from $min with step $step", (point) => {
    const { min, max, step, expected } = point;
    const onChangeEnd = vi.fn();
    render(
      <Slider
        aria-label="Level"
        min={min}
        max={max}
        step={step}
        onChangeEnd={onChangeEnd}
      />,
    );
    const thumb = screen.getByRole("slider");
    fireEvent.keyDown(thumb, { key: "ArrowRight" });
    expect(thumb).toHaveAttribute("aria-valuenow", String(expected));
    expect(onChangeEnd).toHaveBeenLastCalledWith(expected);
  });

  it("does not respond when disabled", () => {
    const onChange = vi.fn();
    render(
      <Slider
        aria-label="Vol"
        defaultValue={40}
        disabled
        onChange={onChange}
      />,
    );
    const thumb = screen.getByRole("slider");
    expect(thumb).toHaveAttribute("tabindex", "-1");
    fireEvent.keyDown(thumb, { key: "ArrowRight" });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("uses formatValue for aria-valuetext", () => {
    render(
      <Slider
        aria-label="Vol"
        defaultValue={50}
        formatValue={(n) => `${n}%`}
        showTooltip
      />,
    );
    const thumb = screen.getByRole("slider");
    expect(thumb).toHaveAttribute("aria-valuetext", "50%");
    fireEvent.focus(thumb);
    expect(screen.getByText("50%")).toBeInTheDocument();
  });
});

describe("Slider (range mode)", () => {
  it("renders two thumbs and prevents them from crossing", () => {
    const onChange = vi.fn();
    render(
      <Slider
        range
        aria-label="Price"
        min={0}
        max={100}
        defaultValue={[20, 80]}
        onChange={onChange}
      />,
    );
    const thumbs = getThumbs();
    expect(thumbs).toHaveLength(2);
    // push lower thumb up toward (and past) the upper — it should cap at hi
    fireEvent.keyDown(thumbs[0]!, { key: "End" }); // tries to go to max 100
    const call = onChange.mock.calls.at(-1)![0] as [number, number];
    expect(call[0]).toBeLessThanOrEqual(call[1]);
    expect(call[1]).toBe(80);
  });

  it("moves the upper thumb independently", () => {
    const onChange = vi.fn();
    render(
      <Slider
        range
        aria-label="Price"
        defaultValue={[20, 60]}
        onChange={onChange}
      />,
    );
    const thumbs = getThumbs();
    fireEvent.keyDown(thumbs[1]!, { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith([20, 61]);
  });
});

describe("Slider pointer interaction", () => {
  beforeEach(() => {
    // jsdom lacks pointer-capture; stub so the handlers don't throw.
    Object.defineProperty(HTMLElement.prototype, "setPointerCapture", {
      configurable: true,
      value: vi.fn(),
    });
    Object.defineProperty(HTMLElement.prototype, "releasePointerCapture", {
      configurable: true,
      value: vi.fn(),
    });
    Object.defineProperty(HTMLElement.prototype, "getBoundingClientRect", {
      configurable: true,
      value: () => ({
        left: 0,
        top: 0,
        width: 200,
        height: 10,
        right: 200,
        bottom: 10,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }),
    });
  });

  it("commits a value on track pointer-down at a fractional position", () => {
    const onChange = vi.fn();
    const onChangeEnd = vi.fn();
    const { container } = render(
      <Slider
        aria-label="Vol"
        min={0}
        max={100}
        defaultValue={0}
        onChange={onChange}
        onChangeEnd={onChangeEnd}
      />,
    );
    const track = container.querySelector("[data-slider-id] > div")!;
    fireEvent.pointerDown(track, { clientX: 100, clientY: 5, pointerId: 1 });
    // 100/200 = 50% of [0,100] → 50
    expect(onChange).toHaveBeenCalledWith(50);
    fireEvent.pointerUp(track, { clientX: 100, clientY: 5, pointerId: 1 });
    expect(onChangeEnd).toHaveBeenCalled();
  });

  it("keeps the last drag value when a touch gesture is cancelled", () => {
    const onChangeEnd = vi.fn();
    const { container } = render(
      <Slider
        aria-label="Vol"
        defaultValue={20}
        showTooltip
        onChangeEnd={onChangeEnd}
      />,
    );
    const track = container.querySelector("[data-slider-id] > div")!;
    const thumb = screen.getByRole("slider");
    fireEvent.pointerDown(track, { clientX: 40, pointerId: 1 });
    fireEvent.pointerMove(track, { clientX: 120, pointerId: 1 });
    expect(thumb).toHaveAttribute("aria-valuenow", "60");
    expect(screen.getByText("60")).toBeInTheDocument();

    fireEvent.pointerCancel(track, { clientX: 0, pointerId: 1 });
    expect(thumb).toHaveAttribute("aria-valuenow", "60");
    expect(onChangeEnd).toHaveBeenCalledExactlyOnceWith(60);
    expect(screen.queryByText("60")).not.toBeInTheDocument();
    fireEvent.pointerMove(track, { clientX: 160, pointerId: 1 });
    expect(thumb).toHaveAttribute("aria-valuenow", "60");
  });

  it("moves the nearest vertical range thumb and updates its ARIA bounds", () => {
    const onChangeEnd = vi.fn();
    const { container } = render(
      <Slider
        range
        aria-label="Temperature"
        orientation="vertical"
        size="sm"
        ticks={[0, 50, 100]}
        defaultValue={[20, 80]}
        onChangeEnd={onChangeEnd}
      />,
    );
    const [lower, upper] = getThumbs();
    const track = container.querySelector("[data-slider-id] > div")!;
    fireEvent.pointerDown(track, { clientY: 1, pointerId: 1 });
    fireEvent.pointerMove(track, { clientY: 6, pointerId: 1 });
    fireEvent.pointerUp(track, { clientY: 6, pointerId: 1 });

    expect(lower).toHaveAttribute("aria-valuenow", "20");
    expect(lower).toHaveAttribute("aria-valuemax", "40");
    expect(upper).toHaveAttribute("aria-valuenow", "40");
    expect(upper).toHaveAttribute("aria-valuemin", "20");
    expect(upper).toHaveAttribute("aria-orientation", "vertical");
    expect(onChangeEnd).toHaveBeenCalledExactlyOnceWith([20, 40]);
  });

  it("shows the value tooltip while dragging and clears it once the drag ends (bug fix)", () => {
    const { container } = render(
      <Slider
        aria-label="Vol"
        min={0}
        max={100}
        defaultValue={0}
        showTooltip
        formatValue={(n) => `${n} грн`}
      />,
    );
    const track = container.querySelector("[data-slider-id] > div")!;
    fireEvent.pointerDown(track, { clientX: 100, clientY: 5, pointerId: 1 });
    expect(screen.getByText("50 грн")).toBeInTheDocument();
    fireEvent.pointerUp(track, { clientX: 100, clientY: 5, pointerId: 1 });
    // Tooltip must not survive the interaction end (was previously stuck
    // forever — the only clear path was thumb `onBlur`, which never fires
    // on touch since pointer capture lives on the track).
    expect(screen.queryByText("50 грн")).not.toBeInTheDocument();
  });

  it("keeps the focused thumb's tooltip through focus → drag → release, clearing only on blur (review fix)", () => {
    const { container } = render(
      <Slider
        aria-label="Vol"
        min={0}
        max={100}
        defaultValue={0}
        showTooltip
        formatValue={(n) => `${n} грн`}
      />,
    );
    const thumb = screen.getByRole("slider");
    // Real DOM focus so document.activeElement points at the thumb — that's
    // what the pointer-up handler checks. jsdom does not reliably deliver
    // the native focus event through React's root listener, so fire the
    // synthetic event too (the component reacts to onFocus).
    (thumb as HTMLElement).focus();
    fireEvent.focus(thumb);
    expect(document.activeElement).toBe(thumb);
    expect(screen.getByText("0 грн")).toBeInTheDocument();
    const track = container.querySelector("[data-slider-id] > div")!;
    fireEvent.pointerDown(track, { clientX: 100, clientY: 5, pointerId: 1 });
    fireEvent.pointerUp(track, { clientX: 100, clientY: 5, pointerId: 1 });
    // The thumb still holds focus, so its tooltip must survive drag-end...
    expect(screen.getByText("50 грн")).toBeInTheDocument();
    // ...and clear once focus actually leaves the thumb.
    fireEvent.blur(thumb);
    expect(screen.queryByText("50 грн")).not.toBeInTheDocument();
  });

  it("still shows the tooltip on genuine keyboard focus (unaffected by the drag-end fix)", () => {
    render(
      <Slider
        aria-label="Vol"
        defaultValue={40}
        showTooltip
        formatValue={(n) => `${n}%`}
      />,
    );
    const thumb = screen.getByRole("slider");
    fireEvent.focus(thumb);
    expect(screen.getByText("40%")).toBeInTheDocument();
    fireEvent.blur(thumb);
    expect(screen.queryByText("40%")).not.toBeInTheDocument();
  });
});
