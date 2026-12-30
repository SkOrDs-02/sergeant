/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { ToastProvider, useToast } from "@shared/hooks/useToast";
import { showUndoToast } from "@shared/lib/ui/undoToast";
import { ToastContainer } from "./Toast";
import { ScreenReaderAnnouncerProvider } from "./ScreenReaderAnnouncer";
import { Sheet } from "./Sheet";
import { CornerAction } from "./CornerAction";

/**
 * Тестова обгортка — рендерить `<ToastContainer>` всередині `<ToastProvider>`
 * і exposes `useToast()` API через `apiRef` так, щоб тести могли стрілятися
 * toast-ами через `act(() => api.show(...))` без додаткового UI.
 */
function renderHarness(): {
  api: ReturnType<typeof useToast>;
} {
  const apiRef: { current: ReturnType<typeof useToast> | null } = {
    current: null,
  };
  function ApiBridge() {
    const api = useToast();
    apiRef.current = api;
    return null;
  }
  render(
    <ToastProvider>
      <ApiBridge />
      <ToastContainer />
    </ToastProvider>,
  );
  if (!apiRef.current) throw new Error("ApiBridge not mounted");
  return { api: apiRef.current };
}

function touches(x: number, y = 0) {
  return [{ clientX: x, clientY: y }] as unknown as TouchList;
}

function getToastRoot(): HTMLElement {
  const el = document.querySelector<HTMLElement>("[data-toast-id]");
  if (!el) throw new Error("Toast row not rendered");
  return el;
}

describe("Toast — a11y", () => {
  beforeEach(() => {
    navigator.vibrate = vi.fn();
  });

  it("info-toast не є live-регіоном сам: його озвучує постійний регіон анонсера", async () => {
    const apiRef: { current: ReturnType<typeof useToast> | null } = {
      current: null,
    };
    function ApiBridge() {
      apiRef.current = useToast();
      return null;
    }
    render(
      <ToastProvider>
        <ScreenReaderAnnouncerProvider>
          <ApiBridge />
          <ToastContainer />
        </ScreenReaderAnnouncerProvider>
      </ToastProvider>,
    );
    act(() => {
      apiRef.current!.info("Інфо");
    });
    expect(getToastRoot().hasAttribute("aria-live")).toBe(false);
    const region = document.querySelector<HTMLElement>(
      '[role="status"][aria-live="polite"]',
    )!;
    await waitFor(() => expect(region.textContent).toBe("Інфо"));
  });

  it("error-toast має role=alert + aria-live=assertive", () => {
    const { api } = renderHarness();
    act(() => {
      api.error("Помилка");
    });
    const row = getToastRoot();
    expect(row.getAttribute("role")).toBe("alert");
    expect(row.getAttribute("aria-live")).toBe("assertive");
  });

  it("toast з undo-action (через showUndoToast) — assertive", () => {
    // 5-секундне undo-вікно мусить бути проголошене screen reader-ом одразу,
    // а не чекати, поки polite-queue звільниться (інакше юзер не встигне).
    const { api } = renderHarness();
    act(() => {
      showUndoToast(api, { msg: "Видалено", onUndo: () => {} });
    });
    const row = getToastRoot();
    expect(row.getAttribute("role")).toBe("alert");
    expect(row.getAttribute("aria-live")).toBe("assertive");
  });

  it("Esc на focused toast викликає dismiss", () => {
    vi.useFakeTimers();
    try {
      const { api } = renderHarness();
      act(() => {
        api.info("Інфо", 10_000);
      });
      const row = getToastRoot();
      fireEvent.keyDown(row, { key: "Escape" });
      // dismiss → 200 ms exit animation → remove from DOM
      act(() => {
        vi.advanceTimersByTime(220);
      });
      expect(document.querySelector("[data-toast-id]")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Toast — auto-dismiss pause/resume", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    navigator.vibrate = vi.fn();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("hover паузить auto-dismiss; mouseleave продовжує таймер з остачі", () => {
    const { api } = renderHarness();
    act(() => {
      api.info("Pinned", 2000);
    });
    const row = getToastRoot();

    // Лишаємо таймеру повчитися 500 ms — після pause очікуємо ~1500 ms remaining.
    act(() => {
      vi.advanceTimersByTime(500);
    });

    fireEvent.mouseEnter(row);
    act(() => {
      vi.advanceTimersByTime(5000); // hover тримає → ніяких dismiss-ів
    });
    expect(document.querySelector("[data-toast-id]")).not.toBeNull();

    fireEvent.mouseLeave(row);
    // Після resume чекаємо ~1500 ms перед natural dismiss.
    act(() => {
      vi.advanceTimersByTime(1499);
    });
    expect(document.querySelector("[data-toast-id]")).not.toBeNull();
    act(() => {
      // 1500 ms remaining повністю минулі + 200 ms exit animation.
      vi.advanceTimersByTime(2 + 220);
    });
    expect(document.querySelector("[data-toast-id]")).toBeNull();
  });

  it("focus паузить таймер так само як hover", () => {
    const { api } = renderHarness();
    act(() => {
      api.success("Saved", 1500);
    });
    const row = getToastRoot();

    fireEvent.focus(row);
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(document.querySelector("[data-toast-id]")).not.toBeNull();
  });

  it("countdown-bar для звичайного toast має duration із API", () => {
    const { api } = renderHarness();
    act(() => {
      api.info("Збережено", 3200);
    });
    const bar = getToastRoot().querySelector<HTMLElement>(
      "[data-toast-countdown]",
    );
    expect(bar).not.toBeNull();
    expect(bar?.style.animationDuration).toBe("3200ms");
    expect(bar).toHaveClass("animate-toast-countdown");
  });

  it("persistent toast показує явне «Пізніше» без countdown-bar", () => {
    const { api } = renderHarness();
    act(() => {
      api.info("Доступна нова версія", null, {
        label: "Оновити",
        dismissLabel: "Пізніше",
        onClick: vi.fn(),
      });
    });

    expect(screen.getByRole("button", { name: "Пізніше" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Закрити" }),
    ).not.toBeInTheDocument();
    expect(getToastRoot().querySelector("[data-toast-countdown]")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Пізніше" }));
    expect(getToastRoot()).toHaveAttribute("data-toast-id");
    expect(getToastRoot()).toHaveClass("motion-safe:animate-toast-exit");
  });

  it("countdown-bar для undo-toast має animationDuration=5000ms і paused під час hover", () => {
    const { api } = renderHarness();
    act(() => {
      showUndoToast(api, { msg: "Видалено", onUndo: () => {} });
    });
    const row = getToastRoot();
    const bar = row.querySelector<HTMLElement>("[data-toast-countdown]");
    expect(bar).not.toBeNull();
    // Inline duration виставляється з `toast.duration` (5000ms default
    // для undo-toast — спадає з @sergeant/shared).
    expect(bar?.style.animationDuration).toBe("5000ms");
    expect(bar?.getAttribute("data-toast-paused")).toBe("false");

    fireEvent.mouseEnter(row);
    expect(bar?.getAttribute("data-toast-paused")).toBe("true");

    fireEvent.mouseLeave(row);
    expect(bar?.getAttribute("data-toast-paused")).toBe("false");
  });
});

describe("Toast — поверх modal/sheet", () => {
  it("лишається поза inert-фоном і виконує дію, поки Sheet відкритий", () => {
    const onAction = vi.fn();
    const apiRef: { current: ReturnType<typeof useToast> | null } = {
      current: null,
    };

    function ApiBridge() {
      apiRef.current = useToast();
      return null;
    }

    render(
      <ToastProvider>
        <ApiBridge />
        <ToastContainer />
        <Sheet open onClose={vi.fn()} title="Активна модалка">
          Вміст
        </Sheet>
      </ToastProvider>,
    );

    if (!apiRef.current) throw new Error("ApiBridge not mounted");
    act(() => {
      apiRef.current?.success("Прийом додано", 5000, {
        label: "Скасувати",
        onClick: onAction,
      });
    });

    const tray = screen.getByTestId("toast-tray");
    expect(tray.parentElement).toBe(document.body);
    expect(tray.closest("[inert]")).toBeNull();
    expect(tray).not.toHaveAttribute("aria-hidden");

    fireEvent.click(screen.getByRole("button", { name: "Скасувати" }));
    expect(onAction).toHaveBeenCalledTimes(1);
  });
});

describe("Toast — swipe-to-dismiss (touch-only)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    navigator.vibrate = vi.fn();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("горизонтальний swipe ≥ 64 px dismiss-ить toast", () => {
    const { api } = renderHarness();
    act(() => {
      api.info("Swipeable", 10_000);
    });
    const row = getToastRoot();

    fireEvent.touchStart(row, { touches: touches(200, 50) });
    fireEvent.touchMove(row, { touches: touches(300, 50) }); // dx = +100
    fireEvent.touchEnd(row);

    act(() => {
      vi.advanceTimersByTime(220); // exit animation
    });
    expect(document.querySelector("[data-toast-id]")).toBeNull();
  });

  it("undo-toast: повний swipe (≥128 px) закриває і НЕ викликає onUndo", () => {
    // Це той самий ефект, як expired timeout — snapshot drop, не restore.
    const onUndo = vi.fn();
    const { api } = renderHarness();
    act(() => {
      showUndoToast(api, { msg: "Видалено", onUndo });
    });
    const row = getToastRoot();

    fireEvent.touchStart(row, { touches: touches(200, 50) });
    fireEvent.touchMove(row, { touches: touches(60, 50) }); // dx = -140
    fireEvent.touchEnd(row);

    act(() => {
      vi.advanceTimersByTime(220);
    });
    expect(onUndo).not.toHaveBeenCalled();
    expect(document.querySelector("[data-toast-id]")).toBeNull();
  });

  it("undo-toast: swipe на 80 px НЕ закриває — вікно undo не спалюється", () => {
    // 80 px закрило б звичайний тост (поріг 64), але аркуш із дією коштує
    // дорожче: свайп у голові користувача означає «прибери з очей», а не
    // «підтверджую видалення», тож поріг для нього подвоєний.
    const onUndo = vi.fn();
    const { api } = renderHarness();
    act(() => {
      showUndoToast(api, { msg: "Видалено", onUndo });
    });
    const row = getToastRoot();

    fireEvent.touchStart(row, { touches: touches(100, 50) });
    fireEvent.touchMove(row, { touches: touches(20, 50) }); // dx = -80
    fireEvent.touchEnd(row);

    act(() => {
      vi.advanceTimersByTime(220);
    });
    expect(document.querySelector("[data-toast-id]")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Повернути" })).toBeVisible();
  });

  it("undo-toast: швидкий flick на 40 px не закриває (для звичайного — закрив би)", () => {
    const { api } = renderHarness();
    act(() => {
      showUndoToast(api, { msg: "Видалено", onUndo: vi.fn() });
    });
    const row = getToastRoot();

    fireEvent.touchStart(row, { touches: touches(100, 50) });
    fireEvent.touchMove(row, { touches: touches(60, 50) }); // dx = -40
    fireEvent.touchEnd(row);

    act(() => {
      vi.advanceTimersByTime(220);
    });
    expect(document.querySelector("[data-toast-id]")).not.toBeNull();
  });

  it("короткий swipe < 64 px не dismiss-ить — toast лишається", () => {
    const { api } = renderHarness();
    act(() => {
      api.info("Sticky-ish", 10_000);
    });
    const row = getToastRoot();

    fireEvent.touchStart(row, { touches: touches(200, 50) });
    fireEvent.touchMove(row, { touches: touches(230, 50) }); // dx = +30
    fireEvent.touchEnd(row);

    act(() => {
      vi.advanceTimersByTime(220);
    });
    expect(document.querySelector("[data-toast-id]")).not.toBeNull();
  });
});

describe("Toast — undo-action", () => {
  beforeEach(() => {
    navigator.vibrate = vi.fn();
  });

  it("клік на undo-кнопці викликає onUndo і dismiss-ить toast", () => {
    vi.useFakeTimers();
    try {
      const onUndo = vi.fn();
      const { api } = renderHarness();
      act(() => {
        showUndoToast(api, { msg: "Видалено", onUndo });
      });
      const button = screen.getByRole("button", { name: "Повернути" });
      fireEvent.click(button);
      expect(onUndo).toHaveBeenCalledTimes(1);
      act(() => {
        vi.advanceTimersByTime(220);
      });
      expect(document.querySelector("[data-toast-id]")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Toast — стек і черга", () => {
  beforeEach(() => {
    navigator.vibrate = vi.fn();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("рендерить максимум 3 аркуші; 4-й чекає у черзі й зʼявляється після звільнення слота", () => {
    vi.useFakeTimers();
    const { api } = renderHarness();

    act(() => {
      api.info("Перший", 1000);
      api.info("Другий", 1000);
      api.info("Третій", 1000);
      api.info("Четвертий", 1000);
    });

    expect(document.querySelectorAll("[data-toast-id]")).toHaveLength(3);
    expect(screen.queryByText("Четвертий")).toBeNull();

    act(() => {
      vi.advanceTimersByTime(1000 + 220);
    });

    expect(screen.getByText("Четвертий")).toBeInTheDocument();
  });

  it("аркуш, що зникає, тримає слот: трей не стає чотирирядковим", () => {
    vi.useFakeTimers();
    const { api } = renderHarness();

    act(() => {
      api.info("Перший", 1000);
      api.info("Другий", 5000);
      api.info("Третій", 5000);
      api.info("Четвертий", 5000);
    });
    act(() => {
      vi.advanceTimersByTime(1000 + 50);
    });

    expect(document.querySelectorAll("[data-toast-id]")).toHaveLength(3);
    expect(screen.queryByText("Четвертий")).toBeNull();
  });

  it("однакові actionless-тости зливаються в один аркуш із бейджем ×N", () => {
    vi.useFakeTimers();
    const { api } = renderHarness();

    act(() => {
      api.success("Збережено", 4000);
      api.success("Збережено", 4000);
      api.success("Збережено", 4000);
    });

    expect(document.querySelectorAll("[data-toast-id]")).toHaveLength(1);
    expect(screen.getByText("×3")).toBeInTheDocument();
  });

  it("порожній трей лишається у DOM — live-region має існувати до вставки тексту", () => {
    renderHarness();
    expect(screen.getByTestId("toast-tray")).toBeInTheDocument();
    expect(document.querySelectorAll("[data-toast-id]")).toHaveLength(0);
  });
});

describe("Toast — трей над футером відкритого аркуша", () => {
  function Harness({ open }: { open: boolean }) {
    return (
      <ToastProvider>
        <ToastContainer />
        <Sheet
          open={open}
          onClose={vi.fn()}
          title="Як ти сьогодні?"
          footer={<button type="button">Пропустити</button>}
        >
          Вміст
        </Sheet>
      </ToastProvider>
    );
  }

  it("лишається внизу і читає --sgt-sheet-footer-inset, яку аркуш ставить лише поки відкритий", () => {
    const root = document.documentElement;
    const { rerender } = render(<Harness open={false} />);
    const tray = screen.getByTestId("toast-tray");
    // Рішення власника 2026-09-16 (варіант A): край не змінюється — трей
    // завжди внизу, «Повернути» лишається під великим пальцем.
    expect(tray.getAttribute("data-anchor")).toBe("bottom");
    expect(tray.style.top).toBe("");
    expect(tray.style.bottom).toContain("--sgt-sheet-footer-inset");
    // Докована панель сесії Фізрука публікує свою смугу окремо.
    expect(tray.style.bottom).toContain("--sgt-session-dock-inset");
    expect(root.style.getPropertyValue("--sgt-sheet-footer-inset")).toBe("");

    rerender(<Harness open />);
    expect(tray.getAttribute("data-anchor")).toBe("bottom");
    expect(root.style.getPropertyValue("--sgt-sheet-footer-inset")).toMatch(
      /^\d+px$/,
    );

    rerender(<Harness open={false} />);
    expect(root.style.getPropertyValue("--sgt-sheet-footer-inset")).toBe("");
  });

  it("публікує --sgt-toast-inset лише поки в треї є тост (запас під page-tabbar-pad)", () => {
    vi.useFakeTimers();
    const root = document.documentElement;
    const { api } = renderHarness();
    expect(root.style.getPropertyValue("--sgt-toast-inset")).toBe("");
    act(() => {
      api.info("30 днів поспіль.");
    });
    expect(root.style.getPropertyValue("--sgt-toast-inset")).toMatch(/^\d+px$/);
    act(() => {
      api.dismiss(Number(getToastRoot().dataset["toastId"]));
    });
    act(() => {
      vi.runAllTimers();
    });
    expect(root.style.getPropertyValue("--sgt-toast-inset")).toBe("");
    vi.useRealTimers();
  });

  it("піднімається над кутовою кнопкою: читає --sgt-fab-inset в тому ж max(), що й футер аркуша", () => {
    // Рішення власника 2026-11-18: тост накривав «Додати» в куті на кілька
    // секунд. Кнопка публікує свою виміряну смугу, трей бере її в `max()`
    // разом із навом і футером аркуша — не сумою, бо смуга кнопки вже
    // включає нав (і safe-area всередині нього).
    const root = document.documentElement;
    render(
      <ToastProvider>
        <CornerAction label="Додати" onClick={() => {}} />
        <ToastContainer />
      </ToastProvider>,
    );
    const tray = screen.getByTestId("toast-tray");
    expect(root.style.getPropertyValue("--sgt-fab-inset")).toMatch(/^\d+px$/);
    const bottom = tray.style.bottom;
    expect(bottom).toMatch(/^calc\(max\(/);
    const maxArgs = bottom.slice(
      bottom.indexOf("max(") + 4,
      bottom.lastIndexOf(") +"),
    );
    // Одна `max()`: нічого не складається двічі.
    expect(maxArgs).not.toContain("+");
    expect(maxArgs).toContain("var(--sgt-quick-actions-inset, 0px)");
    expect(maxArgs).toContain("var(--sgt-fab-inset, 0px)");
    expect(maxArgs).toContain("var(--sgt-sheet-footer-inset, 0px)");
    expect(maxArgs).toContain("var(--sgt-bottom-nav-inset, 0px)");
    expect(maxArgs).toContain("env(safe-area-inset-bottom, 0px)");
  });

  it("піднімається над банером згоди на аналітику: читає --sgt-consent-banner-inset у тому ж max()", () => {
    // Перший запуск на телефоні: тост «Застосунок готовий до роботи
    // офлайн» лягав рівно на «Дозволити / Ні, дякую» банера і кілька
    // секунд забирав тапи (browser-QA 2026-12-08).
    render(<Harness open={false} />);
    const bottom = screen.getByTestId("toast-tray").style.bottom;
    const maxArgs = bottom.slice(
      bottom.indexOf("max(") + 4,
      bottom.lastIndexOf(") +"),
    );
    expect(maxArgs).not.toContain("+");
    expect(maxArgs).toContain("var(--sgt-consent-banner-inset, 0px)");
  });

  it("стоїть на токен-тірі z-toast, а не поза шкалою", () => {
    render(<Harness open={false} />);
    const tray = screen.getByTestId("toast-tray");
    expect(tray).toHaveClass("z-toast");
    expect(tray.className).not.toMatch(/z-9999|z-\[9999\]/);
  });
});
