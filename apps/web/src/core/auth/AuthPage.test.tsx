// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

/**
 * Тести для AuthPage після міграції на `useApiForm`. Покривають:
 *
 * - client-side zod валідація (порожні / невалідні поля → inline помилки)
 * - happy path login → toast "Вхід виконано"
 * - happy path register → `register()` викликається з правильними значеннями
 *   (мертвий `useCelebration` тут прибрано аудитом O1 2026-09-11 — тригер
 *   у `RegisterForm` рендерився в іншому інстансі хука в `AuthPage`, тож
 *   святкування не показувалось НІКОЛИ)
 * - server-помилка через `authError` (не дублюється form.serverError)
 * - перемикач режиму (login ↔ register) скидає поля
 *
 * Реальний `AuthContext` тут НЕ потрібен — мокаємо `useAuth` цілком.
 * Це швидше і дозволяє контролювати `authError`/`login` поведінку.
 */

const loginMock = vi.fn();
const registerMock = vi.fn();
const loginWithGoogleMock = vi.fn();
const loginWithAppleMock = vi.fn();
const requestPasswordResetMock = vi.fn();
const setAuthErrorMock = vi.fn();

let authErrorState: string | null = null;

vi.mock("./AuthContext", () => ({
  useAuth: () => ({
    user: null,
    status: "unauthenticated",
    isLoading: false,
    login: loginMock,
    register: registerMock,
    loginWithGoogle: loginWithGoogleMock,
    loginWithApple: loginWithAppleMock,
    requestPasswordReset: requestPasswordResetMock,
    authError: authErrorState,
    setAuthError: setAuthErrorMock,
    logout: vi.fn(),
  }),
}));

const toastSuccessMock = vi.fn();
vi.mock("@shared/hooks/useToast", () => ({
  useToast: () => ({
    success: toastSuccessMock,
    error: vi.fn(),
    info: vi.fn(),
  }),
}));

import { AuthPage } from "./AuthPage";

beforeEach(() => {
  loginMock.mockReset();
  registerMock.mockReset();
  loginWithGoogleMock.mockReset();
  loginWithAppleMock.mockReset();
  requestPasswordResetMock.mockReset();
  setAuthErrorMock.mockReset();
  toastSuccessMock.mockReset();
  authErrorState = null;
});

afterEach(() => {
  // `apps/web/src/test/setup.ts` не реєструє глобальний `cleanup`,
  // тому викликаємо його тут явно — інакше попередні рендери
  // залишаються в DOM і `getByLabelText` ловить дублікати.
  cleanup();
});

describe("AuthPage — login mode", () => {
  it("shows zod validation errors for empty / invalid fields", async () => {
    render(
      <MemoryRouter>
        <AuthPage />
      </MemoryRouter>,
    );

    const submit = screen.getByRole("button", { name: /^Увійти$/ });
    fireEvent.click(submit);

    await waitFor(() => {
      expect(screen.getByText("Введи email")).toBeTruthy();
      expect(screen.getByText("Введи пароль")).toBeTruthy();
    });
    expect(loginMock).not.toHaveBeenCalled();
  });

  it("rejects malformed email", async () => {
    render(
      <MemoryRouter>
        <AuthPage />
      </MemoryRouter>,
    );

    const email = screen.getByLabelText("Email") as HTMLInputElement;
    const password = screen.getByLabelText("Пароль") as HTMLInputElement;
    fireEvent.change(email, { target: { value: "not-an-email" } });
    fireEvent.change(password, { target: { value: "x" } });

    fireEvent.click(screen.getByRole("button", { name: /^Увійти$/ }));

    await waitFor(() => {
      expect(screen.getByText("Некоректний формат email")).toBeTruthy();
    });
    expect(loginMock).not.toHaveBeenCalled();
  });

  it("calls login() on valid submit and shows success toast", async () => {
    loginMock.mockResolvedValue(true);
    render(
      <MemoryRouter>
        <AuthPage />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "alice@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Пароль"), {
      target: { value: "secret123" },
    });

    fireEvent.click(screen.getByRole("button", { name: /^Увійти$/ }));

    await waitFor(() => {
      expect(loginMock).toHaveBeenCalledWith("alice@example.com", "secret123");
    });
    await waitFor(() => {
      expect(toastSuccessMock).toHaveBeenCalledWith("Вхід виконано");
    });
  });

  it("does NOT toast success when login() returns false", async () => {
    loginMock.mockResolvedValue(false);
    authErrorState = "Неправильний пароль";
    render(
      <MemoryRouter>
        <AuthPage />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "alice@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Пароль"), {
      target: { value: "secret123" },
    });

    fireEvent.click(screen.getByRole("button", { name: /^Увійти$/ }));

    await waitFor(() => {
      expect(loginMock).toHaveBeenCalled();
    });
    expect(toastSuccessMock).not.toHaveBeenCalled();
    // `authError` рендериться як `role="alert"` блок над кнопкою.
    expect(
      screen
        .getAllByRole("alert")
        .some((el) => el.textContent?.includes("Неправильний пароль")),
    ).toBe(true);
  });
});

describe("AuthPage — register mode", () => {
  it("enforces 10-char password minimum", async () => {
    render(
      <MemoryRouter>
        <AuthPage />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: /Немає акаунту/ }));

    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "alice@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Пароль"), {
      target: { value: "short" },
    });

    fireEvent.click(screen.getByRole("button", { name: /^Зареєструватися$/ }));

    await waitFor(() => {
      expect(screen.getByText("Мінімум 10 символів")).toBeTruthy();
    });
    expect(registerMock).not.toHaveBeenCalled();
  });

  it("falls back to email-prefix when name is empty", async () => {
    registerMock.mockResolvedValue(true);
    render(
      <MemoryRouter>
        <AuthPage />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: /Немає акаунту/ }));

    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "bob@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Пароль"), {
      target: { value: "longenoughpw" },
    });

    fireEvent.click(screen.getByRole("button", { name: /^Зареєструватися$/ }));

    await waitFor(() => {
      expect(registerMock).toHaveBeenCalledWith(
        "bob@example.com",
        "longenoughpw",
        "bob",
      );
    });
  });

  it("uses provided name when filled", async () => {
    registerMock.mockResolvedValue(true);
    render(
      <MemoryRouter>
        <AuthPage />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: /Немає акаунту/ }));

    fireEvent.change(screen.getByLabelText("Імʼя"), {
      target: { value: "Боб" },
    });
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "bob@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Пароль"), {
      target: { value: "longenoughpw" },
    });

    fireEvent.click(screen.getByRole("button", { name: /^Зареєструватися$/ }));

    await waitFor(() => {
      expect(registerMock).toHaveBeenCalledWith(
        "bob@example.com",
        "longenoughpw",
        "Боб",
      );
    });
  });
});

describe("AuthPage — sec-46: «Перевір пошту» після реєстрації", () => {
  async function submitRegistration(email: string) {
    fireEvent.click(screen.getByRole("button", { name: /Немає акаунту/ }));
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: email },
    });
    fireEvent.change(screen.getByLabelText("Пароль"), {
      target: { value: "longenoughpw" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Зареєструватися$/ }));
  }

  it("без сесії показує однаковий екран з адресою, а не форму входу чи помилку", async () => {
    registerMock.mockResolvedValue("check-email");
    render(
      <MemoryRouter>
        <AuthPage />
      </MemoryRouter>,
    );
    await submitRegistration("dup@example.com");

    expect(
      await screen.findByRole("heading", { name: "Перевір пошту" }),
    ).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("dup@example.com");
    expect(screen.queryByLabelText("Пароль")).toBeNull();
    expect(screen.queryByText(/вже зареєстровано/i)).toBeNull();
  });

  it("«Повернутися до входу» відкриває форму входу", async () => {
    registerMock.mockResolvedValue("check-email");
    render(
      <MemoryRouter>
        <AuthPage />
      </MemoryRouter>,
    );
    await submitRegistration("new@example.com");
    fireEvent.click(
      await screen.findByRole("button", { name: "Повернутися до входу" }),
    );
    expect(screen.getByRole("heading", { name: "Вхід в акаунт" })).toBeTruthy();
    expect(screen.getByLabelText("Пароль")).toBeTruthy();
  });

  it("?forgot=1 з листа «у тебе вже є акаунт» одразу відкриває скидання пароля", () => {
    window.history.replaceState(null, "", "/sign-in?forgot=1");
    try {
      render(
        <MemoryRouter>
          <AuthPage />
        </MemoryRouter>,
      );
      expect(
        screen.getByRole("group", { name: "Скидання пароля" }),
      ).toBeTruthy();
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });
});

describe("AuthPage — mode switching", () => {
  it("clears authError when switching modes", () => {
    authErrorState = "Stale";
    render(
      <MemoryRouter>
        <AuthPage />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: /Немає акаунту/ }));

    expect(setAuthErrorMock).toHaveBeenCalledWith(null);
  });

  // `text-brand-strong` сам перемикається в темній темі (`--c-brand-ink`);
  // ручна пара `dark:text-brand-*` перебиває змінну сирим тиром палітри.
  it("текстові посилання входу тримають колір токеном, без ручної dark:-пари", () => {
    render(
      <MemoryRouter>
        <AuthPage />
      </MemoryRouter>,
    );

    for (const name of [/Немає акаунту/, /Не памʼятаєш пароль/]) {
      const cls = screen.getByRole("button", { name }).className;
      expect(cls).toContain("text-brand-strong");
      expect(cls).not.toMatch(/(^|\s)dark:text-/);
    }
  });
});

describe("AuthPage — UX polish (autoFocus / password toggle / a11y)", () => {
  it("autoFocus-ить email на login-режимі при mount-і", () => {
    render(
      <MemoryRouter>
        <AuthPage />
      </MemoryRouter>,
    );

    const email = screen.getByLabelText("Email") as HTMLInputElement;
    expect(document.activeElement).toBe(email);
  });

  it("автокомплит атрибути виставлені на login-полях", () => {
    render(
      <MemoryRouter>
        <AuthPage />
      </MemoryRouter>,
    );

    const email = screen.getByLabelText("Email") as HTMLInputElement;
    const password = screen.getByLabelText("Пароль") as HTMLInputElement;

    expect(email.getAttribute("autocomplete")).toBe("email");
    expect(password.getAttribute("autocomplete")).toBe("current-password");
  });

  it("автокомплит атрибути виставлені на register-полях", () => {
    render(
      <MemoryRouter>
        <AuthPage />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: /Немає акаунту/ }));

    const name = screen.getByLabelText("Імʼя") as HTMLInputElement;
    const email = screen.getByLabelText("Email") as HTMLInputElement;
    const password = screen.getByLabelText("Пароль") as HTMLInputElement;

    expect(name.getAttribute("autocomplete")).toBe("name");
    expect(email.getAttribute("autocomplete")).toBe("email");
    expect(password.getAttribute("autocomplete")).toBe("new-password");
  });

  it("кнопка show-password перемикає type password ↔ text", () => {
    render(
      <MemoryRouter>
        <AuthPage />
      </MemoryRouter>,
    );

    const password = screen.getByLabelText("Пароль") as HTMLInputElement;
    expect(password.type).toBe("password");

    const toggle = screen.getByRole("button", { name: "Показати пароль" });
    fireEvent.click(toggle);

    expect(password.type).toBe("text");
    expect(screen.getByRole("button", { name: "Сховати пароль" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Сховати пароль" }));
    expect(password.type).toBe("password");
  });

  it("aria-describedby зʼявляється лише після помилки валідації", async () => {
    render(
      <MemoryRouter>
        <AuthPage />
      </MemoryRouter>,
    );

    const password = screen.getByLabelText("Пароль") as HTMLInputElement;
    expect(password.getAttribute("aria-describedby")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /^Увійти$/ }));

    await waitFor(() => {
      expect(password.getAttribute("aria-describedby")).toBe("auth-pw-error");
    });
    const errorEl = document.getElementById("auth-pw-error");
    expect(errorEl?.getAttribute("role")).toBe("alert");
  });

  it("forgot-email отримує autoFocus при відкритті панелі", () => {
    render(
      <MemoryRouter>
        <AuthPage />
      </MemoryRouter>,
    );

    fireEvent.click(
      screen.getByRole("button", { name: /Не памʼятаєш пароль/ }),
    );

    const forgotEmail = screen.getByLabelText(
      "Email для скидання",
    ) as HTMLInputElement;
    expect(document.activeElement).toBe(forgotEmail);
  });

  it("forgot-панель пре-філить email, який користувач уже ввів (F6)", () => {
    // Регресія для page-audit-01 F6: `LoginForm` колись читав
    // `formState.defaultValues?.email` (завжди ""), тож live-набраний email
    // губився. Тепер через `watch("email")` він пробрасується у панель.
    render(
      <MemoryRouter>
        <AuthPage />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "user@example.com" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /Не памʼятаєш пароль/ }),
    );

    const forgotEmail = screen.getByLabelText(
      "Email для скидання",
    ) as HTMLInputElement;
    expect(forgotEmail.value).toBe("user@example.com");
  });

  it("кнопка submit стає disabled під час login (aria-busy=true)", async () => {
    let resolveLogin: ((v: boolean) => void) | undefined;
    loginMock.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          resolveLogin = resolve;
        }),
    );
    render(
      <MemoryRouter>
        <AuthPage />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "alice@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Пароль"), {
      target: { value: "secret" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Увійти$/ }));

    // У pending-стані кнопка перемикається на варіант з лоадинг-копією
    // (`messages.loadingActions.signingIn`), отримує aria-busy і disabled.
    await waitFor(() => {
      const busyBtn = screen
        .getAllByRole("button")
        .find((b) => b.getAttribute("aria-busy") === "true");
      expect(busyBtn).toBeTruthy();
      expect((busyBtn as HTMLButtonElement).disabled).toBe(true);
    });

    resolveLogin?.(true);
  });
});

describe("AuthPage — forgot password (UX roast 2026-Q2 A14)", () => {
  it("після успіху показує кнопку «Назад до входу», що згортає панель", async () => {
    requestPasswordResetMock.mockResolvedValue(true);
    render(
      <MemoryRouter>
        <AuthPage />
      </MemoryRouter>,
    );

    fireEvent.click(
      screen.getByRole("button", { name: /Не памʼятаєш пароль/ }),
    );
    fireEvent.change(screen.getByLabelText("Email для скидання"), {
      target: { value: "alice@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Надіслати лист/ }));

    const back = await screen.findByRole("button", {
      name: /Назад до входу/,
    });
    expect(back).toBeTruthy();

    fireEvent.click(back);

    await waitFor(() => {
      expect(
        screen.queryByRole("group", { name: /Скидання пароля/ }),
      ).toBeNull();
    });
  });

  it("auto-collapse forgot-панелі через 6 сек після успіху", async () => {
    vi.useFakeTimers();
    try {
      requestPasswordResetMock.mockResolvedValue(true);
      render(
        <MemoryRouter>
          <AuthPage />
        </MemoryRouter>,
      );

      fireEvent.click(
        screen.getByRole("button", { name: /Не памʼятаєш пароль/ }),
      );
      fireEvent.change(screen.getByLabelText("Email для скидання"), {
        target: { value: "alice@example.com" },
      });
      fireEvent.click(screen.getByRole("button", { name: /Надіслати лист/ }));

      // Чекаємо, поки `requestPasswordResetMock.mockResolvedValue(true)`
      // зарезолвиться і forgotState стане "sent" — без цього таймер
      // ще не запущено і advanceTimersByTime нічого не зробить.
      await vi.waitFor(() => {
        expect(
          screen.queryByRole("button", { name: /Назад до входу/ }),
        ).toBeTruthy();
      });

      vi.advanceTimersByTime(6000);

      await vi.waitFor(() => {
        expect(
          screen.queryByRole("group", { name: /Скидання пароля/ }),
        ).toBeNull();
      });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("AuthPage — прапорець соцвходу", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("за замовчуванням показує Google, але не пропонує неналаштований Apple", () => {
    render(
      <MemoryRouter>
        <AuthPage />
      </MemoryRouter>,
    );

    expect(
      screen.queryByRole("button", { name: /Увійти через Google/ }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Apple/ })).toBeNull();
  });

  it("показує Apple лише за явного production-прапорця", () => {
    vi.stubEnv("VITE_APPLE_LOGIN_ENABLED", "true");

    render(
      <MemoryRouter>
        <AuthPage />
      </MemoryRouter>,
    );

    expect(screen.queryByRole("button", { name: /Apple/ })).toBeTruthy();
  });

  it("VITE_SOCIAL_LOGIN_ENABLED=false ховає кнопки разом із роздільником", () => {
    // Бета живе на власному домені, а `redirect_uri` будується з єдиного
    // `BETTER_AUTH_URL` — Google повернув би тестера на прод. Роздільник
    // «або» мусить зникнути разом із кнопками, інакше веде в нікуди.
    vi.stubEnv("VITE_SOCIAL_LOGIN_ENABLED", "false");

    render(
      <MemoryRouter>
        <AuthPage />
      </MemoryRouter>,
    );

    expect(
      screen.queryByRole("button", { name: /Увійти через Google/ }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: /Apple/ })).toBeNull();
    expect(screen.queryByText("або")).toBeNull();
    // Вхід поштою лишається — це весь сенс вправи.
    expect(screen.queryByRole("button", { name: /^Увійти$/ })).toBeTruthy();
  });

  it("будь-яке інше значення лишає кнопки — вимикає лише рядок «false»", () => {
    // Opt-out, а не opt-in: одруківка в конфігу не має мовчки знімати
    // соцвхід із прода.
    vi.stubEnv("VITE_SOCIAL_LOGIN_ENABLED", "true");
    render(
      <MemoryRouter>
        <AuthPage />
      </MemoryRouter>,
    );
    expect(
      screen.queryByRole("button", { name: /Увійти через Google/ }),
    ).toBeTruthy();
  });
});

it("форма входу йде першою, «Поки що пропустити» під нею", () => {
  const onSkip = vi.fn();
  render(
    <MemoryRouter>
      <AuthPage onContinueWithoutAccount={onSkip} />
    </MemoryRouter>,
  );
  const skip = screen.getByRole("button", { name: "Поки що пропустити" });
  const submit = screen.getByRole("button", { name: "Увійти" });
  expect(
    submit.compareDocumentPosition(skip) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  fireEvent.click(skip);
  expect(onSkip).toHaveBeenCalledOnce();
});
