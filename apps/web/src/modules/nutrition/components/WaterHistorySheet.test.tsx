// @vitest-environment jsdom
/**
 * Unit tests for `WaterHistorySheet`. `referenceMs`/"today" for the domain
 * math is pinned by mocking `Date.now` at the top of each test — the sheet
 * itself calls `todayISODate()` (device-local, ADR-0078; no explicit
 * `referenceMs`), so it always resolves "today" against the real clock.
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi, afterEach } from "vitest";
import { WaterHistorySheet } from "./WaterHistorySheet";

// 2025-06-18 12:00 Kyiv (UTC+3) = 2025-06-18 09:00 UTC.
const FIXED_NOW = Date.UTC(2025, 5, 18, 9, 0, 0);

afterEach(() => {
  vi.useRealTimers();
});

describe("WaterHistorySheet", () => {
  it("renders empty state when the log has no data", () => {
    render(
      <WaterHistorySheet open onClose={() => {}} log={{}} goalMl={2000} />,
    );
    expect(screen.getByText("Поки немає історії")).toBeInTheDocument();
  });

  /**
   * Регресія: вода, залита раніше за 14-денне вікно, не показувалась
   * ніде — ані в списку, ані в графіку, — а порожній стан ще й
   * стверджував, що історії немає. 15 л за 2026-08-07 при «сьогодні»
   * 2026-08-24 — рівно той випадок із QA.
   */
  it("показує день поза 14-денним вікном замість порожнього стану", () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 7, 24, 9, 0, 0));
    render(
      <WaterHistorySheet
        open
        onClose={() => {}}
        log={{ "2026-08-07": 15000 }}
        goalMl={2000}
      />,
    );
    expect(screen.queryByText("Поки немає історії")).not.toBeInTheDocument();
    expect(screen.getByText("Раніше")).toBeInTheDocument();
    expect(screen.getByText("7 серп.")).toBeInTheDocument();
    expect(screen.getByText(/15 л/)).toBeInTheDocument();
  });

  it("renders averages, streak and the day list when data exists", () => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    render(
      <WaterHistorySheet
        open
        onClose={() => {}}
        log={{ "2025-06-18": 2000, "2025-06-17": 2100 }}
        goalMl={2000}
      />,
    );
    expect(screen.getByText("Середнє за 7 днів")).toBeInTheDocument();
    expect(screen.getByText("Середнє за 30 днів")).toBeInTheDocument();
    expect(screen.getByText("Серія з ціллю")).toBeInTheDocument();
    expect(screen.getByText("2 дн.")).toBeInTheDocument();
    expect(screen.getByText("Сьогодні")).toBeInTheDocument();
    expect(screen.getByText("Вчора")).toBeInTheDocument();
  });

  it("лінія цілі й стовпчики рахують висоту від одного блока", () => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    render(
      <WaterHistorySheet
        open
        onClose={() => {}}
        log={{ "2025-06-18": 1500 }}
        goalMl={2000}
      />,
    );
    const line = document.querySelector<HTMLElement>(".border-dashed");
    const chart = line?.parentElement;
    expect(line?.style.bottom).toBe("100%");
    const bars = Array.from(chart?.children ?? []).slice(1) as HTMLElement[];
    expect(bars).toHaveLength(7);
    expect(bars.at(-1)?.style.height).toBe("75%");
    expect(chart?.textContent).toBe("");
  });

  it("hides the streak stat when no goal is set", () => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    render(
      <WaterHistorySheet
        open
        onClose={() => {}}
        log={{ "2025-06-18": 500 }}
        goalMl={0}
      />,
    );
    expect(screen.queryByText("Серія з ціллю")).not.toBeInTheDocument();
  });

  it("renders nothing when closed", () => {
    render(
      <WaterHistorySheet
        open={false}
        onClose={() => {}}
        log={{}}
        goalMl={2000}
      />,
    );
    expect(screen.queryByText("Історія води")).not.toBeInTheDocument();
  });

  describe("правка значення за день", () => {
    const LOG = { "2025-06-17": 1200, "2025-06-18": 500 };

    function open(onSetDay: (d: string, ml: number) => boolean) {
      vi.useFakeTimers();
      vi.setSystemTime(FIXED_NOW);
      render(
        <WaterHistorySheet
          open
          onClose={() => {}}
          log={LOG}
          goalMl={2000}
          onSetDay={onSetDay}
        />,
      );
    }

    it("без onSetDay історія лише для читання", () => {
      vi.useFakeTimers();
      vi.setSystemTime(FIXED_NOW);
      render(<WaterHistorySheet open onClose={() => {}} log={LOG} />);
      expect(screen.queryByRole("button", { name: /Змінити воду/ })).toBeNull();
    });

    it("виправляє вчорашнє значення", () => {
      const onSetDay = vi.fn(() => true);
      open(onSetDay);
      fireEvent.click(
        screen.getByRole("button", { name: "Змінити воду за Вчора" }),
      );
      const input = screen.getByRole("textbox", { name: /Скільки мл води/ });
      fireEvent.change(input, { target: { value: "1800" } });
      fireEvent.click(screen.getByRole("button", { name: "Зберегти" }));
      expect(onSetDay).toHaveBeenCalledWith("2025-06-17", 1800);
      expect(screen.queryByRole("textbox")).toBeNull();
    });

    it("значення поза межами 0..10000 не зберігається і показує підказку", () => {
      const onSetDay = vi.fn((_d: string, ml: number) => ml <= 10_000);
      open(onSetDay);
      fireEvent.click(
        screen.getByRole("button", { name: "Змінити воду за Вчора" }),
      );
      fireEvent.change(screen.getByRole("textbox"), {
        target: { value: "10001" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Зберегти" }));
      expect(screen.getByRole("alert")).toHaveTextContent("від 0 до 10000");
      expect(screen.getByRole("textbox")).toBeInTheDocument();
    });

    it("«-5» не стає тихо 5 мл: поле лишає мінус і дає помилку меж", () => {
      const onSetDay = vi.fn(
        (_d: string, ml: number) => ml >= 0 && ml <= 10_000,
      );
      open(onSetDay);
      fireEvent.click(
        screen.getByRole("button", { name: "Змінити воду за Вчора" }),
      );
      fireEvent.change(screen.getByRole("textbox"), {
        target: { value: "-5" },
      });
      expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe(
        "-5",
      );
      fireEvent.click(screen.getByRole("button", { name: "Зберегти" }));
      expect(onSetDay).not.toHaveBeenCalled();
      expect(screen.getByRole("alert")).toHaveTextContent("від 0 до 10000");
    });

    it("зберігає правку дня й показує помилку сховища після відмови", () => {
      vi.useFakeTimers();
      vi.setSystemTime(FIXED_NOW);
      const onSetDay = vi.fn(() => false);
      render(
        <WaterHistorySheet
          open
          onClose={() => {}}
          log={LOG}
          onSetDay={onSetDay}
          storageErr="Воду не збережено"
        />,
      );
      fireEvent.click(
        screen.getByRole("button", { name: "Змінити воду за Вчора" }),
      );
      const input = screen.getByRole("textbox");
      fireEvent.change(input, { target: { value: "1800" } });
      fireEvent.click(screen.getByRole("button", { name: "Зберегти" }));

      expect(onSetDay).toHaveBeenCalledWith("2025-06-17", 1800);
      expect(input).toHaveValue("1800");
      expect(screen.getByRole("alert")).toHaveTextContent("Воду не збережено");
    });

    it("порожня історія: останні 7 днів із нулями й «Змінити»", () => {
      vi.useFakeTimers();
      vi.setSystemTime(FIXED_NOW);
      const onSetDay = vi.fn(() => true);
      render(
        <WaterHistorySheet
          open
          onClose={() => {}}
          log={{}}
          goalMl={2000}
          onSetDay={onSetDay}
        />,
      );
      expect(
        screen.getByText("Води ще не записано. Можна внести за минулі дні."),
      ).toBeInTheDocument();
      expect(screen.queryByText("Поки немає історії")).not.toBeInTheDocument();
      expect(
        screen.getAllByRole("button", { name: /Змінити воду за/ }),
      ).toHaveLength(7);
      fireEvent.click(
        screen.getByRole("button", { name: "Змінити воду за Вчора" }),
      );
      fireEvent.change(screen.getByRole("textbox"), {
        target: { value: "800" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Зберегти" }));
      expect(onSetDay).toHaveBeenCalledWith("2025-06-17", 800);
    });

    it("Escape у полі закриває правку, а не весь аркуш", () => {
      const onClose = vi.fn();
      vi.useFakeTimers();
      vi.setSystemTime(FIXED_NOW);
      render(
        <WaterHistorySheet
          open
          onClose={onClose}
          log={LOG}
          goalMl={2000}
          onSetDay={() => true}
        />,
      );
      fireEvent.click(
        screen.getByRole("button", { name: "Змінити воду за Вчора" }),
      );
      fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
      expect(screen.queryByRole("textbox")).toBeNull();
      expect(onClose).not.toHaveBeenCalled();
    });

    it("кнопки правки не забирають фокус у поля (перший тап при клавіатурі)", () => {
      open(() => true);
      fireEvent.click(
        screen.getByRole("button", { name: "Змінити воду за Вчора" }),
      );
      // `fireEvent` повертає false, коли mousedown скасовано (preventDefault).
      expect(
        fireEvent.mouseDown(screen.getByRole("button", { name: "Зберегти" })),
      ).toBe(false);
      expect(
        fireEvent.mouseDown(screen.getByRole("button", { name: "Скасувати" })),
      ).toBe(false);
    });

    it("порожнє поле не зберігається", () => {
      const onSetDay = vi.fn(() => true);
      open(onSetDay);
      fireEvent.click(
        screen.getByRole("button", { name: "Змінити воду за Вчора" }),
      );
      fireEvent.change(screen.getByRole("textbox"), { target: { value: "" } });
      fireEvent.click(screen.getByRole("button", { name: "Зберегти" }));
      expect(onSetDay).not.toHaveBeenCalled();
    });
  });
});
