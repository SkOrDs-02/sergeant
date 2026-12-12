// @vitest-environment jsdom
/**
 * Last validated: 2026-12-08
 * Status: Active
 * Екран «Перевір пошту»: повторний лист підтвердження з паузою між
 * спробами (browser-QA 2026-12-08: кнопки повтору не було взагалі).
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sendVerificationEmail = vi.fn();
vi.mock("./authClient", () => ({
  sendVerificationEmail: (...a: unknown[]) => sendVerificationEmail(...a),
}));

import { CheckEmailNotice } from "./CheckEmailNotice";

beforeEach(() => {
  vi.useFakeTimers();
  sendVerificationEmail.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("CheckEmailNotice", () => {
  it("надсилає лист ще раз на ту саму адресу і ставить паузу", async () => {
    sendVerificationEmail.mockResolvedValue({ data: { status: true } });
    render(<CheckEmailNotice email="a@b.co" onBack={vi.fn()} />);

    fireEvent.click(
      screen.getByRole("button", { name: "Надіслати лист ще раз" }),
    );
    await flush();

    expect(sendVerificationEmail).toHaveBeenCalledWith({
      email: "a@b.co",
      callbackURL: "/",
    });
    expect(screen.getByText(/Надіслав ще раз/)).toBeTruthy();
    const waiting = screen.getByRole("button", { name: /Ще раз можна за/ });
    expect(waiting).toBeDisabled();

    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(
      screen.getByRole("button", { name: "Надіслати лист ще раз" }),
    ).not.toBeDisabled();
  });

  it("показує помилку, якщо сервер відмовив (ліміт листів)", async () => {
    sendVerificationEmail.mockResolvedValue({
      error: { status: 429, message: "Too many" },
    });
    render(<CheckEmailNotice email="a@b.co" onBack={vi.fn()} />);

    fireEvent.click(
      screen.getByRole("button", { name: "Надіслати лист ще раз" }),
    );
    await flush();

    expect(screen.getByText(/Не вдалося надіслати лист/)).toBeTruthy();
  });
});
